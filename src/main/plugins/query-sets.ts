import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { PluginQuerySet, PluginQuerySetGroup } from '@shared/queries'
import type { QueryTokens } from '@shared/plugins'
import { errorText } from '@shared/text'
import { builtInVersion } from '@shared/versions'
import { fill, parseQuerySet, querySetTitle } from '../database/queries'
import type { SettingsStore } from '../settings/store'

/** The plugin a lookup is for. */
export interface PluginRef {
  id: string
  name: string
  /** The plugin's folder. */
  dir: string
  /** plugin.json "defaultQuerySet". */
  defaultSet?: string
}

interface LoadedSet {
  info: PluginQuerySet
  queries: Map<string, string>
  text: string
}

/** The sets of one plugin, read from its queries folder. */
interface PluginSets {
  sets: Map<string, LoadedSet>
  /** The plugin's default set (always one of `sets` when there are any). */
  fallback: LoadedSet | null
}

/**
 * The query sets plugins ship (<plugin folder>\queries\*.sql). They work like the app's own
 * (database/queries.ts), one set per server: a plugin writes its SQL once, as named statements in
 * its default set, and a set for another server only holds the statements that differ. The set
 * in use per plugin is picked in Settings (pluginQueries.selected); a plugin with no choice uses the
 * game version's (azerothcore-3.3.5.sql while AzerothCore is selected) when it ships one, else its default set. Files are read when used (and again when they change), so saving a set takes
 * effect on the next query.
 */
export class PluginQuerySets {
  /** Parsed files, until their modification time changes. */
  private readonly cache = new Map<string, { mtime: number; text: string; queries: Map<string, string> | Error }>()

  constructor(
    private readonly settings: SettingsStore,
    /** The query set of a game version a plugin brings (built-in versions are known here). */
    private readonly packSet: (version: string) => string | undefined = () => undefined
  ) {}

  /** The folder of a plugin's query sets. */
  folder(plugin: PluginRef): string {
    return join(plugin.dir, 'queries')
  }

  /** The plugin's sets with the one in use; null when it ships none. */
  group(plugin: PluginRef): PluginQuerySetGroup | null {
    const { sets, fallback } = this.load(plugin)
    if (!fallback) return null
    return {
      pluginId: plugin.id,
      pluginName: plugin.name,
      selected: this.selected(plugin, sets, fallback).info.id,
      sets: [...sets.values()].map((s) => s.info)
    }
  }

  /**
   * The statement called `name` from the plugin's set in use, with its {tokens} filled in. A
   * statement the set leaves out comes from the default set.
   */
  sql(plugin: PluginRef, name: string, tokens?: QueryTokens): string {
    const { sets, fallback } = this.load(plugin)
    if (!fallback) throw new Error(`The plugin "${plugin.id}" has no query sets: its queries folder has no .sql file.`)
    const chosen = this.selected(plugin, sets, fallback)
    const text = chosen.queries.get(name) ?? fallback.queries.get(name)
    if (text === undefined) throw new Error(`The plugin "${plugin.id}" has no query "${name}".`)
    return fill(text, tokens)
  }

  /**
   * Writes a copy of the default set as `custom.sql` in the queries folder, to change for another
   * server (or returns the file that's already there). Returns the file's path.
   */
  copyDefault(plugin: PluginRef): string {
    const { fallback } = this.load(plugin)
    if (!fallback) throw new Error(`The plugin "${plugin.id}" has no query sets.`)
    const file = join(this.folder(plugin), 'custom.sql')
    if (!existsSync(file)) {
      const title = `Custom (copy of ${fallback.info.name})`
      const text = /^\s*--\s*set:/m.test(fallback.text)
        ? fallback.text.replace(/^(\s*--\s*set:).*$/m, `$1 ${title}`)
        : `-- set: ${title}\n${fallback.text}`
      writeFileSync(file, text)
    }
    return file
  }

  /** Makes sure the queries folder exists (to open it). */
  ensureFolder(plugin: PluginRef): string {
    const folder = this.folder(plugin)
    mkdirSync(folder, { recursive: true })
    return folder
  }

  private selected(plugin: PluginRef, sets: Map<string, LoadedSet>, fallback: LoadedSet): LoadedSet {
    const wanted = this.settings.section('pluginQueries').selected[plugin.id]
    const version = this.settings.section('gameVersion').selected
    const versionSet = builtInVersion(version)?.querySet ?? this.packSet(version)
    const set = sets.get(typeof wanted === 'string' ? wanted : (versionSet ?? ''))
    // A set that can't be used (or was deleted): the default set is used and Settings says why.
    return set && !set.info.error ? set : fallback
  }

  private load(plugin: PluginRef): PluginSets {
    const folder = this.folder(plugin)
    const sets = new Map<string, LoadedSet>()
    if (!existsSync(folder)) return { sets, fallback: null }
    const files = readdirSync(folder)
      .filter((f) => f.toLowerCase().endsWith('.sql'))
      .sort()
    const read = files.map((file) => {
      const path = join(folder, file)
      const parsed = this.read(path)
      return { id: basename(file, '.sql'), path, ...parsed }
    })
    if (!read.length) return { sets, fallback: null }
    // The default set: the one the manifest names, else the first that can be read.
    const named = read.find((r) => r.id === plugin.defaultSet)
    const base = named ?? read.find((r) => !(r.queries instanceof Error)) ?? read[0]!
    const baseNames = base.queries instanceof Error ? null : base.queries
    for (const r of read) {
      let error: string | null = null
      let queries = new Map<string, string>()
      if (r.queries instanceof Error) error = r.queries.message
      else {
        queries = r.queries
        if (r !== base && baseNames) {
          const unknown = [...queries.keys()].find((n) => !baseNames.has(n))
          if (unknown) error = `"${unknown}" isn't a query of the default set (${base.id}.sql).`
        }
      }
      sets.set(r.id, {
        info: {
          id: r.id,
          name: querySetTitle(r.text) ?? r.id,
          file: r.path,
          statements: queries.size,
          isDefault: r === base,
          error
        },
        queries,
        text: r.text
      })
    }
    return { sets, fallback: sets.get(base.id)! }
  }

  private read(path: string): { text: string; queries: Map<string, string> | Error } {
    const mtime = statSync(path).mtimeMs
    const cached = this.cache.get(path)
    if (cached && cached.mtime === mtime) return cached
    const text = readFileSync(path, 'utf8')
    let queries: Map<string, string> | Error
    try {
      queries = parseQuerySet(text)
    } catch (err) {
      queries = new Error(`${basename(path)}: ${errorText(err)}`)
    }
    const entry = { mtime, text, queries }
    this.cache.set(path, entry)
    return entry
  }
}
