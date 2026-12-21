import { readChunks } from './chunks'

/**
 * Puts an ADT together again with some of its pieces replaced: the texture list (MTEX), the liquids (MH2O), the
 * placements (MMDX…MODF), and
 * sub-chunks of some terrain chunks (MCLY, MCAL, MCCV, MCSH…). Those change size or are new, so what follows them
 * moves: the file is rebuilt chunk by chunk, every chunk copied as it was except the ones changed, and the offsets
 * that point into it (MHDR, MCIN, the MCNK headers) are made again. Anything the editor doesn't know stays as it
 * was, byte for byte.
 */

export const MCNK_HEADER = 128
const MHDR_OFFSETS = [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44]
/** Top-level chunks that can be replaced whole, with the MHDR field that holds their offset (in the files' order). */
export const TOP_CHUNKS = { MMDX: 12, MMID: 16, MWMO: 20, MWID: 24, MDDF: 28, MODF: 32, MH2O: 40 } as const
export type TopChunk = keyof typeof TOP_CHUNKS

/** MCNK header fields holding the offset of a sub-chunk (from the chunk's id). */
export const SUB_CHUNKS = {
  height: 0x14,
  normal: 0x18,
  layer: 0x1c,
  refs: 0x20,
  alpha: 0x24,
  shadow: 0x2c,
  sounds: 0x58,
  liquid: 0x60,
  colors: 0x74,
  lights: 0x78
} as const
export type SubChunk = keyof typeof SUB_CHUNKS

/** What changes in one terrain chunk. */
export interface ChunkChanges {
  /** Sub-chunks to put in place of the chunk's own (each with its 8-byte header); added at the end when it has none. */
  replace: Partial<Record<SubChunk, Buffer>>
  /** Last changes to the 128-byte header (flags, counts, sizes), after the offsets are set. */
  header?: (header: Buffer) => void
}

export interface AdtChanges {
  /** The new texture list. */
  textures?: string[]
  /** By chunk index (chunkY * 16 + chunkX). */
  chunks?: Map<number, ChunkChanges>
  /** MH2O's new data (without its 8-byte header); added before the first terrain chunk when the file has none. */
  water?: Buffer
  /** Other top-level chunks' new data (the placements: MMDX…MODF), the same way. */
  top?: Partial<Record<TopChunk, Buffer>>
}

export function rebuildAdt(data: Buffer, changes: AdtChanges): Buffer {
  const top = readChunks(data)
  const parts: Buffer[] = []
  /** Old chunk header position → where it is now. */
  const moved = new Map<number, number>()
  /** Old chunk header position → the chunk's size now with its 8-byte header (what MCIN lists). */
  const sizes = new Map<number, number>()
  let position = 0
  let end = 0
  /** Where each replaced or added top-level chunk is now. */
  const placed = new Map<TopChunk, number>()
  const replace = new Map<string, Buffer>(Object.entries(changes.top ?? {}) as [TopChunk, Buffer][])
  if (changes.water) replace.set('MH2O', changes.water)
  const present = new Set(top.map((c) => c.id))
  let inserted = false
  const add = (id: string, body: Buffer, old: number | null): void => {
    if (old !== null) {
      moved.set(old, position)
      sizes.set(old, 8 + body.length)
    }
    parts.push(chunkHeader(id, body.length), body)
    position += 8 + body.length
  }
  for (const c of top) {
    const old = c.start - 8
    let body = data.subarray(c.start, c.start + c.size)
    if (c.id === 'MCNK' && !inserted) {
      // The chunks the file doesn't have yet go before the first terrain chunk.
      inserted = true
      for (const id of Object.keys(TOP_CHUNKS) as TopChunk[]) {
        const bytes = replace.get(id)
        if (!bytes || present.has(id)) continue
        placed.set(id, position)
        add(id, bytes, null)
      }
    }
    const replaced = replace.get(c.id)
    if (c.id === 'MTEX' && changes.textures)
      body = Buffer.from(changes.textures.map((t) => `${t}\0`).join(''), 'latin1')
    else if (replaced && c.id in TOP_CHUNKS) {
      placed.set(c.id as TopChunk, position)
      body = replaced
    } else if (c.id === 'MCNK' && body.length >= MCNK_HEADER && changes.chunks) {
      const ix = body.readUInt32LE(4)
      const iy = body.readUInt32LE(8)
      const change = ix < 16 && iy < 16 ? changes.chunks.get(iy * 16 + ix) : undefined
      if (change) body = rebuildChunk(body, change)
    }
    add(c.id, body, old)
    end = c.start + c.size
  }
  if (end < data.length) parts.push(data.subarray(end)) // whatever trails the last chunk
  const out = Buffer.concat(parts)

  // Offsets that point at chunks: MHDR (from its data), MCIN (from the file start).
  for (const c of top) {
    const at = moved.get(c.start - 8)!
    if (c.id === 'MHDR') {
      for (const f of MHDR_OFFSETS) {
        if (f + 4 > c.size) continue
        const value = data.readUInt32LE(c.start + f)
        const target = value ? moved.get(c.start + value) : undefined
        if (target !== undefined) out.writeUInt32LE(target - (at + 8), at + 8 + f)
      }
      for (const [id, where] of placed)
        if (TOP_CHUNKS[id] + 4 <= c.size) out.writeUInt32LE(where - (at + 8), at + 8 + TOP_CHUNKS[id])
    } else if (c.id === 'MCIN') {
      for (let i = 0; i < 256 && i * 16 + 8 <= c.size; i++) {
        const o = c.start + i * 16
        const target = moved.get(data.readUInt32LE(o))
        if (target === undefined) continue
        out.writeUInt32LE(target, at + 8 + i * 16)
        out.writeUInt32LE(sizes.get(data.readUInt32LE(o))!, at + 8 + i * 16 + 4)
      }
    }
  }
  return out
}

/** One MCNK's data (header and sub-chunks) with some sub-chunks replaced or added. */
function rebuildChunk(body: Buffer, change: ChunkChanges): Buffer {
  const header = Buffer.from(body.subarray(0, MCNK_HEADER))

  // Cut the sub-chunks apart by the offsets in the header (counted from the chunk's id, 8 bytes before the data).
  const names = new Map<number, SubChunk[]>()
  for (const name of Object.keys(SUB_CHUNKS) as SubChunk[]) {
    const at = header.readUInt32LE(SUB_CHUNKS[name]) - 8
    if (at >= MCNK_HEADER && at <= body.length) names.set(at, [...(names.get(at) ?? []), name])
  }
  const starts = [...names.keys()].sort((a, b) => a - b)

  const parts: Buffer[] = [header]
  const where = new Map<SubChunk, number>()
  let size = MCNK_HEADER
  const put = (chunkNames: SubChunk[], bytes: Buffer): void => {
    for (const name of chunkNames) where.set(name, size + 8)
    parts.push(bytes)
    size += bytes.length
  }
  if (starts.length && starts[0]! > MCNK_HEADER) put([], Buffer.from(body.subarray(MCNK_HEADER, starts[0])))
  else if (!starts.length && body.length > MCNK_HEADER) put([], Buffer.from(body.subarray(MCNK_HEADER)))
  starts.forEach((start, i) => {
    const group = names.get(start)!
    const stop = i + 1 < starts.length ? starts[i + 1]! : body.length
    const replaced = group.find((g) => change.replace[g])
    if (!replaced) return put(group, Buffer.from(body.subarray(start, stop)))
    put([replaced], change.replace[replaced]!)
    // Another sub-chunk the header points at the same place (an empty one) keeps the bytes that were there.
    const others = group.filter((g) => g !== replaced)
    if (others.length) put(others, Buffer.from(body.subarray(start, stop)))
  })
  for (const [name, bytes] of Object.entries(change.replace) as [SubChunk, Buffer][])
    if (!where.has(name)) put([name], bytes)

  for (const [name, at] of where) header.writeUInt32LE(at, SUB_CHUNKS[name])
  change.header?.(header)
  return Buffer.concat(parts, size)
}

/** A chunk with its 8-byte header (the id stored backwards, as the files do). */
export function withHeader(id: string, body: Buffer): Buffer {
  return Buffer.concat([chunkHeader(id, body.length), body])
}

function chunkHeader(id: string, size: number): Buffer {
  const head = Buffer.alloc(8)
  head.write(id.split('').reverse().join(''), 0, 'latin1')
  head.writeUInt32LE(size, 4)
  return head
}
