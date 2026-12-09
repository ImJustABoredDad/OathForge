import type { RowDataPacket } from 'mysql2/promise'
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
import { sql } from './queries'

/** item_template. */
export class ItemRepository extends SingleTableRepository<ItemListItem> {
  constructor(db: WorldDatabase) {
    super(db, itemTemplate, {
      listColumns: ITEM_LIST_COLUMNS,
      newRow: NEW_ITEM_OVERRIDES,
      nameColumn: 'name',
      noun: 'Item',
      owner: 'items'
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
