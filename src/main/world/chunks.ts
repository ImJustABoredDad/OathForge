/** IFF-style chunks of WDT/ADT/WMO files: 4-byte id (stored reversed, "REVM" = MVER), 4-byte size, data. */
export interface Chunk {
  id: string
  /** Offset of the data (after the 8-byte header). */
  start: number
  size: number
}

export function readChunks(data: Buffer, from = 0, to = data.length): Chunk[] {
  const out: Chunk[] = []
  let o = from
  while (o + 8 <= to) {
    const id = String.fromCharCode(data[o + 3]!, data[o + 2]!, data[o + 1]!, data[o]!)
    const size = data.readUInt32LE(o + 4)
    out.push({ id, start: o + 8, size: Math.min(size, to - o - 8) })
    o += 8 + size
  }
  return out
}

/** Zero-terminated strings of a string block (MTEX, MMDX, MWMO…), keyed by their offset. */
export function stringBlock(data: Buffer, chunk: Chunk | undefined): Map<number, string> {
  const out = new Map<number, string>()
  if (!chunk) return out
  let start = chunk.start
  const end = chunk.start + chunk.size
  for (let o = start; o < end; o++) {
    if (data[o] !== 0) continue
    if (o > start) out.set(start - chunk.start, data.toString('latin1', start, o))
    start = o + 1
  }
  if (start < end) out.set(start - chunk.start, data.toString('latin1', start, end))
  return out
}

/** The strings of a block in order (MTEX lists textures by index, not offset). */
export function stringList(data: Buffer, chunk: Chunk | undefined): string[] {
  return [...stringBlock(data, chunk).values()]
}
