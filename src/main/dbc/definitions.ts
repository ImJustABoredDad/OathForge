/// <reference types="vite/client" />
import { engine, setEngineDefault } from '../engine'
/**
 * Column definitions of every 3.3.5 DBC file, one meta/<name>.meta.json each, in
 * DBCTool's format (see meta/README.md for where they come from). They're bundled into
 * the build, so the app doesn't need the files at run time.
 */

export type DbcFieldType = 'int32' | 'uint32' | 'int16' | 'uint16' | 'int8' | 'uint8' | 'float' | 'string' | 'Loc'

export interface DbcMeta {
  file: string
  tableName?: string
  primaryKeys: string[]
  uniqueKeys?: string[][]
  sortOrder?: { name: string; direction: string }[]
  fields: { name: string; type: DbcFieldType; count?: number }[]
}

/** One 4-, 2- or 1-byte value of a record. A Loc field is 17 of them. */
export interface DbcColumn {
  name: string
  type: Exclude<DbcFieldType, 'Loc'>
}

/** A DBC definition, expanded into the columns of its table (and of its records). */
export interface DbcDefinition {
  file: string
  /** Table name: lowercase, as MySQL on Windows stores it. */
  table: string
  columns: DbcColumn[]
  /** Size of one record in the file, in bytes. */
  recordSize: number
  /** Primary key columns; empty means the table gets an `auto_id` key that keeps the file's order. */
  primaryKey: string[]
  uniqueKeys: string[][]
  /** ORDER BY for export: rows are written in this order. */
  orderBy: { name: string; descending: boolean }[]
}

/** The 16 locale slots and the flags field of a localized string (DBCTool's column suffixes). */
export const LOC_SUFFIXES = [
  'enus', 'kokr', 'frfr', 'dede', 'zhcn', 'zhtw', 'eses', 'esmx',
  'ruru', 'jajp', 'ptpt', 'itit', 'unused_1', 'unused_2', 'unused_3', 'unused_4', 'flags'
] // prettier-ignore

export const AUTO_ID = 'auto_id'

const SIZES: Record<DbcColumn['type'], number> = {
  int32: 4, uint32: 4, float: 4, string: 4, int16: 2, uint16: 2, int8: 1, uint8: 1
} // prettier-ignore

export const columnSize = (column: DbcColumn): number => SIZES[column.type]

/** A DBC definition from DBCTool's meta format (what a plugin's own layouts are written in). */
export function expandMeta(meta: DbcMeta): DbcDefinition {
  const columns: DbcColumn[] = []
  for (const field of meta.fields) {
    const count = field.count && field.count > 1 ? field.count : 1
    for (let i = 1; i <= count; i++) {
      const name = count > 1 ? `${field.name}_${i}` : field.name
      if (field.type === 'Loc')
        LOC_SUFFIXES.forEach((suffix, slot) =>
          columns.push({ name: `${name}_${suffix}`, type: slot === 16 ? 'uint32' : 'string' })
        )
      else if (field.type in SIZES) columns.push({ name, type: field.type })
      else throw new Error(`${meta.file}: unknown field type ${field.type}`)
    }
  }
  const names = new Set(columns.map((c) => c.name))
  const primaryKey = meta.primaryKeys.filter((k) => names.has(k))
  const orderBy = (meta.sortOrder ?? [])
    .filter((s) => names.has(s.name))
    .map((s) => ({ name: s.name, descending: s.direction.toUpperCase() === 'DESC' }))
  return {
    file: meta.file,
    table: (meta.tableName || meta.file.replace(/\.dbc$/i, '')).toLowerCase(),
    columns,
    recordSize: columns.reduce((size, c) => size + columnSize(c), 0),
    primaryKey,
    uniqueKeys: (meta.uniqueKeys ?? []).filter((k) => k.length && k.every((c) => names.has(c))),
    orderBy: orderBy.length
      ? orderBy
      : (primaryKey.length ? primaryKey : [AUTO_ID]).map((name) => ({ name, descending: false }))
  }
}

const files = import.meta.glob<DbcMeta>('./meta/*.meta.json', { eager: true, import: 'default' })

/** Every definition, by file name. */
export const DBC_DEFINITIONS: DbcDefinition[] = Object.values(files)
  .map(expandMeta)
  .sort((a, b) => a.file.localeCompare(b.file))

setEngineDefault('dbc.definitions', () => DBC_DEFINITIONS)

/** The DBC definitions in use: the app's 3.3.5 ones, with whatever a plugin added or replaced (engine 'dbc.definitions'). */
export const dbcDefinitions = (): DbcDefinition[] => engine('dbc.definitions')()

let lookupFor: DbcDefinition[] | null = null
let byFile = new Map<string, DbcDefinition>()
let byTable = new Map<string, DbcDefinition>()
function lookups(): void {
  const list = dbcDefinitions()
  if (list === lookupFor) return
  lookupFor = list
  byFile = new Map(list.map((d) => [d.file.toLowerCase(), d]))
  byTable = new Map(list.map((d) => [d.table, d]))
}

export const definitionForFile = (file: string): DbcDefinition | undefined => (
  lookups(),
  byFile.get(file.toLowerCase())
)
export const definitionForTable = (table: string): DbcDefinition | undefined => (
  lookups(),
  byTable.get(table.toLowerCase())
)
