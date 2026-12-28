import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise'

/**
 * The checks every repository runs: entries, names, Duplicate sources, the row lock on Save
 * and the "entry already used" check on New/Duplicate. Error messages are the ones the UI shows.
 */

/** A pool or a transaction's connection: reads take either. */
export type Queryable = Pool | PoolConnection

/** The highest entry the world tables take (int unsigned). */
export const MAX_ENTRY = 4294967295

/** Checks an entry typed by the user or sent with a record, and returns it as a number. */
export function checkEntry(entry: unknown, label = 'Entry', max = MAX_ENTRY, min = 1): number {
  if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < min || entry > max)
    throw new Error(`${label} must be a whole number above ${min - 1}.`)
  return entry
}

/** The name given to New or Duplicate, trimmed. Throws when it's empty. */
export function checkName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Name is required.')
  return trimmed
}

/** One number from the first row (`COUNT(*) AS n`, `… AS next`). */
export async function readNumber(
  conn: Queryable,
  query: string,
  params: unknown[] = [],
  column = 'n'
): Promise<number> {
  const [rows] = await conn.query<RowDataPacket[]>(query, params)
  return Number(rows[0]?.[column] ?? 0)
}

/** The record Duplicate copies. Throws when it's gone. */
export async function copySource<T>(load: Promise<T | null>, what: string): Promise<T> {
  const found = await load
  if (!found) throw new Error(`${what} doesn't exist.`)
  return found
}

/** Locks the row being saved (a `SELECT … FOR UPDATE`). Throws when it was deleted elsewhere. */
export async function lockRow(conn: PoolConnection, query: string, params: unknown[], what: string): Promise<void> {
  const [rows] = await conn.query<RowDataPacket[]>(query, params)
  if (!rows[0]) throw new Error(`${what} no longer exists. It may have been deleted elsewhere.`)
}

/** Throws when New/Duplicate's entry is taken. `query` returns the row using it, its name as `name`. */
export async function assertEntryFree(
  conn: PoolConnection,
  query: string,
  params: unknown[],
  entry: number
): Promise<void> {
  const [rows] = await conn.query<RowDataPacket[]>(query, params)
  if (rows[0]) throw new Error(`Entry ${entry} is already used by "${rows[0].name}".`)
}
