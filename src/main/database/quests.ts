import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { defaultRow, type Row, type TableDef } from '@shared/schema'
import {
  NEW_QUEST_OVERRIDES,
  QUEST_GIVER_TABLES,
  QUEST_PART_TABLES,
  questTemplate,
  type QuestGiverKey,
  type QuestListItem,
  type QuestPartKey,
  type QuestRecord,
  type QuestUsage
} from '@shared/quest/tables'
import type { WorldDatabase } from './pool'
import { pickRow, sanitizeRow, withoutKey } from './rows'
import { changeId } from './change-id'
import { sql } from './queries'
import type { QueryName } from './queries/trinitycore-335'
import { assertEntryFree, checkEntry, checkName, copySource, lockRow, readNumber, type Queryable } from './repository'

const PART_KEYS = Object.keys(QUEST_PART_TABLES) as QuestPartKey[]
const GIVER_KEYS = Object.keys(QUEST_GIVER_TABLES) as QuestGiverKey[]

/**
 * A quest: quest_template plus its one-row tables (quest_template_addon, quest_details,
 * quest_request_items, quest_offer_reward, quest_mail_sender) and who starts and ends it
 * (creature_/gameobject_queststarter and _questender). Every write is one transaction.
 */
export class QuestRepository {
  changeId(from: number, to: number) {
    return changeId(this.db, 'quest', from, to, (id, conn) => this.load(id, conn))
  }

  constructor(private readonly db: WorldDatabase) {}

  /** Every quest, with just what the list shows. */
  async list(): Promise<QuestListItem[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('quest.list'))
    return rows.map((r) => ({
      entry: Number(r.entry),
      name: String(r.name ?? ''),
      level: Number(r.level),
      minLevel: Number(r.minLevel),
      sort: Number(r.sort)
    }))
  }

  /** Pass the transaction's connection when reading back inside one, or the read sees the old rows. */
  async load(id: number, conn: Queryable = this.db.pool()): Promise<QuestRecord | null> {
    const [templates] = await conn.query<RowDataPacket[]>(sql('quest.load_template'), [id])
    if (!templates[0]) return null
    const record = { template: pickRow(questTemplate, templates[0]) } as QuestRecord
    for (const key of PART_KEYS) {
      const table = QUEST_PART_TABLES[key]
      const [rows] = await conn.query<RowDataPacket[]>(
        sql('quest.load_part', { table: table.name, key: table.key[0]! }),
        [id]
      )
      record[key] = rows[0] ? pickRow(table, rows[0]) : null
    }
    for (const key of GIVER_KEYS) {
      const table = QUEST_GIVER_TABLES[key]
      const [rows] = await conn.query<RowDataPacket[]>(sql('quest.load_givers', { table: table.name }), [id])
      record[key] = rows.map((r) => pickRow(table, r))
    }
    record.giverInfo = await giverInfo(conn, record)
    return record
  }

  async save(record: QuestRecord): Promise<QuestRecord> {
    const id = checkEntry(record.template.ID, 'ID')
    const rows = prepare(record, id)
    return this.db.transaction(async (conn) => {
      await lockRow(conn, sql('quest.lock_template'), [id], `Quest ${id}`)
      await conn.query(sql('quest.update_template'), [withoutKey(questTemplate, rows.template), id])
      await writeChildren(conn, id, rows)
      return (await this.load(id, conn))!
    })
  }

  /** New: a quest of defaults titled `name`. Duplicate: a copy of every table of `copyFrom`. */
  async create(id: number, name: string, copyFrom?: number): Promise<QuestRecord> {
    checkEntry(id, 'ID')
    const title = checkName(name)
    const source: QuestRecord =
      copyFrom !== undefined ? await copySource(this.load(copyFrom), `Quest ${copyFrom}`) : newQuest()
    const record: QuestRecord = { ...source, template: { ...source.template, ID: id, LogTitle: title } }
    const rows = prepare(record, id)
    return this.db.transaction(async (conn) => {
      await assertEntryFree(conn, sql('quest.name_of_entry'), [id], id)
      await conn.query(sql('quest.insert_template'), [rows.template])
      await writeChildren(conn, id, rows)
      return (await this.load(id, conn))!
    })
  }

  /**
   * Deletes the quest from every table here, plus its map markers (quest_poi, quest_poi_points)
   * and translations (the _locale tables), which would be left over otherwise.
   */
  async delete(id: number): Promise<void> {
    await this.db.transaction(async (conn) => {
      for (const name of [
        'quest.delete_poi_points',
        'quest.delete_poi',
        'quest.delete_template_locale',
        'quest.delete_request_items_locale',
        'quest.delete_offer_reward_locale'
      ] as QueryName[])
        await conn.query(sql(name), [id])
      await deleteChildren(conn, id)
      await conn.query(sql('quest.delete_template'), [id])
    })
  }

  async nextEntry(): Promise<number> {
    return readNumber(this.db.pool(), sql('quest.next_entry'), [], 'next')
  }

  /** Other quests that point at this one (chains, breadcrumbs), shown before a delete. */
  async usage(id: number): Promise<QuestUsage> {
    const [rows] = await this.db
      .pool()
      .query<RowDataPacket[]>(sql('quest.linked_quests'), [id, id, id, id, id, id, -id, id])
    return { linked: rows.map((r) => ({ id: Number(r.ID), title: String(r.LogTitle ?? ''), how: String(r.how) })) }
  }
}

/** npcflag of every creature and type of every game object that starts or ends the quest. */
async function giverInfo(conn: Queryable, record: QuestRecord): Promise<NonNullable<QuestRecord['giverInfo']>> {
  const ids = (rows: Row[]): number[] => rows.map((r) => Number(r.id))
  const creatures = [...ids(record.creatureStarters), ...ids(record.creatureEnders)]
  const objects = [...ids(record.objectStarters), ...ids(record.objectEnders)]
  const info: NonNullable<QuestRecord['giverInfo']> = { creatures: {}, objects: {} }
  if (creatures.length) {
    const [rows] = await conn.query<RowDataPacket[]>(sql('lookup.quest_giver_creatures', undefined, 'quests'), [
      creatures
    ])
    for (const r of rows) info.creatures[Number(r.id)] = Number(r.npcflag)
  }
  if (objects.length) {
    const [rows] = await conn.query<RowDataPacket[]>(sql('lookup.quest_giver_objects', undefined, 'quests'), [objects])
    for (const r of rows) info.objects[Number(r.id)] = Number(r.type)
  }
  return info
}

/** A quest of column defaults with the values a new quest needs. */
function newQuest(): QuestRecord {
  const record = { template: { ...defaultRow(questTemplate), ...NEW_QUEST_OVERRIDES } } as QuestRecord
  for (const key of PART_KEYS) record[key] = null
  for (const key of GIVER_KEYS) record[key] = []
  return record
}

type Prepared = { template: Row; parts: [TableDef, Row | null][]; givers: [TableDef, Row[]][] }

/** Validates every row and forces the quest id into the rows of the other tables. */
function prepare(record: QuestRecord, id: number): Prepared {
  const template = sanitizeRow(questTemplate, { ...record.template, ID: id })
  const parts = PART_KEYS.map((key): [TableDef, Row | null] => {
    const table = QUEST_PART_TABLES[key]
    const row = record[key]
    return [table, row ? sanitizeRow(table, { ...row, [table.key[0]!]: id }) : null]
  })
  const givers = GIVER_KEYS.map((key): [TableDef, Row[]] => {
    const table = QUEST_GIVER_TABLES[key]
    const rows = record[key].map((r) => sanitizeRow(table, { ...r, quest: id }))
    const ids = rows.map((r) => r.id)
    if (ids.some((v) => !v)) throw new Error(`${table.name}: pick who it is (an id above 0).`)
    if (new Set(ids).size !== ids.length) throw new Error(`${table.name}: the same id is listed twice.`)
    return [table, rows]
  })
  return { template, parts, givers }
}

async function deleteChildren(conn: PoolConnection, id: number): Promise<void> {
  for (const key of PART_KEYS) {
    const table = QUEST_PART_TABLES[key]
    await conn.query(sql('quest.delete_part', { table: table.name, key: table.key[0]! }), [id])
  }
  for (const key of GIVER_KEYS)
    await conn.query(sql('quest.delete_givers', { table: QUEST_GIVER_TABLES[key].name }), [id])
}

/** Replaces the rows of every other table with the record's. */
async function writeChildren(conn: PoolConnection, id: number, rows: Prepared): Promise<void> {
  await deleteChildren(conn, id)
  for (const [table, row] of rows.parts)
    if (row) await conn.query(sql('quest.insert_row', { table: table.name }), [row])
  for (const [table, list] of rows.givers)
    for (const row of list) await conn.query(sql('quest.insert_row', { table: table.name }), [row])
}
