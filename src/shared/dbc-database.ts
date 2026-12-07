/**
 * The DBC page: DBC files imported into a MySQL database (one table per file) and
 * exported back. Table layout is the same as DBCTool's, so the two can share a database.
 */

/** One DBC file and its table. */
export interface DbcTableStatus {
  /** File name, e.g. "Spell.dbc". */
  file: string
  /** Table name in the DBC database (lowercase), e.g. "spell". */
  table: string
  /** Records in the source file; null when the file is missing or unreadable. */
  fileRecords: number | null
  /** Why the file can't be used (missing, not a DBC, wrong record size…). */
  fileProblem?: string
  /** Rows in the table; null when the table doesn't exist. */
  tableRows: number | null
  /** The file exists in the export folder. */
  exported: boolean
}

export interface DbcStatus {
  /** Name of the DBC database (settings: mysql.dbcDatabase). */
  database: string
  sourcePath: string
  exportPath: string
  /** Why the source folder can't be used; unset when it's fine. */
  sourceProblem?: string
  /** MySQL couldn't be reached; nothing else about the database is known. */
  mysqlError?: string
  /** The database exists. */
  exists: boolean
  /** Tables in the database that aren't DBC tables (the database won't be deleted while there are any). */
  otherTables: string[]
  tables: DbcTableStatus[]
  /** DBC files in the source folder that have no definition, so can't be imported. */
  undefinedFiles: string[]
  job: DbcJob | null
}

export type DbcJobKind = 'import' | 'export' | 'compare' | 'delete' | 'items'

export interface DbcLogLine {
  level: 'info' | 'ok' | 'warning' | 'error'
  text: string
}

/** The running (or last finished) job. Sent to the page on every change. */
export interface DbcJob {
  kind: DbcJobKind
  title: string
  /** Tables finished so far, out of total. */
  done: number
  total: number
  /** What it's working on now. */
  current: string
  finished: boolean
  /** Set when the job stopped because of an error. */
  error?: string
  log: DbcLogLine[]
}

export interface DbcImportOptions {
  /** Tables to import (DbcTableStatus.table); all with a source file when omitted. */
  tables?: string[]
  /** Drop and re-import tables that already exist. Otherwise they are skipped. */
  replace: boolean
}

export interface DbcExportOptions {
  /** Tables to export; all imported tables when omitted. */
  tables?: string[]
  /** Skip tables whose data hasn't changed since they were last exported (dbc_checksum). */
  onlyChanged: boolean
}

/**
 * Item.dbc's columns (after id) and the item_template columns they're filled from. The client
 * shows a red "?" icon for items that aren't in its Item.dbc; adding them fixes that.
 * Layout: ItemEntry in DBCStructure.h.
 */
export const ITEM_DBC_COLUMNS = [
  { dbc: 'class', template: 'class', label: 'Class' },
  { dbc: 'subclass', template: 'subclass', label: 'Subclass' },
  { dbc: 'sound_override_subclass', template: 'SoundOverrideSubclass', label: 'Sound' },
  { dbc: 'material', template: 'Material', label: 'Material' },
  { dbc: 'display_id', template: 'displayid', label: 'Display' },
  { dbc: 'inventory_type', template: 'InventoryType', label: 'Inv. type' },
  { dbc: 'sheath', template: 'sheath', label: 'Sheath' }
] as const

/** An item_template row that Item.dbc is missing, or has different values for. */
export interface ItemSyncDiff {
  id: number
  name: string
  quality: number
  /** Values from item_template, in ITEM_DBC_COLUMNS order. */
  template: number[]
  /** Values in the item table, or null when the item isn't there. */
  dbc: number[] | null
}

export interface ItemSyncStatus {
  database: string
  exportPath: string
  /** Why the comparison couldn't be made (no DBC database, no item table, MySQL down…). */
  problem?: string
  templateItems: number
  dbcItems: number
  /** In item_template but not in Item.dbc: these show the "?" icon. */
  missing: number
  /** In both, with different values. */
  different: number
  /** In Item.dbc but not in item_template (left alone). */
  extra: number
  /** The missing and different items, missing first; at most ITEM_SYNC_LIST_LIMIT. */
  diffs: ItemSyncDiff[]
  /** Item.dbc is in the export folder. */
  exported: boolean
  job: DbcJob | null
}

export const ITEM_SYNC_LIST_LIMIT = 5000

export interface ItemSyncOptions {
  /** Also overwrite items that are in Item.dbc with item_template's values. Otherwise only missing ones are added. */
  updateDifferent: boolean
}
