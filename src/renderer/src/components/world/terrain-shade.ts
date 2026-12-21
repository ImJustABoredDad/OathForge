import { ALPHA_ATLAS_SIZE, CHUNK_SIZE, ZEROPOINT } from '@shared/world'
import { pixelsIn } from './terrain-paint'
import { falloff, type Falloff } from './terrain-sculpt'

/**
 * Edit mode's lighting tools, the maths only: vertex shading (MCCV, a colour per terrain vertex that multiplies the
 * textures, 127 = unchanged) and baked shadows (MCSH, a 64 × 64 bit map per chunk the client darkens). Shadows can
 * be painted by hand or baked: a spot is in shadow when the terrain between it and the sun is higher than the ray.
 * Tiles are read through `tileAt`, so this runs without a view.
 */

/** What a tile gives these tools. */
export interface ShadeTile {
  x: number
  y: number
  /** Render position of the tile's corner; positions are relative to it. */
  origin: [number, number, number]
  /** 145 vertices per chunk: x, height, z (relative to the corner). */
  positions: Float32Array
  /** MCCV per vertex, RGBA, 127 = unchanged. */
  colors: Uint8Array
  /** Chunks whose file has vertex colours (1). */
  hasColors: Uint8Array
  /** 1024 × 1024 RGBA atlas; the shadow of each chunk's 64 × 64 block is in A (255 = shadow). */
  alpha: Uint8Array
}

export interface ColorEdit {
  /** The tile, as y * 64 + x. */
  tile: number
  chunk: number
  before: Uint8Array
  after: Uint8Array
  hadColors: boolean
}

export interface ShadowEdit {
  tile: number
  chunk: number
  /** 64 × 64, 0 or 255. */
  before: Uint8Array
  after: Uint8Array
}

export interface ShadeStroke<E> {
  edits: Map<number, E>
  /** Shadow pixels the bake has already worked out this stroke (the sun doesn't move during it). */
  baked: Set<number>
}

export interface ShadeBrush {
  radius: number
  falloff: Falloff
  /** The share of the radius (0–1) at full strength (the brush's hardness). */
  inner?: number
}

/** Where the light comes from, as a direction from the sun to the ground (render space), and the ground's height. */
export interface Sun {
  direction: [number, number, number]
  groundAt: (x: number, z: number) => number | null
  /** The highest ground there is to look at: a ray above it can't be blocked any more. */
  top?: number
}

const VERTS = 145
const NEUTRAL = 127
/** How far the bake looks toward the sun (yards) and in what steps. */
const BAKE_REACH = 300
const BAKE_STEP = 1
/** Ground this little above the ray still counts as lit (rounding along the surface itself). */
const BAKE_BIAS = 0.3

export class TerrainShader {
  constructor(private readonly tileAt: (x: number, y: number) => ShadeTile | undefined) {}

  begin<E>(): ShadeStroke<E> {
    return { edits: new Map(), baked: new Set() }
  }

  // ── Vertex colours ──────────────────────────────────────────────

  /** The vertex colour (RGB, 127 = unchanged) nearest a render position, or null outside the loaded tiles. */
  colorAt(x: number, z: number): [number, number, number] | null {
    let best: [number, number, number] | null = null
    let distance = Infinity
    this.eachVertex(x, z, CHUNK_SIZE / 8, (tile, v, d) => {
      if (d >= distance) return
      distance = d
      best = [tile.colors[v * 4]!, tile.colors[v * 4 + 1]!, tile.colors[v * 4 + 2]!]
    })
    return best
  }

  /**
   * One dab of the shading brush: the vertices under it move toward `color` (MCCV values, 127 = unchanged) by
   * `amount` (0–1) at the centre, or back toward 127 when erasing. Returns the tiles that changed.
   */
  shade(
    stroke: ShadeStroke<ColorEdit>,
    x: number,
    z: number,
    brush: ShadeBrush,
    color: [number, number, number],
    amount: number,
    erase: boolean
  ): Set<ShadeTile> {
    const touched = new Set<ShadeTile>()
    const target = erase ? [NEUTRAL, NEUTRAL, NEUTRAL] : color
    this.eachVertex(x, z, brush.radius, (tile, v, d, chunk) => {
      const f = falloff(brush.falloff, d / brush.radius, brush.inner) * amount
      if (f <= 0) return
      const key = (tile.y * 64 + tile.x) * 256 + chunk
      if (!stroke.edits.has(key)) {
        const before = tile.colors.slice(chunk * VERTS * 4, (chunk + 1) * VERTS * 4)
        stroke.edits.set(key, {
          tile: tile.y * 64 + tile.x,
          chunk,
          before,
          after: before,
          hadColors: !!tile.hasColors[chunk]
        })
      }
      for (let c = 0; c < 3; c++) {
        const i = v * 4 + c
        const now = tile.colors[i]!
        tile.colors[i] = stochastic(now + (target[c]! - now) * f)
      }
      tile.hasColors[chunk] = 1
      touched.add(tile)
    })
    return touched
  }

  finishColors(stroke: ShadeStroke<ColorEdit>): ColorEdit[] | null {
    const out: ColorEdit[] = []
    for (const e of stroke.edits.values()) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      e.after = tile.colors.slice(e.chunk * VERTS * 4, (e.chunk + 1) * VERTS * 4)
      if (!same(e.before, e.after)) out.push(e)
      else if (!e.hadColors) tile.hasColors[e.chunk] = 0
    }
    return out.length ? out : null
  }

  restoreColors(edits: ColorEdit[], which: 'before' | 'after'): Set<ShadeTile> {
    const touched = new Set<ShadeTile>()
    for (const e of edits) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      tile.colors.set(e[which], e.chunk * VERTS * 4)
      tile.hasColors[e.chunk] = which === 'after' || e.hadColors ? 1 : 0
      touched.add(tile)
    }
    return touched
  }

  // ── Shadows ─────────────────────────────────────────────────────

  /**
   * One dab of the shadow brush: every shadow pixel under it is set (`mode` shadow), cleared (light) or worked out
   * from the sun (bake). Returns the tiles that changed.
   */
  shadow(
    stroke: ShadeStroke<ShadowEdit>,
    x: number,
    z: number,
    brush: ShadeBrush,
    mode: 'shadow' | 'light' | 'bake',
    sun?: Sun
  ): Set<ShadeTile> {
    const touched = new Set<ShadeTile>()
    this.eachChunk(x, z, brush.radius, (tile, chunk, x0, z0) => {
      const area = pixelsIn(x0, z0, x, z, brush)
      if (!area.length) return
      const key = (tile.y * 64 + tile.x) * 256 + chunk
      if (!stroke.edits.has(key)) {
        const before = shadowOf(tile, chunk)
        stroke.edits.set(key, { tile: tile.y * 64 + tile.x, chunk, before, after: before })
      }
      const ix = chunk % 16
      const iy = Math.floor(chunk / 16)
      const step = CHUNK_SIZE / 63
      for (const { pixel } of area) {
        let value = mode === 'shadow' ? 255 : 0
        if (mode === 'bake' && sun) {
          const done = key * 4096 + pixel
          if (stroke.baked.has(done)) continue
          stroke.baked.add(done)
          const px = x0 + (pixel % 64) * step
          const pz = z0 + Math.floor(pixel / 64) * step
          value = inShadow(px, pz, sun) ? 255 : 0
        }
        const at = ((iy * 64 + Math.floor(pixel / 64)) * ALPHA_ATLAS_SIZE + ix * 64 + (pixel % 64)) * 4 + 3
        if (tile.alpha[at] === value) continue
        tile.alpha[at] = value
        touched.add(tile)
      }
    })
    return touched
  }

  finishShadows(stroke: ShadeStroke<ShadowEdit>): ShadowEdit[] | null {
    const out: ShadowEdit[] = []
    for (const e of stroke.edits.values()) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      e.after = shadowOf(tile, e.chunk)
      if (!same(e.before, e.after)) out.push(e)
    }
    return out.length ? out : null
  }

  restoreShadows(edits: ShadowEdit[], which: 'before' | 'after'): Set<ShadeTile> {
    const touched = new Set<ShadeTile>()
    for (const e of edits) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      setShadow(tile, e.chunk, e[which])
      touched.add(tile)
    }
    return touched
  }

  /** A chunk's shadow as the writer takes it: 64 × 64, 1 = in shadow. */
  static shadowBits(tile: ShadeTile, chunk: number): Uint8Array {
    return shadowOf(tile, chunk).map((v) => (v >= 128 ? 1 : 0))
  }

  // ── Where the brush reaches ─────────────────────────────────────

  /** Every chunk the brush's square reaches, with its tile and corner (render). */
  private eachChunk(
    x: number,
    z: number,
    radius: number,
    visit: (tile: ShadeTile, chunk: number, x0: number, z0: number) => void
  ): void {
    const gx = (x + ZEROPOINT) / CHUNK_SIZE
    const gz = (z + ZEROPOINT) / CHUNK_SIZE
    const reach = radius / CHUNK_SIZE
    for (let row = Math.floor(gz - reach); row <= Math.floor(gz + reach); row++) {
      for (let col = Math.floor(gx - reach); col <= Math.floor(gx + reach); col++) {
        const tile = this.tileAt(col >> 4, row >> 4)
        if (tile) visit(tile, (row & 15) * 16 + (col & 15), col * CHUNK_SIZE - ZEROPOINT, row * CHUNK_SIZE - ZEROPOINT)
      }
    }
  }

  /** Every vertex within `radius` of a render position (its tile, index, distance and chunk). */
  private eachVertex(
    x: number,
    z: number,
    radius: number,
    visit: (tile: ShadeTile, vertex: number, distance: number, chunk: number) => void
  ): void {
    this.eachChunk(x, z, radius, (tile, chunk) => {
      for (let v = chunk * VERTS; v < (chunk + 1) * VERTS; v++) {
        const d = Math.hypot(
          tile.origin[0] + tile.positions[v * 3]! - x,
          tile.origin[2] + tile.positions[v * 3 + 2]! - z
        )
        if (d < radius) visit(tile, v, d, chunk)
      }
    })
  }
}

/** Whether the ground at a render position is hidden from the sun by terrain between it and the sun. */
export function inShadow(x: number, z: number, sun: Sun): boolean {
  const ground = sun.groundAt(x, z)
  if (ground === null) return false
  // Toward the sun: against the light's direction.
  const [dx, dy, dz] = sun.direction
  const length = Math.hypot(dx, dy, dz) || 1
  const ux = -dx / length
  const uy = -dy / length
  const uz = -dz / length
  if (uy <= 0) return true // the sun is below the horizon
  // Steps grow with the distance: near ground matters most, far ground only when it is high.
  for (let s = BAKE_STEP; s <= BAKE_REACH; s += Math.max(BAKE_STEP, s * 0.04)) {
    const ray = ground + uy * s
    if (sun.top !== undefined && ray > sun.top) return false
    const h = sun.groundAt(x + ux * s, z + uz * s)
    if (h === null) return false
    if (h > ray + BAKE_BIAS) return true
  }
  return false
}

function shadowOf(tile: ShadeTile, chunk: number): Uint8Array {
  const out = new Uint8Array(4096)
  const ix = chunk % 16
  const iy = Math.floor(chunk / 16)
  for (let row = 0; row < 64; row++) {
    const at = ((iy * 64 + row) * ALPHA_ATLAS_SIZE + ix * 64) * 4 + 3
    for (let col = 0; col < 64; col++) out[row * 64 + col] = tile.alpha[at + col * 4]!
  }
  return out
}

function setShadow(tile: ShadeTile, chunk: number, map: Uint8Array): void {
  const ix = chunk % 16
  const iy = Math.floor(chunk / 16)
  for (let row = 0; row < 64; row++) {
    const at = ((iy * 64 + row) * ALPHA_ATLAS_SIZE + ix * 64) * 4 + 3
    for (let col = 0; col < 64; col++) tile.alpha[at + col * 4] = map[row * 64 + col]!
  }
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Rounds up or down at random by the fraction, so small steps still add up over a stroke. */
function stochastic(v: number): number {
  const floor = Math.floor(v)
  return Math.max(0, Math.min(255, floor + (Math.random() < v - floor ? 1 : 0)))
}
