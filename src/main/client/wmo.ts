import type { M2Batch, M2Model, M2Submesh, M2Texture } from '@shared/model'
import type { LiquidMesh } from '@shared/world'

/**
 * WMO v17 (3.3.5): a root file with the materials and doodads, and one file per group
 * (<name>_000.wmo…) with the geometry. Everything is merged into one static M2Model,
 * one submesh per material, so the 3D view draws it like any other model.
 */

export interface WmoDoodad {
  /** Model path as stored (.mdx/.m2). */
  model: string
  /** Column-major 4×4 placement in WMO space. */
  matrix: number[]
}

export interface WmoFile {
  model: M2Model
  /** Doodads of the default set (set 0), in file order. */
  doodads: WmoDoodad[]
  /** Every doodad of every set (MODD), in file order; sets index into it. */
  allDoodads: WmoDoodad[]
  /** MODS: name and range of each doodad set in allDoodads. Set 0 is the global one, always shown. */
  doodadSets: { name: string; start: number; count: number }[]
  /** Groups whose file was missing. */
  missingGroups: number
  /** The groups' liquids (MLIQ) in WMO space, or null. */
  liquid: LiquidMesh | null
}

interface Chunk {
  id: string
  start: number
  size: number
}

/** The chunks between `from` and `to`; ids come stored backwards ("REVM" → "MVER"). */
function chunks(data: Buffer, from: number, to: number): Chunk[] {
  const out: Chunk[] = []
  let o = from
  while (o + 8 <= to) {
    const id = data
      .toString('ascii', o, o + 4)
      .split('')
      .reverse()
      .join('')
    const size = data.readUInt32LE(o + 4)
    out.push({ id, start: o + 8, size })
    o += 8 + size
  }
  return out
}

/** Zero-terminated string at `offset` within a string block. */
function stringAt(data: Buffer, block: Chunk | undefined, offset: number): string {
  if (!block || offset < 0 || offset >= block.size) return ''
  const start = block.start + offset
  let end = start
  const limit = block.start + block.size
  while (end < limit && data[end] !== 0) end++
  return data.toString('latin1', start, end)
}

export function readWmo(root: Buffer, path: string, readGroup: (index: number) => Buffer | null | undefined): WmoFile {
  const top = chunks(root, 0, root.length)
  const find = (id: string): Chunk | undefined => top.find((c) => c.id === id)
  const mohd = find('MOHD')
  if (!mohd) throw new Error(`${path}: not a WMO root file.`)
  const groupCount = root.readUInt32LE(mohd.start + 4)

  // Materials → textures (one per material, its first texture) and how batches draw.
  const motx = find('MOTX')
  const momt = find('MOMT')
  const textures: M2Texture[] = []
  const materials: { flags: number; blend: number }[] = []
  if (momt) {
    for (let o = momt.start; o + 64 <= momt.start + momt.size; o += 64) {
      const flags = root.readUInt32LE(o)
      const blend = root.readUInt32LE(o + 8)
      const file = stringAt(root, motx, root.readUInt32LE(o + 12))
      // 0x40 / 0x80 clamp the texture; otherwise it repeats.
      textures.push({ type: 0, flags: (flags & 0x40 ? 0 : 1) | (flags & 0x80 ? 0 : 2), file })
      materials.push({ flags, blend })
    }
  }

  // Doodads: MODD records (MODN has their names); MODS gives each set's range of them.
  const allDoodads: WmoDoodad[] = []
  const doodadSets: WmoFile['doodadSets'] = []
  const mods = find('MODS')
  const modn = find('MODN')
  const modd = find('MODD')
  if (mods) {
    for (let o = mods.start; o + 32 <= mods.start + mods.size; o += 32) {
      doodadSets.push({
        name: root.toString('latin1', o, o + 20).replace(/\0.*$/s, ''),
        start: root.readUInt32LE(o + 20),
        count: root.readUInt32LE(o + 24)
      })
    }
  }
  if (modd) {
    for (let o = modd.start; o + 40 <= modd.start + modd.size; o += 40) {
      const model = stringAt(root, modn, root.readUInt32LE(o) & 0xffffff)
      const [px, py, pz] = [root.readFloatLE(o + 4), root.readFloatLE(o + 8), root.readFloatLE(o + 12)]
      const [x, y, z, w] = [
        root.readFloatLE(o + 16),
        root.readFloatLE(o + 20),
        root.readFloatLE(o + 24),
        root.readFloatLE(o + 28)
      ]
      const s = root.readFloatLE(o + 32)
      // T · R · S, column-major.
      allDoodads.push({
        model,
        matrix: [
          (1 - 2 * (y * y + z * z)) * s,
          2 * (x * y + z * w) * s,
          2 * (x * z - y * w) * s,
          0,
          2 * (x * y - z * w) * s,
          (1 - 2 * (x * x + z * z)) * s,
          2 * (y * z + x * w) * s,
          0,
          2 * (x * z + y * w) * s,
          2 * (y * z - x * w) * s,
          (1 - 2 * (x * x + y * y)) * s,
          0,
          px,
          py,
          pz,
          1
        ]
      })
    }
  }

  // Groups: merge their render batches into one vertex and index list.
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  // Paint (MOCV) per vertex: RGB, and A = 255 for indoor groups. Only kept when some group has paint.
  const colors: number[] = []
  let paint = false
  const indices: number[] = []
  const submeshes: M2Submesh[] = []
  const batches: M2Batch[] = []
  const byMaterial = new Map<number, number[]>()
  let missingGroups = 0
  // MOHD flag 0x4: groups name their liquid by LiquidType.dbc id instead of a basic type.
  const liquidDbcIds = !!(root.readUInt16LE(mohd.start + 60) & 0x4)
  const liquid: LiquidParts = { positions: [], types: [], indices: [] }
  for (let g = 0; g < groupCount; g++) {
    const data = readGroup(g)
    if (!data) {
      missingGroups++
      continue
    }
    const mogp = chunks(data, 0, data.length).find((c) => c.id === 'MOGP')
    if (!mogp) continue
    const sub = chunks(data, mogp.start + 68, mogp.start + mogp.size)
    const get = (id: string): Chunk | undefined => sub.find((c) => c.id === id)
    const mliq = get('MLIQ')
    if (mliq) {
      const type = wmoLiquidType(data.readUInt32LE(mogp.start + 52), data.readUInt32LE(mogp.start + 8), liquidDbcIds)
      readLiquid(data, mliq, type, liquid)
    }
    const movt = get('MOVT')
    const movi = get('MOVI')
    const moba = get('MOBA')
    if (!movt || !movi || !moba) continue
    const monr = get('MONR')
    const motv = get('MOTV')
    const mocv = get('MOCV')
    if (mocv) paint = true
    // MOGP flag 0x2000: an indoor group, lit by its paint alone.
    const indoor = data.readUInt32LE(mogp.start + 8) & 0x2000 ? 255 : 0
    const base = positions.length / 3
    const vertexCount = movt.size / 12
    for (let i = 0; i < vertexCount; i++) {
      positions.push(
        data.readFloatLE(movt.start + i * 12),
        data.readFloatLE(movt.start + i * 12 + 4),
        data.readFloatLE(movt.start + i * 12 + 8)
      )
      if (monr && monr.size >= (i + 1) * 12) {
        normals.push(
          data.readFloatLE(monr.start + i * 12),
          data.readFloatLE(monr.start + i * 12 + 4),
          data.readFloatLE(monr.start + i * 12 + 8)
        )
      } else normals.push(0, 0, 1)
      if (motv && motv.size >= (i + 1) * 8)
        uvs.push(data.readFloatLE(motv.start + i * 8), data.readFloatLE(motv.start + i * 8 + 4))
      else uvs.push(0, 0)
      if (mocv && mocv.size >= (i + 1) * 4)
        colors.push(data[mocv.start + i * 4 + 2]!, data[mocv.start + i * 4 + 1]!, data[mocv.start + i * 4]!, indoor)
      else colors.push(127, 127, 127, indoor)
    }
    for (let o = moba.start; o + 24 <= moba.start + moba.size; o += 24) {
      const startIndex = data.readUInt32LE(o + 12)
      const count = data.readUInt16LE(o + 16)
      const materialId = data.readUInt8(o + 23)
      let bucket = byMaterial.get(materialId)
      if (!bucket) byMaterial.set(materialId, (bucket = []))
      for (let k = 0; k < count; k++) {
        const at = movi.start + (startIndex + k) * 2
        if (at + 2 > movi.start + movi.size) break
        bucket.push(base + data.readUInt16LE(at))
      }
    }
  }

  // One submesh per material across all groups: a city has thousands of batches but ~200 materials.
  for (const [materialId, bucket] of byMaterial) {
    const start = indices.length
    for (const i of bucket) indices.push(i)
    const material = materials[materialId]
    submeshes.push({ id: 0, start, count: bucket.length })
    batches.push({
      submesh: submeshes.length - 1,
      texture: material && textures[materialId]?.file ? materialId : -1,
      blend: material ? Math.min(material.blend, 6) : 0,
      // F_UNLIT 0x1 → unlit, F_UNCULLED 0x4 → two-sided.
      flags: material ? material.flags & 0x5 : 0,
      opacity: 1,
      priority: 0,
      envMap: false
    })
  }

  const vertexCount = positions.length / 3
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const k = i % 3
    min[k] = Math.min(min[k]!, positions[i]!)
    max[k] = Math.max(max[k]!, positions[i]!)
  }
  const model: M2Model = {
    path,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    boneIndices: new Uint8Array(vertexCount * 4),
    boneWeights: new Uint8Array(vertexCount * 4),
    indices: new Uint32Array(indices),
    submeshes,
    batches,
    textures,
    bones: [],
    sequences: [],
    attachments: [],
    globalLoops: [],
    globalTracks: [],
    animation: null,
    bounds: vertexCount ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] }
  }
  if (paint) model.colors = new Uint8Array(colors)
  // Set 0 ($DefaultGlobal) for views that show one set.
  const set0 = doodadSets[0]
  const doodads = (set0 ? allDoodads.slice(set0.start, set0.start + set0.count) : allDoodads).filter((d) => d.model)
  return {
    model,
    doodads,
    allDoodads,
    doodadSets,
    missingGroups,
    liquid: liquid.indices.length
      ? {
          positions: new Float32Array(liquid.positions),
          types: new Uint16Array(liquid.types),
          depths: new Uint8Array(liquid.types.length).fill(255),
          indices: new Uint32Array(liquid.indices)
        }
      : null
  }
}

// ── Liquids (MLIQ) ─────────────────────────────────────────────────

interface LiquidParts {
  positions: number[]
  types: number[]
  indices: number[]
}

/** WMO liquid cells are as big as terrain cells: 533⅓ / 128 yards. */
const LIQUID_CELL = 1600 / 3 / 128

/**
 * The LiquidType.dbc id of a group's liquid (wowdev's rules for 3.3.5): with MOHD flag 0x4
 * the group names it (ids below 21 are basic types, one off); otherwise it's a basic type:
 * 0 water (ocean when the group has flag 0x80000), 1 ocean, 2 magma, 3 slime.
 */
function wmoLiquidType(groupLiquid: number, groupFlags: number, dbcIds: boolean): number {
  const basic = (type: number): number => {
    switch (type & 3) {
      case 0:
        return groupFlags & 0x80000 ? 14 : 13
      case 1:
        return 14
      case 2:
        return 19
      default:
        return 20
    }
  }
  if (dbcIds) return groupLiquid < 21 ? basic(groupLiquid - 1) : groupLiquid
  return basic(groupLiquid)
}

/**
 * MLIQ: a grid of heights over the group (xverts × yverts, 8 bytes each with the height last)
 * and one byte per cell; cells whose low 4 bits are 0xF aren't drawn. In the WMO's own space.
 */
function readLiquid(data: Buffer, chunk: Chunk, type: number, out: LiquidParts): void {
  const o = chunk.start
  if (chunk.size < 30) return
  const xVerts = data.readUInt32LE(o)
  const yVerts = data.readUInt32LE(o + 4)
  const xTiles = data.readUInt32LE(o + 8)
  const yTiles = data.readUInt32LE(o + 12)
  const [px, py] = [data.readFloatLE(o + 16), data.readFloatLE(o + 20)]
  const verts = o + 30
  const tiles = verts + xVerts * yVerts * 8
  if (tiles + xTiles * yTiles > o + chunk.size || xTiles >= xVerts || yTiles >= yVerts) return
  const first = out.positions.length / 3
  for (let j = 0; j < yVerts; j++) {
    for (let i = 0; i < xVerts; i++) {
      const height = data.readFloatLE(verts + (j * xVerts + i) * 8 + 4)
      out.positions.push(px + i * LIQUID_CELL, py + j * LIQUID_CELL, Number.isFinite(height) ? height : 0)
      out.types.push(type)
    }
  }
  for (let j = 0; j < yTiles; j++) {
    for (let i = 0; i < xTiles; i++) {
      if ((data[tiles + j * xTiles + i]! & 0x0f) === 0x0f) continue
      const a = first + j * xVerts + i
      const b = a + 1
      const c = a + xVerts
      const d = c + 1
      out.indices.push(a, c, b, b, c, d)
    }
  }
}
