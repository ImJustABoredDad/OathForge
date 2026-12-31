import type { RowDataPacket } from 'mysql2/promise'
import { defaultRow, type Row, type TableDef } from '@shared/schema'
import type { WorldDatabase } from './pool'
import { pickRow, sanitizeRow, withoutKey } from './rows'
import { sql } from './queries'
import { assertEntryFree, checkEntry, checkName, copySource, lockRow, readNumber, type Queryable } from './repository'

/** A record that lives in one table row, keyed by a single numeric column. */
export interface SingleRecord {
  template: Row
}

export interface SingleTableOptions {
  /** Columns the list shows (read once at startup). */
  listColumns: string[]
  /** Values for a new record, on top of the column defaults. */
  newRow: Row
  /** Name of the column holding the record's name. */
  nameColumn: string
  /** What to call one record in messages, e.g. "Item". */
  noun: string
  /** The core plugin whose query set the generic table statements run from. */
  owner: string
}

/**
 * Search-free CRUD for a table with a single numeric primary key (item_template,
 * gameobject_template…). Every write is validated against the table definition.
 */
export class SingleTableRepository<L> {
  private readonly key: string

  constructor(
    protected readonly db: WorldDatabase,
    protected readonly table: TableDef,
    private readonly options: SingleTableOptions
  ) {
    if (table.key.length !== 1) throw new Error(`${table.name} needs exactly one key column.`)
    this.key = table.key[0]!
  }

  async list(): Promise<L[]> {
    const [rows] = await this.db
      .pool()
      .query<RowDataPacket[]>(sql('table.list', undefined, this.options.owner), [
        this.options.listColumns,
        this.table.name,
        this.key
      ])
    return rows as L[]
  }

  /** Pass the transaction's connection when reading back inside one, or the read sees the old row. */
  async load(id: number, conn: Queryable = this.db.pool()): Promise<SingleRecord | null> {
    const [rows] = await conn.query<RowDataPacket[]>(sql('table.load', undefined, this.options.owner), [
      this.table.name,
      this.key,
      id
    ])
    return rows[0] ? { template: pickRow(this.table, rows[0]) } : null
  }

  async save(record: SingleRecord): Promise<SingleRecord> {
    const id = checkEntry(record.template[this.key], this.key)
    const row = sanitizeRow(this.table, record.template)
    return this.db.transaction(async (conn) => {
      await lockRow(
        conn,
        sql('table.lock_row', undefined, this.options.owner),
        [this.key, this.table.name, this.key, id],
        `${this.options.noun} ${id}`
      )
      await conn.query(sql('table.update_row', undefined, this.options.owner), [
        this.table.name,
        withoutKey(this.table, row),
        this.key,
        id
      ])
      return (await this.load(id, conn))!
    })
  }

  async create(id: number, name: string, copyFrom?: number): Promise<SingleRecord> {
    checkEntry(id)
    const trimmed = checkName(name)
    const source: Row =
      copyFrom !== undefined
        ? (await copySource(this.load(copyFrom), `${this.options.noun} ${copyFrom}`)).template
        : { ...defaultRow(this.table), ...this.options.newRow }
    const row = sanitizeRow(this.table, { ...source, [this.key]: id, [this.options.nameColumn]: trimmed })
    return this.db.transaction(async (conn) => {
      await assertEntryFree(
        conn,
        sql('table.name_of_entry', undefined, this.options.owner),
        [this.options.nameColumn, this.table.name, this.key, id],
        id
      )
      await conn.query(sql('table.insert_row', undefined, this.options.owner), [this.table.name, row])
      const [rows] = await conn.query<RowDataPacket[]>(sql('table.load', undefined, this.options.owner), [
        this.table.name,
        this.key,
        id
      ])
      return { template: pickRow(this.table, rows[0]!) }
    })
  }

  async delete(id: number): Promise<void> {
    await this.db.pool().query(sql('table.delete_row', undefined, this.options.owner), [this.table.name, this.key, id])
  }

  async nextEntry(): Promise<number> {
    return readNumber(
      this.db.pool(),
      sql('table.next_entry', undefined, this.options.owner),
      [this.key, this.table.name],
      'next'
    )
  }
}
