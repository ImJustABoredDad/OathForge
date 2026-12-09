import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher
} from 'node:fs'
import { basename, join } from 'node:path'
import type { PluginQuerySetGroup, QuerySetInfo } from '@shared/queries'
import { APP_QUERY_OWNER, coreOwnerOf } from '@shared/core-plugins'
import type { SettingsStore } from '../settings/store'
import type { VersionPack } from '../plugins/host'
import { BUILT_IN_QUERIES, type QueryName } from './queries/trinitycore-335'
import {
  DEFAULT_SET_ID,
  DEFAULT_SET_NAME,
  defaultQueryFiles,
  formatQuerySet,
  ownerUses,
  QUERY_OWNERS,
  statementsOf
} from './query-files'
import { errorText } from '@shared/text'

export { formatQuerySet }

/**
 * Every SQL statement the app runs, by name. Query sets are files: plain SQL, each statement after a
 * "-- name: <name>" line, in the queries folder next to the exe. The folder has a folder for each core plugin
 * (and "app", for the app's own statements) holding that plugin's statements: queries/creatures/trinitycore-3.3.5.sql.
 * The build ships them and the app writes any that are missing, so they can be read and edited like any other file,
 * and a copy of one is how a set for another server starts. A file only needs the statements that differ: one it leaves
 * out is taken from the text the app ships with (queries/trinitycore-335.ts), which also keeps an app update that adds a
 * statement working with a file written before it. Each core plugin picks its set on the Settings page; one that picked
 * none runs its TrinityCore 3.3.5 file. Saving a file, or picking another, takes effect on the next query.
 */

interface LoadedSet {
  id: string
  queries: Map<string, string>
  error: string | null
}

type Tokens = Record<string, string | number | undefined>

/** The catalog the repositories read from (the one created at startup). */
let installed: QueryCatalog | null = null

/**
 * The statement called `name` in the query set in use, with its `{token}`s filled in. Every
 * repository gets its SQL here. Tokens not given are left in place (the caller fills them later).
 */
export function sql(name: QueryName, tokens?: Tokens, owner?: string): string {
  return installed ? installed.sql(name, tokens, owner) : fill(BUILT_IN_QUERIES[name], tokens)
}

export function fill(text: string, tokens?: Tokens): string {
  if (!tokens) return text
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = tokens[key]
    return value === undefined ? whole : String(value)
  })
}

const sqlFiles = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.toLowerCase().endsWith('.sql'))
        .sort()
    : []

export class QueryCatalog {
  readonly folder: string
  private readonly loaded = new Map<string, LoadedSet>()
  private watcher: FSWatcher | null = null
  /** The game version plugins that are on (set by the version service); the selected one adds its sets to every tool. */
  private packs: () => VersionPack[] = () => []

  constructor(
    private readonly settings: SettingsStore,
    userData: string
  ) {
    this.folder = join(userData, 'queries')
    installed = this
    this.splitOldFiles()
    this.ensureDefaultFiles()
    this.moveGlobalChoice()
  }

  /** Where the game version plugins that are on are read from. */
  setPacks(packs: () => VersionPack[]): void {
    this.packs = packs
    this.loaded.clear()
  }

  /** The selected game version's plugin, if it is on. */
  private selectedPack(): VersionPack | undefined {
    const id = this.settings.section('gameVersion').selected
    return id ? this.packs().find((p) => p.id === id) : undefined
  }

  /** Every folder `owner`'s sets are read from: its own, then the selected game version's. */
  private rootsOf(owner: string): string[] {
    const pack = this.selectedPack()
    return [this.ownerFolder(owner), ...(pack ? [join(pack.queriesDir, owner)] : [])]
  }

  private fileOf(owner: string, id: string): string | null {
    return this.rootsOf(owner).map((dir) => join(dir, `${id}.sql`)).find((f) => existsSync(f)) ?? null
  }

  /** The set ids `owner` can pick from, with the file of each. */
  private setsOf(owner: string): { id: string; file: string }[] {
    const seen = new Map<string, string>()
    for (const dir of this.rootsOf(owner))
      for (const f of sqlFiles(dir)) if (!seen.has(basename(f, '.sql'))) seen.set(basename(f, '.sql'), join(dir, f))
    return [...seen].map(([id, file]) => ({ id, file }))
  }

  /** The set `owner` runs when it picked none: the selected game version's, when it has one for it, else TrinityCore 3.3.5. */
  private defaultSetOf(owner: string): string {
    const pack = this.selectedPack()
    return pack?.querySet && this.fileOf(owner, pack.querySet) ? pack.querySet : DEFAULT_SET_ID
  }

  /** The folder of one core plugin (or the app). */
  private ownerFolder(owner: string): string {
    return join(this.folder, owner)
  }

  /** Writes the shipped files that aren't there (first run, a folder copied without them, a deleted file). */
  private ensureDefaultFiles(): void {
    try {
      for (const [path, text] of Object.entries(defaultQueryFiles())) {
        const file = join(this.folder, path)
        if (existsSync(file)) continue
        mkdirSync(join(file, '..'), { recursive: true })
        writeFileSync(file, text)
      }
    } catch (err) {
      // A folder that can't be written to: the shipped text still runs.
      console.error('Query sets folder:', errorText(err))
    }
  }

  /**
   * Older versions kept every set as one file in the queries folder. Each is cut into the folders of the plugins
   * whose statements it holds (queries/<plugin>/<name>.sql) and the old file is kept as <name>.sql.old.
   */
  private splitOldFiles(): void {
    try {
      for (const file of sqlFiles(this.folder)) {
        const path = join(this.folder, file)
        if (!statSync(path).isFile()) continue
        const id = basename(file, '.sql')
        const statements = parseQuerySet(readFileSync(path, 'utf8'))
        const title = querySetTitle(readFileSync(path, 'utf8')) ?? id
        for (const owner of QUERY_OWNERS) {
          const mine = Object.fromEntries([...statements].filter(([name]) => ownerUses(owner, name)))
          const target = join(this.ownerFolder(owner), file)
          if (!Object.keys(mine).length || existsSync(target)) continue
          mkdirSync(this.ownerFolder(owner), { recursive: true })
          writeFileSync(target, formatQuerySet(title, mine))
        }
        renameSync(path, `${path}.old`)
      }
    } catch (err) {
      console.error('Query sets folder:', errorText(err))
    }
  }

  /** Older versions picked one set for everything (mysql.querySet): it becomes each plugin's own choice, once. */
  private moveGlobalChoice(): void {
    const legacy = this.settings.section('mysql').querySet
    if (!legacy || legacy === DEFAULT_SET_ID) return
    const selected = { ...this.settings.section('pluginQueries').selected }
    for (const id of QUERY_OWNERS) selected[id] ??= legacy
    void this.settings
      .update('pluginQueries', { selected })
      .then(() => this.settings.update('mysql', { ...this.settings.section('mysql'), querySet: DEFAULT_SET_ID }))
      .catch((err: unknown) => console.error('Query set choice:', errorText(err)))
  }

  /** The statement called `name` in the set in use; `{token}`s are replaced from `tokens`. */
  sql(name: QueryName, tokens?: Tokens, owner?: string): string {
    const who = owner ?? coreOwnerOf(name) ?? APP_QUERY_OWNER
    return fill(this.load(who, this.setIdOf(who)).queries.get(name) ?? BUILT_IN_QUERIES[name], tokens)
  }

  /** The set `owner` runs: its choice, else the TrinityCore 3.3.5 file. */
  private setIdOf(owner: string): string {
    return this.settings.section('pluginQueries').selected[owner] || this.defaultSetOf(owner)
  }

  /** The app's own sets (the files of queries/app). */
  list(): QuerySetInfo[] {
    this.ensureDefaultFiles()
    const dir = this.ownerFolder(APP_QUERY_OWNER)
    return sqlFiles(dir).map((f) => {
      const id = basename(f, '.sql')
      const loaded = this.load(APP_QUERY_OWNER, id)
      return {
        id,
        name: id,
        file: join(dir, f),
        overrides: loaded.queries.size,
        active: id === this.setIdOf(APP_QUERY_OWNER),
        error: loaded.error
      }
    })
  }

  /** Forgets the loaded sets: the next query reads the files again. */
  reload(): void {
    this.loaded.clear()
  }

  dispose(): void {
    this.watcher?.close()
    this.watcher = null
  }

  /** One set, read from its file (kept until the folder changes). A broken or missing file gives the shipped statements and says why. */
  private load(owner: string, id: string): LoadedSet {
    const key = `${owner}/${id}`
    const cached = this.loaded.get(key)
    if (cached) return cached
    this.watch()
    let set: LoadedSet
    try {
      if (id === DEFAULT_SET_ID) this.ensureDefaultFiles()
      const file = this.fileOf(owner, id) ?? join(this.ownerFolder(owner), `${id}.sql`)
      const queries = parseQuerySet(readFileSync(file, 'utf8'))
      for (const name of queries.keys()) {
        if (!Object.hasOwn(BUILT_IN_QUERIES, name)) throw new Error(`${id}.sql: "${name}" isn't a query the app runs.`)
      }
      set = { id, queries, error: null }
    } catch (err) {
      const error = errorText(err)
      console.error(`Query set ${key}:`, error)
      set = { id, queries: new Map(), error }
    }
    this.loaded.set(key, set)
    return set
  }

  /**
   * The query sets of the core plugins and of the app itself, for the Settings page: each picks a file of its own
   * folder; one that picked none runs the TrinityCore 3.3.5 file.
   */
  coreGroups(): PluginQuerySetGroup[] {
    this.ensureDefaultFiles()
    return QUERY_OWNERS.map((owner) => {
      const own = this.settings.section('pluginQueries').selected[owner]
      const fallback = this.defaultSetOf(owner)
      const sets = this.setsOf(owner).map(({ id: setId, file }) => {
        const loaded = this.load(owner, setId)
        return {
          id: setId,
          name: setId === DEFAULT_SET_ID ? DEFAULT_SET_NAME : setId,
          file,
          statements: loaded.queries.size,
          isDefault: setId === fallback,
          error: loaded.error
        }
      })
      return { pluginId: owner, pluginName: owner, selected: own && sets.some((s) => s.id === own) ? own : fallback, sets }
    })
  }

  /** A set file with only the statements of one core plugin (to change for another server); returns its path. */
  copyForCore(owner: string): string {
    if (!QUERY_OWNERS.includes(owner)) throw new Error(`"${owner}" isn't a core plugin.`)
    mkdirSync(this.ownerFolder(owner), { recursive: true })
    const file = join(this.ownerFolder(owner), 'custom.sql')
    if (!existsSync(file)) writeFileSync(file, formatQuerySet(`${owner} (copy)`, statementsOf(owner)))
    return file
  }

  /** Reloads the sets when a file in the folder changes (hot swap). */
  private watch(): void {
    if (this.watcher || !existsSync(this.folder)) return
    try {
      this.watcher = watch(this.folder, { recursive: true }, () => this.loaded.clear())
    } catch {
      this.watcher = null
    }
  }
}

/** Reads "-- name: <name>" blocks. Comment lines are kept (MySQL ignores them); a final ";" is dropped. */
export function parseQuerySet(text: string): Map<string, string> {
  const queries = new Map<string, string>()
  let name: string | null = null
  let lines: string[] = []
  const flush = (): void => {
    if (name === null) return
    const sql = lines.join('\n').trim().replace(/;\s*$/, '').trim()
    if (!sql) throw new Error(`The query "${name}" is empty.`)
    if (queries.has(name)) throw new Error(`The query "${name}" is there twice.`)
    queries.set(name, sql)
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*--\s*name:\s*([\w.-]+)\s*$/.exec(line)
    if (match) {
      flush()
      name = match[1]!
      lines = []
    } else if (name !== null) {
      lines.push(line)
    }
  }
  flush()
  return queries
}

/** The `-- set: <title>` line of a query set file, if it has one. */
export function querySetTitle(text: string): string | null {
  return /^\s*--\s*set:\s*(.+?)\s*$/m.exec(text)?.[1] ?? null
}

