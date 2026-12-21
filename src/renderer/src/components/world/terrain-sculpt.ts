import { UNIT_SIZE, ZEROPOINT } from '@shared/world'

/**
 * Terrain sculpting: the maths of edit mode's brushes, with no drawing in it.
 *
 * Every terrain vertex of the map sits on one lattice with a step of half a unit (UNIT_SIZE / 2): a chunk is
 * 16 lattice steps wide, a tile 256. Outer vertices are on even lattice points, the 8 × 8 inner ones on odd
 * (odd, odd) points. A vertex on the edge of a chunk (or tile) exists in each chunk that touches it, so one
 * lattice point can be up to four vertices; they must always hold the same height, or the terrain cracks.
 * The field below reads and writes by lattice point and keeps all the copies equal.
 */

export const HALF_UNIT = UNIT_SIZE / 2
const VERTS_PER_CHUNK = 145
/** Lattice points per chunk edge, per tile edge. */
const CHUNK_STEPS = 16
const TILE_STEPS = 256
/** Lattice points across the map (64 tiles). */
const MAP_STEPS = 64 * TILE_STEPS
/** Key of a lattice point (gx, gz): unique, since gx < MAP_STEPS < GRID. */
const GRID = 32768
export const pointKey = (gx: number, gz: number): number => gz * GRID + gx
export const keyX = (key: number): number => key % GRID
export const keyZ = (key: number): number => Math.floor(key / GRID)

/** The part of a loaded tile the sculpting touches (a TerrainTile has all of it). */
export interface FieldTile {
  x: number
  y: number
  /** 145 vertices per chunk, 256 chunks: x, height, z per vertex (x and z relative to the tile). */
  positions: Float32Array
  /** 3 signed bytes per vertex, 127 = 1 (render space). */
  normals: Int8Array
  /** Absolute heights, one per vertex. */
  heights: Float32Array
  minHeight: number
  maxHeight: number
}

/** The lattice point nearest a render position (x, z). */
export function latticeOf(x: number, z: number): [number, number] {
  return [Math.round((x + ZEROPOINT) / HALF_UNIT), Math.round((z + ZEROPOINT) / HALF_UNIT)]
}

/** A vertex exists on the lattice where both coordinates are even (outer vertices) or both odd (inner). */
export const isVertex = (gx: number, gz: number): boolean => ((gx ^ gz) & 1) === 0

/** Every vertex of every loaded tile as one height field over the lattice. */
export class TerrainField {
  constructor(private readonly tileAt: (tileX: number, tileY: number) => FieldTile | undefined) {}

  /** The slots a lattice coordinate falls in along one axis: [chunk, step in chunk] (two on a chunk border). */
  private static slots(g: number): [number, number][] {
    const chunk = Math.floor(g / CHUNK_STEPS)
    const local = g - chunk * CHUNK_STEPS
    return local === 0 && chunk > 0
      ? [
          [chunk, 0],
          [chunk - 1, CHUNK_STEPS]
        ]
      : [[chunk, local]]
  }

  /** Every loaded copy of the vertex at lattice point (gx, gz): its tile and vertex number in the tile. */
  private copies(gx: number, gz: number): { tile: FieldTile; v: number }[] {
    if (gx < 0 || gz < 0 || gx > MAP_STEPS || gz > MAP_STEPS || !isVertex(gx, gz)) return []
    const out: { tile: FieldTile; v: number }[] = []
    for (const [cx, lx] of TerrainField.slots(gx)) {
      for (const [cz, lz] of TerrainField.slots(gz)) {
        if (cx > 1023 || cz > 1023) continue
        const tile = this.tileAt(cx >> 4, cz >> 4)
        if (!tile) continue
        const index = lx % 2 === 0 ? (lz / 2) * 17 + lx / 2 : ((lz - 1) / 2) * 17 + 9 + (lx - 1) / 2
        out.push({ tile, v: ((cz & 15) * 16 + (cx & 15)) * VERTS_PER_CHUNK + index })
      }
    }
    return out
  }

  /** The height at a lattice point; undefined when no loaded tile has it. */
  height(gx: number, gz: number): number | undefined {
    const first = this.copies(gx, gz)[0]
    return first ? first.tile.heights[first.v] : undefined
  }

  /** Sets the height of every loaded copy; returns the tiles changed (added to `touched`). */
  set(gx: number, gz: number, height: number, touched: Set<FieldTile>): void {
    for (const { tile, v } of this.copies(gx, gz)) {
      tile.heights[v] = height
      tile.positions[v * 3 + 1] = height
      if (height < tile.minHeight) tile.minHeight = height
      if (height > tile.maxHeight) tile.maxHeight = height
      touched.add(tile)
    }
  }

  /** Re-makes the normal of the vertex at a lattice point from the heights around it. */
  updateNormal(gx: number, gz: number): void {
    const copies = this.copies(gx, gz)
    if (!copies.length) return
    const here = copies[0]!.tile.heights[copies[0]!.v]!
    // The four vertices one unit away along the axes (the same kind of vertex on this lattice).
    const at = (dx: number, dz: number): number => this.height(gx + dx, gz + dz) ?? here
    const east = at(2, 0)
    const west = at(-2, 0)
    const south = at(0, 2)
    const north = at(0, -2)
    const slopeX = (east - west) / (2 * UNIT_SIZE)
    const slopeZ = (south - north) / (2 * UNIT_SIZE)
    const length = Math.hypot(slopeX, 1, slopeZ)
    const nx = Math.round((-slopeX / length) * 127)
    const ny = Math.round((1 / length) * 127)
    const nz = Math.round((-slopeZ / length) * 127)
    for (const { tile, v } of copies) {
      tile.normals[v * 3] = nx
      tile.normals[v * 3 + 1] = ny
      tile.normals[v * 3 + 2] = nz
    }
  }
}

/** How a brush's strength falls off from its centre (1) to its edge (0). */
export type Falloff = 'smooth' | 'linear' | 'plateau' | 'sharp'

export const FALLOFFS: { id: Falloff; label: string }[] = [
  { id: 'smooth', label: 'Smooth' },
  { id: 'linear', label: 'Linear' },
  { id: 'plateau', label: 'Plateau' },
  { id: 'sharp', label: 'Sharp' }
]

/**
 * Strength 0–1 at `t` (distance / radius, 0–1). With an inner part (0–1 of the radius, the brush's hardness) the
 * strength is full inside it and the falloff runs over the rest.
 */
export function falloff(kind: Falloff, t: number, inner = 0): number {
  if (t >= 1) return 0
  if (inner > 0) {
    if (t <= inner) return 1
    t = (t - inner) / (1 - inner)
  }
  switch (kind) {
    case 'smooth':
      return 0.5 * (1 + Math.cos(Math.PI * t))
    case 'linear':
      return 1 - t
    case 'plateau':
      return t <= 0.7 ? 1 : (1 - t) / 0.3
    case 'sharp':
      return (1 - t) * (1 - t)
  }
}

export interface Brush {
  /** Yards. */
  radius: number
  falloff: Falloff
  /** Raise and lower: yards per second at the centre. Smooth and flatten: how fast they blend (per second ≈ speed / 2). */
  speed: number
  /** The part of the radius (0–0.95) where the brush is at full strength; the falloff runs over the rest. */
  inner?: number
}

/** What a custom brush (a plugin's, or a paste) sees of one point under it. */
export interface BrushPoint {
  /** Render position of the vertex. */
  x: number
  z: number
  /** Its height now. */
  height: number
  /** Yards from the brush's centre. */
  distance: number
  /** The brush's strength here, 0–1 (falloff and hardness). */
  weight: number
}

export type SculptOp =
  | { kind: 'raise'; direction: 1 | -1 }
  | { kind: 'smooth' }
  /**
   * Level toward a height; with `plane`, toward a slope instead: the target at a point is `target` plus `grade`
   * yards per yard along the direction (dx, dz) from (x, z) (angled flatten: ramps).
   */
  | {
      kind: 'flatten'
      target: number
      mode: 'both' | 'up' | 'down'
      plane?: { x: number; z: number; dx: number; dz: number; grade: number }
    }
  /** Any rule for the new height of each point (plugin brushes, pasted terrain); `dt` is the dab's length. */
  | { kind: 'custom'; height: (p: BrushPoint, dt: number) => number; reach?: number }
  /**
   * Raise or lower by a shape instead of the falloff: `weight` gives 0–1 for a point (dx, dz) yards from the centre,
   * and may reach past the radius (up to radius × √2, the corners of a turned square).
   */
  | { kind: 'stamp'; direction: 1 | -1; weight: (dx: number, dz: number) => number }

/** What one stroke changed: each lattice point's height before and after, for undo and redo. */
export interface StrokeEdit {
  keys: number[]
  before: number[]
  after: number[]
}

/** A stroke in progress: the first height of every point it touched. */
export interface Stroke {
  before: Map<number, number>
}

/** The eight vertices around a lattice point: the four diagonals and the four two steps along the axes. */
const AROUND: [number, number][] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
  [2, 0],
  [-2, 0],
  [0, 2],
  [0, -2]
]

/** Applies brushes to a field; remembers what a stroke changed. */
export class Sculptor {
  constructor(readonly field: TerrainField) {}

  begin(): Stroke {
    return { before: new Map() }
  }

  /**
   * One brush dab at render position (x, z) lasting `dt` seconds. Every height is read first and written after,
   * so the result doesn't depend on the order the points are visited. Returns the tiles that changed.
   */
  apply(stroke: Stroke, x: number, z: number, brush: Brush, op: SculptOp, dt: number): Set<FieldTile> {
    const touched = new Set<FieldTile>()
    const field = this.field
    const gx0 = (x + ZEROPOINT) / HALF_UNIT
    const gz0 = (z + ZEROPOINT) / HALF_UNIT
    const reach =
      (brush.radius * (op.kind === 'stamp' ? Math.SQRT2 : op.kind === 'custom' ? (op.reach ?? 1) : 1)) / HALF_UNIT
    const points: { gx: number; gz: number; height: number; weight: number; distance: number }[] = []
    for (let gz = Math.floor(gz0 - reach); gz <= Math.ceil(gz0 + reach); gz++) {
      for (let gx = Math.floor(gx0 - reach); gx <= Math.ceil(gx0 + reach); gx++) {
        if (!isVertex(gx, gz)) continue
        const distance = Math.hypot(gx - gx0, gz - gz0) * HALF_UNIT
        const weight =
          op.kind === 'stamp'
            ? op.weight((gx - gx0) * HALF_UNIT, (gz - gz0) * HALF_UNIT)
            : falloff(brush.falloff, distance / brush.radius, brush.inner)
        if (weight <= 0 && op.kind !== 'custom') continue
        if (op.kind === 'custom' && distance > (op.reach ?? 1) * brush.radius) continue
        const height = field.height(gx, gz)
        if (height === undefined) continue
        points.push({ gx, gz, height, weight, distance })
      }
    }
    if (!points.length) return touched

    const blend = Math.min(1, brush.speed * 0.5 * dt)
    const next = points.map((p) => {
      switch (op.kind) {
        case 'raise':
        case 'stamp':
          return p.height + op.direction * brush.speed * p.weight * dt
        case 'smooth': {
          let sum = 0
          let count = 0
          for (const [dx, dz] of AROUND) {
            const h = field.height(p.gx + dx, p.gz + dz)
            if (h === undefined) continue
            sum += h
            count++
          }
          return count ? p.height + (sum / count - p.height) * Math.min(1, blend * p.weight) : p.height
        }
        case 'flatten': {
          const plane = op.plane
          const target = plane
            ? op.target +
              plane.grade *
                ((p.gx * HALF_UNIT - ZEROPOINT - plane.x) * plane.dx +
                  (p.gz * HALF_UNIT - ZEROPOINT - plane.z) * plane.dz)
            : op.target
          if (op.mode === 'up' && target < p.height) return p.height
          if (op.mode === 'down' && target > p.height) return p.height
          return p.height + (target - p.height) * Math.min(1, blend * p.weight)
        }
        case 'custom': {
          const h = op.height(
            {
              x: p.gx * HALF_UNIT - ZEROPOINT,
              z: p.gz * HALF_UNIT - ZEROPOINT,
              height: p.height,
              distance: p.distance,
              weight: p.weight
            },
            dt
          )
          return Number.isFinite(h) ? h : p.height
        }
      }
    })

    this.write(stroke, points, next, touched)
    return touched
  }

  /** Writes new heights for points of a stroke (remembering the first height of each) and re-makes the normals. */
  private write(
    stroke: Stroke,
    points: readonly { gx: number; gz: number; height: number }[],
    next: readonly number[],
    touched: Set<FieldTile>
  ): void {
    const field = this.field
    const changed = new Set<number>()
    points.forEach((p, i) => {
      const height = next[i]!
      if (height === p.height) return
      const key = pointKey(p.gx, p.gz)
      if (!stroke.before.has(key)) stroke.before.set(key, p.height)
      field.set(p.gx, p.gz, height, touched)
      changed.add(key)
      // The normals of this point and of the ones whose normals read it.
      for (const [dx, dz] of [
        [0, 0],
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2]
      ] as const)
        changed.add(pointKey(p.gx + dx, p.gz + dz))
    })
    for (const key of changed) field.updateNormal(keyX(key), keyZ(key))
  }

  /** The vertices (lattice keys) under a brush at render position (x, z): edit mode's vertex selection. */
  pointsUnder(x: number, z: number, radius: number): number[] {
    const gx0 = (x + ZEROPOINT) / HALF_UNIT
    const gz0 = (z + ZEROPOINT) / HALF_UNIT
    const reach = radius / HALF_UNIT
    const out: number[] = []
    for (let gz = Math.floor(gz0 - reach); gz <= Math.ceil(gz0 + reach); gz++)
      for (let gx = Math.floor(gx0 - reach); gx <= Math.ceil(gx0 + reach); gx++) {
        if (!isVertex(gx, gz) || Math.hypot(gx - gx0, gz - gz0) > reach) continue
        if (this.field.height(gx, gz) !== undefined) out.push(pointKey(gx, gz))
      }
    return out
  }

  /**
   * Sets new heights for chosen vertices (lattice keys) in one go: `height` gives each one's new height from its
   * current one. For the vertex selection (raise it, level it, smooth it). Returns the tiles changed.
   */
  applyToPoints(stroke: Stroke, keys: Iterable<number>, height: (h: number, key: number) => number): Set<FieldTile> {
    const touched = new Set<FieldTile>()
    const points: { gx: number; gz: number; height: number }[] = []
    const next: number[] = []
    for (const key of keys) {
      const gx = keyX(key)
      const gz = keyZ(key)
      const now = this.field.height(gx, gz)
      if (now === undefined) continue
      const h = height(now, key)
      points.push({ gx, gz, height: now })
      next.push(Number.isFinite(h) ? h : now)
    }
    this.write(stroke, points, next, touched)
    return touched
  }

  /** The average of the eight vertices around a lattice point (or its own height when it has none loaded). */
  around(key: number): number {
    const gx = keyX(key)
    const gz = keyZ(key)
    let sum = 0
    let count = 0
    for (const [dx, dz] of AROUND) {
      const h = this.field.height(gx + dx, gz + dz)
      if (h === undefined) continue
      sum += h
      count++
    }
    return count ? sum / count : (this.field.height(gx, gz) ?? 0)
  }

  /**
   * A copy of the ground under a brush, for pasting elsewhere: each vertex as its offset from the centre (yards) and
   * its height above the centre's. Null when nothing there is loaded.
   */
  copyArea(x: number, z: number, radius: number): TerrainClip | null {
    // The nearest outer vertex is the centre, so a paste lands on the same kind of lattice point.
    const [lx, lz] = latticeOf(x, z)
    const cx = 2 * Math.round(lx / 2)
    const cz = 2 * Math.round(lz / 2)
    const centre = this.field.height(cx, cz)
    if (centre === undefined) return null
    const points: number[] = []
    for (const key of this.pointsUnder(cx * HALF_UNIT - ZEROPOINT, cz * HALF_UNIT - ZEROPOINT, radius)) {
      const h = this.field.height(keyX(key), keyZ(key))!
      points.push((keyX(key) - cx) * HALF_UNIT, (keyZ(key) - cz) * HALF_UNIT, h - centre)
    }
    return points.length ? { radius, points } : null
  }

  /** The stroke as an edit (null when nothing changed): heights before, and the heights now. */
  finish(stroke: Stroke): StrokeEdit | null {
    if (!stroke.before.size) return null
    const keys: number[] = []
    const before: number[] = []
    const after: number[] = []
    for (const [key, height] of stroke.before) {
      const now = this.field.height(keyX(key), keyZ(key))
      if (now === undefined || now === height) continue
      keys.push(key)
      before.push(height)
      after.push(now)
    }
    return keys.length ? { keys, before, after } : null
  }

  /** Puts an edit's `before` (undo) or `after` (redo) heights back. Returns the tiles changed. */
  restore(edit: StrokeEdit, which: 'before' | 'after'): Set<FieldTile> {
    const touched = new Set<FieldTile>()
    const heights = edit[which]
    const normals = new Set<number>()
    edit.keys.forEach((key, i) => {
      const gx = keyX(key)
      const gz = keyZ(key)
      this.field.set(gx, gz, heights[i]!, touched)
      for (const [dx, dz] of [
        [0, 0],
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2]
      ] as const)
        normals.add(pointKey(gx + dx, gz + dz))
    })
    for (const key of normals) this.field.updateNormal(keyX(key), keyZ(key))
    return touched
  }
}

/** Ground copied by copyArea: (dx, dz, height above the centre) per vertex, flat. */
export interface TerrainClip {
  radius: number
  points: number[]
}

/**
 * The height a paste gives the point (dx, dz) yards from where it is pasted (centre height `base`), or null where the
 * copy has no vertex. The copy is read at the nearest copied vertex (pastes land on the same lattice).
 */
export function clipHeight(clip: TerrainClip, dx: number, dz: number, turn = 0): number | null {
  // Turned back into the copy's frame.
  const c = Math.cos(-turn)
  const sn = Math.sin(-turn)
  const u = dx * c - dz * sn
  const v = dx * sn + dz * c
  let best = Infinity
  let height: number | null = null
  for (let i = 0; i < clip.points.length; i += 3) {
    const d = (clip.points[i]! - u) ** 2 + (clip.points[i + 1]! - v) ** 2
    if (d < best) {
      best = d
      height = clip.points[i + 2]!
    }
  }
  return best <= HALF_UNIT * HALF_UNIT * 2 ? height : null
}
