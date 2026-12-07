import mysql from 'mysql2/promise'
import type { ConnectionTestResult, DatabaseCheck } from '@shared/database'
import type { MySqlSettings } from '@shared/settings'
import { sql } from './queries'
import { errorText } from '@shared/text'

/** Connects with the given settings and checks that the auth, world and characters databases exist. */
export async function testConnection(config: MySqlSettings): Promise<ConnectionTestResult> {
  let conn: mysql.Connection | undefined
  try {
    conn = await mysql.createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      connectTimeout: 5000
    })
    const [versionRows] = await conn.query<mysql.RowDataPacket[]>(sql('connection.version'))
    const [databaseRows] = await conn.query<mysql.RowDataPacket[]>(sql('connection.databases'))
    const existing = new Set(databaseRows.map((row) => String(Object.values(row)[0])))

    const databases: DatabaseCheck[] = [
      { role: 'auth', name: config.authDatabase, found: existing.has(config.authDatabase) },
      { role: 'world', name: config.worldDatabase, found: existing.has(config.worldDatabase) },
      { role: 'characters', name: config.charactersDatabase, found: existing.has(config.charactersDatabase) }
    ]
    return { ok: true, serverVersion: String(versionRows[0]?.v ?? 'unknown'), databases }
  } catch (err) {
    return { ok: false, error: errorText(err) }
  } finally {
    await conn?.end().catch(() => {})
  }
}
