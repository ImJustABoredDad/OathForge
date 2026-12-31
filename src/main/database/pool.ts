import mysql from 'mysql2/promise'
import type { MySqlSettings } from '@shared/settings'
import type { SettingsStore } from '../settings/store'
import { recorder } from './recorder'
import { sql } from './queries'
import { schemaFromRows, setSchema } from './schema-cache'

/**
 * A MySQL connection pool, rebuilt automatically when the MySQL settings change, so a
 * save on the Settings page takes effect right away.
 */
let poolCount = 0

export class DatabasePool {
  private current: { key: string; pool: mysql.Pool } | null = null
  /** The settings the pool was last checked against: the same object means nothing changed. */
  private checked: Readonly<MySqlSettings> | null = null

  /**
   * `database`: the default database of the connections, or undefined for none. `recordAs`: the
   * name its writes are recorded under while the Record button is on (none: not recorded).
   */
  constructor(
    private readonly settings: SettingsStore,
    private readonly database: (cfg: MySqlSettings) => string | undefined,
    private readonly recordAs?: string,
    /** The name this pool's table columns are kept under (schema-cache.ts). */
    private readonly schemaName: string = recordAs ?? `pool-${++poolCount}`
  ) {}

  pool(): mysql.Pool {
    const cfg = this.settings.section('mysql')
    if (cfg === this.checked && this.current) return this.current.pool
    this.checked = cfg
    // Only what the connections use: picking another query set keeps the pool.
    const key = JSON.stringify([cfg.host, cfg.port, cfg.user, cfg.password, this.database(cfg)])
    if (this.current?.key !== key) {
      void this.current?.pool.end().catch(() => {})
      this.current = {
        key,
        pool: mysql.createPool({
          host: cfg.host,
          port: cfg.port,
          user: cfg.user,
          password: cfg.password,
          database: this.database(cfg),
          connectionLimit: 4,
          connectTimeout: 5000
        })
      }
      // Every pool is hooked, for "Save to SQL files"; only named ones are kept by the Record button.
      recorder.hook(this.current.pool, this.recordAs ?? this.database(cfg) ?? cfg.dbcDatabase, !!this.recordAs)
      this.readSchema(this.current.pool)
    }
    return this.current.pool
  }

  /** Closes the connections (a repository that opened its own pool lets go of it when its tool is turned off). */
  close(): void {
    void this.current?.pool.end().catch(() => {})
    this.current = null
    this.checked = null
    setSchema(this.schemaName, null)
  }

  /** Reads which columns the tables have (one read-only query); until it is done the definitions are used as they are. */
  private readSchema(pool: mysql.Pool): void {
    setSchema(this.schemaName, null)
    if (!this.database(this.settings.section('mysql'))) return
    void pool
      .query(sql('schema.columns'))
      .then(([rows]) => {
        if (this.current?.pool === pool) setSchema(this.schemaName, schemaFromRows(rows as never))
      })
      .catch((err) => {
        // Closed, or replaced by one with other settings, while it was reading: nobody needs the answer.
        if (this.current?.pool === pool) console.warn('Could not read which columns the tables have:', err)
      })
  }

  /** Runs `work` in a transaction; rolls back if it throws. */
  async transaction<T>(work: (conn: mysql.PoolConnection) => Promise<T>): Promise<T> {
    const conn = await this.pool().getConnection()
    try {
      await conn.beginTransaction()
      const result = await work(conn)
      await conn.commit()
      return result
    } catch (err) {
      await conn.rollback().catch(() => {})
      throw err
    } finally {
      conn.release()
    }
  }
}

/** The world database (settings: mysql.worldDatabase). */
export class WorldDatabase extends DatabasePool {
  constructor(settings: SettingsStore) {
    super(settings, (cfg) => cfg.worldDatabase, 'world')
  }
}
