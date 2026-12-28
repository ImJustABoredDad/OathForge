import type { Row, TableDef, Value } from '@shared/schema'
import { validateValue } from '@shared/schema'
import { decodeRow, encodeRow, virtualColumns } from './row-codec'
import { columnsOf } from './schema-cache'

const isValue = (v: unknown): v is Value => v === null || typeof v === 'number' || typeof v === 'string'

/**
 * The table's known columns from a database result row, plus any other column the database
 * has (a value the definition doesn't describe): those travel with the record unchanged.
 */
export function pickRow(table: TableDef, source: Record<string, unknown>): Row {
  const raw = decodeRow(table.name, source)
  const row: Row = {}
  for (const field of table.fields) {
    const value = raw[field.column]
    row[field.column] = value === undefined ? field.default : (value as Value)
  }
  const known = new Set(table.fields.map((f) => f.column))
  for (const [column, value] of Object.entries(raw)) if (!known.has(column) && isValue(value)) row[column] = value
  return row
}

/**
 * Validates a row coming from the UI against the table definition and returns the columns to
 * write, ready for `INSERT … SET ?` / `UPDATE … SET ?`. Throws on the first bad value.
 * When the database's columns are known (schema-cache.ts) the result follows them: a defined
 * column the table doesn't have is left out (unless the server keeps it some other way, see row-codec.ts),
 * and an undefined one it does have is kept as it came.
 */
export function sanitizeRow(table: TableDef, row: Row): Row {
  // A view's columns aren't the table's, so the real columns say nothing about them.
  const actual = table.view ? undefined : columnsOf(table.name)
  const virtual = actual && virtualColumns(table.name, actual)
  const clean: Row = {}
  for (const field of table.fields) {
    if (actual && !actual.has(field.column.toLowerCase()) && !virtual!.has(field.column)) continue
    const value = row[field.column]
    if (value === undefined) throw new Error(`${table.name}: ${field.column} is missing.`)
    const error = validateValue(field, value)
    if (error) throw new Error(`${table.name}: ${error}`)
    clean[field.column] = value
  }
  if (actual) {
    const defined = new Set(table.fields.map((f) => f.column))
    for (const [column, value] of Object.entries(row))
      if (!defined.has(column) && actual.has(column.toLowerCase()) && isValue(value)) clean[column] = value
  }
  return actual ? encodeRow(table.name, actual, clean) : clean
}

/** The row without its primary key columns (for UPDATE … SET ?). */
export function withoutKey(table: TableDef, row: Row): Row {
  return Object.fromEntries(Object.entries(row).filter(([column]) => !table.key.includes(column)))
}
