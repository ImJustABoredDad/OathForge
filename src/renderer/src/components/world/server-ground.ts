import { Vector3 } from 'three'
import type { NavMode, ServerDataStatus } from '@shared/server-data'

/**
 * The server's ground (maps + vmaps) and navigation (mmaps) for the 3D view, asked of the main
 * process. Heights are cached on a one-yard grid and filled in the background in batches, so
 * `heightAt` can be called every frame: it answers from what's cached and returns null (the caller
 * falls back to the terrain it has) until the answer is in.
 *
 * Render coordinates are (−Y, Z, −X) of the server's; the conversions are at the edge here.
 */

/** Heights are asked for the whole column (every floor and roof, then the terrain). */
const COLUMN_TOP = 3000
const COLUMN_DEPTH = 6000
/** How long to gather cells before asking, and the most points in one request. */
const BATCH_MS = 25
const BATCH_MAX = 1500
/** Cells kept before the cache starts over. */
const CELL_LIMIT = 200_000
/** Neighbouring samples further apart than this are different surfaces (a wall, a cliff): don't slope between them. */
const SAME_SURFACE = 2.5

const cellKey = (ix: number, iz: number): number => (ix + 40000) * 80000 + (iz + 40000)

export class ServerGround {
  private mapId: number | null = null
  private status: ServerDataStatus | null = null
  private cells = new Map<number, Float32Array>()
  private pending = new Set<number>()
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Bumped when the map changes, so answers to old requests are dropped. */
  private generation = 0

  /** Called with what the map has once it's known (the page shows it). */
  onStatus: ((status: ServerDataStatus) => void) | null = null

  constructor(/** Called when new heights arrive (the view redraws). */ private readonly onFilled: () => void) {}

  /** Starts using a map: asks the main process what data it has. */
  async open(mapId: number): Promise<ServerDataStatus> {
    this.mapId = mapId
    this.generation++
    this.cells.clear()
    this.pending.clear()
    this.status = null
    const generation = this.generation
    const status = await window.api.serverData.status(mapId)
    if (generation === this.generation) {
      this.status = status
      this.onStatus?.(status)
    }
    return status
  }

  close(): void {
    this.mapId = null
    this.status = null
    this.generation++
    this.cells.clear()
    this.pending.clear()
  }

  /** What the open map has: heights (maps/vmaps), collision (vmaps), navigation (mmaps). */
  get has(): { heights: boolean; collision: boolean; navigation: boolean } {
    const s = this.status
    return { heights: !!s && (s.maps || s.vmaps), collision: !!s?.vmaps, navigation: !!s?.mmaps }
  }

  /** The open map's id. */
  get map(): number | null {
    return this.mapId
  }

  get info(): ServerDataStatus | null {
    return this.status
  }

  /** Ground heights at a render position nearest to `y`, once they're in; null until then (or with no data). */
  heightAt(x: number, z: number, y: number): number | null {
    if (!this.has.heights) return null
    const ix = Math.floor(x)
    const iz = Math.floor(z)
    const fx = x - ix
    const fz = z - iz
    const heights: (number | null)[] = []
    let missing = false
    for (const [dx, dz] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1]
    ] as const) {
      const cell = this.cells.get(cellKey(ix + dx, iz + dz))
      if (!cell) {
        this.want(ix + dx, iz + dz)
        missing = true
        heights.push(null)
        continue
      }
      let best: number | null = null
      for (const h of cell) if (best === null || Math.abs(h - y) < Math.abs(best - y)) best = h
      heights.push(best)
    }
    if (missing) {
      // Partial answers are still useful: the nearest corner that's in.
      const near = heights[(fx >= 0.5 ? 1 : 0) + (fz >= 0.5 ? 2 : 0)]
      return near ?? null
    }
    const [h00, h10, h01, h11] = heights as [number | null, number | null, number | null, number | null]
    if (h00 === null || h10 === null || h01 === null || h11 === null) {
      return heights[(fx >= 0.5 ? 1 : 0) + (fz >= 0.5 ? 2 : 0)] ?? null
    }
    const lo = Math.min(h00, h10, h01, h11)
    const hi = Math.max(h00, h10, h01, h11)
    if (hi - lo > SAME_SURFACE) return heights[(fx >= 0.5 ? 1 : 0) + (fz >= 0.5 ? 2 : 0)]!
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz
  }

  /** Asks for a cell's heights (batched). */
  private want(ix: number, iz: number): void {
    const key = cellKey(ix, iz)
    if (this.pending.has(key) || this.cells.has(key)) return
    this.pending.add(key)
    this.timer ??= setTimeout(() => void this.flush(), BATCH_MS)
  }

  /** Asks for the cells around a render position now (so a creature about to walk there finds them in). */
  prefetch(x: number, z: number, radius: number): void {
    if (!this.has.heights) return
    for (let ix = Math.floor(x - radius); ix <= Math.ceil(x + radius); ix++)
      for (let iz = Math.floor(z - radius); iz <= Math.ceil(z + radius); iz++) this.want(ix, iz)
  }

  private async flush(): Promise<void> {
    this.timer = null
    const mapId = this.mapId
    if (mapId === null || this.pending.size === 0) return
    const generation = this.generation
    const keys = [...this.pending].slice(0, BATCH_MAX)
    for (const k of keys) this.pending.delete(k)
    if (this.pending.size) this.timer = setTimeout(() => void this.flush(), BATCH_MS)
    const points = keys.map((key): [number, number, number] => {
      const ix = Math.floor(key / 80000) - 40000
      const iz = (key % 80000) - 40000
      return [-iz, -ix, COLUMN_TOP] // server X = −render z, Y = −render x
    })
    try {
      const samples = await window.api.serverData.heights(mapId, points, COLUMN_DEPTH)
      if (generation !== this.generation) return
      if (this.cells.size > CELL_LIMIT) this.cells.clear()
      keys.forEach((key, i) => this.cells.set(key, Float32Array.from(samples[i]!.surfaces)))
      this.onFilled()
    } catch {
      // Not available: those cells stay unknown and callers use what they have.
    }
  }

  /**
   * Where the segment a→b (render coordinates) first meets a building, or null when it doesn't (or
   * there is no collision data).
   */
  async raycast(a: Vector3, b: Vector3): Promise<Vector3 | null> {
    const mapId = this.mapId
    if (mapId === null || !this.has.collision) return null
    const generation = this.generation
    const f = await window.api.serverData.raycast(mapId, toServer(a), toServer(b))
    if (f === null || generation !== this.generation) return null
    return a.clone().lerp(b, f)
  }

  /** A navmesh path between two render positions, with points every few yards; null when there is none. */
  async path(
    from: Vector3,
    to: Vector3,
    mode: NavMode = 'walk'
  ): Promise<{ points: Vector3[]; partial: boolean } | null> {
    const mapId = this.mapId
    if (mapId === null || !this.has.navigation) return null
    const generation = this.generation
    const result = await window.api.serverData.path(mapId, toServer(from), toServer(to), mode, 3)
    if (!result.found || generation !== this.generation) return null
    return { points: result.points.map(fromServer), partial: result.partial }
  }
}

/** Render position to server coordinates. */
export const toServer = (p: Vector3): [number, number, number] => [-p.z, -p.x, p.y]

/** Server coordinates to a render position. */
export const fromServer = (p: [number, number, number]): Vector3 => new Vector3(-p[1], p[2], -p[0])
