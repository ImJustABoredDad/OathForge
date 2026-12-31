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
import type { QuerySetInfo } from '@shared/queries'
import { APP_QUERY_OWNER, CORE_PLUGIN_META, coreOwnerOf } from '@shared/core-plugins'
import type { SettingsStore } from '../settings/store'
import type { VersionPack } from '../plugins/host'
import {
  DEFAULT_SET_ID,
  defaultQueryFiles,
  formatQuerySet,
  isStatement,
  ownerUses,
  QUERY_OWNERS,
  SHIPPED_SETS,
  type StatementName
} from './query-files'
import { builtInVersion } from '@shared/versions'
import { errorText } from '@shared/text'

export { formatQuerySet }

/**
 * Every SQL statement the app runs, by name. Query sets are files: plain SQL, each statement after a
 * "-- name: <name>" line, in the queries folder next to the exe. The folder has a folder for each core plugin
 * (and "app", for the app's own statements) holding that plugin's statements: queries/creatures/trinitycore-3.3.5.sql.
 * The build ships them and the app writes any that are missing, so they can be read and edited like any other file,
 * and a copy of one is how a set for another server starts. A file only needs the statements that differ: one it leaves
 * out is taken from the text the app ships with (queries/trinitycore-335.ts, queries/azerothcore.ts), which also keeps an app update that adds a
 * statement working with a file written before it. The game version picked on the Settings page decides which set the app
 * and every core plugin run: TrinityCore 3.3.5's, AzerothCore's, or a game version plugin's own files (TrinityCore 3.3.5's
 * where it has none). Saving a file, or picking
 * another version, takes effect on the next query.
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
export function sql(name: StatementName, tokens?: Tokens, owner?: string): string {
  return installed ? installed.sql(name, tokens, owner) : fill(shipped(DEFAULT_SET_ID, name), tokens)
}

/**
 * Whether the set in use has the statement. Some belong to one server only (AzerothCore's creature models,
 * its smooth waypoints): the code that runs them asks first, and does what every other server needs without them.
 */
export function hasQuery(name: StatementName): boolean {
  return installed ? installed.has(name) : Object.hasOwn(SHIPPED_SETS[DEFAULT_SET_ID]!.queries, name)
}

/** The statement as the app ships it in `set`, or in TrinityCore 3.3.5's when `set` is a server the app doesn't know. */
function shipped(set: string, name: StatementName): string {
  const text = (SHIPPED_SETS[set] ?? SHIPPED_SETS[DEFAULT_SET_ID]!).queries[name]
  if (text === undefined) throw new Error(`The query set "${set}" has no query "${name}".`)
  return text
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
    return (
      this.rootsOf(owner)
        .map((dir) => join(dir, `${id}.sql`))
        .find((f) => existsSync(f)) ?? null
    )
  }

  /** The set `owner` runs: the selected game version's, when it has one for it, else TrinityCore 3.3.5's. */
  private setIdOf(owner: string): string {
    const builtIn = builtInVersion(this.settings.section('gameVersion').selected)
    if (builtIn) return builtIn.querySet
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

  /** The statement called `name` in the set in use; `{token}`s are replaced from `tokens`. */
  sql(name: StatementName, tokens?: Tokens, owner?: string): string {
    const who = owner ?? coreOwnerOf(name) ?? APP_QUERY_OWNER
    const set = this.setIdOf(who)
    return fill(this.load(who, set).queries.get(name) ?? shipped(set, name), tokens)
  }

  /** Whether the set in use has the statement (see hasQuery). */
  has(name: StatementName): boolean {
    const who = coreOwnerOf(name) ?? APP_QUERY_OWNER
    const set = this.setIdOf(who)
    return (
      this.load(who, set).queries.has(name) ||
      Object.hasOwn((SHIPPED_SETS[set] ?? SHIPPED_SETS[DEFAULT_SET_ID]!).queries, name)
    )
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
      if (Object.hasOwn(SHIPPED_SETS, id)) this.ensureDefaultFiles()
      const file = this.fileOf(owner, id) ?? join(this.ownerFolder(owner), `${id}.sql`)
      const queries = parseQuerySet(readFileSync(file, 'utf8'))
      for (const name of queries.keys()) {
        if (!isStatement(name)) throw new Error(`${id}.sql: "${name}" isn't a query the app runs.`)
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

  /** What is wrong with the files the app and its core plugins run now, for the Settings page; null when all is well. */
  coreProblem(): string | null {
    this.ensureDefaultFiles()
    const problems = QUERY_OWNERS.flatMap((owner) => {
      const { error } = this.load(owner, this.setIdOf(owner))
      return error ? [`${CORE_PLUGIN_META[owner]?.name ?? 'Oath Forge'}: ${error}`] : []
    })
    return problems.join(' ') || null
  }

  /** Reloads the sets when a file in the folder changes (hot swap). */
  private watch(): void {
    if (this.watcher || !existsSync(this.folder)) return
    try {
      this.watcher = watch(this.folder, { recursive: true }, () => this.loaded.clear())
      this.watcher.on('error', (err) => console.warn('Query sets folder:', err))
    } catch (err) {
      console.warn('Could not watch the query sets folder:', err)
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
