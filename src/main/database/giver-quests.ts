import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import type { GiverQuestKey } from '@shared/quest/tables'
import type { Row, TableDef } from '@shared/schema'
import { pickRow, sanitizeRow } from './rows'
import { sql } from './queries'
import { readNumber, type Queryable } from './repository'

/**
 * The quests a creature or game object starts and ends: its rows in creature_/gameobject_
 * queststarter and _questender, read and written with the template (CREATURE_QUEST_TABLES or
 * GAMEOBJECT_QUEST_TABLES).
 */
export type GiverQuestTables = Record<GiverQuestKey, TableDef>
export type GiverQuests = Record<GiverQuestKey, Row[]>

const KEYS: GiverQuestKey[] = ['questStarts', 'questEnds']

export async function loadGiverQuests(
  conn: Queryable,
  tables: GiverQuestTables,
  id: number,
  owner: string
): Promise<GiverQuests> {
  const result = {} as GiverQuests
  for (const key of KEYS) {
    const [rows] = await conn.query<RowDataPacket[]>(sql('giver.load_quests', { table: tables[key].name }, owner), [id])
    result[key] = rows.map((r) => pickRow(tables[key], r))
  }
  return result
}

/** Validates the rows and forces the giver's id into them. */
export function prepareGiverQuests(tables: GiverQuestTables, record: GiverQuests, id: number): GiverQuests {
  const result = {} as GiverQuests
  for (const key of KEYS) {
    const rows = record[key].map((r) => sanitizeRow(tables[key], { ...r, id }))
    const quests = rows.map((r) => r.quest)
    if (quests.some((q) => !q)) throw new Error(`${tables[key].name}: pick a quest (an id above 0).`)
    if (new Set(quests).size !== quests.length) throw new Error(`${tables[key].name}: the same quest is listed twice.`)
    result[key] = rows
  }
  return result
}

export async function deleteGiverQuests(
  conn: PoolConnection,
  tables: GiverQuestTables,
  id: number,
  owner: string
): Promise<void> {
  for (const key of KEYS) await conn.query(sql('giver.delete_quests', { table: tables[key].name }, owner), [id])
}

/** Replaces the giver's rows with `rows` (from prepareGiverQuests). */
export async function writeGiverQuests(
  conn: PoolConnection,
  tables: GiverQuestTables,
  id: number,
  rows: GiverQuests,
  owner: string
): Promise<void> {
  await deleteGiverQuests(conn, tables, id, owner)
  for (const key of KEYS)
    for (const row of rows[key]) await conn.query(sql('quest.insert_row', { table: tables[key].name }, owner), [row])
}

/** How many quests the giver starts or ends, for the Delete dialog. */
export function countGiverQuests(
  conn: Queryable,
  tables: GiverQuestTables,
  id: number,
  owner: string
): Promise<number> {
  return readNumber(
    conn,
    sql('giver.count_quests', { starts: tables.questStarts.name, ends: tables.questEnds.name }, owner),
    [id, id]
  )
}
