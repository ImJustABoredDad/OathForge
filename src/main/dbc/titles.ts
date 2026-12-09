import type { RowDataPacket } from 'mysql2/promise'
import { defaultRow } from '@shared/schema'
import { charTitles, TITLE_MASK_LIMIT, type CharTitleListItem, type CharTitleRecord } from '@shared/title/tables'
import { DatabasePool, type WorldDatabase } from '../database/pool'
import { pickRow, sanitizeRow } from '../database/rows'
import { SingleTableRepository } from '../database/single-table'
import type { SettingsStore } from '../settings/store'
import { sql } from '../database/queries'
import { checkEntry, checkName, copySource } from '../database/repository'

/** MySQL errors that mean the DBC database or its chartitles table isn't there. */
const MISSING = new Set(['ER_NO_SUCH_TABLE', 'ER_BAD_DB_ERROR'])

/**
 * CharTitles.dbc in the DBC database (settings: mysql.dbcDatabase): list, New, Duplicate,
 * Save and Delete, each run only from its button. Export writes the file.
 */
export class CharTitleRepository extends SingleTableRepository<CharTitleListItem> {
  constructor(private readonly settings: SettingsStore) {
    // The same connection settings, with the DBC database as the default database.
    super(new DatabasePool(settings, (cfg) => cfg.dbcDatabase) as WorldDatabase, charTitles, {
      listColumns: ['id'],
      newRow: {},
      nameColumn: 'male_enus',
      noun: 'Title',
      owner: 'titles'
    })
  }

  /** Lets go of the connections this repository opened (its tool was turned off). */
  dispose(): void {
    ;(this.db as unknown as DatabasePool).close()
  }

  override async list(): Promise<CharTitleListItem[]> {
    try {
      const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('title.list'))
      return rows.map((r) => ({
        entry: Number(r.id),
        name: String(r.male_enus ?? ''),
        female: String(r.female_enus ?? ''),
        mask: Number(r.mask_id)
      }))
    } catch (err) {
      throw this.friendly(err)
    }
  }

  /**
   * New: the name as both the male and female title, the client's locale flags and the first
   * free bit index. Duplicate: a copy with the first free bit index (two titles can't share one).
   */
  override async create(id: number, name: string, copyFrom?: number): Promise<CharTitleRecord> {
    checkEntry(id, 'ID')
    let source = defaultRow(charTitles)
    if (copyFrom !== undefined) {
      source = (await copySource(this.load(copyFrom), `Title ${copyFrom}`)).template
    } else {
      const trimmed = checkName(name)
      source = { ...source, male_enus: trimmed, female_enus: trimmed }
    }
    return this.db.transaction(async (conn) => {
      const [existing] = await conn.query<RowDataPacket[]>(sql('title.name_of_id'), [id])
      if (existing[0]) throw new Error(`Title ${id} already exists ("${existing[0].male_enus}").`)
      const [masks] = await conn.query<RowDataPacket[]>(sql('title.mask_ids'))
      const used = new Set(masks.map((r) => Number(r.mask_id)))
      // The client’s own titles start at bit 1.
      let mask = 1
      while (used.has(mask) && mask < TITLE_MASK_LIMIT) mask++
      const row = sanitizeRow(charTitles, {
        ...source,
        id,
        mask_id: mask < TITLE_MASK_LIMIT ? mask : Number(source.mask_id)
      })
      await conn.query(sql('title.insert'), [row])
      const [rows] = await conn.query<RowDataPacket[]>(sql('title.load'), [id])
      return { template: pickRow(charTitles, rows[0]!) }
    })
  }

  override async nextEntry(): Promise<number> {
    try {
      return await super.nextEntry()
    } catch (err) {
      throw this.friendly(err)
    }
  }

  private friendly(err: unknown): unknown {
    const code = (err as { code?: string }).code
    if (code && MISSING.has(code)) {
      const db = this.settings.section('mysql').dbcDatabase
      return new Error(
        `There is no chartitles table in the ${db} database. Import CharTitles.dbc on the Import/Export tab first.`
      )
    }
    return err
  }
}
