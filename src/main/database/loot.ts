import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import {
  LOOT_TABLES,
  lootKeyOf,
  lootRowKey,
  lootTemplate,
  type LootListItem,
  type LootRecord,
  type LootTableId,
  type LootTableInfo,
  type LootUsage
} from '@shared/loot/tables'
import type { Row } from '@shared/schema'
import { ClientDataUnavailable, type ClientData, type NamedMap } from '../dbc/client-data'
import type { WorldDatabase } from './pool'
import { pickRow, sanitizeRow } from './rows'
import { sql } from './queries'
import { checkEntry, readNumber, type Queryable } from './repository'

/** Who uses an entry: the first name found and how many there are. */
interface Source {
  name: string
  count: number
}

/** creature_template column that points at each creature loot table. */
const CREATURE_COLUMN: Partial<Record<LootTableId, string>> = {
  creature: 'lootid',
  pickpocketing: 'pickpocketloot',
  skinning: 'skinloot'
}

/**
 * The *_loot_template tables. An entry is all rows with the same Entry; it is saved by
 * replacing those rows in one transaction. Table names only ever come from LOOT_TABLES.
 */
export class LootRepository {
  constructor(
    private readonly db: WorldDatabase,
    private readonly client: ClientData
  ) {}

  async list(id: LootTableId): Promise<LootListItem[]> {
    const info = tableInfo(id)
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('loot.list', { table: info.table }))
    const sources = await this.sources(this.db.pool(), info)
    return rows.map((r) => {
      const source = sources.get(Number(r.entry))
      return { entry: Number(r.entry), name: source?.name ?? '', rows: Number(r.n), users: source?.count ?? 0 }
    })
  }

  async load(id: LootTableId, entry: number, conn: Queryable = this.db.pool()): Promise<LootRecord | null> {
    const info = tableInfo(id)
    const [rows] = await conn.query<RowDataPacket[]>(sql('loot.load', { table: info.table }), [entry])
    if (!rows.length) return null
    return { ...(await this.describe(conn, info, entry)), rows: rows.map((r) => pickRow(lootTemplate, r)) }
  }

  async save(id: LootTableId, record: LootRecord): Promise<LootRecord> {
    const info = tableInfo(id)
    const entry = checkLootEntry(info, record.entry)
    const rows = prepareRows(record.rows, entry, id)
    return this.db.transaction(async (conn) => {
      await conn.query(sql('loot.delete_entry', { table: info.table }), [entry])
      await insertRows(conn, info, rows)
      return (await this.load(id, entry, conn))!
    })
  }

  async create(id: LootTableId, entry: number, copyFrom?: number): Promise<LootRecord> {
    const info = tableInfo(id)
    checkLootEntry(info, entry)
    const [existing] = await this.db
      .pool()
      .query<RowDataPacket[]>(sql('loot.entry_exists', { table: info.table }), [entry])
    if (existing[0]) throw new Error(`Entry ${entry} already has loot in ${info.table}.`)

    // A new, empty entry isn't written: it only exists once rows are saved.
    if (copyFrom === undefined) return { ...(await this.describe(this.db.pool(), info, entry)), rows: [] }

    const source = await this.load(id, copyFrom)
    if (!source) throw new Error(`Entry ${copyFrom} has no loot in ${info.table}.`)
    const rows = prepareRows(source.rows, entry, id)
    return this.db.transaction(async (conn) => {
      await insertRows(conn, info, rows)
      return (await this.load(id, entry, conn))!
    })
  }

  async delete(id: LootTableId, entry: number): Promise<void> {
    const info = tableInfo(id)
    await this.db.pool().query(sql('loot.delete_entry', { table: info.table }), [entry])
  }

  async nextEntry(id: LootTableId): Promise<number> {
    const info = tableInfo(id)
    if (info.entries) {
      const taken = new Set((await this.list(id)).map((l) => l.entry))
      const free = info.entries.find((e) => !taken.has(e.entry))
      if (free) return free.entry
      throw new Error(
        `${info.table} already has every entry the server uses: ${info.entries.map((e) => `${e.entry} (${e.name})`).join(', ')}.`
      )
    }
    return readNumber(this.db.pool(), sql('loot.next_entry', { table: info.table }), [], 'next')
  }

  /** What uses the entry. Only asked for when the user deletes it. */
  async usage(id: LootTableId, entry: number): Promise<LootUsage> {
    const info = tableInfo(id)
    const pool = this.db.pool()
    const source = (await this.sources(pool, info, [entry])).get(entry)
    const referencedBy: LootUsage['referencedBy'] = []
    if (id === 'reference') {
      const counts = await Promise.all(
        LOOT_TABLES.map((other) => readNumber(pool, sql('loot.count_references', { table: other.table }), [entry]))
      )
      LOOT_TABLES.forEach((other, i) => {
        if (counts[i]! > 0) referencedBy.push({ table: other.table, rows: counts[i]! })
      })
    }
    return { users: source ? [source.name].filter(Boolean) : [], userCount: source?.count ?? 0, referencedBy }
  }

  // ── What uses an entry ───────────────────────────────────────────

  private async describe(conn: Queryable, info: LootTableInfo, entry: number): Promise<Omit<LootRecord, 'rows'>> {
    const source = (await this.sources(conn, info, [entry])).get(entry)
    return { entry, name: source?.name ?? '', users: source?.count ?? 0 }
  }

  /** For every entry (or only `ids`): the name of what uses it and how many do. */
  private async sources(conn: Queryable, info: LootTableInfo, ids?: number[]): Promise<Map<number, Source>> {
    const result = new Map<number, Source>()
    const add = (rows: RowDataPacket[]): void => {
      for (const r of rows) {
        const id = Number(r.id)
        const current = result.get(id)
        result.set(id, { name: current?.name || String(r.name ?? ''), count: (current?.count ?? 0) + Number(r.n) })
      }
    }
    const read = async (text: string, column: string, extraWhere = ''): Promise<RowDataPacket[]> => {
      const filter = ids ? ` AND ${column} IN (?)` : ''
      const [rows] = await conn.query<RowDataPacket[]>(
        text.replace('{where}', `${extraWhere}${filter}`).replace('{group}', column),
        ids ? [ids] : []
      )
      return rows
    }
    const query = async (text: string, column: string, extraWhere = ''): Promise<void> =>
      add(await read(text, column, extraWhere))

    if (info.entries) {
      for (const { entry, name } of info.entries) if (!ids || ids.includes(entry)) result.set(entry, { name, count: 1 })
      return result
    }
    const creatureColumn = CREATURE_COLUMN[info.id]
    if (creatureColumn) {
      await query(sql('loot.sources_creature', { creatureColumn }), creatureColumn)
    } else if (info.id === 'gameobject') {
      await query(sql('loot.sources_gameobject'), 'Data1')
    } else if (info.id === 'item' || info.id === 'prospecting' || info.id === 'milling') {
      await query(sql('loot.sources_item'), 'entry', ids ? '' : ` AND entry IN (SELECT Entry FROM ${info.table})`)
    } else if (info.id === 'disenchant') {
      await query(sql('loot.sources_disenchant'), 'DisenchantID')
    } else if (info.id === 'mail') {
      await query(sql('loot.sources_quest_mail'), 'a.RewardMailTemplateID')
      await query(sql('loot.sources_achievement_mail'), 'MailTemplateID')
      await query(sql('loot.sources_level_mail'), 'mailTemplateId')
    } else if (info.id === 'reference') {
      // Named after its most likely items; counted by the rows that include it.
      await query(sql('loot.sources_reference'), 'r.Entry')
      // All tables at once; added in table order, so the name picked doesn't depend on timing.
      const referencing = await Promise.all(
        LOOT_TABLES.map((other) => read(sql('loot.sources_referencing', { table: other.table }), 'Reference'))
      )
      referencing.forEach(add)
    } else if (info.id === 'fishing' || info.id === 'spell') {
      const map = this.optional(() => (info.id === 'fishing' ? this.client.areas() : this.client.spells()))
      if (map) {
        for (const [id, named] of map) {
          if (!ids || ids.includes(id)) result.set(id, { name: named.label, count: 1 })
        }
      }
    }
    return result
  }

  private optional(load: () => NamedMap): NamedMap | null {
    try {
      return load()
    } catch (err) {
      if (err instanceof ClientDataUnavailable) return null
      throw err
    }
  }
}

/** Only table ids from LOOT_TABLES are accepted, so table names are never taken from outside. */
export function tableInfo(id: LootTableId): LootTableInfo {
  const info = LOOT_TABLES.find((t) => t.id === id)
  if (!info) throw new Error(`Unknown loot table "${id}".`)
  return info
}

/** A usable entry of that table: above 0, or one of its fixed entries when it has those. */
function checkLootEntry(info: LootTableInfo, entry: unknown): number {
  const { entries } = info
  if (!entries) return checkEntry(entry)
  if (!entries.some((e) => e.entry === entry))
    throw new Error(`The server only uses entries ${entries.map((e) => e.entry).join(' and ')} of ${info.table}.`)
  return entry as number
}

/** Validates the rows, forces their Entry, and checks the table's primary key. */
function prepareRows(rows: Row[], entry: number, table: LootTableId): Row[] {
  if (!rows.length) throw new Error('Add at least one row. To remove the loot, use Delete.')
  const clean = rows.map((row) => sanitizeRow(lootTemplate, { ...row, Entry: entry }))
  const seen = new Set<string>()
  const unique = lootRowKey(table).join(' + ')
  for (const row of clean) {
    const key = lootKeyOf(table, row)
    if (seen.has(key))
      throw new Error(`Item ${Number(row.Item)} is listed twice; each ${unique} must be unique within an entry.`)
    seen.add(key)
  }
  return clean
}

export async function insertRows(conn: PoolConnection, info: LootTableInfo, rows: Row[]): Promise<void> {
  if (!rows.length) return
  const columns = lootTemplate.fields.map((f) => f.column)
  await conn.query(sql('loot.insert_rows', { table: info.table }), [
    columns,
    rows.map((row) => columns.map((c) => row[c]))
  ])
}
