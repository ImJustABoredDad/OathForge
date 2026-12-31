import { Matrix4, Quaternion, Vector3 } from 'three'
import { CHUNK_SIZE, ZEROPOINT, type GroundEffect, type TerrainTile } from '@shared/world'
import type { DoodadLayer } from './models'
import { terrainHeight } from './terrain'
import { cellEffect } from './terrain-paint'

/**
 * The ground effects near the camera: the grass, flowers and stones the client scatters over the terrain. Each cell
 * (8 × 8 a chunk) grows the effect of one of its chunk's texture layers. The models and where they grow are the
 * client's; how many and at which spots in a cell is close to it, not the same (the client makes them up as it goes).
 */

/** How far from the camera they are drawn (yards). */
export const GROUND_EFFECT_REACH = 90
const CELL = CHUNK_SIZE / 8
/** The camera moves this far before the cells around it are gone through again. */
const STEP = 6
/** Time per frame spent going through the cells: flying brings in hundreds at once. */
const BUDGET_MS = 1.5
/** The most models in one cell (at the usual density). */
const CELL_LIMIT = 10

let read: Promise<GroundEffect[]> | null = null
/** The client's ground effects (read once; tried again after an error). */
export function clientGroundEffects(): Promise<GroundEffect[]> {
  read ??= window.api.world.groundEffects().catch((err: unknown) => {
    read = null
    throw err
  })
  return read
}

/** Models are Z up, the view is Y up. */
const UPRIGHT = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2)

/** Numbers 0–1 that are always the same for a seed: a cell looks the same each time it comes into view. */
function randomOf(seed: number): () => number {
  let a = seed | 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The effect for each of its ids. */
export function effectsById(effects: readonly GroundEffect[]): Map<number, GroundEffect> {
  const out = new Map<number, GroundEffect>()
  for (const e of effects) for (const id of e.ids) out.set(id, e)
  return out
}

interface Cell {
  /** The effect it grew, and the heights of its corners and middle (they change where and how the models stand). */
  effect: number
  heights: [number, number, number, number, number]
  keys: string[]
}

export class GroundEffectLayer {
  private effects: Map<number, GroundEffect> | null = null
  private loading = false
  private on = false
  private dirty = true
  /** How far from the camera they grow (yards). */
  get reach(): number {
    return this._reach
  }
  set reach(yards: number) {
    if (yards === this._reach) return
    this._reach = yards
    this.dirty = true
  }
  private _reach = GROUND_EFFECT_REACH
  /** How thick they grow (1: as usual). */
  set density(density: number) {
    if (density === this._density) return
    this._density = density
    this.clear()
  }
  private _density = 1
  private readonly from = new Vector3(Infinity, 0, 0)
  /** The cells grown: what each was made from, and its models' keys. */
  private readonly cells = new Map<number, Cell>()
  /** The pass through the cells that is under way (a few milliseconds of it each frame). */
  private pass: Generator<void> | null = null

  constructor(
    private readonly layer: DoodadLayer,
    private readonly tileAt: (x: number, y: number) => TerrainTile | undefined,
    private readonly changed: () => void,
    /** The client's effects were read. */
    private readonly loaded: () => void
  ) {}

  /** False for an effect id that scatters nothing (true for all until the client's effects are read). */
  scatters(id: number): boolean {
    return !this.effects || this.effects.has(id)
  }

  setShown(on: boolean): void {
    if (on === this.on) return
    this.on = on
    this.layer.root.visible = on
    this.dirty = true
    if (!on) return this.clear()
    if (this.effects || this.loading) return
    this.loading = true
    void clientGroundEffects()
      .then((list) => {
        this.effects = effectsById(list)
        this.refresh()
        this.loaded()
      })
      .catch(() => {})
      .finally(() => (this.loading = false))
  }

  /** The terrain changed (layers, cells, heights, holes) or a tile came or went: goes through the cells again. */
  refresh(): void {
    this.dirty = true
    if (this.on) this.changed()
  }

  clear(): void {
    for (const cell of this.cells.values()) for (const key of cell.keys) this.layer.remove(key)
    this.cells.clear()
    this.pass = null
    this.dirty = true
  }

  /** Cells are still being gone through. */
  get busy(): boolean {
    return this.on && !!this.effects && (this.dirty || !!this.pass)
  }

  /** Grows the cells that came near `camera` (or the spot given instead) or changed, and takes away the ones out of reach. */
  update(camera: Vector3): void {
    if (!this.on || !this.effects) return
    if (!this.pass) {
      const moved = Math.hypot(camera.x - this.from.x, camera.z - this.from.z)
      if (!this.dirty && moved < STEP) return
      this.dirty = false
      this.from.copy(camera)
      this.pass = this.goThrough(this.from.clone(), this.effects)
    }
    const deadline = performance.now() + BUDGET_MS
    while (performance.now() < deadline) {
      if (this.pass.next().done) {
        this.pass = null
        break
      }
    }
  }

  /** One pass over the cells around `camera`; it stops after every cell that grew, and every row. */
  private *goThrough(camera: Vector3, effects: Map<number, GroundEffect>): Generator<void> {
    const gx = Math.floor((camera.x + ZEROPOINT) / CELL)
    const gz = Math.floor((camera.z + ZEROPOINT) / CELL)
    const seen = new Set<number>()
    const n = Math.ceil(this._reach / CELL)
    for (let z = gz - n; z <= gz + n; z++) {
      yield
      for (let x = gx - n; x <= gx + n; x++) {
        if (x < 0 || z < 0 || x >= 8192 || z >= 8192) continue
        const cx = (x + 0.5) * CELL - ZEROPOINT
        const cz = (z + 0.5) * CELL - ZEROPOINT
        if (Math.hypot(cx - camera.x, cz - camera.z) > this._reach) continue
        const tile = this.tileAt(x >> 7, z >> 7)
        if (!tile) continue
        const chunk = ((z >> 3) & 15) * 16 + ((x >> 3) & 15)
        const id = cellEffect(tile, chunk, (z & 7) * 8 + (x & 7))
        const effect = id ? effects.get(id) : undefined
        if (!effect) continue
        // Bit (row * 4 + column) of the chunk's holes cuts these 2 × 2 cells.
        if ((tile.holes[chunk]! >> (((z & 7) >> 1) * 4 + ((x & 7) >> 1))) & 1) continue
        const key = z * 8192 + x
        seen.add(key)
        const h = tile.heights
        const at = chunk * 145 + (z & 7) * 17 + (x & 7)
        const [a, b, c, d, m] = [h[at]!, h[at + 1]!, h[at + 17]!, h[at + 18]!, h[at + 9]!]
        const there = this.cells.get(key)
        if (there) {
          const t = there.heights
          if (there.effect === effect.id && t[0] === a && t[1] === b && t[2] === c && t[3] === d && t[4] === m) continue
          for (const k of there.keys) this.layer.remove(k)
        }
        // The way the ground faces.
        const up = new Vector3((a + c - b - d) / (2 * CELL), 1, (a + b - c - d) / (2 * CELL)).normalize()
        this.cells.set(key, {
          effect: effect.id,
          heights: [a, b, c, d, m],
          keys: this.grow(tile, x, z, key, effect, up)
        })
        this.changed()
        yield
      }
    }
    let gone = 0
    for (const [key, cell] of this.cells) {
      if (seen.has(key)) continue
      for (const k of cell.keys) this.layer.remove(k)
      this.cells.delete(key)
      this.changed()
      if (++gone % 8 === 0) yield
    }
  }

  private grow(tile: TerrainTile, x: number, z: number, cell: number, effect: GroundEffect, up: Vector3): string[] {
    const random = randomOf(cell)
    const total = effect.doodads.reduce((sum, d) => sum + d.weight, 0)
    // The usual density (8) is about five to a cell.
    const count = Math.min(
      CELL_LIMIT * Math.max(1, this._density),
      Math.max(1, Math.floor(effect.density * 0.6 * this._density + random()))
    )
    const lean = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up)
    const keys: string[] = []
    for (let i = 0; i < count; i++) {
      let pick = random() * total
      const doodad = effect.doodads.find((d) => (pick -= d.weight) < 0) ?? effect.doodads[0]!
      const px = (x + random()) * CELL - ZEROPOINT
      const pz = (z + random()) * CELL - ZEROPOINT
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), random() * Math.PI * 2)
      const y = terrainHeight(tile, px, pz)
      if (y === null) continue
      const key = `g${cell}_${i}`
      this.layer.add(
        key,
        doodad.path,
        new Matrix4().compose(new Vector3(px, y, pz), turn.premultiply(lean).multiply(UPRIGHT), new Vector3(1, 1, 1))
      )
      keys.push(key)
    }
    return keys
  }
}
