import { modifierColumns, validatePatch, type ItemPatch } from '@shared/item/modifier'
import type { Row } from '@shared/schema'
import type { Queryable } from './repository'
import { gearRows, type GearSetDraft } from '@shared/item/set-maker'
import { assertEntryFree, checkEntry, checkName } from './repository'
import { sanitizeRow } from './rows'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import {
  ITEM_LIST_COLUMNS,
  itemTemplate,
  NEW_ITEM_OVERRIDES,
  type ItemRecord,
  type ItemListItem,
  type ItemUsage
} from '@shared/item/tables'
import { LOOT_TABLES } from '@shared/loot/tables'
import type { WorldDatabase } from './pool'
import { SingleTableRepository } from './single-table'
import { changeId } from './change-id'
import { sql } from './queries'

/** item_template. */
export class ItemRepository extends SingleTableRepository<ItemListItem> {
  changeId(from: number, to: number) {
    return changeId(this.db, 'item', from, to, (id, conn) => this.load(id, conn))
  }

  constructor(db: WorldDatabase) {
    super(db, itemTemplate, {
      listColumns: ITEM_LIST_COLUMNS,
      newRow: NEW_ITEM_OVERRIDES,
      nameColumn: 'name',
      noun: 'Item',
      owner: 'items'
    })
  }

  async createSet(draft: GearSetDraft) {
    return this.createSeries(gearRows(draft).map((template) => ({ template })))
  }

  async createSeries(records: ItemRecord[]) {
    if (!Array.isArray(records) || records.length < 2) throw new Error('A series needs at least two items.')
    const ids = new Set<number>()
    const rows = records.map(({ template }) => {
      const row = sanitizeRow(itemTemplate, template)
      const entry = checkEntry(row.entry)
      if (ids.has(entry)) throw new Error('Invalid or duplicate item entry ' + entry)
      checkName(String(row.name ?? ''))
      ids.add(entry)
      return row
    })
    const check = sql('table.name_of_entry', undefined, 'items')
    const insert = sql('table.insert_row', undefined, 'items')
    return this.db.transaction(async (conn) => {
      for (const row of rows) {
        const entry = Number(row.entry)
        await assertEntryFree(conn, check, ['name', itemTemplate.name, 'entry', entry], entry)
      }
      const saved = []
      for (const row of rows) {
        const [result] = await conn.query<ResultSetHeader>(insert, [itemTemplate.name, row])
        if (result.affectedRows !== 1 || result.warningStatus)
          throw new Error('Could not safely create item ' + row.entry + '.')
        const item = await this.load(Number(row.entry), conn)
        if (!item) throw new Error('Could not verify item ' + row.entry + '.')
        saved.push(item)
      }
      return saved
    })
  }

  private async readModifiers(conn: Queryable, entries: number[], lock: boolean): Promise<Row[]> {
    const query = sql(lock ? 'item.lock_modifiers' : 'item.modifier_rows')
    const rows: Row[] = []
    const ids = [...new Set(entries.map((entry) => checkEntry(entry)))].sort((a, b) => a - b)
    // Bound individual query sizes without limiting the selection.
    for (let i = 0; i < ids.length; i += 1000) {
      const [batch] = await conn.query<RowDataPacket[]>(query, [modifierColumns(), ids.slice(i, i + 1000)])
      for (const row of batch) rows.push({ ...row })
    }
    if (rows.length !== ids.length)
      throw new Error('Some items no longer exist. Reload the list and review your selection.')
    return rows
  }

  modifierRows(entries: number[]) {
    return this.readModifiers(this.db.pool(), entries, false)
  }

  async applyModifiers(patches: ItemPatch[]) {
    const byId = new Map<number, ItemPatch>()
    for (const patch of patches) {
      const id = checkEntry(patch.before.entry)
      validatePatch(patch)
      if (byId.has(id) || !Object.keys(patch.changes).length)
        throw new Error('Duplicate or empty change for item ' + id)
      byId.set(id, patch)
    }
    const ids = [...byId.keys()]
    const update = sql('table.update_row', undefined, 'items')
    return this.db.transaction(async (conn) => {
      const locked = await this.readModifiers(conn, ids, true)
      for (const row of locked) {
        const patch = byId.get(Number(row.entry))!
        if (modifierColumns().some((key) => row[key] !== patch.before[key]))
          throw new Error('Item ' + row.entry + ' changed since preview. Refresh and review again.')
        const [result] = await conn.query<ResultSetHeader>(update, [
          itemTemplate.name,
          patch.changes,
          'entry',
          row.entry
        ])
        if (result.affectedRows !== 1 || result.warningStatus)
          throw new Error('Could not safely update item ' + row.entry)
      }
      const saved = await this.readModifiers(conn, ids, true)
      for (const row of saved) {
        for (const [key, value] of Object.entries(byId.get(Number(row.entry))!.changes)) {
          const actual = Number(row[key])
          const tolerance = key.startsWith('dmg_') ? Math.abs(value) * 0.000005 : 0
          if (!Number.isFinite(actual) || Math.abs(actual - value) > tolerance)
            throw new Error('Could not verify ' + key + ' on item ' + row.entry)
        }
      }
      return saved.length
    })
  }

  /** Where the item is referenced. Only asked for when the user deletes an item. */
  async usage(entry: number): Promise<ItemUsage> {
    const pool = this.db.pool()
    const count = async (text: string, params: unknown[] = [entry]): Promise<number> => {
      const [rows] = await pool.query<RowDataPacket[]>(text, params)
      return Number(rows[0]!.n)
    }
    const loot = await Promise.all(
      // Every *_loot_template table; all of them have an Item column.
      LOOT_TABLES.map(async ({ table }) => ({
        table,
        rows: await count(sql('item.count_loot_rows', { table }))
      }))
    )
    return {
      loot: loot.filter((l) => l.rows > 0),
      vendors: await count(sql('item.count_vendors')),
      creatureEquipment: await count(sql('item.count_equipped'), [entry, entry, entry])
    }
  }
}
