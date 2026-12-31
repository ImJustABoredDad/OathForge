import { BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type mysql from 'mysql2/promise'
import type {
  DbcExportOptions,
  DbcImportOptions,
  DbcJob,
  DbcJobKind,
  DbcLogLine,
  DbcStatus,
  ItemSyncDiff,
  ItemSyncOptions,
  ItemSyncStatus
} from '@shared/dbc-database'
import { ITEM_DBC_COLUMNS } from '@shared/dbc-database'
import { IpcChannel } from '@shared/ipc'
import { DatabasePool } from '../database/pool'
import { exportFolders } from '../exports'
import type { SettingsStore } from '../settings/store'
import { buildDbc, compareDbc, layoutProblem, parseDbc, readHeader, type DbcRow } from './codec'
import { AUTO_ID, dbcDefinitions, definitionForTable, type DbcColumn, type DbcDefinition } from './definitions'
import { sql } from '../database/queries'
import { logApp } from '../logs'
import { recorder } from '../database/recorder'
import { errorText } from '@shared/text'

/** Remembers whether each table changed since it was last exported. DBCTool uses the same table. */
const CHECKSUM_TABLE = 'dbc_checksum'

/** Databases that must never be dropped from here, whatever the settings say. */
const PROTECTED_DATABASES = ['mysql', 'sys', 'information_schema', 'performance_schema']

const SQL_TYPES: Record<DbcColumn['type'], string> = {
  int32: 'INT', uint32: 'INT UNSIGNED', int16: 'SMALLINT', uint16: 'SMALLINT UNSIGNED',
  int8: 'TINYINT', uint8: 'TINYINT UNSIGNED', float: 'FLOAT', string: 'TEXT'
} // prettier-ignore

/** Keeps one INSERT well below max_allowed_packet and the 65535 placeholder limit. */
const INSERT_CELLS = 40_000

const id = (name: string): string => '`' + name.replace(/`/g, '``') + '`'

/**
 * The DBC database: imports DBC files into one table each and exports them back.
 * Everything that writes runs as a job (one at a time), which reports its progress to
 * the window; status() only reads.
 */
export class DbcDatabase {
  private readonly db: DatabasePool
  private job: DbcJob | null = null
  private lastSent = 0
  private pending: NodeJS.Timeout | null = null

  constructor(private readonly settings: SettingsStore) {
    // No default database: it may not exist yet, so every query names it.
    this.db = new DatabasePool(settings, () => undefined)
  }

  private get name(): string {
    return this.settings.section('mysql').dbcDatabase
  }

  private get sourcePath(): string {
    return this.settings.section('clientData').dbcPath
  }

  private get exportPath(): string {
    return exportFolders(this.settings).dbc
  }

  private table(table: string): string {
    return `${id(this.name)}.${id(table)}`
  }

  // ── Status (read only) ──

  async status(): Promise<DbcStatus> {
    const status: DbcStatus = {
      database: this.name,
      sourcePath: this.sourcePath,
      exportPath: this.exportPath,
      exists: false,
      otherTables: [],
      tables: [],
      undefinedFiles: [],
      job: this.job
    }
    const files = await this.sourceFiles(status)
    const exported = await this.listFolder(this.exportPath)

    let tables = new Map<string, number>()
    try {
      const [schemas] = await this.db.pool().query<mysql.RowDataPacket[]>(sql('dbc.database_exists'), [this.name])
      status.exists = schemas.length > 0
      if (status.exists) tables = await this.rowCounts(status)
    } catch (err) {
      console.warn('DBC database:', err)
      status.mysqlError = errorText(err)
    }

    for (const def of dbcDefinitions()) {
      const file = files.get(def.file.toLowerCase())
      status.tables.push({
        file: def.file,
        table: def.table,
        fileRecords: file?.records ?? null,
        fileProblem: file ? file.problem : this.sourcePath ? 'Not in the DBC folder.' : undefined,
        tableRows: tables.get(def.table) ?? null,
        exported: exported.has(def.file.toLowerCase())
      })
    }
    return status
  }

  /** Records per file in the source folder, read from each file's header. */
  private async sourceFiles(status: DbcStatus): Promise<Map<string, { records: number | null; problem?: string }>> {
    const result = new Map<string, { records: number | null; problem?: string }>()
    if (!this.sourcePath) {
      status.sourceProblem = 'No DBC folder set. Choose it in Settings → Data Settings.'
      return result
    }
    let names: string[]
    try {
      names = (await readdir(this.sourcePath)).filter((n) => /\.dbc$/i.test(n))
    } catch (err) {
      console.warn('DBC folder:', err)
      status.sourceProblem = `The DBC folder ${this.sourcePath} can't be opened.`
      return result
    }
    if (!names.length) status.sourceProblem = `There are no .dbc files in ${this.sourcePath}.`
    await Promise.all(
      names.map(async (name) => {
        const def = dbcDefinitions().find((d) => d.file.toLowerCase() === name.toLowerCase())
        if (!def) {
          status.undefinedFiles.push(name)
          return
        }
        try {
          const handle = await open(join(this.sourcePath, name), 'r')
          try {
            const head = Buffer.alloc(20)
            const { bytesRead } = await handle.read(head, 0, 20, 0)
            const header = readHeader(head.subarray(0, bytesRead), name, (await handle.stat()).size)
            result.set(name.toLowerCase(), { records: header.records, problem: layoutProblem(header, def) })
          } finally {
            await handle.close()
          }
        } catch (err) {
          result.set(name.toLowerCase(), { records: null, problem: errorText(err) })
        }
      })
    )
    status.undefinedFiles.sort()
    return result
  }

  private async listFolder(path: string): Promise<Set<string>> {
    if (!path) return new Set()
    try {
      return new Set((await readdir(path)).map((n) => n.toLowerCase()))
    } catch {
      return new Set()
    }
  }

  /** Exact row counts of the DBC tables that exist, in one query. */
  private async rowCounts(status: DbcStatus): Promise<Map<string, number>> {
    const [rows] = await this.db.pool().query<mysql.RowDataPacket[]>(sql('dbc.tables'), [this.name])
    const existing = rows.map((r) => String(r.t).toLowerCase())
    status.otherTables = existing.filter((t) => t !== CHECKSUM_TABLE && !definitionForTable(t)).sort()
    const dbcTables = existing.filter((t) => definitionForTable(t))
    const counts = new Map<string, number>()
    if (!dbcTables.length) return counts
    const [result] = await this.db
      .pool()
      .query<mysql.RowDataPacket[]>(
        dbcTables.map((t) => sql('dbc.row_count', { name: mysqlString(t), table: this.table(t) })).join(' UNION ALL ')
      )
    for (const r of result) counts.set(String(r.t), Number(r.n))
    return counts
  }

  // ── Jobs ──

  currentJob(): DbcJob | null {
    return this.job
  }

  /** Imports DBC files into the database, creating it if needed. */
  import(options: DbcImportOptions): DbcJob {
    return this.run('import', 'Importing DBC files', async () => {
      if (!this.sourcePath) throw new Error('No DBC folder set. Choose it in Settings → Data Settings.')
      const files = await readdir(this.sourcePath).catch(() => {
        throw new Error(`The DBC folder ${this.sourcePath} can't be opened.`)
      })
      const present = new Set(files.map((f) => f.toLowerCase()))
      const defs = this.pick(options.tables).filter((d) => options.tables || present.has(d.file.toLowerCase()))
      const pool = this.db.pool()
      await pool.query(sql('dbc.create_database', { database: id(this.name) }))
      await this.ensureChecksumTable()
      const [rows] = await pool.query<mysql.RowDataPacket[]>(sql('dbc.tables'), [this.name])
      const existing = new Set(rows.map((r) => String(r.t).toLowerCase()))
      const job = this.job!
      job.total = defs.length
      let imported = 0
      let skipped = 0
      let failed = 0
      for (const def of defs) {
        job.current = def.file
        this.send()
        try {
          if (existing.has(def.table) && !options.replace) {
            skipped++
          } else {
            const path = join(this.sourcePath, def.file)
            if (!existsSync(path)) {
              this.log('warning', `${def.file}: not in the DBC folder, skipped.`)
              skipped++
            } else {
              const parsed = parseDbc(await readFile(path), def)
              for (const p of parsed.problems) this.log('warning', `${def.file}: ${p}`)
              await this.importTable(def, parsed.rows)
              this.log('ok', `${def.file}: ${parsed.rows.length} rows into ${def.table}.`)
              imported++
            }
          }
        } catch (err) {
          failed++
          this.log('error', `${def.file}: ${errorText(err)}`)
        }
        job.done++
        this.send()
      }
      const parts = [
        `${imported} imported`,
        skipped && `${skipped} already there, skipped`,
        failed && `${failed} failed`
      ]
      this.log(failed ? 'warning' : 'ok', `Done: ${parts.filter(Boolean).join(', ')}.`)
    })
  }

  /** Drops (if there) and creates the table, then inserts all rows in one transaction. */
  private async importTable(def: DbcDefinition, rows: DbcRow[]): Promise<void> {
    const pool = this.db.pool()
    await pool.query(sql('dbc.drop_table', { table: this.table(def.table) }))
    await pool.query(createTableSql(this.table(def.table), def))
    const columns = def.columns.map((c) => id(c.name)).join(', ')
    const floats = def.columns.flatMap((c, i) => (c.type === 'float' ? [i] : []))
    const perInsert = Math.max(1, Math.floor(INSERT_CELLS / def.columns.length))
    try {
      await this.db.transaction(async (conn) => {
        for (let start = 0; start < rows.length; start += perInsert) {
          const chunk = rows.slice(start, start + perInsert)
          // MySQL has no NaN or infinity (the warning was logged when reading).
          if (floats.length) for (const row of chunk) for (const i of floats) if (!Number.isFinite(row[i])) row[i] = 0
          await conn.query(sql('dbc.insert_rows', { table: this.table(def.table), columns }), [chunk])
        }
        await conn.query(sql('dbc.add_checksum', { table: this.table(CHECKSUM_TABLE) }), [def.table])
      })
    } catch (err) {
      // Don't leave a half-filled table behind: it would look imported.
      await pool.query(sql('dbc.drop_table', { table: this.table(def.table) })).catch(() => {})
      throw err
    }
  }

  /** Writes DBC files from the database into the export folder. */
  export(options: DbcExportOptions): DbcJob {
    return this.run('export', 'Exporting DBC files', async () => {
      const folder = this.exportPath
      await mkdir(folder, { recursive: true })
      await this.ensureChecksumTable()
      const defs = await this.importedOnly(this.pick(options.tables))
      const job = this.job!
      job.total = defs.length
      let written = 0
      let unchanged = 0
      let failed = 0
      for (const def of defs) {
        job.current = def.file
        this.send()
        try {
          const checksum = await this.checksum(def.table)
          if (
            options.onlyChanged &&
            checksum === (await this.storedChecksum(def.table)) &&
            existsSync(join(folder, def.file))
          ) {
            unchanged++
          } else {
            const data = buildDbc(def, await this.readRows(def))
            const target = join(folder, def.file)
            // Write next to it and rename, so a failed write never leaves half a file.
            await writeFile(target + '.tmp', data)
            await rename(target + '.tmp', target)
            await this.db
              .pool()
              .query(sql('dbc.set_checksum', { table: this.table(CHECKSUM_TABLE) }), [def.table, checksum])
            written++
          }
        } catch (err) {
          failed++
          this.log('error', `${def.file}: ${errorText(err)}`)
        }
        job.done++
        this.send()
      }
      const parts = [
        `${written} written to ${folder}`,
        unchanged && `${unchanged} unchanged, skipped`,
        failed && `${failed} failed`
      ]
      this.log(failed ? 'warning' : 'ok', `Done: ${parts.filter(Boolean).join(', ')}.`)
    })
  }

  /**
   * Builds each file from the database in memory and compares it with the source file.
   * Writes nothing; shows whether an export would give back the same files.
   */
  compare(tables?: string[]): DbcJob {
    return this.run('compare', 'Comparing the database with the DBC files', async () => {
      if (!this.sourcePath) throw new Error('No DBC folder set. Choose it in Settings → Data Settings.')
      const defs = await this.importedOnly(this.pick(tables))
      const job = this.job!
      job.total = defs.length
      const counts = { identical: 0, data: 0, differs: 0, failed: 0 }
      for (const def of defs) {
        job.current = def.file
        this.send()
        try {
          const path = join(this.sourcePath, def.file)
          if (!existsSync(path)) throw new Error('not in the DBC folder.')
          const result = compareDbc(def, await readFile(path), buildDbc(def, await this.readRows(def)))
          if (result.same === 'identical') counts.identical++
          else if (result.same === 'data') {
            counts.data++
            this.log('info', `${def.file}: same data; the string block is laid out differently.`)
          } else {
            counts.differs++
            this.log('warning', `${def.file}: differs. ${result.difference}`)
          }
        } catch (err) {
          counts.failed++
          this.log('error', `${def.file}: ${errorText(err)}`)
        }
        job.done++
        this.send()
      }
      const parts = [
        `${counts.identical} identical`,
        counts.data && `${counts.data} with the same data`,
        counts.differs && `${counts.differs} different`,
        counts.failed && `${counts.failed} failed`
      ]
      this.log(counts.differs || counts.failed ? 'warning' : 'ok', `Done: ${parts.filter(Boolean).join(', ')}.`)
    })
  }

  /** Drops the whole DBC database. Refuses if it holds tables that aren't DBC tables. */
  delete(): DbcJob {
    return this.run('delete', `Deleting the ${this.name} database`, async () => {
      const name = this.name
      const mysqlCfg = this.settings.section('mysql')
      const protectedNames = [
        ...PROTECTED_DATABASES,
        mysqlCfg.authDatabase,
        mysqlCfg.worldDatabase,
        mysqlCfg.charactersDatabase
      ].map((n) => n.toLowerCase())
      if (!name || protectedNames.includes(name.toLowerCase()))
        throw new Error(`"${name}" is not a DBC database; it won't be deleted from here.`)
      const [rows] = await this.db.pool().query<mysql.RowDataPacket[]>(sql('dbc.tables'), [name])
      const other = rows
        .map((r) => String(r.t).toLowerCase())
        .filter((t) => t !== CHECKSUM_TABLE && !definitionForTable(t))
      if (other.length)
        throw new Error(
          `${name} has tables that aren't DBC tables (${other.slice(0, 5).join(', ')}${other.length > 5 ? '…' : ''}); it won't be deleted from here.`
        )
      this.job!.total = 1
      await this.db.pool().query(sql('dbc.drop_database', { database: id(name) }))
      this.job!.done = 1
      this.log('ok', `Deleted the ${name} database (${rows.length} tables).`)
    })
  }

  // ── Item.dbc from item_template ──

  /** Compares item_template with the item table (Item.dbc). Only reads. */
  async itemSyncStatus(): Promise<ItemSyncStatus> {
    const status: ItemSyncStatus = {
      database: this.name,
      exportPath: this.exportPath,
      templateItems: 0,
      dbcItems: 0,
      missing: 0,
      different: 0,
      extra: 0,
      diffs: [],
      exported: (await this.listFolder(this.exportPath)).has('item.dbc'),
      job: this.job
    }
    try {
      const { templates, dbc, diffs } = await this.itemDiffs()
      status.templateItems = templates.length
      status.dbcItems = dbc.size
      const templateIds = new Set(templates.map((t) => t.id))
      status.extra = [...dbc.keys()].filter((id) => !templateIds.has(id)).length
      status.missing = diffs.filter((d) => !d.dbc).length
      status.different = diffs.length - status.missing
      status.diffs = diffs
    } catch (err) {
      console.warn('Item.dbc comparison:', err)
      status.problem = errorText(err)
    }
    return status
  }

  /** item_template rows, the item table, and the items that differ (missing ones first). */
  private async itemDiffs(): Promise<{
    templates: { id: number; name: string; quality: number; values: number[] }[]
    dbc: Map<number, number[]>
    diffs: ItemSyncDiff[]
  }> {
    const pool = this.db.pool()
    const [tables] = await pool.query<mysql.RowDataPacket[]>(sql('dbc.item_table_exists'), [this.name])
    if (!tables.length)
      throw new Error(
        `There is no item table in the ${this.name} database. Import Item.dbc on the Import/Export tab first.`
      )
    const world = this.settings.section('mysql').worldDatabase
    const [templateRows] = await pool.query<mysql.RowDataPacket[]>({
      sql: sql('dbc.item_template_values', {
        columns: ITEM_DBC_COLUMNS.map((c) => id(c.template)).join(', '),
        world: id(world)
      }),
      rowsAsArray: true
    })
    const [dbcRows] = await pool.query<mysql.RowDataPacket[]>({
      sql: sql('dbc.item_values', {
        columns: ITEM_DBC_COLUMNS.map((c) => id(c.dbc)).join(', '),
        table: this.table('item')
      }),
      rowsAsArray: true
    })
    const dbc = new Map<number, number[]>()
    for (const row of dbcRows as unknown as number[][]) dbc.set(Number(row[0]), row.slice(1).map(Number))
    const templates = (templateRows as unknown as (number | string)[][]).map((r) => ({
      id: Number(r[0]),
      name: String(r[1] ?? ''),
      quality: Number(r[2]),
      values: r.slice(3).map(Number)
    }))
    const missing: ItemSyncDiff[] = []
    const different: ItemSyncDiff[] = []
    for (const t of templates) {
      const current = dbc.get(t.id)
      const diff = { id: t.id, name: t.name, quality: t.quality, template: t.values, dbc: current ?? null }
      if (!current) missing.push(diff)
      else if (current.some((v, i) => v !== t.values[i])) different.push(diff)
    }
    return { templates, dbc, diffs: [...missing, ...different] }
  }

  /** Writes item_template's values into the item table: missing items, and optionally different ones. */
  syncItems(options: ItemSyncOptions): DbcJob {
    return this.run('items', 'Adding item_template to Item.dbc', async () => {
      const { diffs } = await this.itemDiffs()
      const rows = diffs.filter((d) => !d.dbc || options.updateDifferent)
      const added = rows.filter((d) => !d.dbc).length
      const job = this.job!
      job.total = rows.length
      this.send()
      const columns = ['id', ...ITEM_DBC_COLUMNS.map((c) => c.dbc)]
      const update = ITEM_DBC_COLUMNS.map((c) => `${id(c.dbc)} = VALUES(${id(c.dbc)})`).join(', ')
      await this.db.transaction(async (conn) => {
        for (let start = 0; start < rows.length; start += 5000) {
          const chunk = rows.slice(start, start + 5000)
          await conn.query(
            sql('dbc.upsert_items', { table: this.table('item'), columns: columns.map(id).join(', '), update }),
            [chunk.map((d) => [d.id, ...d.template])]
          )
          job.done = Math.min(rows.length, start + chunk.length)
          this.send()
        }
      })
      const skipped = diffs.length - rows.length
      const parts = [
        `${added.toLocaleString()} items added`,
        options.updateDifferent && `${(rows.length - added).toLocaleString()} updated`,
        skipped && `${skipped.toLocaleString()} with different values left as they were`
      ]
      this.log('ok', `Done: ${parts.filter(Boolean).join(', ')}. Export Item.dbc to use it in the client.`)
    })
  }

  // ── Helpers ──

  private pick(tables?: string[]): DbcDefinition[] {
    if (!tables) return dbcDefinitions()
    return tables.map((t) => {
      const def = definitionForTable(t)
      if (!def) throw new Error(`${t} is not a DBC table.`)
      return def
    })
  }

  private async importedOnly(defs: DbcDefinition[]): Promise<DbcDefinition[]> {
    const [rows] = await this.db.pool().query<mysql.RowDataPacket[]>(sql('dbc.tables'), [this.name])
    const existing = new Set(rows.map((r) => String(r.t).toLowerCase()))
    if (!existing.size) throw new Error(`The ${this.name} database doesn't exist or is empty. Import first.`)
    return defs.filter((d) => existing.has(d.table))
  }

  /** All rows of a table in export order. Floats are read as DOUBLE so no digits are lost. */
  private async readRows(def: DbcDefinition): Promise<DbcRow[]> {
    const select = def.columns
      .map((c) => (c.type === 'float' ? `CAST(${id(c.name)} AS DOUBLE)` : id(c.name)))
      .join(', ')
    const order = def.orderBy.map((o) => `${id(o.name)}${o.descending ? ' DESC' : ''}`).join(', ')
    const [rows] = await this.db.pool().query<mysql.RowDataPacket[]>({
      sql: sql('dbc.read_rows', { columns: select, table: this.table(def.table), order }),
      rowsAsArray: true
    })
    return rows as unknown as DbcRow[]
  }

  private async ensureChecksumTable(): Promise<void> {
    await this.db.pool().query(sql('dbc.create_checksum_table', { table: this.table(CHECKSUM_TABLE) }))
  }

  private async checksum(table: string): Promise<string> {
    const [rows] = await this.db
      .pool()
      .query<mysql.RowDataPacket[]>(sql('dbc.checksum_table', { table: this.table(table) }))
    return String(rows[0]?.Checksum ?? 0)
  }

  private async storedChecksum(table: string): Promise<string> {
    const [rows] = await this.db
      .pool()
      .query<mysql.RowDataPacket[]>(sql('dbc.stored_checksum', { table: this.table(CHECKSUM_TABLE) }), [table])
    return rows.length ? String(rows[0]!.checksum) : ''
  }

  /** Starts a job unless one is running. The job reports through this.job and send(). */
  private run(kind: DbcJobKind, title: string, work: () => Promise<void>): DbcJob {
    if (this.job && !this.job.finished) throw new Error(`Wait for "${this.job.title}" to finish.`)
    this.job = { kind, title, done: 0, total: 0, current: '', finished: false, log: [] }
    const started = Date.now()
    this.send(true)
    // Imports, deletes and the checksum bookkeeping are the app's own: "Save to SQL files" is for edits.
    void (kind === 'items' ? work() : recorder.directly(work))
      .catch((err) => {
        this.job!.error = errorText(err)
        this.log('error', this.job!.error)
      })
      .finally(() => {
        const job = this.job!
        job.finished = true
        job.current = ''
        this.log('info', `Took ${((Date.now() - started) / 1000).toFixed(1)} s.`)
        this.send(true)
      })
    return this.job
  }

  private log(level: DbcLogLine['level'], text: string): void {
    const log = this.job!.log
    log.push({ level, text })
    if (level === 'error') logApp('error', `dbc: ${this.job!.title}`, text)
    if (log.length > 2000) log.splice(0, log.length - 2000)
    this.send()
  }

  /** Sends the job to the window, at most every 100 ms unless `now`. */
  private send(now = false): void {
    const deliver = (): void => {
      this.pending = null
      this.lastSent = Date.now()
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(IpcChannel.dbcJobChanged, this.job)
    }
    if (now || Date.now() - this.lastSent > 100) {
      if (this.pending) clearTimeout(this.pending)
      deliver()
    } else if (!this.pending) this.pending = setTimeout(deliver, 100)
  }
}

const mysqlString = (s: string): string => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

function createTableSql(table: string, def: DbcDefinition): string {
  const columns = def.columns.map((c) => `${id(c.name)} ${SQL_TYPES[c.type]}`)
  let key = def.primaryKey
  if (!key.length) {
    columns.unshift(`${id(AUTO_ID)} BIGINT UNSIGNED NOT NULL AUTO_INCREMENT`)
    key = [AUTO_ID]
  }
  const keys = [`PRIMARY KEY (${key.map(id).join(', ')})`]
  def.uniqueKeys.forEach((k, i) => keys.push(`UNIQUE KEY ${id(`uk_${i}`)} (${k.map(id).join(', ')})`))
  return sql('dbc.create_table', { table, columns: [...columns, ...keys].join(', ') })
}
