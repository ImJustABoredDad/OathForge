import type { ChunkTextureEdit, TextureEdit } from '@shared/world-edit'
import { AdtWriteError } from './adt-write-error'
import { MCNK_HEADER, SUB_CHUNKS, rebuildAdt, withHeader, type ChunkChanges } from './adt-rebuild'
import { readChunks } from './chunks'

/**
 * Painted texture layers as changes to an ADT (adt-rebuild.ts writes them): the tile's texture list (MTEX) and each
 * painted chunk's layer table (MCLY) and alpha maps (MCAL), with the header fields that go with them.
 */

/** MCLY flags. */
export const LAYER_USE_ALPHA = 0x100
export const LAYER_ALPHA_COMPRESSED = 0x200
/** MCNK flag: the last row and column of a 4-bit alpha map are stored, not copied from the row and column before. */
const DO_NOT_FIX_ALPHA = 0x8000
/** MCNK header: the layer whose ground effect grows in each cell of an 8 × 8 grid (2 bits a cell). */
const LOW_QUALITY_MAP = 0x40
/** MCNK header: the cells where no ground effect grows (a bit a cell, a byte a row). */
const NO_EFFECT_MAP = 0x50

/**
 * How the alpha maps are stored. The tile's own way is kept so the client is never given a kind of map it hasn't
 * got in that file already: run-length compressed when any layer of the tile is, else 8-bit when the map's WDT says
 * so (MPHD flag 0x4), else the original 4 bits a pixel.
 */
export type AlphaFormat = 'compressed' | 'big' | 'packed'

/** The changes that write `paint` into `data`. `bigAlpha`: the map's WDT has 8-bit alpha maps. */
export function textureChanges(
  data: Buffer,
  paint: TextureEdit,
  label: string,
  bigAlpha = false
): { textures: string[]; chunks: Map<number, ChunkChanges> } {
  const top = readChunks(data)
  if (!top.some((c) => c.id === 'MTEX')) throw new AdtWriteError(`${label}: the file has no texture list.`)
  const format: AlphaFormat = usesCompressedAlpha(data, top) ? 'compressed' : bigAlpha ? 'big' : 'packed'
  const chunks = new Map<number, ChunkChanges>()
  for (const edit of paint.chunks) {
    const n = edit.textures.length
    if (n < 1 || n > 4 || edit.flags.length < n || edit.effects.length < n || edit.alpha.length < (n - 1) * 4096)
      throw new AdtWriteError(`${label}: chunk ${edit.chunk} has a bad layer list.`)
    const { mcly, mcal } = layerChunks(edit, format)
    chunks.set(edit.chunk, {
      replace: { layer: mcly, alpha: mcal },
      header: (header) => {
        header.writeUInt32LE(n, 0x0c)
        // 4-bit maps are 63 × 63 pixels the client stretches to 64 × 64 (the last row and column copy the ones
        // before) unless the chunk says not to: painted maps keep every pixel they have.
        if (format === 'packed') header.writeUInt32LE((header.readUInt32LE(0) | DO_NOT_FIX_ALPHA) >>> 0, 0)
        header.writeUInt32LE(mcal.length, 0x28) // sizeAlpha counts the chunk's own header
        if (edit.cells) cellMap(header, edit.cells, n)
        else lowQualityMap(header, edit)
        if (edit.noEffect) noEffectMap(header, edit.noEffect)
      }
    })
  }
  return { textures: paint.textures, chunks }
}

/** The MCLY and MCAL chunks (with their headers) for a chunk's layers. */
function layerChunks(edit: ChunkTextureEdit, format: AlphaFormat): { mcly: Buffer; mcal: Buffer } {
  const n = edit.textures.length
  const layers = Buffer.alloc(n * 16)
  const maps: Buffer[] = []
  let offset = 0
  for (let l = 0; l < n; l++) {
    // Layer 0 has no alpha map; the others have one.
    let flags = edit.flags[l]! & ~(LAYER_USE_ALPHA | LAYER_ALPHA_COMPRESSED)
    let at = 0
    if (l > 0) {
      const map = edit.alpha.subarray((l - 1) * 4096, l * 4096)
      const stored = format === 'compressed' ? compressAlpha(map) : format === 'big' ? Buffer.from(map) : packAlpha(map)
      flags |= LAYER_USE_ALPHA | (format === 'compressed' ? LAYER_ALPHA_COMPRESSED : 0)
      at = offset
      maps.push(stored)
      offset += stored.length
    }
    layers.writeUInt32LE(edit.textures[l]!, l * 16)
    layers.writeUInt32LE(flags >>> 0, l * 16 + 4)
    layers.writeUInt32LE(at, l * 16 + 8)
    layers.writeUInt32LE(edit.effects[l]! >>> 0, l * 16 + 12)
  }
  return { mcly: withHeader('MCLY', layers), mcal: withHeader('MCAL', Buffer.concat(maps)) }
}

/** True when any layer in the file has a run-length compressed alpha map. */
function usesCompressedAlpha(data: Buffer, top: ReturnType<typeof readChunks>): boolean {
  for (const c of top) {
    if (c.id !== 'MCNK' || c.size < MCNK_HEADER) continue
    const n = Math.min(4, data.readUInt32LE(c.start + 0x0c))
    const layers = c.start - 8 + data.readUInt32LE(c.start + SUB_CHUNKS.layer) + 8
    for (let l = 0; l < n; l++) {
      const o = layers + l * 16
      if (o + 8 <= data.length && data.readUInt32LE(o + 4) & LAYER_ALPHA_COMPRESSED) return true
    }
  }
  return false
}

/** The 64 × 64 map as 4 bits a pixel, the first pixel in the low half of each byte. */
export function packAlpha(map: Uint8Array): Buffer {
  const out = Buffer.alloc(2048)
  for (let i = 0; i < 2048; i++) out[i] = Math.round(map[i * 2]! / 17) | (Math.round(map[i * 2 + 1]! / 17) << 4)
  return out
}

/**
 * The 64 × 64 alpha map as the client's run-length format: a byte's top bit picks fill (repeat the next byte) or copy
 * (the next bytes), its low 7 bits the count. Runs stay inside a row, so the stream reads the same whether a reader
 * counts rows or just 4096 bytes.
 */
export function compressAlpha(map: Uint8Array): Buffer {
  const out: number[] = []
  for (let row = 0; row < 64; row++) {
    const line = map.subarray(row * 64, row * 64 + 64)
    let i = 0
    while (i < 64) {
      let run = 1
      while (i + run < 64 && line[i + run] === line[i]) run++
      if (run >= 3) {
        out.push(0x80 | run, line[i]!)
        i += run
        continue
      }
      // Copy until the next run of three begins (or the row ends).
      let j = i
      while (j < 64 && j - i < 127) {
        if (j + 2 < 64 && line[j] === line[j + 1] && line[j] === line[j + 2]) break
        j++
      }
      out.push(j - i, ...line.subarray(i, j))
      i = j
    }
  }
  return Buffer.from(out)
}

/** The cells' ground effect layers as given (a cell of a layer the chunk hasn't got takes the base layer's). */
function cellMap(header: Buffer, cells: Uint8Array, n: number): void {
  for (let row = 0; row < 8; row++) {
    let bits = 0
    for (let col = 0; col < 8; col++) {
      const layer = cells[row * 8 + col] ?? 0
      bits |= (layer < n ? layer : 0) << (col * 2)
    }
    header.writeUInt16LE(bits, LOW_QUALITY_MAP + row * 2)
  }
}

function noEffectMap(header: Buffer, off: Uint8Array): void {
  for (let row = 0; row < 8; row++) {
    let bits = 0
    for (let col = 0; col < 8; col++) if (off[row * 8 + col]) bits |= 1 << col
    header.writeUInt8(bits, NO_EFFECT_MAP + row)
  }
}

/** Which layer is on top in each of the 8 × 8 cells of the chunk (its ground effect is the one that grows there). */
function lowQualityMap(header: Buffer, edit: ChunkTextureEdit): void {
  const n = edit.textures.length
  for (let row = 0; row < 8; row++) {
    let bits = 0
    for (let col = 0; col < 8; col++) {
      const at = (row * 8 + 4) * 64 + col * 8 + 4
      let top = 0
      for (let l = n - 1; l >= 1; l--) {
        if (edit.alpha[(l - 1) * 4096 + at]! >= 128) {
          top = l
          break
        }
      }
      bits |= top << (col * 2)
    }
    header.writeUInt16LE(bits, LOW_QUALITY_MAP + row * 2)
  }
}

/** `data` with `paint`'s chunks' layers and its texture list written (only paint; adt-write.ts combines the rest). */
export function writeTextures(data: Buffer, paint: TextureEdit, label: string, bigAlpha = false): Buffer {
  return rebuildAdt(data, textureChanges(data, paint, label, bigAlpha))
}
