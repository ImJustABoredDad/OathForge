import { readFileSync } from 'node:fs'
import { engine, setEngineDefault, type DbcReader } from '../engine'

/**
 * Reads a WDBC file (the 3.3.5 client database format): a 20-byte header, fixed-size
 * records of 4-byte fields, then a block of zero-terminated strings.
 */
export class WdbcFile implements DbcReader {
  readonly records: number
  readonly fields: number
  private readonly recordSize: number
  private readonly stringsOffset: number

  private constructor(
    private readonly data: Buffer,
    readonly path: string
  ) {
    if (data.toString('ascii', 0, 4) !== 'WDBC') throw new Error(`${path} is not a DBC file.`)
    this.records = data.readUInt32LE(4)
    this.fields = data.readUInt32LE(8)
    this.recordSize = data.readUInt32LE(12)
    this.stringsOffset = 20 + this.records * this.recordSize
  }

  static open(path: string): WdbcFile {
    return new WdbcFile(readFileSync(path), path)
  }

  /** A DBC file already in memory (e.g. read from an MPQ archive). */
  static from(data: Buffer, path: string): WdbcFile {
    return new WdbcFile(data, path)
  }

  uint(record: number, field: number): number {
    return this.data.readUInt32LE(this.offset(record, field))
  }

  float(record: number, field: number): number {
    return this.data.readFloatLE(this.offset(record, field))
  }

  string(record: number, field: number): string {
    const start = this.stringsOffset + this.uint(record, field)
    const end = this.data.indexOf(0, start)
    return this.data.toString('utf8', start, end === -1 ? undefined : end)
  }

  /** Localized string: the first non-empty of the 16 locale slots starting at `field`. */
  localized(record: number, field: number): string {
    for (let i = 0; i < 16; i++) {
      const value = this.string(record, field + i)
      if (value) return value
    }
    return ''
  }

  private offset(record: number, field: number): number {
    return 20 + record * this.recordSize + field * 4
  }
}

setEngineDefault('dbc.open', (path) => WdbcFile.open(path))
setEngineDefault('dbc.from', (data, path) => WdbcFile.from(data, path))

/** A DBC file, read by whatever the engine has for it (WDBC unless a plugin brings another format). */
export type DbcFile = DbcReader
export const DbcFile = {
  open: (path: string): DbcReader => engine('dbc.open')(path),
  from: (data: Buffer, path: string): DbcReader => engine('dbc.from')(data, path)
}
