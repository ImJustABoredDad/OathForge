import { closeSync, openSync, readSync, fstatSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { bunzip2 } from './bzip2'

/**
 * Reads files from an MPQ archive (the 3.3.5 client's Data\*.MPQ), format versions 1 and 2.
 * Only what the client's model and texture files need: zlib and bzip2 sectors, encrypted
 * files and single-unit files. Wave-file compressions (Huffman, ADPCM) and PKWARE implode
 * aren't used by those files and are reported as unsupported.
 */

const CRYPT_TABLE = (() => {
  const table = new Uint32Array(0x500)
  let seed = 0x00100001
  for (let i = 0; i < 0x100; i++) {
    for (let j = 0, index = i; j < 5; j++, index += 0x100) {
      seed = (seed * 125 + 3) % 0x2aaaab
      const high = (seed & 0xffff) << 16
      seed = (seed * 125 + 3) % 0x2aaaab
      table[index] = (high | (seed & 0xffff)) >>> 0
    }
  }
  return table
})()

enum HashType {
  Offset = 0,
  NameA = 1,
  NameB = 2,
  FileKey = 3
}

function hashString(text: string, type: HashType): number {
  let seed1 = 0x7fed7fed
  let seed2 = 0xeeeeeeee
  for (let i = 0; i < text.length; i++) {
    let ch = text.charCodeAt(i)
    if (ch >= 97 && ch <= 122)
      ch -= 32 // upper case
    else if (ch === 0x2f) ch = 0x5c // '/' → '\'
    seed1 = (CRYPT_TABLE[(type << 8) + ch]! ^ ((seed1 + seed2) >>> 0)) >>> 0
    seed2 = (ch + seed1 + seed2 + (seed2 << 5) + 3) >>> 0
  }
  return seed1
}

function decrypt(data: Buffer, key: number): void {
  let seed = 0xeeeeeeee
  const words = data.length >>> 2
  // Whole numbers at a time: an array's tables are half a million of them. Only a buffer that starts at one can be.
  const aligned = data.byteOffset % 4 === 0
  const at = aligned
    ? new Uint32Array(data.buffer, data.byteOffset, words)
    : new Uint32Array(new Uint8Array(data.subarray(0, words * 4)).buffer)
  for (let i = 0; i < words; i++) {
    seed = (seed + CRYPT_TABLE[0x400 + (key & 0xff)]!) >>> 0
    const value = (at[i]! ^ ((key + seed) >>> 0)) >>> 0
    at[i] = value
    key = ((((~key << 21) >>> 0) + 0x11111111) | (key >>> 11)) >>> 0
    seed = (value + seed + (seed << 5) + 3) >>> 0
  }
  if (!aligned) data.set(new Uint8Array(at.buffer, at.byteOffset, words * 4))
}

const FLAG_IMPLODE = 0x00000100
const FLAG_COMPRESS = 0x00000200
const FLAG_ENCRYPTED = 0x00010000
const FLAG_FIX_KEY = 0x00020000
const FLAG_DELETE_MARKER = 0x02000000
const FLAG_SINGLE_UNIT = 0x01000000
const FLAG_SECTOR_CRC = 0x04000000
const FLAG_EXISTS = 0x80000000

const HASH_EMPTY = 0xffffffff

interface Block {
  position: number
  compressedSize: number
  size: number
  flags: number
}

export class MpqArchive {
  private readonly fd: number
  private readonly base: number
  private readonly sectorSize: number
  /** nameA, nameB, locale|platform, blockIndex per entry. */
  private readonly hashes: Uint32Array
  /** position, compressedSize, size, flags per file; `highPositions`: the upper 16 bits of the positions. */
  private readonly blocks: Uint32Array
  private readonly highPositions: Buffer | null

  constructor(readonly path: string) {
    this.fd = openSync(path, 'r')
    try {
      const fileSize = fstatSync(this.fd).size
      let base = -1
      const head = Buffer.alloc(44)
      for (let offset = 0; offset + 32 <= fileSize; offset += 0x200) {
        this.readAt(head, offset)
        const magic = head.readUInt32LE(0)
        if (magic === 0x1a51504d) {
          base = offset
          break
        }
        if (magic === 0x1b51504d) {
          // User data header: points at the real header.
          offset += head.readUInt32LE(8) - 0x200
        }
      }
      if (base < 0) throw new Error(`${path} is not an MPQ archive.`)
      this.base = base
      const headerSize = head.readUInt32LE(4)
      const version = head.readUInt16LE(12)
      this.sectorSize = 512 << head.readUInt16LE(14)
      let hashPos = head.readUInt32LE(16)
      let blockPos = head.readUInt32LE(20)
      const hashCount = head.readUInt32LE(24)
      const blockCount = head.readUInt32LE(28)
      let hiBlockPos = 0
      if (version >= 1 && headerSize >= 44) {
        hiBlockPos = Number(head.readBigUInt64LE(32))
        hashPos += head.readUInt16LE(40) * 0x100000000
        blockPos += head.readUInt16LE(42) * 0x100000000
      }

      const hashData = Buffer.alloc(hashCount * 16)
      this.readAt(hashData, base + hashPos)
      decrypt(hashData, hashString('(hash table)', HashType.FileKey))
      this.hashes = new Uint32Array(hashData.buffer, hashData.byteOffset, hashCount * 4)

      const blockData = Buffer.alloc(blockCount * 16)
      this.readAt(blockData, base + blockPos)
      decrypt(blockData, hashString('(block table)', HashType.FileKey))
      let hi: Buffer | null = null
      if (hiBlockPos) {
        hi = Buffer.alloc(blockCount * 2)
        this.readAt(hi, base + hiBlockPos)
      }
      this.blocks = new Uint32Array(blockData.buffer, blockData.byteOffset, blockCount * 4)
      this.highPositions = hi
    } catch (err) {
      closeSync(this.fd)
      throw err
    }
  }

  close(): void {
    closeSync(this.fd)
  }

  private block(index: number): Block | undefined {
    const at = index * 4
    if (at + 3 >= this.blocks.length) return undefined
    return {
      position: this.blocks[at]! + (this.highPositions ? this.highPositions.readUInt16LE(index * 2) * 0x100000000 : 0),
      compressedSize: this.blocks[at + 1]!,
      size: this.blocks[at + 2]!,
      flags: this.blocks[at + 3]!
    }
  }

  /**
   * The block of a file: undefined when the archive doesn't have it, null when the
   * archive marks it as deleted (a patch removing a file from an earlier archive).
   */
  private find(name: string): Block | null | undefined {
    const count = this.hashes.length / 4
    if (!count) return undefined
    const a = hashString(name, HashType.NameA)
    const b = hashString(name, HashType.NameB)
    let found: Block | null | undefined
    for (let i = hashString(name, HashType.Offset) % count, n = 0; n < count; i = (i + 1) % count, n++) {
      const blockIndex = this.hashes[i * 4 + 3]!
      if (blockIndex === HASH_EMPTY) break
      if (this.hashes[i * 4] !== a || this.hashes[i * 4 + 1] !== b) continue
      const block = this.block(blockIndex)
      if (!block || !(block.flags & FLAG_EXISTS)) continue
      if (block.flags & FLAG_DELETE_MARKER) return null
      // Prefer the neutral locale (0), but take any.
      if ((this.hashes[i * 4 + 2]! & 0xffff) === 0) return block
      found ??= block
    }
    return found
  }

  /** undefined: not in this archive; null: deleted by this archive. */
  has(name: string): boolean | null {
    const block = this.find(name)
    return block === undefined ? false : block === null ? null : true
  }

  /** The file's bytes; undefined when it isn't in the archive, null when deleted. */
  read(name: string): Buffer | null | undefined {
    const block = this.find(name)
    if (!block) return block
    if (block.flags & FLAG_IMPLODE) throw new Error(`${name}: PKWARE-imploded files are not supported.`)

    let key = 0
    if (block.flags & FLAG_ENCRYPTED) {
      key = hashString(name.slice(Math.max(name.lastIndexOf('\\'), name.lastIndexOf('/')) + 1), HashType.FileKey)
      if (block.flags & FLAG_FIX_KEY) key = ((key + block.position) ^ block.size) >>> 0
    }
    const position = this.base + block.position

    if (block.flags & FLAG_SINGLE_UNIT) {
      const data = Buffer.alloc(block.compressedSize)
      this.readAt(data, position)
      if (key) decrypt(data, key)
      return block.flags & FLAG_COMPRESS && block.compressedSize < block.size
        ? decompress(data, block.size, name)
        : data
    }

    const sectors = Math.ceil(block.size / this.sectorSize)
    const out = Buffer.alloc(block.size)
    if (!(block.flags & FLAG_COMPRESS)) {
      const raw = Buffer.alloc(block.size)
      this.readAt(raw, position)
      if (key) {
        for (let s = 0; s < sectors; s++) {
          decrypt(raw.subarray(s * this.sectorSize, Math.min(block.size, (s + 1) * this.sectorSize)), key + s)
        }
      }
      return raw
    }

    const tableCount = sectors + 1 + (block.flags & FLAG_SECTOR_CRC ? 1 : 0)
    const table = Buffer.alloc(tableCount * 4)
    this.readAt(table, position)
    if (key) decrypt(table, (key - 1) >>> 0)
    // The sectors lie one after another: one read for all of them, instead of one for each 4 KB.
    const from = table.readUInt32LE(0)
    const packed = Buffer.allocUnsafe(Math.max(0, table.readUInt32LE(sectors * 4) - from))
    this.readAt(packed, position + from)
    for (let s = 0; s < sectors; s++) {
      const start = table.readUInt32LE(s * 4)
      const end = table.readUInt32LE(s * 4 + 4)
      const expected = Math.min(this.sectorSize, block.size - s * this.sectorSize)
      if (start < from || end < start || end - from > packed.length) throw new Error(`${name}: damaged sector table.`)
      const sector = packed.subarray(start - from, end - from)
      if (key) decrypt(sector, (key + s) >>> 0)
      const data = sector.length < expected ? decompress(sector, expected, name) : sector
      data.copy(out, s * this.sectorSize, 0, expected)
    }
    return out
  }

  private readAt(buffer: Buffer, position: number): void {
    let done = 0
    while (done < buffer.length) {
      const n = readSync(this.fd, buffer, done, buffer.length - done, position + done)
      if (n === 0) throw new Error(`${this.path}: unexpected end of file.`)
      done += n
    }
  }
}

function decompress(data: Buffer, size: number, name: string): Buffer {
  const mask = data[0]!
  let body = data.subarray(1)
  if (mask & 0x10) body = bunzip2(body)
  // Room for all of it at once (and a little more, so zlib sees it is done) instead of its usual 16 KB for each 4 KB.
  if (mask & 0x02) body = inflateSync(body, { chunkSize: Math.max(64, size + 64) })
  if (mask & ~0x12) throw new Error(`${name}: unsupported MPQ compression 0x${mask.toString(16)}.`)
  if (body.length < size) throw new Error(`${name}: decompressed to ${body.length} bytes, expected ${size}.`)
  return body
}
