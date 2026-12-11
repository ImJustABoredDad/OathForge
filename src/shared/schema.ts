/**
 * Describes database tables column by column. The same definitions drive the editor UI,
 * the validation (in the UI and again in the main process) and the SQL that is written.
 */
import type { LookupKind } from './lookups'

export type Value = number | string | null
export type Row = Record<string, Value>

/** Storage type of a column, matching MySQL. */
export type ColumnType = 'u8' | 'i8' | 'u16' | 'i16' | 'u32' | 'i32' | 'i64' | 'float' | 'text'

export const INT_RANGE: Record<Exclude<ColumnType, 'float' | 'text'>, [number, number]> = {
  u8: [0, 255],
  i8: [-128, 127],
  u16: [0, 65535],
  i16: [-32768, 32767],
  u32: [0, 4294967295],
  i32: [-2147483648, 2147483647],
  /** bigint, limited to what a JavaScript number holds exactly. */
  i64: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]
}

export interface Option {
  value: number | string
  label: string
  /** Longer explanation, shown as a tooltip. */
  hint?: string
  /** Very short label for compact controls (grid cells), e.g. "H1". */
  short?: string
}

/** How a column is edited. Defaults to a plain number or text box. */
export type Control =
  | { kind: 'number' }
  /** multiline: a growing text box for long texts (gossip, quest text). */
  | { kind: 'text'; suggest?: LookupKind; multiline?: boolean }
  | { kind: 'select'; options: Option[] }
  /** Choices depend on another column of the same row, e.g. item subclass on class. */
  | { kind: 'dependentSelect'; dependsOn: string; optionsBy: Record<number, Option[]> }
  /** Bitmask. `all` is a special value meaning every bit (e.g. AllowableClass -1). */
  | { kind: 'flags'; options: Option[]; all?: { value: number; label: string } }
  | { kind: 'bool' }
  | { kind: 'money' }
  /** `negative`: a negative value is an id of that kind, as -id (e.g. a game object in RequiredNpcOrGo). */
  | { kind: 'ref'; lookup: LookupKind; negative?: LookupKind }
  /** Space-separated list of ids, e.g. creature_template_addon.auras. */
  | { kind: 'idList'; lookup: LookupKind }

export interface FieldDef {
  column: string
  label: string
  type: ColumnType
  default: Value
  hint?: string
  nullable?: boolean
  /** For text columns. */
  maxLength?: number
  control?: Control
  /** Shown but never written (primary keys of existing rows). */
  readonly?: boolean
  /** Added by a plugin (a game version's column): the editor lists it under Other columns when no tab places it. */
  custom?: boolean
}

export interface TableDef {
  name: string
  /** Primary key columns. */
  key: string[]
  fields: FieldDef[]
  /**
   * The columns are the editor's own (one per slot, say), not the table's: writes don't match
   * them against the database's real columns (the code that writes the view maps them itself).
   */
  view?: true
}

export function fieldOf(table: TableDef, column: string): FieldDef {
  const field = table.fields.find((f) => f.column === column)
  if (!field) throw new Error(`${table.name} has no column ${column}`)
  return field
}

export function defaultRow(table: TableDef): Row {
  return Object.fromEntries(table.fields.map((f) => [f.column, f.default]))
}

/** Returns an error message, or null when the value fits the column. */
export function validateValue(field: FieldDef, value: Value): string | null {
  if (value === null) return field.nullable ? null : `${field.label} is required.`
  if (field.type === 'text') {
    if (typeof value !== 'string') return `${field.label} must be text.`
    if (field.maxLength !== undefined && value.length > field.maxLength)
      return `${field.label} can be at most ${field.maxLength} characters.`
    if (field.control?.kind === 'idList' && !/^\s*(\d+(\s+\d+)*)?\s*$/.test(value))
      return `${field.label} must be ids separated by spaces.`
    return null
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return `${field.label} must be a number.`
  if (field.type === 'float') return null
  const [min, max] = INT_RANGE[field.type]
  if (!Number.isInteger(value)) return `${field.label} must be a whole number.`
  if (value < min || value > max) return `${field.label} must be from ${min} to ${max}.`
  return null
}

/** Every validation error in a row, keyed by column. */
export function validateRow(table: TableDef, row: Row): Record<string, string> {
  const errors: Record<string, string> = {}
  for (const field of table.fields) {
    const error = validateValue(field, row[field.column] ?? null)
    if (error) errors[field.column] = error
  }
  return errors
}

/** A field's value as a number (0 when it isn't one). */
export const asNumber = (v: Value | undefined): number => (typeof v === 'number' ? v : 0)

/** A field's value as text ('' when it isn't text). */
export const asText = (v: Value | undefined): string => (typeof v === 'string' ? v : '')

/** One column of a table definition. */
export const col = (
  column: string,
  label: string,
  type: ColumnType,
  def: Value,
  extra: Partial<FieldDef> = {}
): FieldDef => ({ column, label, type, default: def, ...extra })

/** A value list from [value, label, hint] rows. */
export const optionList = (entries: [value: number | string, label: string, hint?: string][]): Option[] =>
  entries.map(([value, label, hint]) => ({ value, label, hint }))
