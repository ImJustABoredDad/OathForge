import { engine, setEngineDefault } from '../engine'
import { columnSize, type DbcColumn, type DbcDefinition } from './definitions'

/** A record's values in column order: numbers, and strings for string columns. */
export type DbcRow = (number | string)[]

const HEADER_SIZE = 20

export interface DbcHeader {
  records: number
  fields: number
  recordSize: number
  stringBlockSize: number
}

/** Reads the 20-byte header. `size` is the whole file's size, when `data` is only its start. */
export function readHeader(data: Buffer, file: string, size = data.length): DbcHeader {
  if (data.length < HEADER_SIZE) throw new Error(`${file} is empty or too short to be a DBC file.`)
  if (data.toString('ascii', 0, 4) !== 'WDBC') throw new Error(`${file} is not a DBC file (no WDBC header).`)
  const header = {
    records: data.readUInt32LE(4),
    fields: data.readUInt32LE(8),
    recordSize: data.readUInt32LE(12),
    stringBlockSize: data.readUInt32LE(16)
  }
  if (HEADER_SIZE + header.records * header.recordSize + header.stringBlockSize > size)
    throw new Error(`${file} is shorter than its header says (truncated file).`)
  return header
}

/** Checks that the definition describes the file; returns the problem, or undefined. */
export function layoutProblem(header: DbcHeader, def: DbcDefinition): string | undefined {
  if (header.recordSize !== def.recordSize)
    return `Records are ${header.recordSize} bytes but the definition describes ${def.recordSize}.`
  return undefined
}

function readValue(data: Buffer, offset: number, column: DbcColumn): number {
  switch (column.type) {
    case 'int32':
      return data.readInt32LE(offset)
    case 'uint32':
    case 'string':
      return data.readUInt32LE(offset)
    case 'float':
      return data.readFloatLE(offset)
    case 'int16':
      return data.readInt16LE(offset)
    case 'uint16':
      return data.readUInt16LE(offset)
    case 'int8':
      return data.readInt8(offset)
    case 'uint8':
      return data.readUInt8(offset)
  }
}

export interface ParsedDbc {
  rows: DbcRow[]
  /** Values that can't be stored in MySQL as they are (NaN floats, invalid UTF-8 text…). */
  problems: string[]
}

/** Reads every record of a DBC file, with string offsets replaced by the strings. */
export function defaultParseDbc(data: Buffer, def: DbcDefinition): ParsedDbc {
  const header = readHeader(data, def.file)
  const problem = layoutProblem(header, def)
  if (problem) throw new Error(`${def.file}: ${problem}`)

  const stringsStart = HEADER_SIZE + header.records * header.recordSize
  const stringsEnd = stringsStart + header.stringBlockSize
  const strings = new Map<number, string>()
  const problems: string[] = []
  const readString = (offset: number, record: number, column: DbcColumn): string => {
    const cached = strings.get(offset)
    if (cached !== undefined) return cached
    let value = ''
    if (offset >= header.stringBlockSize) {
      problems.push(`Record ${record}, ${column.name}: string offset ${offset} is outside the string block.`)
    } else {
      const start = stringsStart + offset
      const end = data.indexOf(0, start)
      const bytes = data.subarray(start, end === -1 || end > stringsEnd ? stringsEnd : end)
      value = bytes.toString('utf8')
      if (!Buffer.from(value, 'utf8').equals(bytes))
        problems.push(`Record ${record}, ${column.name}: text is not valid UTF-8 and will change.`)
    }
    strings.set(offset, value)
    return value
  }

  const rows: DbcRow[] = new Array(header.records)
  for (let r = 0; r < header.records; r++) {
    const row: DbcRow = new Array(def.columns.length)
    let offset = HEADER_SIZE + r * header.recordSize
    def.columns.forEach((column, c) => {
      const value = readValue(data, offset, column)
      if (column.type === 'string') row[c] = readString(value, r, column)
      else {
        if (!Number.isFinite(value))
          problems.push(`Record ${r}, ${column.name}: ${value} can't be stored in MySQL and will become 0.`)
        row[c] = value
      }
      offset += columnSize(column)
    })
    rows[r] = row
  }
  return {
    rows,
    problems: problems.slice(0, 20).concat(problems.length > 20 ? [`…and ${problems.length - 20} more.`] : [])
  }
}

function writeValue(data: Buffer, offset: number, column: DbcColumn, value: number): void {
  switch (column.type) {
    case 'int32':
      data.writeInt32LE(value | 0, offset)
      return
    case 'uint32':
    case 'string':
      data.writeUInt32LE(value >>> 0, offset)
      return
    case 'float':
      data.writeFloatLE(value, offset)
      return
    case 'int16':
      data.writeInt16LE((value << 16) >> 16, offset)
      return
    case 'uint16':
      data.writeUInt16LE(value & 0xffff, offset)
      return
    case 'int8':
      data.writeInt8((value << 24) >> 24, offset)
      return
    case 'uint8':
      data.writeUInt8(value & 0xff, offset)
  }
}

/**
 * Builds a DBC file from rows. Like the client's own files (and DBCTool), the string block
 * starts with an empty string and every distinct string is stored once.
 */
export function defaultBuildDbc(def: DbcDefinition, rows: DbcRow[]): Buffer {
  const stringParts: Buffer[] = [Buffer.alloc(1)]
  const stringOffsets = new Map<string, number>([['', 0]])
  let stringSize = 1
  const stringOffset = (value: string): number => {
    let offset = stringOffsets.get(value)
    if (offset === undefined) {
      const bytes = Buffer.from(value + '\0', 'utf8')
      offset = stringSize
      stringParts.push(bytes)
      stringSize += bytes.length
      stringOffsets.set(value, offset)
    }
    return offset
  }

  const records = Buffer.alloc(rows.length * def.recordSize)
  rows.forEach((row, r) => {
    let offset = r * def.recordSize
    def.columns.forEach((column, c) => {
      const value = row[c]
      if (column.type === 'string')
        writeValue(records, offset, column, stringOffset(value == null ? '' : String(value)))
      else
        writeValue(
          records,
          offset,
          column,
          typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0
        )
      offset += columnSize(column)
    })
  })

  const header = Buffer.alloc(HEADER_SIZE)
  header.write('WDBC', 0, 'ascii')
  header.writeUInt32LE(rows.length, 4)
  header.writeUInt32LE(def.columns.length, 8)
  header.writeUInt32LE(def.recordSize, 12)
  header.writeUInt32LE(stringSize, 16)
  return Buffer.concat([header, records, ...stringParts])
}

export type CompareResult =
  | { same: 'identical' }
  /** Same records and strings; only the layout of the string block differs. */
  | { same: 'data' }
  | { same: false; difference: string }

/** Compares two DBC files of the same definition. */
export function compareDbc(def: DbcDefinition, a: Buffer, b: Buffer): CompareResult {
  if (a.equals(b)) return { same: 'identical' }
  const left = parseDbc(a, def).rows
  const right = parseDbc(b, def).rows
  if (left.length !== right.length) return { same: false, difference: `${left.length} records vs ${right.length}.` }
  for (let r = 0; r < left.length; r++)
    for (let c = 0; c < def.columns.length; c++) {
      const x = left[r]![c]
      const y = right[r]![c]
      if (x !== y && !(Number.isNaN(x) && Number.isNaN(y)))
        return {
          same: false,
          difference: `Record ${r}, ${def.columns[c]!.name}: ${JSON.stringify(x)} vs ${JSON.stringify(y)}.`
        }
    }
  return { same: 'data' }
}

setEngineDefault('dbc.parse', defaultParseDbc)
setEngineDefault('dbc.build', defaultBuildDbc)

/** Reads every record of a DBC file, with the engine's reader (WDBC unless a plugin brings another format). */
export const parseDbc = (data: Buffer, def: DbcDefinition): ParsedDbc => engine('dbc.parse')(data, def)
/** Builds a DBC file from rows, with the engine's writer. */
export const buildDbc = (def: DbcDefinition, rows: DbcRow[]): Buffer => engine('dbc.build')(def, rows)
