import { AsyncLocalStorage } from 'node:async_hooks'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import mysql from 'mysql2/promise'
import type { RecordingState, RecordingResult } from '@shared/recording'
import { sql } from './queries'

/**
 * Records the SQL Oath Forge writes (the Record button): every statement that changes a database
 * (INSERT, UPDATE, DELETE, REPLACE…), with its values filled in, in the order it ran. Reads aren't
 * kept. Statements of a transaction are kept once it commits, and dropped when it rolls back.
 * Stopping writes them to <folder>/session_<date>_<time>/<database>.sql.
 *
 * "Save to SQL files" (sqlFolder) works here too: writes run in a transaction that is rolled back
 * instead of committed, so reads in it, ids and checks behave as usual, and the statements are
 * appended to <folder>/<date>_<database>.sql. Table structure changes can't be rolled back: they
 * are only written to the file. directly() runs the app's own housekeeping against the database.
 *
 * Pools are hooked with hook(): their query/execute, and the connections they hand out.
 */

/** Statements MySQL commits at once: a rollback can't take them back. */
const STRUCTURE = /^\s*(?:\/\*[\s\S]*?\*\/\s*)*(CREATE|ALTER|DROP|TRUNCATE|RENAME)\b/i

/** Statements that change something. */
const WRITE = /^\s*(?:\/\*[\s\S]*?\*\/\s*)*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|TRUNCATE|RENAME)\b/i

interface Statement {
  /** The pool's label: the file it goes to (world → world.sql). */
  database: string
  text: string
  /** Settles once the id the database picked is filled in (see withInsertId). */
  ready?: Promise<void>
}

type QueryArgs = [unknown, unknown?]
type Runner = (...args: QueryArgs) => Promise<[unknown, unknown]>

class Recorder {
  private startedAt: Date | null = null
  private statements: Statement[] = []
  /** Lookups still filling in an auto-increment id (see withInsertId); awaited before writing. */
  private pending: Promise<void>[] = []
  /** Statements of open transactions, per connection. */
  private transactions = new WeakMap<object, Statement[]>()
  /** table → its AUTO_INCREMENT column ('' = none), per pool label. */
  private autoColumns = new Map<string, Promise<string>>()
  private listeners = new Set<(state: RecordingState) => void>()
  /** Where "Save to SQL files" writes, or null when saves go to the database. Set at start-up. */
  sqlFolder: () => string | null = () => null
  private readonly direct = new AsyncLocalStorage<true>()

  /** Runs `work` against the database itself, whatever "Save to SQL files" says (DBC import and the like). */
  directly<T>(work: () => Promise<T>): Promise<T> {
    return this.direct.run(true, work)
  }

  private exportFolder(): string | null {
    return this.direct.getStore() ? null : this.sqlFolder()
  }

  /** Appends one saved change to the day's file for its database. */
  private async writeSql(folder: string, statements: Statement[]): Promise<void> {
    await Promise.all(statements.map((s) => s.ready))
    const now = new Date()
    mkdirSync(folder, { recursive: true })
    const byDatabase = new Map<string, string[]>()
    for (const s of statements) {
      let list = byDatabase.get(s.database)
      if (!list) byDatabase.set(s.database, (list = []))
      list.push(s.text.trim().replace(/;?\s*$/, ';'))
    }
    for (const [database, list] of byDatabase) {
      const change = [`-- ${now.toLocaleString()}`, 'START TRANSACTION;', ...list, 'COMMIT;', '', '']
      appendFileSync(join(folder, `${stamp(now).slice(0, 10)}_${database}.sql`), change.join('\n'))
    }
  }

  get state(): RecordingState {
    return {
      recording: this.startedAt !== null,
      startedAt: this.startedAt?.getTime() ?? null,
      statements: this.statements.length
    }
  }

  onChange(listener: (state: RecordingState) => void): void {
    this.listeners.add(listener)
  }

  private changed(): void {
    const state = this.state
    for (const l of this.listeners) l(state)
  }

  start(): RecordingState {
    if (!this.startedAt) {
      this.startedAt = new Date()
      this.statements = []
      this.pending = []
      this.changed()
    }
    return this.state
  }

  /** Stops, and writes what was recorded into a new session folder in `folder` (none when nothing was). */
  async stop(folder: string): Promise<RecordingResult> {
    const startedAt = this.startedAt
    if (!startedAt) return { folder: null, statements: 0, files: [] }
    await Promise.all(this.pending)
    const statements = this.statements
    this.startedAt = null
    this.statements = []
    this.pending = []
    this.changed()
    if (!statements.length) return { folder: null, statements: 0, files: [] }

    const dir = join(folder, `session_${stamp(startedAt)}`)
    mkdirSync(dir, { recursive: true })
    const files: string[] = []
    const byDatabase = new Map<string, string[]>()
    for (const s of statements) {
      let list = byDatabase.get(s.database)
      if (!list) byDatabase.set(s.database, (list = []))
      list.push(s.text.trim().replace(/;?\s*$/, ';'))
    }
    for (const [database, list] of byDatabase) {
      const file = `${database}.sql`
      const header = [
        `-- Oath Forge session: ${list.length} statement${list.length === 1 ? '' : 's'} on the ${database} database`,
        `-- Recorded ${startedAt.toLocaleString()} to ${new Date().toLocaleString()}, in the order they ran.`,
        ''
      ]
      writeFileSync(join(dir, file), header.concat(list, '').join('\n'))
      files.push(file)
    }
    return { folder: dir, statements: statements.length, files }
  }

  /**
   * Hooks a pool: its own query/execute, and those of the connections it hands out. `database` names
   * the file its writes go to; `record` is whether the Record button keeps them.
   */
  hook(pool: mysql.Pool, database: string, record = true): void {
    /** Connections in a transaction that will be rolled back, with the file folder it goes to. */
    const dry = new WeakMap<object, string>()
    const textOf = (query: unknown): string =>
      (typeof query === 'string' ? query : (query as { sql?: string })?.sql) ?? ''
    const statementOf = (conn: object | null, query: unknown, values: unknown, result: unknown): Statement => {
      const text = textOf(query)
      const vals = values ?? (query as { values?: unknown })?.values
      const statement: Statement = { database, text: vals === undefined ? text : mysql.format(text, vals as never) }
      // Saving to files waits for the id while it holds the connection, so it is asked on that one:
      // asking the pool could wait for ever when every connection is doing the same.
      this.withInsertId(conn && dry.has(conn) ? (conn as mysql.PoolConnection) : pool, database, statement, result)
      return statement
    }
    const keep = (conn: object | null, statement: Statement): void => {
      const open = conn && this.transactions.get(conn)
      if (open) open.push(statement)
      else if (record && this.startedAt) this.add(statement)
    }
    const note = (conn: object | null, query: unknown, values: unknown, result: unknown): void => {
      const exporting = !!conn && dry.has(conn)
      if (!exporting && !(record && this.startedAt)) return
      if (!WRITE.test(textOf(query))) return
      keep(conn, statementOf(conn, query, values, result))
    }
    /** A structure change while saving to files: written down, not run. */
    const onlyWrite = async (folder: string, conn: object | null, args: QueryArgs): Promise<[unknown, unknown]> => {
      const statement = statementOf(conn, args[0], args[1], null)
      if (conn && dry.has(conn)) keep(conn, statement)
      else await this.writeSql(folder, [statement])
      return [{ affectedRows: 0, insertId: 0 }, []]
    }
    const wrap = (target: { query: Runner; execute: Runner }, conn: object | null): void => {
      for (const method of ['query', 'execute'] as const) {
        const run = target[method].bind(target)
        target[method] = async (...args: QueryArgs) => {
          const text = textOf(args[0])
          const folder = WRITE.test(text) ? this.exportFolder() : null
          if (folder && STRUCTURE.test(text)) return onlyWrite(folder, conn, args)
          // A write on its own: given a transaction, so it can be rolled back like the rest.
          if (folder && !(conn && this.transactions.has(conn))) {
            const own = await pool.getConnection()
            try {
              await own.beginTransaction()
              const out = await (own[method] as unknown as Runner)(...args)
              await own.commit()
              return out
            } catch (err) {
              await own.rollback().catch(() => {})
              throw err
            } finally {
              own.release()
            }
          }
          const out = await run(...args)
          note(conn, args[0], args[1], out[0])
          return out
        }
      }
    }
    wrap(pool as unknown as { query: Runner; execute: Runner }, null)

    const getConnection = pool.getConnection.bind(pool)
    pool.getConnection = async () => {
      const conn = await getConnection()
      if (!(conn as { recorderHooked?: boolean }).recorderHooked) {
        ;(conn as { recorderHooked?: boolean }).recorderHooked = true
        wrap(conn as unknown as { query: Runner; execute: Runner }, conn)
        const begin = conn.beginTransaction.bind(conn)
        const commit = conn.commit.bind(conn)
        const rollback = conn.rollback.bind(conn)
        conn.beginTransaction = async () => {
          await begin()
          this.transactions.set(conn, [])
          const folder = this.exportFolder()
          if (folder) dry.set(conn, folder)
          else dry.delete(conn)
        }
        conn.commit = async () => {
          const folder = dry.get(conn)
          const done = this.transactions.get(conn)
          if (folder) {
            // The file first: if it can't be written, the save fails.
            if (done?.length) await this.writeSql(folder, done)
            await rollback()
          } else await commit()
          dry.delete(conn)
          this.transactions.delete(conn)
          if (record && this.startedAt) for (const s of done ?? []) this.add(s)
        }
        conn.rollback = async () => {
          dry.delete(conn)
          this.transactions.delete(conn)
          await rollback()
        }
      }
      return conn
    }
  }

  private add(statement: Statement): void {
    this.statements.push(statement)
    this.changed()
  }

  /**
   * `INSERT INTO t SET …` that let the database pick the id (AUTO_INCREMENT): the recorded
   * statement gets that id, so statements after it that use the id still match on another server.
   */
  private withInsertId(
    pool: mysql.Pool | mysql.PoolConnection,
    database: string,
    statement: Statement,
    result: unknown
  ): void {
    const id = (result as { insertId?: number } | null)?.insertId
    const m = /^\s*INSERT\s+INTO\s+`?(\w+)`?\s+SET\s+/i.exec(statement.text)
    if (!id || !m) return
    const table = m[1]!
    const key = `${database}.${table}`
    let column = this.autoColumns.get(key)
    if (!column) {
      column = pool
        .query<mysql.RowDataPacket[]>(sql('recorder.auto_increment_column'), [table])
        .then(([rows]) => String(rows[0]?.COLUMN_NAME ?? ''))
        .catch((err) => {
          console.warn(`Could not find the key column of ${key} for the recorded SQL:`, err)
          return ''
        })
      this.autoColumns.set(key, column)
    }
    statement.ready = column.then((name) => {
      if (!name || new RegExp(`(SET|,)\\s*\`${name}\`\\s*=`, 'i').test(statement.text)) return
      statement.text =
        statement.text.slice(0, m[0].length) + `\`${name}\` = ${id}, ` + statement.text.slice(m[0].length)
    })
    this.pending.push(statement.ready)
  }
}

/** 2026-12-01_14-30-05 */
function stamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

export const recorder = new Recorder()
