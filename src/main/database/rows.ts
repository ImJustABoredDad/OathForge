import type { Row, TableDef, Value } from '@shared/schema'
import { validateValue } from '@shared/schema'

/** Keeps only the table's known columns from a database result row. */
export function pickRow(table: TableDef, raw: Record<string, unknown>): Row {
  const row: Row = {}
  for (const field of table.fields) {
    const value = raw[field.column]
    row[field.column] = value === undefined ? field.default : (value as Value)
  }
  return row
}

/**
 * Validates a row coming from the UI against the table definition and returns only the
 * known columns, ready for `INSERT … SET ?` / `UPDATE … SET ?`. Throws on the first bad value.
 */
export function sanitizeRow(table: TableDef, row: Row): Row {
  const clean: Row = {}
  for (const field of table.fields) {
    const value = row[field.column]
    if (value === undefined) throw new Error(`${table.name}: ${field.column} is missing.`)
    const error = validateValue(field, value)
    if (error) throw new Error(`${table.name}: ${error}`)
    clean[field.column] = value
  }
  return clean
}

/** The row without its primary key columns (for UPDATE … SET ?). */
export function withoutKey(table: TableDef, row: Row): Row {
  return Object.fromEntries(Object.entries(row).filter(([column]) => !table.key.includes(column)))
}
