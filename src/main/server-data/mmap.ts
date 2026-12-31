import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TILE_YARDS } from './grid-map'

/**
 * The server's `mmaps` folder: a Detour navigation mesh per map, in 533-yard tiles
 * (<map><x><y>.mmtile, x/y like the .map files'), plus <map>.mmap with the mesh's parameters.
 * This reads those tiles, links them the way dtNavMesh does, and runs the same kind of query the
 * server's PathGenerator does: nearest polygon, A* over polygons, then funnel smoothing.
 *
 * Detour's coordinates are (server Y, server Z, server X); everything public here takes and
 * returns server coordinates.
 */

const TILE_MAGIC = 0x4d4d4150 // 'MMAP'
const NAV_MAGIC = 0x444e4156 // 'DNAV'
const EXT_LINK = 0x8000

/** PathGenerator's NavTerrainFlag: what a polygon is made of. */
export const NAV = { ground: 1, steep: 2, water: 4, magmaSlime: 8 } as const
/** Which polygons a creature may use (PathGenerator::CreateFilter). */
export type NavMode = 'walk' | 'swim' | 'any'
const MODE_FLAGS: Record<NavMode, number> = {
  walk: NAV.ground,
  swim: NAV.water | NAV.magmaSlime,
  any: 0xffff
}

type Vec = [number, number, number]

// Detour's tile neighbour offsets, per side: x is Detour's X axis (server Y), y its Z axis (server X).
const SIDE_DX = [1, 1, 0, -1, -1, -1, 0, 1]
const SIDE_DY = [0, 1, 1, 1, 0, -1, -1, -1]

export interface NavTile {
  gx: number
  gy: number
  verts: Float32Array
  polyCount: number
  polyVerts: Uint16Array
  polyNeis: Uint16Array
  polyFlags: Uint16Array
  polyVertCount: Uint8Array
  polyArea: Uint8Array
  polyType: Uint8Array
  meshVertBase: Uint32Array
  meshTriBase: Uint32Array
  meshTriCount: Uint8Array
  detailVerts: Float32Array
  detailTris: Uint8Array
  walkableClimb: number
  bmin: Vec
  bmax: Vec
}

/** The size of the header before Detour's tile data: TrinityCore's, and AzerothCore's (it also stores the settings the tile was built with). */
const TRINITYCORE_HEADER = 20
const AZEROTHCORE_HEADER = 56

/** AzerothCore's polygon flags (ground 1, magma 2, slime 4, water 8) as the ones here. */
const fromAzerothCore = (flags: number): number =>
  (flags & 1 ? NAV.ground : 0) | (flags & (2 | 4) ? NAV.magmaSlime : 0) | (flags & 8 ? NAV.water : 0)

/** Parses a .mmtile (its header, then Detour's tile data). */
export function parseNavTile(data: Buffer, gx: number, gy: number): NavTile | null {
  if (data.length < TRINITYCORE_HEADER + 100 || data.readUInt32LE(0) !== TILE_MAGIC) return null
  const o = [TRINITYCORE_HEADER, AZEROTHCORE_HEADER].find(
    (at) => data.length >= at + 100 && data.readUInt32LE(at) === NAV_MAGIC
  )
  if (o === undefined || data.readInt32LE(o + 4) !== 7) return null
  const readFlags = o === AZEROTHCORE_HEADER ? fromAzerothCore : (flags: number): number => flags
  const int = (k: number): number => data.readInt32LE(o + k * 4)
  const float = (k: number): number => data.readFloatLE(o + k * 4)
  const polyCount = int(6)
  const vertCount = int(7)
  const maxLinks = int(8)
  const meshCount = int(9)
  const detailVertCount = int(10)
  const detailTriCount = int(11)

  let p = o + 100
  const verts = new Float32Array(vertCount * 3)
  for (let i = 0; i < verts.length; i++, p += 4) verts[i] = data.readFloatLE(p)

  const polyVerts = new Uint16Array(polyCount * 6)
  const polyNeis = new Uint16Array(polyCount * 6)
  const polyFlags = new Uint16Array(polyCount)
  const polyVertCount = new Uint8Array(polyCount)
  const polyArea = new Uint8Array(polyCount)
  const polyType = new Uint8Array(polyCount)
  for (let i = 0; i < polyCount; i++, p += 32) {
    for (let k = 0; k < 6; k++) {
      polyVerts[i * 6 + k] = data.readUInt16LE(p + 4 + k * 2)
      polyNeis[i * 6 + k] = data.readUInt16LE(p + 16 + k * 2)
    }
    polyFlags[i] = readFlags(data.readUInt16LE(p + 28))
    polyVertCount[i] = data[p + 30]!
    polyArea[i] = data[p + 31]! & 0x3f
    polyType[i] = data[p + 31]! >> 6
  }

  p += maxLinks * 12 // the link table is built when the tile is added, so it is empty on disk

  const meshVertBase = new Uint32Array(meshCount)
  const meshTriBase = new Uint32Array(meshCount)
  const meshTriCount = new Uint8Array(meshCount)
  for (let i = 0; i < meshCount; i++, p += 12) {
    meshVertBase[i] = data.readUInt32LE(p)
    meshTriBase[i] = data.readUInt32LE(p + 4)
    meshTriCount[i] = data[p + 9]!
  }
  const detailVerts = new Float32Array(detailVertCount * 3)
  for (let i = 0; i < detailVerts.length; i++, p += 4) detailVerts[i] = data.readFloatLE(p)
  const detailTris = new Uint8Array(data.subarray(p, p + detailTriCount * 4))

  return {
    gx,
    gy,
    verts,
    polyCount,
    polyVerts,
    polyNeis,
    polyFlags,
    polyVertCount,
    polyArea,
    polyType,
    meshVertBase,
    meshTriBase,
    meshTriCount,
    detailVerts,
    detailTris,
    walkableClimb: float(17),
    bmin: [float(18), float(19), float(20)],
    bmax: [float(21), float(22), float(23)]
  }
}

// ── Geometry helpers (Detour space: x, y up, z) ──────────────────

const tileId = (gx: number, gy: number): number => gx * 64 + gy
const refOf = (tile: number, poly: number): number => tile * 65536 + poly

function inPoly(t: NavTile, poly: number, x: number, z: number): boolean {
  const n = t.polyVertCount[poly]!
  let inside = false
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = t.polyVerts[poly * 6 + i]! * 3
    const b = t.polyVerts[poly * 6 + j]! * 3
    const ax = t.verts[a]!
    const az = t.verts[a + 2]!
    const bx = t.verts[b]!
    const bz = t.verts[b + 2]!
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return inside
}

/** Squared distance in the ground plane from a point to the polygon's outline. */
function edgeDistance2(t: NavTile, poly: number, x: number, z: number): number {
  const n = t.polyVertCount[poly]!
  let best = Infinity
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = t.polyVerts[poly * 6 + i]! * 3
    const b = t.polyVerts[poly * 6 + j]! * 3
    const ax = t.verts[a]!
    const az = t.verts[a + 2]!
    const dx = t.verts[b]! - ax
    const dz = t.verts[b + 2]! - az
    const len = dx * dx + dz * dz
    const f = len > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)) : 0
    const px = ax + dx * f - x
    const pz = az + dz * f - z
    best = Math.min(best, px * px + pz * pz)
  }
  return best
}

/** The polygon's surface height at (x, z) from its detail triangles; null outside them. */
function polyHeight(t: NavTile, poly: number, x: number, z: number): number | null {
  const base = t.meshTriBase[poly]!
  const vbase = t.meshVertBase[poly]!
  const nv = t.polyVertCount[poly]!
  const point = (index: number): number =>
    index < nv ? t.polyVerts[poly * 6 + index]! * 3 : -((vbase + index - nv) * 3) - 1
  for (let k = 0; k < t.meshTriCount[poly]!; k++) {
    const tri = (base + k) * 4
    const c: Vec[] = []
    for (let m = 0; m < 3; m++) {
      const at = point(t.detailTris[tri + m]!)
      const arr = at >= 0 ? t.verts : t.detailVerts
      const i = at >= 0 ? at : -at - 1
      c.push([arr[i]!, arr[i + 1]!, arr[i + 2]!])
    }
    // Barycentric in the ground plane, a little forgiving at the edges.
    const [a, b, d] = c as [Vec, Vec, Vec]
    const v0x = d[0] - a[0]
    const v0z = d[2] - a[2]
    const v1x = b[0] - a[0]
    const v1z = b[2] - a[2]
    const v2x = x - a[0]
    const v2z = z - a[2]
    const den = v0x * v1z - v1x * v0z
    if (Math.abs(den) < 1e-9) continue
    const u = (v1z * v2x - v1x * v2z) / den
    const w = (v0x * v2z - v0z * v2x) / den
    const e = 1e-4
    if (u >= -e && w >= -e && u + w <= 1 + e) return a[1] + (d[1] - a[1]) * u + (b[1] - a[1]) * w
  }
  return null
}

// ── Links between polygons ───────────────────────────────────────

interface Edge {
  to: number
  /** The portal on the shared edge, as fractions along the *source* polygon's edge. */
  from: number
  tmin: number
  tmax: number
  edge: number
}

/** The slab a polygon edge covers on a tile side: [position along the border, height] ends. */
function slab(t: NavTile, poly: number, edge: number, side: number): [number, number, number, number] {
  const n = t.polyVertCount[poly]!
  const a = t.polyVerts[poly * 6 + edge]! * 3
  const b = t.polyVerts[poly * 6 + ((edge + 1) % n)]! * 3
  const axis = side === 0 || side === 4 ? 2 : 0
  const lowFirst = t.verts[a + axis]! < t.verts[b + axis]!
  const lo = lowFirst ? a : b
  const hi = lowFirst ? b : a
  return [t.verts[lo + axis]!, t.verts[lo + 1]!, t.verts[hi + axis]!, t.verts[hi + 1]!]
}

function overlapSlabs(
  a: [number, number, number, number],
  b: [number, number, number, number],
  px: number,
  py: number
): boolean {
  const minX = Math.max(a[0] + px, b[0] + px)
  const maxX = Math.min(a[2] - px, b[2] - px)
  if (minX > maxX) return false
  const ad = (a[3] - a[1]) / (a[2] - a[0])
  const ak = a[1] - ad * a[0]
  const bd = (b[3] - b[1]) / (b[2] - b[0])
  const bk = b[1] - bd * b[0]
  const dmin = bk + bd * minX - (ak + ad * minX)
  const dmax = bk + bd * maxX - (ak + ad * maxX)
  if (dmin * dmax < 0) return true
  const thr = (py * 2) ** 2
  return dmin * dmin <= thr || dmax * dmax <= thr
}

export class NavMesh {
  private readonly tiles = new Map<number, NavTile | null>()
  private readonly links = new Map<number, Edge[][]>()
  private readonly grids = new Map<number, Map<number, number[]>>()

  constructor(
    private readonly folder: string,
    readonly mapId: number
  ) {}

  /** Whether the map has a navigation mesh at all. */
  static exists(folder: string, mapId: number): boolean {
    return existsSync(join(folder, `${String(mapId).padStart(3, '0')}.mmap`))
  }

  tile(gx: number, gy: number): NavTile | null {
    if (gx < 0 || gx > 63 || gy < 0 || gy > 63) return null
    const id = tileId(gx, gy)
    let tile = this.tiles.get(id)
    if (tile === undefined) {
      const file = join(
        this.folder,
        `${String(this.mapId).padStart(3, '0')}${String(gx).padStart(2, '0')}${String(gy).padStart(2, '0')}.mmtile`
      )
      try {
        tile = existsSync(file) ? parseNavTile(readFileSync(file), gx, gy) : null
      } catch (err) {
        console.warn(`${file} can't be read:`, err)
        tile = null
      }
      if (this.tiles.size >= 40) {
        const oldest = this.tiles.keys().next().value!
        this.tiles.delete(oldest)
        this.links.delete(oldest)
        this.grids.delete(oldest)
      }
      this.tiles.set(id, tile)
    }
    return tile
  }

  /** The tile under a server position. */
  tileAt(x: number, y: number): NavTile | null {
    return this.tile(Math.trunc(32 - x / TILE_YARDS), Math.trunc(32 - y / TILE_YARDS))
  }

  has(x: number, y: number): boolean {
    return this.tileAt(x, y) !== null
  }

  // Polygons of a tile by cell, to find the ones under a point quickly.
  private grid(t: NavTile): Map<number, number[]> {
    const id = tileId(t.gx, t.gy)
    let grid = this.grids.get(id)
    if (grid) return grid
    grid = new Map()
    const cell = TILE_YARDS / 16
    for (let p = 0; p < t.polyCount; p++) {
      if (t.polyType[p] !== 0) continue
      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      for (let k = 0; k < t.polyVertCount[p]!; k++) {
        const v = t.polyVerts[p * 6 + k]! * 3
        minX = Math.min(minX, t.verts[v]!)
        maxX = Math.max(maxX, t.verts[v]!)
        minZ = Math.min(minZ, t.verts[v + 2]!)
        maxZ = Math.max(maxZ, t.verts[v + 2]!)
      }
      for (let cx = Math.floor((minX - t.bmin[0]) / cell); cx <= Math.floor((maxX - t.bmin[0]) / cell); cx++)
        for (let cz = Math.floor((minZ - t.bmin[2]) / cell); cz <= Math.floor((maxZ - t.bmin[2]) / cell); cz++) {
          const key = cx * 64 + cz
          const list = grid.get(key)
          if (list) list.push(p)
          else grid.set(key, [p])
        }
    }
    this.grids.set(id, grid)
    return grid
  }

  /**
   * The polygon under a server position: of those it stands inside, the one whose surface is nearest
   * the given height; otherwise the nearest outline within a couple of yards. Returns its reference
   * and the surface height there.
   */
  nearestPoly(
    x: number,
    y: number,
    z: number,
    mode: NavMode = 'any'
  ): { ref: number; height: number; on: boolean } | null {
    const rx = y
    const rz = x
    const t = this.tileAt(x, y)
    if (!t) return null
    const flags = MODE_FLAGS[mode]
    const cell = TILE_YARDS / 16
    const cx = Math.floor((rx - t.bmin[0]) / cell)
    const cz = Math.floor((rz - t.bmin[2]) / cell)
    const grid = this.grid(t)
    let best: { ref: number; height: number; on: boolean } | null = null
    let bestScore = Infinity
    const radius = 3
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        for (const p of grid.get((cx + dx) * 64 + (cz + dz)) ?? []) {
          if (!(t.polyFlags[p]! & flags)) continue
          const inside = inPoly(t, p, rx, rz)
          const edge = inside ? 0 : edgeDistance2(t, p, rx, rz)
          if (!inside && edge > radius * radius) continue
          const h = polyHeight(t, p, rx, rz) ?? this.vertexHeight(t, p, rx, rz)
          // Prefer polygons we're inside, then the closest in height.
          const score = (inside ? 0 : 1000 + edge) + Math.abs(h - z)
          if (score < bestScore) {
            bestScore = score
            best = { ref: refOf(tileId(t.gx, t.gy), p), height: h, on: inside }
          }
        }
      }
    return best
  }

  private vertexHeight(t: NavTile, poly: number, x: number, z: number): number {
    let best = 0
    let bestD = Infinity
    for (let k = 0; k < t.polyVertCount[poly]!; k++) {
      const v = t.polyVerts[poly * 6 + k]! * 3
      const d = (t.verts[v]! - x) ** 2 + (t.verts[v + 2]! - z) ** 2
      if (d < bestD) {
        bestD = d
        best = t.verts[v + 1]!
      }
    }
    return best
  }

  private polyOf(ref: number): { t: NavTile; poly: number } | null {
    const id = Math.floor(ref / 65536)
    const t = this.tile(Math.floor(id / 64), id % 64)
    return t ? { t, poly: ref % 65536 } : null
  }

  /** The polygon edges (and which polygon each leads to) of every polygon in a tile. */
  private edges(t: NavTile): Edge[][] {
    const id = tileId(t.gx, t.gy)
    const cached = this.links.get(id)
    if (cached) return cached
    const out: Edge[][] = []
    for (let p = 0; p < t.polyCount; p++) {
      const list: Edge[] = []
      out.push(list)
      if (t.polyType[p] !== 0) continue
      const n = t.polyVertCount[p]!
      for (let j = 0; j < n; j++) {
        const nei = t.polyNeis[p * 6 + j]!
        if (nei === 0) continue
        if (!(nei & EXT_LINK)) {
          if (t.polyType[nei - 1] === 0) list.push({ to: refOf(id, nei - 1), from: 0, tmin: 0, tmax: 1, edge: j })
          continue
        }
        const side = nei & 0xff
        if (side > 7) continue
        // The tile on that side: Detour x is server Y (larger Y, smaller gy), Detour z is server X.
        const other = this.tile(t.gx - SIDE_DY[side]!, t.gy - SIDE_DX[side]!)
        if (!other) continue
        const opposite = (side + 4) & 7
        const a = slab(t, p, j, side)
        const axis = side === 0 || side === 4 ? 2 : 0
        const va = t.polyVerts[p * 6 + j]! * 3
        const vb = t.polyVerts[p * 6 + ((j + 1) % n)]! * 3
        const pos = t.verts[va + (axis === 2 ? 0 : 2)]!
        for (let q = 0; q < other.polyCount; q++) {
          if (other.polyType[q] !== 0) continue
          const m = other.polyVertCount[q]!
          for (let e = 0; e < m; e++) {
            if (other.polyNeis[q * 6 + e] !== (EXT_LINK | opposite)) continue
            const vc = other.polyVerts[q * 6 + e]! * 3
            if (Math.abs(pos - other.verts[vc + (axis === 2 ? 0 : 2)]!) > 0.01) continue
            const b = slab(other, q, e, opposite)
            if (!overlapSlabs(a, b, 0.01, t.walkableClimb)) continue
            const lo = Math.max(a[0], b[0])
            const hi = Math.min(a[2], b[2])
            const span = t.verts[vb + axis]! - t.verts[va + axis]!
            if (Math.abs(span) < 1e-9) continue
            let tmin = (lo - t.verts[va + axis]!) / span
            let tmax = (hi - t.verts[va + axis]!) / span
            if (tmin > tmax) [tmin, tmax] = [tmax, tmin]
            list.push({
              to: refOf(tileId(other.gx, other.gy), q),
              from: 0,
              tmin: Math.max(0, tmin),
              tmax: Math.min(1, tmax),
              edge: j
            })
          }
        }
      }
    }
    this.links.set(id, out)
    return out
  }

  /** The edge points (left, right) a path crosses between two linked polygons. */
  private portal(from: number, link: Edge): { left: Vec; right: Vec; mid: Vec } | null {
    const f = this.polyOf(from)
    if (!f) return null
    const { t, poly } = f
    const n = t.polyVertCount[poly]!
    const a = t.polyVerts[poly * 6 + link.edge]! * 3
    const b = t.polyVerts[poly * 6 + ((link.edge + 1) % n)]! * 3
    const left: Vec = [t.verts[a]!, t.verts[a + 1]!, t.verts[a + 2]!]
    const right: Vec = [t.verts[b]!, t.verts[b + 1]!, t.verts[b + 2]!]
    const lerp = (k: number): Vec => [
      left[0] + (right[0] - left[0]) * k,
      left[1] + (right[1] - left[1]) * k,
      left[2] + (right[2] - left[2]) * k
    ]
    const l = link.tmin > 0 || link.tmax < 1 ? lerp(link.tmin) : left
    const r = link.tmin > 0 || link.tmax < 1 ? lerp(link.tmax) : right
    return { left: l, right: r, mid: [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2] }
  }

  private neighbours(ref: number): Edge[] {
    const f = this.polyOf(ref)
    return f ? (this.edges(f.t)[f.poly] ?? []) : []
  }

  /**
   * A path between two server positions. `partial` is set when the goal can't be reached and the path
   * ends at the nearest polygon the search got to (what the server walks in that case).
   */
  findPath(from: Vec, to: Vec, mode: NavMode = 'walk'): { found: boolean; partial: boolean; points: Vec[] } {
    const start = this.nearestPoly(from[0], from[1], from[2], mode)
    const end = this.nearestPoly(to[0], to[1], to[2], mode)
    if (!start || !end) return { found: false, partial: false, points: [] }
    const flags = MODE_FLAGS[mode]
    const rs: Vec = [from[1], start.height, from[0]]
    const re: Vec = [to[1], end.height, to[0]]

    // A* over polygons, positions at edge midpoints (dtNavMeshQuery::findPath).
    interface Node {
      ref: number
      pos: Vec
      g: number
      f: number
      parent: Node | null
      closed: boolean
    }
    const nodes = new Map<number, Node>()
    interface Entry {
      n: Node
      f: number
    }
    const open: Entry[] = []
    const push = (n: Node): void => {
      open.push({ n, f: n.f })
      let i = open.length - 1
      while (i > 0) {
        const parent = (i - 1) >> 1
        if (open[parent]!.f <= open[i]!.f) break
        ;[open[parent], open[i]] = [open[i]!, open[parent]!]
        i = parent
      }
    }
    const pop = (): Entry => {
      const top = open[0]!
      const last = open.pop()!
      if (open.length) {
        open[0] = last
        let i = 0
        for (;;) {
          const l = i * 2 + 1
          const r = l + 1
          let m = i
          if (l < open.length && open[l]!.f < open[m]!.f) m = l
          if (r < open.length && open[r]!.f < open[m]!.f) m = r
          if (m === i) break
          ;[open[m], open[i]] = [open[i]!, open[m]!]
          i = m
        }
      }
      return top
    }
    const dist = (a: Vec, b: Vec): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
    const H = 0.999
    const first: Node = { ref: start.ref, pos: rs, g: 0, f: dist(rs, re) * H, parent: null, closed: false }
    nodes.set(start.ref, first)
    push(first)
    let best = first
    let bestH = first.f
    let reached: Node | null = null
    let expanded = 0
    while (open.length && expanded < 60000) {
      const entry = pop()
      const cur = entry.n
      if (cur.closed || entry.f !== cur.f) continue // an older entry of a node found a cheaper way since
      cur.closed = true
      expanded++
      if (cur.ref === end.ref) {
        reached = cur
        break
      }
      for (const link of this.neighbours(cur.ref)) {
        const target = this.polyOf(link.to)
        if (!target || !(target.t.polyFlags[target.poly]! & flags)) continue
        const portal = this.portal(cur.ref, link)
        if (!portal) continue
        let n = nodes.get(link.to)
        if (n?.closed) continue
        const pos = portal.mid
        const g = cur.g + dist(cur.pos, pos)
        const finishing = link.to === end.ref
        const h = dist(pos, re) * H
        const total = g + (finishing ? dist(pos, re) - h : 0)
        const f = total + h
        if (n && n.f <= f) continue
        if (!n) {
          n = { ref: link.to, pos, g: total, f, parent: cur, closed: false }
          nodes.set(link.to, n)
        } else {
          n.pos = pos
          n.g = total
          n.f = f
          n.parent = cur
        }
        push(n)
        if (h < bestH) {
          bestH = h
          best = n
        }
      }
    }
    const last = reached ?? best
    const refs: number[] = []
    for (let n: Node | null = last; n; n = n.parent) refs.push(n.ref)
    refs.reverse()

    // Funnel: pull the string through the portals (dtNavMeshQuery::findStraightPath).
    const goal: Vec = reached ? re : this.closestOnPoly(last.ref, re)
    const portals: { left: Vec; right: Vec }[] = []
    for (let i = 0; i + 1 < refs.length; i++) {
      const link = this.neighbours(refs[i]!).find((l) => l.to === refs[i + 1])
      const portal = link && this.portal(refs[i]!, link)
      if (portal) portals.push({ left: portal.left, right: portal.right })
    }
    portals.push({ left: goal, right: goal })
    const pts = funnel(rs, portals)
    // Back to server coordinates.
    const points = pts.map((p): Vec => [p[2], p[0], p[1]])
    if (points.length) {
      points[0] = [from[0], from[1], start.height]
    }
    return { found: true, partial: !reached, points }
  }

  private closestOnPoly(ref: number, p: Vec): Vec {
    const f = this.polyOf(ref)
    if (!f) return p
    const { t, poly } = f
    const n = t.polyVertCount[poly]!
    let cx = 0
    let cy = 0
    let cz = 0
    for (let k = 0; k < n; k++) {
      const v = t.polyVerts[poly * 6 + k]! * 3
      cx += t.verts[v]! / n
      cy += t.verts[v + 1]! / n
      cz += t.verts[v + 2]! / n
    }
    if (inPoly(t, poly, p[0], p[2])) return [p[0], polyHeight(t, poly, p[0], p[2]) ?? cy, p[2]]
    // Nearest point on the outline.
    let best: Vec = [cx, cy, cz]
    let bestD = Infinity
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = t.polyVerts[poly * 6 + i]! * 3
      const b = t.polyVerts[poly * 6 + j]! * 3
      const ax = t.verts[a]!
      const az = t.verts[a + 2]!
      const dx = t.verts[b]! - ax
      const dz = t.verts[b + 2]! - az
      const len = dx * dx + dz * dz
      const k = len > 0 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[2] - az) * dz) / len)) : 0
      const q: Vec = [ax + dx * k, t.verts[a + 1]! + (t.verts[b + 1]! - t.verts[a + 1]!) * k, az + dz * k]
      const d = (q[0] - p[0]) ** 2 + (q[2] - p[2]) ** 2
      if (d < bestD) {
        bestD = d
        best = q
      }
    }
    return best
  }

  /**
   * The path with a point at least every `step` yards, each on the mesh's surface (the straight legs
   * between corners cross uneven ground), so a creature drawn along it follows the ground.
   */
  densify(points: Vec[], step: number): Vec[] {
    if (step <= 0 || points.length < 2) return points
    const out: Vec[] = [points[0]!]
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!
      const b = points[i]!
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      const n = Math.max(1, Math.ceil(length / step))
      for (let k = 1; k <= n; k++) {
        const f = k / n
        const x = a[0] + (b[0] - a[0]) * f
        const y = a[1] + (b[1] - a[1]) * f
        const z = a[2] + (b[2] - a[2]) * f
        out.push([x, y, k === n ? b[2] : (this.height(x, y, z) ?? z)])
      }
    }
    return out
  }

  /** Surface height of the mesh nearest to a server position, or null where there's no mesh. */
  height(x: number, y: number, z: number, mode: NavMode = 'any'): number | null {
    const p = this.nearestPoly(x, y, z, mode)
    return p && p.on ? p.height : null
  }

  /** Every polygon of a tile for drawing: flat triangles and the outline, in server coordinates. */
  draw(gx: number, gy: number): { triangles: Float32Array; lines: Float32Array; kinds: Uint8Array } | null {
    const t = this.tile(gx, gy)
    if (!t) return null
    const tri: number[] = []
    const kinds: number[] = []
    const lines: number[] = []
    for (let p = 0; p < t.polyCount; p++) {
      if (t.polyType[p] !== 0) continue
      const n = t.polyVertCount[p]!
      const at = (k: number): Vec => {
        const v = t.polyVerts[p * 6 + k]! * 3
        return [t.verts[v + 2]!, t.verts[v]!, t.verts[v + 1]!]
      }
      const flags = t.polyFlags[p]!
      const kind = flags & NAV.water ? 2 : flags & NAV.magmaSlime ? 3 : flags & NAV.steep ? 1 : 0
      const a = at(0)
      for (let k = 1; k + 1 < n; k++) {
        tri.push(...a, ...at(k), ...at(k + 1))
        kinds.push(kind)
      }
      for (let k = 0; k < n; k++) {
        const nei = t.polyNeis[p * 6 + k]!
        if (nei !== 0 && !(nei & EXT_LINK)) continue // only walls and tile borders
        lines.push(...at(k), ...at((k + 1) % n))
      }
    }
    return { triangles: new Float32Array(tri), lines: new Float32Array(lines), kinds: new Uint8Array(kinds) }
  }
}

// ── Funnel ───────────────────────────────────────────────────────

const area2 = (a: Vec, b: Vec, c: Vec): number => {
  const ax = b[0] - a[0]
  const az = b[2] - a[2]
  const bx = c[0] - a[0]
  const bz = c[2] - a[2]
  return bx * az - ax * bz
}

const same = (a: Vec, b: Vec): boolean => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 < 1e-8

/** The shortest line through the portals (simple stupid funnel); the last portal is the goal. */
function funnel(start: Vec, portals: { left: Vec; right: Vec }[]): Vec[] {
  const out: Vec[] = [start]
  let apex = start
  let left = start
  let right = start
  let apexIndex = 0
  let leftIndex = 0
  let rightIndex = 0
  let guard = 0
  for (let i = 0; i < portals.length && guard++ < 100000;) {
    const l = portals[i]!.left
    const r = portals[i]!.right
    if (area2(apex, right, r) <= 0) {
      if (same(apex, right) || area2(apex, left, r) > 0) {
        right = r
        rightIndex = i
      } else {
        apex = left
        apexIndex = leftIndex
        out.push(apex)
        left = apex
        right = apex
        leftIndex = apexIndex
        rightIndex = apexIndex
        i = apexIndex + 1
        continue
      }
    }
    if (area2(apex, left, l) >= 0) {
      if (same(apex, left) || area2(apex, right, l) < 0) {
        left = l
        leftIndex = i
      } else {
        apex = right
        apexIndex = rightIndex
        out.push(apex)
        left = apex
        right = apex
        leftIndex = apexIndex
        rightIndex = apexIndex
        i = apexIndex + 1
        continue
      }
    }
    i++
  }
  const goal = portals[portals.length - 1]!.left
  if (!same(out[out.length - 1]!, goal)) out.push(goal)
  return out
}
