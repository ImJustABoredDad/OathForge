import type { RowDataPacket } from 'mysql2/promise'
import {
  costItems,
  describeExtendedCost,
  extendedCost,
  extendedCostErrors,
  type CostVendorUse,
  type ExtendedCostListItem,
  type ExtendedCostRecord
} from '@shared/extended-cost/tables'
import { defaultRow } from '@shared/schema'
import { DatabasePool, type WorldDatabase } from '../database/pool'
import { sql } from '../database/queries'
import { checkEntry, copySource } from '../database/repository'
import { pickRow, sanitizeRow } from '../database/rows'
import { SingleTableRepository } from '../database/single-table'
import type { SettingsStore } from '../settings/store'

const owner = 'client-noteworthy'

/** True for the errors MySQL gives when the DBC database or its itemextendedcost table isn't there. */
const notImported = (error: unknown): boolean =>
  ['ER_NO_SUCH_TABLE', 'ER_BAD_DB_ERROR'].includes((error as { code?: string }).code ?? '')

/**
 * ItemExtendedCost.dbc as imported into the DBC database: vendor prices in honor, arena points and
 * items. The items it names are checked against (and named from) item_template in the world database.
 */
export class ExtendedCostRepository extends SingleTableRepository<RowDataPacket> {
  private readonly pool: DatabasePool

  constructor(
    settings: SettingsStore,
    private readonly world: WorldDatabase
  ) {
    const pool = new DatabasePool(settings, (cfg) => cfg.dbcDatabase)
    super(pool as WorldDatabase, extendedCost, {
      listColumns: extendedCost.fields.map((f) => f.column),
      newRow: {},
      nameColumn: 'id',
      noun: 'Extended cost',
      owner
    })
    this.pool = pool
  }

  dispose(): void {
    this.pool.close()
  }

  /** Every cost, described with the names of the items it asks for. */
  async listCosts(): Promise<ExtendedCostListItem[]> {
    let rows: RowDataPacket[]
    try {
      rows = await this.list()
    } catch (error) {
      if (notImported(error)) throw new Error('Import ItemExtendedCost.dbc on the DBC page before editing costs.')
      throw error
    }
    const costs = rows.map((row) => pickRow(extendedCost, row))
    const names = await this.itemNames(costs.flatMap((row) => costItems(row).map((cost) => cost.item)))
    return costs.map((row) => describeExtendedCost(row, (id) => names.get(id)))
  }

  override async create(id: number, _name: string, copyFrom?: number): Promise<ExtendedCostRecord> {
    checkEntry(id, 'ID')
    const source =
      copyFrom === undefined
        ? defaultRow(extendedCost)
        : (await copySource(this.load(copyFrom), 'Extended cost ' + copyFrom)).template
    const row = sanitizeRow(extendedCost, { ...source, id })
    return this.db.transaction(async (conn) => {
      await conn.query(sql('table.insert_row', undefined, owner), [extendedCost.name, row])
      return (await this.load(id, conn))!
    })
  }

  override async save(record: ExtendedCostRecord): Promise<ExtendedCostRecord> {
    const errors = extendedCostErrors(record.template)
    if (errors.length) throw new Error(errors[0]![1])
    const items = costItems(record.template).map((cost) => cost.item)
    const names = await this.itemNames(items)
    const missing = items.filter((item) => !names.has(item))
    if (missing.length)
      throw new Error(
        (missing.length === 1 ? 'Item ' + missing[0] + ' is' : 'Items ' + missing.join(', ') + ' are') +
          ' not in item_template. Create the item first, or pick another.'
      )
    return super.save(record)
  }

  /** The vendor listings that sell something for this cost. */
  async vendors(id: number): Promise<CostVendorUse[]> {
    checkEntry(id, 'ID')
    const [rows] = await this.world.pool().query<RowDataPacket[]>(sql('extended_cost.vendors'), [id])
    return rows.map((row) => ({
      vendor: Number(row.entry),
      vendorName: row.vendor_name == null ? null : String(row.vendor_name),
      item: Number(row.item),
      itemName: row.item_name == null ? null : String(row.item_name)
    }))
  }

  override async delete(id: number): Promise<void> {
    const used = await this.vendors(id)
    if (used.length)
      throw new Error('Remove this cost from its ' + used.length + ' vendor listing(s) before deleting it.')
    await super.delete(id)
  }

  /** item_template names of the items (world database); ids it doesn't have are left out. */
  private async itemNames(ids: number[]): Promise<Map<number, string>> {
    const unique = [...new Set(ids.filter((id) => id > 0))]
    if (!unique.length) return new Map()
    const [rows] = await this.world.pool().query<RowDataPacket[]>(sql('extended_cost.item_names'), [unique])
    return new Map(rows.map((row) => [Number(row.entry), String(row.name ?? '')]))
  }
}
