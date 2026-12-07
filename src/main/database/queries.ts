import { existsSync, mkdirSync, readdirSync, readFileSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { basename, join } from 'node:path'
import type { QuerySetInfo } from '@shared/queries'
import type { SettingsStore } from '../settings/store'
import { BUILT_IN_QUERIES, BUILT_IN_SET, type QueryName } from './queries/trinitycore-335'
import { errorText } from '@shared/text'

/**
 * Every SQL statement the app runs, by name. The built-in set (queries/trinitycore-335.ts) is
 * written for TrinityCore 3.3.5's world database. Another server's schema is supported by a
 * query set file in %APPDATA%\Oath Forge\queries: plain SQL, each statement after a
 * "-- name: <name>" line. A file only needs the statements that differ; the rest come from the
 * built-in set. The set in use is picked in Settings (mysql.querySet) and swapped while the
 * app runs: saving the file, or picking another, takes effect on the next query.
 */

type Tokens = Record<string, string | number | undefined>

/** The catalog the repositories read from (the one created at startup). */
let installed: QueryCatalog | null = null

/**
 * The statement called `name` in the query set in use, with its `{token}`s filled in. Every
 * repository gets its SQL here. Tokens not given are left in place (the caller fills them later).
 */
export function sql(name: QueryName, tokens?: Tokens): string {
  return installed ? installed.sql(name, tokens) : fill(BUILT_IN_QUERIES[name], tokens)
}

export function fill(text: string, tokens?: Tokens): string {
  if (!tokens) return text
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = tokens[key]
    return value === undefined ? whole : String(value)
  })
}

export class QueryCatalog {
  readonly folder: string
  private active: { id: string; queries: Map<string, string>; error: string | null } | null = null
  private watcher: FSWatcher | null = null

  constructor(
    private readonly settings: SettingsStore,
    userData: string
  ) {
    this.folder = join(userData, 'queries')
    installed = this
  }

  /** The statement called `name` in the set in use; `{token}`s are replaced from `tokens`. */
  sql(name: QueryName, tokens?: Tokens): string {
    return fill(this.current().queries.get(name) ?? BUILT_IN_QUERIES[name], tokens)
  }

  /** The built-in set and every file in the folder. */
  list(): QuerySetInfo[] {
    const current = this.current()
    const sets: QuerySetInfo[] = [
      {
        id: BUILT_IN_SET.id,
        name: BUILT_IN_SET.name,
        file: null,
        overrides: 0,
        active: current.id === BUILT_IN_SET.id,
        error: null
      }
    ]
    if (!existsSync(this.folder)) return sets
    for (const file of readdirSync(this.folder)
      .filter((f) => f.toLowerCase().endsWith('.sql'))
      .sort()) {
      const id = basename(file, '.sql')
      let overrides = 0
      let error: string | null = null
      try {
        overrides = parseQuerySet(readFileSync(join(this.folder, file), 'utf8')).size
      } catch (err) {
        error = errorText(err)
      }
      sets.push({
        id,
        name: id,
        file: join(this.folder, file),
        overrides,
        active: current.id === id,
        error: current.id === id ? (current.error ?? error) : error
      })
    }
    return sets
  }

  /**
   * Writes the built-in set into the folder as `<id>.sql` (to start a set for another server
   * from), or returns the existing file's path. Returns the file's path.
   */
  exportBuiltIn(id: string): string {
    const name = id.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom'
    mkdirSync(this.folder, { recursive: true })
    const file = join(this.folder, `${name}.sql`)
    if (!existsSync(file)) writeFileSync(file, formatQuerySet(`${BUILT_IN_SET.name} (copy)`, BUILT_IN_QUERIES))
    return file
  }

  /** Forgets the loaded set: the next query reads the file again. */
  reload(): void {
    this.active = null
  }

  dispose(): void {
    this.watcher?.close()
    this.watcher = null
  }

  private current(): { id: string; queries: Map<string, string>; error: string | null } {
    const id = this.settings.section('mysql').querySet || BUILT_IN_SET.id
    if (this.active?.id === id) return this.active
    this.watch()
    if (id === BUILT_IN_SET.id) return (this.active = { id, queries: new Map(), error: null })
    const file = join(this.folder, `${id}.sql`)
    try {
      const queries = parseQuerySet(readFileSync(file, 'utf8'))
      for (const name of queries.keys()) {
        if (!Object.hasOwn(BUILT_IN_QUERIES, name)) throw new Error(`${id}.sql: "${name}" isn't a query the app runs.`)
      }
      this.active = { id, queries, error: null }
    } catch (err) {
      // A broken or missing file: the built-in statements are used and the Settings page says why.
      const error = errorText(err)
      console.error(`Query set ${id}:`, error)
      this.active = { id, queries: new Map(), error }
    }
    return this.active
  }

  /** Reloads the set when a file in the folder changes (hot swap). */
  private watch(): void {
    if (this.watcher || !existsSync(this.folder)) return
    try {
      this.watcher = watch(this.folder, () => (this.active = null))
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

/** A query set as a file: a header, then each statement after its name line. */
export function formatQuerySet(title: string, queries: Record<string, string>): string {
  const header = [
    `-- Oath Forge query set: ${title}`,
    '--',
    "-- Every statement the app runs, by name. Change the SQL for your server's schema; keep the",
    '-- names and the parameters: each ? is filled in order, "SET ?" with the row\'s columns, and',
    '-- {tokens} by the app (column lists and such). Statements left out of this file are taken',
    '-- from the built-in set, so it may hold only the ones that differ. Saved changes are used',
    '-- right away. Pick the set in Settings → MySQL.',
    ''
  ]
  const body = Object.entries(queries).map(([name, sql]) => `-- name: ${name}\n${sql};\n`)
  return header.join('\n') + '\n' + body.join('\n')
}
