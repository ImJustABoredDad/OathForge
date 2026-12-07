import {
  ALPHA_ATLAS_SIZE,
  CHUNK_SIZE,
  TILE_SIZE,
  UNIT_SIZE,
  ZEROPOINT,
  type DoodadList,
  type LiquidMesh,
  type TerrainTile,
  type WmoPlacement
} from '@shared/world'
import { readChunks, stringBlock, stringList, type Chunk } from './chunks'
import { placementMatrix } from '@shared/placement'

/**
 * Reads a 3.3.5 ADT (World\Maps\<map>\<map>_<x>_<y>.adt) into what the view draws: one
 * vertex/index list for the 256 terrain chunks, the alpha maps packed into one atlas, the
 * placed models and WMOs, and the liquid surfaces (MH2O).
 */

const VERTS_PER_CHUNK = 145
const MCNK_HEADER = 128

/** MCNK flags. */
const HAS_MCSH = 0x1
const DO_NOT_FIX_ALPHA = 0x8000
/** MCLY flags. */
const USE_ALPHA = 0x100
const ALPHA_COMPRESSED = 0x200

export interface AdtOptions {
  /** WDT MPHD flag 0x4: uncompressed alpha maps are 8-bit (4096 bytes), not 4-bit. */
  bigAlpha: boolean
}

/** Only the area ids of an ADT's 256 chunks (index chunkY * 16 + chunkX), from the MCNK headers. */
export function readAdtAreas(data: Buffer, out: Uint32Array): void {
  for (const mcnk of readChunks(data)) {
    if (mcnk.id !== 'MCNK') continue
    const h = mcnk.start
    if (h + MCNK_HEADER > data.length) continue
    const ix = data.readUInt32LE(h + 4)
    const iy = data.readUInt32LE(h + 8)
    if (ix > 15 || iy > 15) continue
    out[iy * 16 + ix] = data.readUInt32LE(h + 0x34)
  }
}

export function readAdt(data: Buffer, x: number, y: number, options: AdtOptions): TerrainTile {
  const top = readChunks(data)
  const find = (id: string): Chunk | undefined => top.find((c) => c.id === id)

  const textures = stringList(data, find('MTEX'))
  const origin: [number, number, number] = [x * TILE_SIZE - ZEROPOINT, 0, y * TILE_SIZE - ZEROPOINT]

  const vertexCount = 256 * VERTS_PER_CHUNK
  const positions = new Float32Array(vertexCount * 3)
  const normals = new Int8Array(vertexCount * 3)
  const colors = new Uint8Array(vertexCount * 4).fill(127)
  const uvs = new Float32Array(vertexCount * 4)
  const layers = new Uint8Array(vertexCount * 4).fill(255)
  const heights = new Float32Array(vertexCount)
  const alpha = new Uint8Array(ALPHA_ATLAS_SIZE * ALPHA_ATLAS_SIZE * 4)
  const areaIds = new Uint32Array(256)
  const indices: number[] = []
  let minHeight = Infinity
  let maxHeight = -Infinity

  const mcnks = top.filter((c) => c.id === 'MCNK')
  const scratch = new Uint8Array(4096)
  for (const mcnk of mcnks) {
    const h = mcnk.start
    const base = h - 8 // offsets in the header are from the chunk's id
    if (h + MCNK_HEADER > data.length) continue
    const flags = data.readUInt32LE(h)
    const ix = data.readUInt32LE(h + 4)
    const iy = data.readUInt32LE(h + 8)
    if (ix > 15 || iy > 15) continue
    const chunk = iy * 16 + ix
    const nLayers = Math.min(4, data.readUInt32LE(h + 0x0c))
    const ofsHeight = data.readUInt32LE(h + 0x14)
    const ofsNormal = data.readUInt32LE(h + 0x18)
    const ofsLayer = data.readUInt32LE(h + 0x1c)
    const ofsAlpha = data.readUInt32LE(h + 0x24)
    const ofsShadow = data.readUInt32LE(h + 0x2c)
    const holes = data.readUInt16LE(h + 0x3c)
    areaIds[chunk] = data.readUInt32LE(h + 0x34)
    // Position: (world X, world Y, height) → render (−Y, height, −X).
    const cx = -data.readFloatLE(h + 0x6c) // world Y
    const cz = -data.readFloatLE(h + 0x68)
    const cy = data.readFloatLE(h + 0x70)
    const ofsMccv = data.readUInt32LE(h + 0x74)
    // Chunks are laid out on the tile grid; the stored position agrees with it.
    const chunkX = cx - origin[0]
    const chunkZ = cz - origin[2]

    const sub = (ofs: number, id: string): number => {
      if (!ofs) return -1
      const at = base + ofs
      if (at + 8 > data.length) return -1
      const tag = String.fromCharCode(data[at + 3]!, data[at + 2]!, data[at + 1]!, data[at]!)
      return tag === id ? at + 8 : -1
    }

    const first = chunk * VERTS_PER_CHUNK
    // ── Heights, normals, colours, texture coordinates ──
    const mcvt = sub(ofsHeight, 'MCVT')
    const mcnr = sub(ofsNormal, 'MCNR')
    const mccv = sub(ofsMccv, 'MCCV')
    for (let i = 0, j = 0; j < 17; j++) {
      const inner = j % 2 === 1
      const count = inner ? 8 : 9
      for (let c = 0; c < count; c++, i++) {
        const fx = (c + (inner ? 0.5 : 0)) / 8
        const fz = ((j - (inner ? 1 : 0)) / 2 + (inner ? 0.5 : 0)) / 8
        const v = first + i
        const height = cy + (mcvt >= 0 ? data.readFloatLE(mcvt + i * 4) : 0)
        heights[v] = height
        if (height < minHeight) minHeight = height
        if (height > maxHeight) maxHeight = height
        positions[v * 3] = chunkX + fx * CHUNK_SIZE
        positions[v * 3 + 1] = height
        positions[v * 3 + 2] = chunkZ + fz * CHUNK_SIZE
        if (mcnr >= 0) {
          // Stored (world X, world Y, up) → render (−Y, up, −X).
          normals[v * 3] = -clampByte(data.readInt8(mcnr + i * 3 + 1))
          normals[v * 3 + 1] = data.readInt8(mcnr + i * 3 + 2)
          normals[v * 3 + 2] = -clampByte(data.readInt8(mcnr + i * 3))
        } else normals[v * 3 + 1] = 127
        if (mccv >= 0) {
          colors[v * 4] = data[mccv + i * 4 + 2]!
          colors[v * 4 + 1] = data[mccv + i * 4 + 1]!
          colors[v * 4 + 2] = data[mccv + i * 4]!
          colors[v * 4 + 3] = data[mccv + i * 4 + 3]!
        }
        uvs[v * 4] = fx * 8
        uvs[v * 4 + 1] = fz * 8
        // Pixel centres 0.5…63.5 of the chunk's 64 × 64 block in the atlas: no bleeding between chunks.
        uvs[v * 4 + 2] = (ix * 64 + fx * 63 + 0.5) / ALPHA_ATLAS_SIZE
        uvs[v * 4 + 3] = (iy * 64 + fz * 63 + 0.5) / ALPHA_ATLAS_SIZE
      }
    }

    // ── Triangles: 4 per cell around its centre vertex, none in holes ──
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if (holes & (1 << ((r >> 1) * 4 + (c >> 1)))) continue
        const tl = first + r * 17 + c
        const tr = tl + 1
        const bl = tl + 17
        const br = bl + 1
        const m = tl + 9
        indices.push(m, tr, tl, m, br, tr, m, bl, br, m, tl, bl)
      }
    }

    // ── Texture layers and alpha maps ──
    const mcly = sub(ofsLayer, 'MCLY')
    const mcal = sub(ofsAlpha, 'MCAL')
    const layerIds = [255, 255, 255, 255]
    for (let l = 0; l < nLayers && mcly >= 0; l++) {
      const o = mcly + l * 16
      if (o + 16 > data.length) break
      const textureId = data.readUInt32LE(o)
      layerIds[l] = textureId < textures.length && textureId < 255 ? textureId : 255
      if (l === 0 || mcal < 0) continue
      const layerFlags = data.readUInt32LE(o + 4)
      if (!(layerFlags & USE_ALPHA)) continue
      const at = mcal + data.readUInt32LE(o + 8)
      if (layerFlags & ALPHA_COMPRESSED) readCompressed(data, at, scratch)
      else if (options.bigAlpha) readBig(data, at, scratch)
      else readSmall(data, at, scratch, !(flags & DO_NOT_FIX_ALPHA))
      writeAtlas(alpha, scratch, ix, iy, l - 1)
    }
    for (let v = first; v < first + VERTS_PER_CHUNK; v++) {
      for (let k = 0; k < 4; k++) layers[v * 4 + k] = layerIds[k]!
    }

    // ── Shadow map (MCSH): 64 × 64 bits, 1 = in shadow ──
    const mcsh = flags & HAS_MCSH ? sub(ofsShadow, 'MCSH') : -1
    if (mcsh >= 0 && mcsh + 512 <= data.length) {
      for (let row = 0; row < 64; row++) {
        for (let col = 0; col < 64; col++) {
          const bit = (data[mcsh + row * 8 + (col >> 3)]! >> (col & 7)) & 1
          scratch[row * 64 + col] = bit ? 255 : 0
        }
      }
      writeAtlas(alpha, scratch, ix, iy, 3)
    }
  }

  // ── Placed models (MDDF) and WMOs (MODF) ──
  const doodads = new DoodadPacker()
  const m2Names = stringBlock(data, find('MMDX'))
  const m2Ids = offsets(data, find('MMID'))
  const mddf = find('MDDF')
  if (mddf) {
    for (let o = mddf.start; o + 36 <= mddf.start + mddf.size; o += 36) {
      const path = m2Names.get(m2Ids[data.readUInt32LE(o)] ?? -1)
      if (!path) continue
      const scale = data.readUInt16LE(o + 32) / 1024
      doodads.add(
        path.replace(/\.(mdx|mdl)$/i, '.m2'),
        placementMatrix(vec3(data, o + 8), vec3(data, o + 20), scale),
        data.readUInt32LE(o + 4)
      )
    }
  }
  const wmos: WmoPlacement[] = []
  const wmoNames = stringBlock(data, find('MWMO'))
  const wmoIds = offsets(data, find('MWID'))
  const modf = find('MODF')
  if (modf) {
    for (let o = modf.start; o + 64 <= modf.start + modf.size; o += 64) {
      const placement = readModf(data, o, (id) => wmoNames.get(wmoIds[id] ?? -1))
      if (placement) wmos.push(placement)
    }
  }

  return {
    x,
    y,
    origin,
    positions,
    normals,
    colors,
    uvs,
    layers,
    indices: new Uint32Array(indices),
    alpha,
    textures,
    areaIds,
    heights,
    minHeight: Number.isFinite(minHeight) ? minHeight : 0,
    maxHeight: Number.isFinite(maxHeight) ? maxHeight : 0,
    doodads: doodads.done(),
    wmos,
    liquid: readLiquids(data, find('MH2O'))
  }
}

/** Builds a DoodadList one placement at a time. */
export class DoodadPacker {
  private readonly paths: string[] = []
  private readonly index = new Map<string, number>()
  private readonly models: number[] = []
  private readonly ids: number[] = []
  private readonly matrices: number[] = []

  add(path: string, matrix: ArrayLike<number>, id = 0): void {
    const key = path.toLowerCase()
    let i = this.index.get(key)
    if (i === undefined) {
      i = this.paths.length
      this.paths.push(path)
      this.index.set(key, i)
    }
    this.models.push(i)
    this.ids.push(id)
    for (let k = 0; k < 16; k++) this.matrices.push(matrix[k]!)
  }

  done(): DoodadList {
    return {
      paths: this.paths,
      models: new Uint16Array(this.models),
      matrices: new Float32Array(this.matrices),
      ids: new Uint32Array(this.ids)
    }
  }
}

/**
 * One MODF record (64 bytes), also used by WDTs. `global`: the WDT's WMO of a map without
 * terrain. Those are usually stored at position 0,0 with bounds around the WMO's own origin, and
 * TrinityCore's vmap extractor (wmo.cpp, MapObject::Extract) then puts them at the zero point
 * (32 × 533.33), so the WMO's origin is server 0,0. Shifting by ZEROPOINT does the same here.
 */
export function readModf(
  data: Buffer,
  o: number,
  name: (nameId: number) => string | undefined,
  global = false
): WmoPlacement | null {
  const path = name(data.readUInt32LE(o))
  if (!path) return null
  const position = vec3(data, o + 8)
  const shift = global && position[0] === 0 && position[2] === 0 ? ZEROPOINT : 0
  const moved = (v: [number, number, number]): [number, number, number] => [v[0] + shift, v[1], v[2] + shift]
  const a = moved(vec3(data, o + 32))
  const b = moved(vec3(data, o + 44))
  return {
    uniqueId: data.readUInt32LE(o + 4),
    path,
    matrix: placementMatrix(moved(position), vec3(data, o + 20), 1),
    doodadSet: data.readUInt16LE(o + 58),
    min: [Math.min(a[0], b[0]) - ZEROPOINT, Math.min(a[1], b[1]), Math.min(a[2], b[2]) - ZEROPOINT],
    max: [Math.max(a[0], b[0]) - ZEROPOINT, Math.max(a[1], b[1]), Math.max(a[2], b[2]) - ZEROPOINT]
  }
}

function vec3(data: Buffer, o: number): [number, number, number] {
  return [data.readFloatLE(o), data.readFloatLE(o + 4), data.readFloatLE(o + 8)]
}

function offsets(data: Buffer, chunk: Chunk | undefined): number[] {
  const out: number[] = []
  if (!chunk) return out
  for (let o = chunk.start; o + 4 <= chunk.start + chunk.size; o += 4) out.push(data.readUInt32LE(o))
  return out
}

function clampByte(v: number): number {
  return v < -127 ? -127 : v
}

// ── Alpha maps ─────────────────────────────────────────────────────

/** RLE: a byte's high bit picks fill (repeat the next byte) or copy (the next n bytes), n = low 7 bits. */
function readCompressed(data: Buffer, at: number, out: Uint8Array): void {
  let o = at
  let i = 0
  while (i < 4096 && o < data.length) {
    const b = data[o++]!
    const n = b & 0x7f
    if (b & 0x80) {
      const v = data[o++] ?? 0
      for (let k = 0; k < n && i < 4096; k++) out[i++] = v
    } else {
      for (let k = 0; k < n && i < 4096; k++) out[i++] = data[o++] ?? 0
    }
  }
  out.fill(0, i)
}

function readBig(data: Buffer, at: number, out: Uint8Array): void {
  for (let i = 0; i < 4096; i++) out[i] = data[at + i] ?? 0
}

/** 4-bit, low nibble first. Unless the chunk says not to, the last row and column repeat the ones before. */
function readSmall(data: Buffer, at: number, out: Uint8Array, fix: boolean): void {
  for (let i = 0; i < 2048; i++) {
    const b = data[at + i] ?? 0
    out[i * 2] = (b & 0x0f) * 17
    out[i * 2 + 1] = (b >> 4) * 17
  }
  if (!fix) return
  for (let row = 0; row < 64; row++) out[row * 64 + 63] = out[row * 64 + 62]!
  for (let col = 0; col < 64; col++) out[63 * 64 + col] = out[62 * 64 + col]!
}

function writeAtlas(atlas: Uint8Array, src: Uint8Array, ix: number, iy: number, channel: number): void {
  for (let row = 0; row < 64; row++) {
    let d = ((iy * 64 + row) * ALPHA_ATLAS_SIZE + ix * 64) * 4 + channel
    for (let col = 0; col < 64; col++, d += 4) atlas[d] = src[row * 64 + col]!
  }
}

// ── Liquids (MH2O) ────────────────────────────────────────────────

function readLiquids(data: Buffer, mh2o: Chunk | undefined): LiquidMesh | null {
  if (!mh2o || mh2o.size < 256 * 12) return null
  const base = mh2o.start
  const positions: number[] = []
  const types: number[] = []
  const depths: number[] = []
  const indices: number[] = []
  for (let chunk = 0; chunk < 256; chunk++) {
    const h = base + chunk * 12
    const ofsInstances = data.readUInt32LE(h)
    const count = data.readUInt32LE(h + 4)
    if (!ofsInstances || !count) continue
    const chunkX = (chunk % 16) * CHUNK_SIZE
    const chunkZ = Math.floor(chunk / 16) * CHUNK_SIZE
    for (let n = 0; n < count; n++) {
      const o = base + ofsInstances + n * 24
      if (o + 24 > mh2o.start + mh2o.size) break
      const type = data.readUInt16LE(o)
      const lvf = data.readUInt16LE(o + 2)
      const minH = data.readFloatLE(o + 4)
      const xOff = data[o + 12]!
      const yOff = data[o + 13]!
      const w = data[o + 14]!
      const hgt = data[o + 15]!
      const ofsExists = data.readUInt32LE(o + 16)
      const ofsVertex = data.readUInt32LE(o + 20)
      if (!w || !hgt || xOff + w > 8 || yOff + hgt > 8) continue
      const vw = w + 1
      const nv = vw * (hgt + 1)
      const vertexAt = ofsVertex ? base + ofsVertex : -1
      // Vertex data by format: 0 height + depth, 1 height + uv, 2 depth only, 3 height + uv + depth.
      const hasHeight = vertexAt >= 0 && lvf !== 2
      const depthAt =
        vertexAt < 0 ? -1 : lvf === 0 ? vertexAt + nv * 4 : lvf === 2 ? vertexAt : lvf === 3 ? vertexAt + nv * 8 : -1
      const first = positions.length / 3
      for (let j = 0; j <= hgt; j++) {
        for (let i = 0; i <= w; i++) {
          const k = j * vw + i
          const y = hasHeight && vertexAt + k * 4 + 4 <= data.length ? data.readFloatLE(vertexAt + k * 4) : minH
          positions.push(
            chunkX + (xOff + i) * UNIT_SIZE,
            Number.isFinite(y) ? y : minH,
            chunkZ + (yOff + j) * UNIT_SIZE
          )
          types.push(type)
          depths.push(depthAt >= 0 && depthAt + k < data.length ? data[depthAt + k]! : 255)
        }
      }
      for (let j = 0; j < hgt; j++) {
        for (let i = 0; i < w; i++) {
          if (ofsExists) {
            const bit = j * w + i
            const byte = data[base + ofsExists + (bit >> 3)] ?? 0
            if (!((byte >> (bit & 7)) & 1)) continue
          }
          const tl = first + j * vw + i
          const tr = tl + 1
          const bl = tl + vw
          const br = bl + 1
          indices.push(tl, bl, tr, tr, bl, br)
        }
      }
    }
  }
  if (!indices.length) return null
  return {
    positions: new Float32Array(positions),
    types: new Uint16Array(types),
    depths: new Uint8Array(depths),
    indices: new Uint32Array(indices)
  }
}
