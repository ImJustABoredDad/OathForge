import { readChunks } from './chunks'
import type { TerrainEdit } from '@shared/world-edit'
import { AdtWriteError } from './adt-write-error'
import { textureChanges } from './adt-textures'
import { rebuildAdt, withHeader, type AdtChanges, type ChunkChanges } from './adt-rebuild'
import { writeWater } from './adt-water'
import { objectChanges } from './adt-objects'

export { AdtWriteError }

/**
 * Writes edited terrain back into an ADT: the file as it was read, with only each chunk's heights (MCVT) and
 * normals (MCNR) replaced, and its hole mask and area id when those were edited. Painted texture layers
 * (adt-textures.ts), vertex colours (MCCV), shadows (MCSH) and liquids (MH2O, adt-water.ts) can change size or be
 * new, and so can placed models and WMOs (adt-objects.ts), so adt-rebuild.ts puts the file together again for them
 * and moves what follows. Everything else (flags, chunks this editor doesn't know) is copied through byte for byte, so editing can't lose any of it.
 */

const VERTS_PER_CHUNK = 145
const MCNK_HEADER = 128
/** MCNK flag: the holes are an 8 × 8 bit mask (later clients), not 4 × 4. */
const HIGH_RES_HOLES = 0x10000
/** MCNK flag: players can't walk onto the chunk (Noggit's impass). */
const IMPASS = 0x2
/** MCNK flags: the chunk has a shadow map (MCSH), vertex colours (MCCV). */
const HAS_SHADOW = 0x1
const HAS_COLORS = 0x40

/**
 * `original` patched with `edit`'s heights and normals. Heights are stored relative to the chunk's base height
 * (the z in its MCNK header, kept as it is); normals go from render space back to the ADT's (world X, world Y, up).
 * Throws when a chunk has no MCVT (nothing to put the heights in).
 */
export function patchTerrain(original: Buffer, edit: TerrainEdit, options: { bigAlpha?: boolean } = {}): Buffer {
  const data = Buffer.from(original) // the caller's copy stays as it was
  if (edit.heights.length < 256 * VERTS_PER_CHUNK || edit.normals.length < 256 * VERTS_PER_CHUNK * 3)
    throw new AdtWriteError(`Tile ${edit.x}_${edit.y}: the edited heights or normals are too short.`)
  let patched = 0
  for (const mcnk of readChunks(data)) {
    if (mcnk.id !== 'MCNK') continue
    const h = mcnk.start
    if (h + MCNK_HEADER > data.length) continue
    const ix = data.readUInt32LE(h + 4)
    const iy = data.readUInt32LE(h + 8)
    if (ix > 15 || iy > 15) continue
    const base = h - 8 // offsets in the header count from the chunk's id
    const baseHeight = data.readFloatLE(h + 0x70)
    const first = (iy * 16 + ix) * VERTS_PER_CHUNK
    const mcvt = subchunk(data, base, data.readUInt32LE(h + 0x14), 'MCVT', VERTS_PER_CHUNK * 4)
    if (mcvt < 0) throw new AdtWriteError(`Tile ${edit.x}_${edit.y}: chunk ${ix},${iy} has no height data.`)
    // Only what changed is written: a height or normal that reads back as the edit holds is left alone, so a chunk
    // nobody touched stays byte for byte (and no float rounding creeps into it).
    for (let i = 0; i < VERTS_PER_CHUNK; i++) {
      const was = Math.fround(baseHeight + data.readFloatLE(mcvt + i * 4))
      if (edit.heights[first + i] !== was) data.writeFloatLE(edit.heights[first + i]! - baseHeight, mcvt + i * 4)
    }
    const mcnr = subchunk(data, base, data.readUInt32LE(h + 0x18), 'MCNR', VERTS_PER_CHUNK * 3)
    if (mcnr >= 0) {
      for (let i = 0; i < VERTS_PER_CHUNK; i++) {
        const n = (first + i) * 3
        // Render (x, y, z) = (−world Y, up, −world X): stored order is world X, world Y, up.
        setNormal(data, mcnr + i * 3, clamp(-edit.normals[n + 2]!))
        setNormal(data, mcnr + i * 3 + 1, clamp(-edit.normals[n]!))
        setNormal(data, mcnr + i * 3 + 2, clamp(edit.normals[n + 1]!))
      }
    }
    if (edit.areaIds) {
      if (edit.areaIds.length < 256)
        throw new AdtWriteError(`Tile ${edit.x}_${edit.y}: the edited area ids are too short.`)
      data.writeUInt32LE(edit.areaIds[iy * 16 + ix]! >>> 0, h + 0x34)
    }
    if (edit.impass) {
      if (edit.impass.length < 256)
        throw new AdtWriteError(`Tile ${edit.x}_${edit.y}: the edited impass flags are too short.`)
      const was = data.readUInt32LE(h)
      const now = edit.impass[iy * 16 + ix] ? was | IMPASS : was & ~IMPASS
      if (now !== was) data.writeUInt32LE(now >>> 0, h)
    }
    // Low-resolution holes only (3.3.5); a chunk flagged as having high-resolution holes keeps what it had.
    if (edit.holes && !(data.readUInt32LE(h) & HIGH_RES_HOLES)) {
      if (edit.holes.length < 256) throw new AdtWriteError(`Tile ${edit.x}_${edit.y}: the edited holes are too short.`)
      data.writeUInt16LE(edit.holes[iy * 16 + ix]! & 0xffff, h + 0x3c)
    }
    patched++
  }
  if (!patched) throw new AdtWriteError(`Tile ${edit.x}_${edit.y}: the file has no terrain chunks.`)
  const label = `Tile ${edit.x}_${edit.y}`
  const changes: AdtChanges = { chunks: new Map() }
  const chunk = (index: number): ChunkChanges => {
    let c = changes.chunks!.get(index)
    if (!c) changes.chunks!.set(index, (c = { replace: {} }))
    return c
  }
  const then = (c: ChunkChanges, more: (header: Buffer) => void): void => {
    const before = c.header
    c.header = (header) => {
      before?.(header)
      more(header)
    }
  }
  if (edit.paint) {
    const painted = textureChanges(data, edit.paint, label, options.bigAlpha)
    changes.textures = painted.textures
    for (const [index, c] of painted.chunks) changes.chunks!.set(index, c)
  }
  for (const c of edit.colors ?? []) {
    if (c.chunk < 0 || c.chunk > 255 || c.colors.length < VERTS_PER_CHUNK * 4)
      throw new AdtWriteError(`${label}: chunk ${c.chunk} has bad vertex colours.`)
    // Stored as B, G, R, A.
    const body = Buffer.alloc(VERTS_PER_CHUNK * 4)
    for (let i = 0; i < VERTS_PER_CHUNK; i++) {
      body[i * 4] = c.colors[i * 4 + 2]!
      body[i * 4 + 1] = c.colors[i * 4 + 1]!
      body[i * 4 + 2] = c.colors[i * 4]!
      body[i * 4 + 3] = c.colors[i * 4 + 3]!
    }
    const target = chunk(c.chunk)
    target.replace.colors = withHeader('MCCV', body)
    then(target, (header) => header.writeUInt32LE((header.readUInt32LE(0) | HAS_COLORS) >>> 0, 0))
  }
  for (const s of edit.shadows ?? []) {
    if (s.chunk < 0 || s.chunk > 255 || s.shadow.length < 4096)
      throw new AdtWriteError(`${label}: chunk ${s.chunk} has a bad shadow map.`)
    const body = Buffer.alloc(512)
    for (let p = 0; p < 4096; p++) if (s.shadow[p]) body[p >> 3]! |= 1 << (p & 7)
    const target = chunk(s.chunk)
    target.replace.shadow = withHeader('MCSH', body)
    then(target, (header) => {
      header.writeUInt32LE((header.readUInt32LE(0) | HAS_SHADOW) >>> 0, 0)
      header.writeUInt32LE(512, 0x30) // sizeShadow: the map's bytes, without the sub-chunk's header
    })
  }
  if (edit.water) changes.water = writeWater(edit.water, label)
  if (edit.objects) {
    const placed = objectChanges(edit.objects, label)
    changes.top = placed.top
    for (const [index, c] of placed.chunks) {
      const target = chunk(index)
      target.replace.refs = c.replace.refs!
      then(target, c.header!)
    }
  }
  if (!changes.textures && !changes.water && !changes.top && !changes.chunks!.size) return data
  return rebuildAdt(data, changes)
}

/** Start of a sub-chunk's data (after its 8-byte header), or −1 when it isn't there as `id` with `minSize` bytes. */
function subchunk(data: Buffer, base: number, offset: number, id: string, minSize: number): number {
  if (!offset) return -1
  const at = base + offset
  if (at + 8 + minSize > data.length) return -1
  const tag = String.fromCharCode(data[at + 3]!, data[at + 2]!, data[at + 1]!, data[at]!)
  return tag === id && data.readUInt32LE(at + 4) >= minSize ? at + 8 : -1
}

/** Writes a normal's byte unless the byte already reads as that value (the reader turns −128 into −127). */
function setNormal(data: Buffer, at: number, value: number): void {
  const has = data.readInt8(at)
  if ((has < -127 ? -127 : has) !== value) data.writeInt8(value, at)
}

const clamp = (v: number): number => Math.max(-127, Math.min(127, Math.round(v)))
