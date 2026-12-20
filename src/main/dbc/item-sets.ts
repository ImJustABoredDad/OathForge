import type { RowDataPacket } from 'mysql2/promise'
import {
  describeItemSet,
  itemSetErrors,
  itemSetTable,
  memberColumns,
  setMembers,
  type ItemSetListItem,
  type ItemSetRecord
} from '@shared/item/set-tables'
import { DatabasePool, type WorldDatabase } from '../database/pool'
import { sql } from '../database/queries'
import { checkEntry, checkName } from '../database/repository'
import { pickRow, sanitizeRow, withoutKey } from '../database/rows'
import { SingleTableRepository } from '../database/single-table'
import type { SettingsStore } from '../settings/store'

export class ItemSetRepository extends SingleTableRepository<RowDataPacket> {
  private readonly pool: DatabasePool

  constructor(
    private readonly settings: SettingsStore,
    private readonly world: WorldDatabase
  ) {
    const pool = new DatabasePool(settings, (cfg) => cfg.dbcDatabase)
    super(pool as WorldDatabase, itemSetTable, {
      listColumns: itemSetTable.fields.map((field) => field.column),
      nameColumn: 'name_enus',
      newRow: {},
      noun: 'Item set',
      owner: 'client-noteworthy'
    })
    this.pool = pool
  }

  dispose(): void {
    this.pool.close()
  }

  async listSets(): Promise<ItemSetListItem[]> {
    try {
      return (await this.list()).map(describeItemSet)
    } catch (error) {
      if (['ER_NO_SUCH_TABLE', 'ER_BAD_DB_ERROR'].includes((error as { code?: string }).code ?? ''))
        throw new Error('Import ItemSet.dbc on the DBC page before editing item sets.')
      throw error
    }
  }

  override async create(id: number, name: string, copyFrom?: number): Promise<ItemSetRecord> {
    if (copyFrom === undefined) return super.create(id, name)
    const source = await this.load(copyFrom)
    if (!source) throw new Error('The item set to copy no longer exists.')
    const draft = { ...source.template, id: checkEntry(id), name_enus: checkName(name) }
    const row = sanitizeRow(itemSetTable, {
      ...draft,
      ...Object.fromEntries(memberColumns.map((column) => [column, 0]))
    })
    return this.pool.transaction(async (conn) => {
      await conn.query(sql('table.insert_row', undefined, 'client-noteworthy'), [itemSetTable.name, row])
      return (await this.load(id, conn))!
    })
  }

  override async save(record: ItemSetRecord): Promise<ItemSetRecord> {
    const id = checkEntry(record.template.id)
    const row = sanitizeRow(itemSetTable, record.template)
    const errors = itemSetErrors(row)
    if (errors.length) throw new Error(errors[0]![1])
    const config = this.settings.section('mysql')
    return this.world.transaction(async (conn) => {
      const [current] = await conn.query<RowDataPacket[]>(sql('item_set.lock'), [config.dbcDatabase, id])
      if (!current[0]) throw new Error('This item set no longer exists.')
      const previous = setMembers(pickRow(itemSetTable, current[0]))
      const next = setMembers(row)
      const removed = previous.filter((entry) => !next.includes(entry))
      // The server counts an equipped item toward a set by item_template.itemset (ItemSet.dbc only lists the
      // pieces for the client's tooltip), so every piece gets this set there, also ones that were missing it.
      const [found] = next.length
        ? await conn.query<RowDataPacket[]>(sql('item_set.lock_members'), [next])
        : [[] as RowDataPacket[]]
      // Pieces the set already had may be client-only items; new ones must exist.
      const known = new Set(found.map((item) => Number(item.entry)))
      const unknown = next.find((entry) => !known.has(entry) && !previous.includes(entry))
      if (unknown) throw new Error('Item ' + unknown + ' is not in item_template.')
      const conflict = found.find((item) => Number(item.itemset) !== 0 && Number(item.itemset) !== id)
      if (conflict)
        throw new Error(
          'Item ' + conflict.entry + ' already belongs to item set ' + conflict.itemset + '. Remove it there first.'
        )
      const assign = found.filter((item) => Number(item.itemset) !== id).map((item) => Number(item.entry))
      if (assign.length || removed.length) {
        const [engines] = await conn.query<RowDataPacket[]>(sql('item_set.engines'), [
          config.dbcDatabase,
          config.worldDatabase
        ])
        if (engines.length !== 2)
          throw new Error(
            'Changing set pieces needs the itemset (DBC database) and item_template (world database) tables to be InnoDB, so both are saved together or not at all.'
          )
      }
      if (assign.length) await conn.query(sql('item_set.assign'), [id, assign])
      if (removed.length) await conn.query(sql('item_set.unassign'), [id, removed])
      await conn.query(sql('item_set.update'), [config.dbcDatabase, withoutKey(itemSetTable, row), id])
      const [saved] = await conn.query<RowDataPacket[]>(sql('item_set.lock'), [config.dbcDatabase, id])
      return { template: pickRow(itemSetTable, saved[0]!) }
    })
  }

  /** The items whose item_template.itemset is this set (the server counts only those toward its bonuses). */
  async assigned(id: number): Promise<number[]> {
    const [rows] = await this.world.pool().query<RowDataPacket[]>(sql('item_set.assigned'), [checkEntry(id)])
    return rows.map((row) => Number(row.entry))
  }

  override async delete(id: number): Promise<void> {
    if ((await this.assigned(id)).length)
      throw new Error('Remove the set from the items assigned to it before deleting.')
    await super.delete(id)
  }
}
