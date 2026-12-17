import { gearRows, type GearSetDraft } from '@shared/item/set-maker'
import { assertEntryFree } from './repository'
import { sanitizeRow } from './rows'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import {
  ITEM_LIST_COLUMNS,
  itemTemplate,
  NEW_ITEM_OVERRIDES,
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
    const rows = gearRows(draft).map((row) => sanitizeRow(itemTemplate, row))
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
