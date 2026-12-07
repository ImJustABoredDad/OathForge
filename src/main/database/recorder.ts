import { mkdirSync, writeFileSync } from 'node:fs'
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
 * Pools are hooked with hook(): their query/execute, and the connections they hand out.
 */

/** Statements that change something. */
const WRITE = /^\s*(?:\/\*[\s\S]*?\*\/\s*)*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|TRUNCATE|RENAME)\b/i

interface Statement {
  /** The pool's label: the file it goes to (world → world.sql). */
  database: string
  text: string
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

  /** Hooks a pool: its own query/execute, and those of the connections it hands out. */
  hook(pool: mysql.Pool, database: string): void {
    const record = (conn: object | null, query: unknown, values: unknown, result: unknown): void => {
      if (!this.startedAt) return
      const text = typeof query === 'string' ? query : (query as { sql?: string })?.sql
      if (!text || !WRITE.test(text)) return
      const vals = values ?? (query as { values?: unknown })?.values
      const statement: Statement = { database, text: vals === undefined ? text : mysql.format(text, vals as never) }
      this.withInsertId(pool, database, statement, result)
      const open = conn && this.transactions.get(conn)
      if (open) open.push(statement)
      else this.add(statement)
    }
    const wrap = (target: { query: Runner; execute: Runner }, conn: object | null): void => {
      for (const method of ['query', 'execute'] as const) {
        const run = target[method].bind(target)
        target[method] = async (...args: QueryArgs) => {
          const out = await run(...args)
          record(conn, args[0], args[1], out[0])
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
        }
        conn.commit = async () => {
          await commit()
          const done = this.transactions.get(conn)
          this.transactions.delete(conn)
          if (this.startedAt) for (const s of done ?? []) this.add(s)
        }
        conn.rollback = async () => {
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
  private withInsertId(pool: mysql.Pool, database: string, statement: Statement, result: unknown): void {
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
        .catch(() => '')
      this.autoColumns.set(key, column)
    }
    this.pending.push(
      column.then((name) => {
        if (!name || new RegExp(`(SET|,)\\s*\`${name}\`\\s*=`, 'i').test(statement.text)) return
        statement.text =
          statement.text.slice(0, m[0].length) + `\`${name}\` = ${id}, ` + statement.text.slice(m[0].length)
      })
    )
  }
}

/** 2026-12-01_14-30-05 */
function stamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

export const recorder = new Recorder()
