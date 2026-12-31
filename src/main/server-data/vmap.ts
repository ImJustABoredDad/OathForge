import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TILE_YARDS } from './grid-map'
import { noteProblem } from '../problems'

/**
 * The server's `vmaps` folder: the buildings (WMOs) and big objects the server collides with.
 *
 *   <map>.vmtree            the map's bounding interval hierarchy over every model instance
 *   <map>_<y>_<x>.vmtile    the instances in one tile (each points at its slot in the tree)
 *   <model>.vmo             a model: groups of triangles, each with its own hierarchy
 *
 * Read the way TrinityCore does (MapTree.cpp, WorldModel.cpp, BoundingIntervalHierarchy.h), and
 * queried in the server's "internal" coordinates (x and y mirrored around the world's centre).
 */

const MAGIC = 'VMAP_4.8'
const MOD_HAS_BOUND = 4
/** Half the world, in yards: internal = MID - server (x and y). */
const MID = 0.5 * 64 * 533.33333333
const FUZZY = 0.00001

type Vec = [number, number, number]

// ── Bounding interval hierarchy ──────────────────────────────────

class Bih {
  readonly lo: Vec
  readonly hi: Vec
  readonly tree: Uint32Array
  readonly floats: Float32Array
  readonly objects: Uint32Array
  /** Bytes read, from the start of the hierarchy. */
  readonly size: number

  constructor(data: Buffer, at: number) {
    this.lo = [data.readFloatLE(at), data.readFloatLE(at + 4), data.readFloatLE(at + 8)]
    this.hi = [data.readFloatLE(at + 12), data.readFloatLE(at + 16), data.readFloatLE(at + 20)]
    const treeSize = data.readUInt32LE(at + 24)
    let p = at + 28
    // Copy into aligned storage: the same words are read as integers and as floats.
    const words = new ArrayBuffer(treeSize * 4)
    new Uint8Array(words).set(data.subarray(p, p + treeSize * 4))
    this.tree = new Uint32Array(words)
    this.floats = new Float32Array(words)
    p += treeSize * 4
    const count = data.readUInt32LE(p)
    p += 4
    const objects = new ArrayBuffer(count * 4)
    new Uint8Array(objects).set(data.subarray(p, p + count * 4))
    this.objects = new Uint32Array(objects)
    p += count * 4
    this.size = p - at
  }

  /**
   * Calls `visit(object, limit)` for every object the ray might hit, nearest parts first.
   * `limit.d` is the furthest distance still of interest; visit may shrink it and returns whether it hit.
   */
  intersectRay(
    o: Vec,
    dir: Vec,
    limit: { d: number },
    visit: (object: number, limit: { d: number }) => boolean,
    stopAtFirst: boolean
  ): void {
    const { tree, floats, objects } = this
    let tMin = -1
    let tMax = -1
    const inv: Vec = [1 / dir[0], 1 / dir[1], 1 / dir[2]]
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dir[i]) > FUZZY) {
        let t1 = (this.lo[i]! - o[i]!) * inv[i]!
        let t2 = (this.hi[i]! - o[i]!) * inv[i]!
        if (t1 > t2) [t1, t2] = [t2, t1]
        if (t1 > tMin) tMin = t1
        if (t2 < tMax || tMax < 0) tMax = t2
        if (tMax <= 0 || tMin >= limit.d) return
      }
    }
    if (tMin > tMax) return
    tMin = Math.max(tMin, 0)
    tMax = Math.min(tMax, limit.d)

    const front: Vec = [0, 0, 0]
    const back: Vec = [0, 0, 0]
    const front3: Vec = [0, 0, 0]
    const back3: Vec = [0, 0, 0]
    for (let i = 0; i < 3; i++) {
      const negative = dir[i]! < 0 || Object.is(dir[i], -0) ? 1 : 0
      front[i] = negative
      back[i] = negative ^ 1
      front3[i] = negative * 3
      back3[i] = (negative ^ 1) * 3
      front[i]!++
      back[i]!++
    }

    const stackNode: number[] = []
    const stackNear: number[] = []
    const stackFar: number[] = []
    let node = 0
    for (;;) {
      for (;;) {
        const tn = tree[node]!
        const axis = (tn & (3 << 30)) >>> 30
        const bvh2 = (tn & (1 << 29)) !== 0
        let offset = tn & ~(7 << 29)
        if (!bvh2) {
          if (axis < 3) {
            const tf = (floats[node + front[axis]!]! - o[axis]!) * inv[axis]!
            const tb = (floats[node + back[axis]!]! - o[axis]!) * inv[axis]!
            if (tf < tMin && tb > tMax) break
            const backNode = offset + back3[axis]!
            node = backNode
            if (tf < tMin) {
              tMin = tb >= tMin ? tb : tMin
              continue
            }
            node = offset + front3[axis]!
            if (tb > tMax) {
              tMax = tf <= tMax ? tf : tMax
              continue
            }
            stackNode.push(backNode)
            stackNear.push(tb >= tMin ? tb : tMin)
            stackFar.push(tMax)
            tMax = tf <= tMax ? tf : tMax
            continue
          }
          let n = tree[node + 1]!
          while (n > 0) {
            if (visit(objects[offset]!, limit) && stopAtFirst) return
            n--
            offset++
          }
          break
        }
        if (axis > 2) return
        const tf = (floats[node + front[axis]!]! - o[axis]!) * inv[axis]!
        const tb = (floats[node + back[axis]!]! - o[axis]!) * inv[axis]!
        node = offset
        tMin = tf >= tMin ? tf : tMin
        tMax = tb <= tMax ? tb : tMax
        if (tMin > tMax) break
      }
      for (;;) {
        if (stackNode.length === 0) return
        tMin = stackNear.pop()!
        const nextNode = stackNode.pop()!
        const nextFar = stackFar.pop()!
        if (limit.d < tMin) continue
        node = nextNode
        tMax = nextFar
        break
      }
    }
  }
}

// ── Models ───────────────────────────────────────────────────────

class Group {
  constructor(
    readonly vertices: Float32Array,
    readonly triangles: Uint32Array,
    readonly tree: Bih | null
  ) {}

  /** Calls `hit(distance)` for every triangle the ray crosses within the limit. */
  rays(o: Vec, dir: Vec, limit: { d: number }, hit: (distance: number) => boolean, stopAtFirst: boolean): void {
    if (!this.tree) return
    const { vertices: v, triangles: t } = this
    this.tree.intersectRay(
      o,
      dir,
      limit,
      (entry, lim) => {
        const i0 = t[entry * 3]! * 3
        const i1 = t[entry * 3 + 1]! * 3
        const i2 = t[entry * 3 + 2]! * 3
        // Möller–Trumbore as in WorldModel.cpp's IntersectTriangle (two-sided).
        const e1x = v[i1]! - v[i0]!
        const e1y = v[i1 + 1]! - v[i0 + 1]!
        const e1z = v[i1 + 2]! - v[i0 + 2]!
        const e2x = v[i2]! - v[i0]!
        const e2y = v[i2 + 1]! - v[i0 + 1]!
        const e2z = v[i2 + 2]! - v[i0 + 2]!
        const px = dir[1] * e2z - dir[2] * e2y
        const py = dir[2] * e2x - dir[0] * e2z
        const pz = dir[0] * e2y - dir[1] * e2x
        const a = e1x * px + e1y * py + e1z * pz
        if (Math.abs(a) < 1e-5) return false
        const f = 1 / a
        const sx = o[0] - v[i0]!
        const sy = o[1] - v[i0 + 1]!
        const sz = o[2] - v[i0 + 2]!
        const u = f * (sx * px + sy * py + sz * pz)
        if (u < 0 || u > 1) return false
        const qx = sy * e1z - sz * e1y
        const qy = sz * e1x - sx * e1z
        const qz = sx * e1y - sy * e1x
        const w = f * (dir[0] * qx + dir[1] * qy + dir[2] * qz)
        if (w < 0 || u + w > 1) return false
        const d = f * (e2x * qx + e2y * qy + e2z * qz)
        if (d > 0 && d < lim.d && hit(d)) {
          lim.d = d // a hit that counts: only nearer ones matter from here
          return true
        }
        return false
      },
      stopAtFirst
    )
  }
}

export class WorldModel {
  constructor(
    private readonly groups: Group[],
    private readonly tree: Bih | null
  ) {}

  rays(o: Vec, dir: Vec, limit: { d: number }, hit: (distance: number) => boolean, stopAtFirst: boolean): void {
    if (this.groups.length === 1) {
      this.groups[0]!.rays(o, dir, limit, hit, stopAtFirst)
      return
    }
    this.tree?.intersectRay(
      o,
      dir,
      limit,
      (entry, lim) => {
        let found = false
        this.groups[entry]?.rays(o, dir, lim, (d) => (hit(d) ? (found = true) : false), stopAtFirst)
        return found
      },
      stopAtFirst
    )
  }
}

/** Parses a .vmo file; null when it isn't one. */
export function parseModel(data: Buffer): WorldModel | null {
  if (data.length < 28 || data.toString('latin1', 0, 8) !== MAGIC) return null
  let p = 8
  if (data.toString('latin1', p, p + 4) !== 'WMOD') return null
  p += 4 + 4 + 4 // chunk size, root WMO id
  if (data.toString('latin1', p, p + 4) !== 'GMOD') return new WorldModel([], null)
  p += 4
  const count = data.readUInt32LE(p)
  p += 4
  const groups: Group[] = []
  for (let g = 0; g < count; g++) {
    p += 24 + 4 + 4 // bound, flags, WMO id
    if (data.toString('latin1', p, p + 4) !== 'VERT') return null
    p += 4 + 4
    const vertexCount = data.readUInt32LE(p)
    p += 4
    if (vertexCount === 0) {
      groups.push(new Group(new Float32Array(0), new Uint32Array(0), null))
      continue
    }
    const vertices = new Float32Array(vertexCount * 3)
    for (let i = 0; i < vertices.length; i++, p += 4) vertices[i] = data.readFloatLE(p)
    if (data.toString('latin1', p, p + 4) !== 'TRIM') return null
    p += 4 + 4
    const triangleCount = data.readUInt32LE(p)
    p += 4
    const triangles = new Uint32Array(triangleCount * 3)
    for (let i = 0; i < triangles.length; i++, p += 4) triangles[i] = data.readUInt32LE(p)
    if (data.toString('latin1', p, p + 4) !== 'MBIH') return null
    p += 4
    const tree = new Bih(data, p)
    p += tree.size
    if (data.toString('latin1', p, p + 4) !== 'LIQU') return null
    p += 4
    p += 4 + data.readUInt32LE(p) // liquid chunk (size excludes its own field)
    groups.push(new Group(vertices, triangles, tree))
  }
  let tree: Bih | null = null
  if (data.toString('latin1', p, p + 4) === 'GBIH') tree = new Bih(data, p + 4)
  return new WorldModel(groups, tree)
}

// ── Instances ────────────────────────────────────────────────────

interface Spawn {
  flags: number
  id: number
  pos: Vec
  rot: Vec
  scale: number
  bound: { lo: Vec; hi: Vec } | null
  name: string
}

/** One ModelSpawn from a .vmtree or .vmtile; `end` is where the next record starts. */
function readSpawn(data: Buffer, at: number): { spawn: Spawn; end: number } | null {
  if (at + 4 > data.length) return null
  let p = at
  const flags = data.readUInt32LE(p)
  p += 4 + 2 // flags, ADT id
  const id = data.readUInt32LE(p)
  p += 4
  const pos: Vec = [data.readFloatLE(p), data.readFloatLE(p + 4), data.readFloatLE(p + 8)]
  p += 12
  const rot: Vec = [data.readFloatLE(p), data.readFloatLE(p + 4), data.readFloatLE(p + 8)]
  p += 12
  const scale = data.readFloatLE(p)
  p += 4
  let bound: Spawn['bound'] = null
  if (flags & MOD_HAS_BOUND) {
    bound = {
      lo: [data.readFloatLE(p), data.readFloatLE(p + 4), data.readFloatLE(p + 8)],
      hi: [data.readFloatLE(p + 12), data.readFloatLE(p + 16), data.readFloatLE(p + 20)]
    }
    p += 24
  }
  const nameLength = data.readUInt32LE(p)
  p += 4
  if (nameLength > 500 || p + nameLength > data.length) return null
  const name = data.toString('latin1', p, p + nameLength)
  return { spawn: { flags, id, pos, rot, scale, bound, name }, end: p + nameLength }
}

class Instance {
  /** Inverse rotation, row-major: G3D's fromEulerAnglesZYX(rot.y, rot.x, rot.z) transposed. */
  private readonly inv: number[]
  private readonly invScale: number

  constructor(
    readonly spawn: Spawn,
    private readonly model: WorldModel
  ) {
    const rad = Math.PI / 180
    const z = spawn.rot[1] * rad
    const y = spawn.rot[0] * rad
    const x = spawn.rot[2] * rad
    const [cz, sz, cy, sy, cx, sx] = [Math.cos(z), Math.sin(z), Math.cos(y), Math.sin(y), Math.cos(x), Math.sin(x)]
    // R = Rz * Ry * Rx
    const r = [
      cz * cy,
      cz * sy * sx - sz * cx,
      cz * sy * cx + sz * sx,
      sz * cy,
      sz * sy * sx + cz * cx,
      sz * sy * cx - cz * sx,
      -sy,
      cy * sx,
      cy * cx
    ] as const
    // Inverse = transpose.
    this.inv = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]]
    this.invScale = 1 / spawn.scale
  }

  private enters(o: Vec, dir: Vec, max: number): boolean {
    const b = this.spawn.bound
    if (!b) return true
    let tMin = 0
    let tMax = max
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dir[i]!) < 1e-12) {
        if (o[i]! < b.lo[i]! || o[i]! > b.hi[i]!) return false
        continue
      }
      let t1 = (b.lo[i]! - o[i]!) / dir[i]!
      let t2 = (b.hi[i]! - o[i]!) / dir[i]!
      if (t1 > t2) [t1, t2] = [t2, t1]
      tMin = Math.max(tMin, t1)
      tMax = Math.min(tMax, t2)
      if (tMin > tMax) return false
    }
    return true
  }

  /** Every crossing of the ray within `limit.d`, as a distance along it (hit returns whether it counts). */
  rays(o: Vec, dir: Vec, limit: { d: number }, hit: (distance: number) => boolean, stopAtFirst: boolean): boolean {
    if (!this.enters(o, dir, limit.d)) return false
    const i = this.inv
    const px = (o[0] - this.spawn.pos[0]) * this.invScale
    const py = (o[1] - this.spawn.pos[1]) * this.invScale
    const pz = (o[2] - this.spawn.pos[2]) * this.invScale
    const mo: Vec = [
      i[0]! * px + i[1]! * py + i[2]! * pz,
      i[3]! * px + i[4]! * py + i[5]! * pz,
      i[6]! * px + i[7]! * py + i[8]! * pz
    ]
    const md: Vec = [
      i[0]! * dir[0] + i[1]! * dir[1] + i[2]! * dir[2],
      i[3]! * dir[0] + i[4]! * dir[1] + i[5]! * dir[2],
      i[6]! * dir[0] + i[7]! * dir[1] + i[8]! * dir[2]
    ]
    const scale = this.spawn.scale
    const local = { d: limit.d * this.invScale }
    let found = false
    this.model.rays(
      mo,
      md,
      local,
      (d) => {
        if (hit(d * scale)) {
          found = true
          return true
        }
        return false
      },
      stopAtFirst
    )
    return found
  }
}

// ── Map trees ────────────────────────────────────────────────────

const pad = (n: number, width: number): string => String(n).padStart(width, '0')

/** Server coordinates to the vmaps' internal ones. */
export const toInternal = (x: number, y: number, z: number): Vec => [MID - x, MID - y, z]

class MapTree {
  private readonly instances: (Instance | null)[]
  private readonly loaded = new Set<string>()

  private constructor(
    private readonly vmaps: VMaps,
    private readonly mapId: number,
    private readonly tiled: boolean,
    private readonly bih: Bih
  ) {
    this.instances = new Array<Instance | null>(bih.objects.length).fill(null)
  }

  static open(vmaps: VMaps, mapId: number, file: string): MapTree | null {
    let data: Buffer
    try {
      data = readFileSync(file)
    } catch (err) {
      noteProblem(file, err)
      return null
    }
    if (data.length < 17 || data.toString('latin1', 0, 8) !== MAGIC) {
      console.warn(`${file} is not a vmap of this server version (${MAGIC}).`)
      return null
    }
    const tiled = data[8] !== 0
    if (data.toString('latin1', 9, 13) !== 'NODE') return null
    const bih = new Bih(data, 13)
    const tree = new MapTree(vmaps, mapId, tiled, bih)
    const gobj = 13 + bih.size
    if (!tiled && data.toString('latin1', gobj, gobj + 4) === 'GOBJ') {
      const one = readSpawn(data, gobj + 4)
      const model = one && vmaps.model(one.spawn.name)
      if (one && model) tree.instances[0] = new Instance(one.spawn, model)
    }
    return tree
  }

  /** Loads the instances of the tile under a server position (once). */
  private load(x: number, y: number): void {
    if (!this.tiled) return
    const gx = Math.trunc(32 - x / TILE_YARDS)
    const gy = Math.trunc(32 - y / TILE_YARDS)
    const key = `${gx}:${gy}`
    if (this.loaded.has(key)) return
    this.loaded.add(key)
    const file = join(this.vmaps.folder, `${pad(this.mapId, 3)}_${pad(gy, 2)}_${pad(gx, 2)}.vmtile`)
    if (!existsSync(file)) return
    let data: Buffer
    try {
      data = readFileSync(file)
    } catch (err) {
      noteProblem(file, err)
      return
    }
    if (data.length < 12 || data.toString('latin1', 0, 8) !== MAGIC)
      return console.warn(`${file} is not a vmap of this server version (${MAGIC}).`)
    const count = data.readUInt32LE(8)
    let p = 12
    for (let i = 0; i < count; i++) {
      const read = readSpawn(data, p)
      if (!read) return
      const slot = data.readUInt32LE(read.end)
      p = read.end + 4
      if (slot >= this.instances.length || this.instances[slot]) continue
      const model = this.vmaps.model(read.spawn.name)
      if (model) this.instances[slot] = new Instance(read.spawn, model)
    }
  }

  /** Heights of every surface a downward ray from (x, y, z) crosses within `depth`, top first. */
  surfaces(x: number, y: number, z: number, depth: number): number[] {
    this.load(x, y)
    const out: number[] = []
    const limit = { d: depth }
    this.bih.intersectRay(
      toInternal(x, y, z),
      [0, 0, -1],
      limit,
      (slot) => {
        let hit = false
        this.instances[slot]?.rays(
          toInternal(x, y, z),
          [0, 0, -1],
          { d: depth },
          (d) => {
            out.push(z - d)
            hit = true
            return false
          },
          false
        )
        return hit
      },
      false
    )
    out.sort((a, b) => b - a)
    return out.filter((h, i) => i === 0 || out[i - 1]! - h > 0.05)
  }

  /** The first thing between two server positions, as a fraction of the way (null when clear). */
  firstHit(a: Vec, b: Vec): number | null {
    for (const p of [a, b]) this.load(p[0], p[1])
    // Walk the tiles along the line so every instance on it is in.
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    for (let d = 0; d < length; d += TILE_YARDS / 2) {
      const t = length ? d / length : 0
      this.load(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
    }
    const o = toInternal(a[0], a[1], a[2])
    const e = toInternal(b[0], b[1], b[2])
    const dx = e[0] - o[0]
    const dy = e[1] - o[1]
    const dz = e[2] - o[2]
    const max = Math.hypot(dx, dy, dz)
    if (max < 1e-6) return null
    const dir: Vec = [dx / max, dy / max, dz / max]
    const limit = { d: max }
    let nearest = Infinity
    this.bih.intersectRay(
      o,
      dir,
      limit,
      (slot) => {
        let hit = false
        this.instances[slot]?.rays(
          o,
          dir,
          { d: Math.min(max, nearest) },
          (d) => {
            if (d < nearest) nearest = d
            hit = true
            return true
          },
          true
        )
        return hit
      },
      false
    )
    return nearest === Infinity ? null : nearest / max
  }
}

/** A data folder's vmaps. */
export class VMaps {
  private readonly trees = new Map<number, MapTree | null>()
  private readonly models = new Map<string, WorldModel | null>()

  constructor(readonly folder: string) {}

  exists(): boolean {
    return existsSync(this.folder)
  }

  /** A model by the name a spawn gives it (the file is "<name>.vmo"). */
  model(name: string): WorldModel | null {
    let model = this.models.get(name)
    if (model === undefined) {
      model = null
      for (const file of [`${name}.vmo`, name]) {
        const path = join(this.folder, file)
        if (!existsSync(path)) continue
        try {
          model = parseModel(readFileSync(path))
        } catch (err) {
          console.warn(`${path} can't be read:`, err)
          model = null
        }
        break
      }
      if (this.models.size >= 400) this.models.delete(this.models.keys().next().value!)
      this.models.set(name, model)
    }
    return model
  }

  tree(mapId: number): MapTree | null {
    let tree = this.trees.get(mapId)
    if (tree === undefined) {
      tree = MapTree.open(this, mapId, join(this.folder, `${pad(mapId, 3)}.vmtree`))
      this.trees.set(mapId, tree)
    }
    return tree
  }

  /** Whether the map has collision data at all. */
  has(mapId: number): boolean {
    return this.tree(mapId) !== null
  }

  /** Heights of the surfaces below (x, y, z), top first. */
  surfaces(mapId: number, x: number, y: number, z: number, depth: number): number[] {
    return this.tree(mapId)?.surfaces(x, y, z, depth) ?? []
  }

  /** Whether the straight line between two server positions is clear of buildings. */
  lineOfSight(mapId: number, a: Vec, b: Vec): boolean {
    return (this.tree(mapId)?.firstHit(a, b) ?? null) === null
  }

  /** Where the line from a to b first meets something: a fraction of the way, or null. */
  firstHit(mapId: number, a: Vec, b: Vec): number | null {
    return this.tree(mapId)?.firstHit(a, b) ?? null
  }
}
