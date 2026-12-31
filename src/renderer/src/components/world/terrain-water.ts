import { CHUNK_SIZE, UNIT_SIZE, ZEROPOINT, type ChunkLiquid } from '@shared/world'
import {
  DEPTH_PER_YARD,
  cellExists,
  chunkOf,
  gridOf,
  layerHeights,
  layerOf,
  type CellFlags,
  type LiquidGrid
} from '@shared/liquid'

/**
 * Edit mode's water brush, the maths only: it fills the liquid cells of chunks (8 × 8 a chunk, as MH2O has them)
 * at a level with a liquid type, or dries them. A chunk can have several layers (lake water beside the sea): the
 * brush fills the layer of its own liquid (adding one when there is none) and dries the cell in the others, so a
 * cell holds one liquid. Layers it edits are worked on as full grids and turned back into layers after each dab,
 * so the tile's `water` always holds what the file will; layers it doesn't touch stay as they were. Depths come from the
 * ground under each vertex, as the client's own files have them. Tiles are read through `tileAt`, so this runs
 * without a view.
 */

/** What a tile gives the water brush: its liquids per chunk (null: no MH2O yet). */
export interface WaterTile {
  x: number
  y: number
  water: (ChunkLiquid | null)[] | null
}

/** A tile's liquids before and after a stroke. Chunks are never changed in place, so the lists can share them. */
export interface WaterEdit {
  /** The tile, as y * 64 + x. */
  tile: number
  before: (ChunkLiquid | null)[] | null
  after: (ChunkLiquid | null)[] | null
}

export interface WaterStroke {
  edits: Map<number, WaterEdit>
  /** Per chunk (key tile * 256 + chunk): the chunk as it was, and a grid for each of its layers edited (by index; new ones after). */
  chunks: Map<number, ChunkState>
}

interface ChunkState {
  from: ChunkLiquid | null
  grids: (LiquidGrid | undefined)[]
  /** The attributes of the cells filled. */
  painted: Map<number, CellFlags>
}

export interface WaterBrush {
  /** Yards. */
  radius: number
  /** LiquidType id. */
  type: number
  /** Height of the surface. */
  level: number
  /**
   * A sloped surface (rivers running downhill): the level at a point is `level` plus `grade` yards per yard along
   * the direction (dx, dz) from (x, z).
   */
  slope?: { x: number; z: number; dx: number; dz: number; grade: number }
  /** A depth in yards to store everywhere (how strong the water looks); left out: from the ground under it. */
  depth?: number
  /** Fills only cells with some ground below the surface. */
  belowGround?: boolean
  /** Whether filled cells can be fished in (left out: yes). */
  fishable?: boolean
  /** Whether filled cells are deep water, which tires swimmers (left out: no). */
  deep?: boolean
}

/** The surface's height at a render position for a brush (flat, or sloped). */
export function levelAt(brush: WaterBrush, x: number, z: number): number {
  const s = brush.slope
  return s ? brush.level + s.grade * ((x - s.x) * s.dx + (z - s.z) * s.dz) : brush.level
}

export class WaterPainter {
  constructor(
    private readonly tileAt: (x: number, y: number) => WaterTile | undefined,
    /** The vertex format a liquid type is stored in (LiquidMaterial's LVF). */
    private readonly formatOf: (type: number) => number,
    /** The ground's height at a render position (null: not loaded), for the water's depth. */
    private readonly groundAt: (x: number, z: number) => number | null
  ) {}

  begin(): WaterStroke {
    return { edits: new Map(), chunks: new Map() }
  }

  /** The liquid at a render position: its type and the height of its surface there, or null when it is dry. */
  waterAt(x: number, z: number): { type: number; level: number } | null {
    const cell = this.cellAt(x, z)
    if (!cell) return null
    const chunk = cell.tile.water?.[cell.chunk]
    for (const layer of chunk?.layers ?? []) {
      const i = cell.col - layer.x
      const j = cell.row - layer.y
      if (i < 0 || j < 0 || i >= layer.width || j >= layer.height || !cellExists(layer, i, j)) continue
      const h = layerHeights(layer)
      const vw = layer.width + 1
      const level = (h[j * vw + i]! + h[j * vw + i + 1]! + h[(j + 1) * vw + i]! + h[(j + 1) * vw + i + 1]!) / 4
      return { type: layer.type, level: Math.round(level * 100) / 100 }
    }
    return null
  }

  /**
   * One dab: the cells whose middle is under the brush (and always the one under its centre) are filled with
   * `brush.type` at `brush.level` (other liquids give those cells up), or dried (`dry`). Returns the tiles that
   * changed.
   */
  paint(stroke: WaterStroke, x: number, z: number, brush: WaterBrush, dry: boolean): Set<WaterTile> {
    const gx = (x + ZEROPOINT) / UNIT_SIZE
    const gz = (z + ZEROPOINT) / UNIT_SIZE
    const r = brush.radius / UNIT_SIZE
    const cells: [number, number][] = []
    for (let row = Math.floor(gz - r); row <= Math.floor(gz + r); row++) {
      for (let col = Math.floor(gx - r); col <= Math.floor(gx + r); col++) {
        const dx = col + 0.5 - gx
        const dz = row + 0.5 - gz
        const centre = col === Math.floor(gx) && row === Math.floor(gz)
        if (!centre && dx * dx + dz * dz > r * r) continue
        cells.push([col, row])
      }
    }
    return this.paintCells(stroke, cells, brush, dry)
  }

  /**
   * A whole tile at once: filling gives every cell where some ground is below the surface the liquid (the dry land
   * stays dry); drying takes every liquid off the tile. Returns the tiles that changed.
   */
  paintTile(stroke: WaterStroke, tile: WaterTile, brush: WaterBrush, dry: boolean): Set<WaterTile> {
    const cells: [number, number][] = []
    for (let r = 0; r < 128; r++)
      for (let c = 0; c < 128; c++) {
        const col = tile.x * 128 + c
        const row = tile.y * 128 + r
        if (!dry && !this.belowSurface(col, row, brush)) continue
        cells.push([col, row])
      }
    return this.paintCells(stroke, cells, brush, dry)
  }

  /** Gives every wet cell of a tile the brush's liquid, level, depth and attributes; dry cells stay dry. */
  applyToTile(stroke: WaterStroke, tile: WaterTile, brush: WaterBrush): Set<WaterTile> {
    const cells: [number, number][] = []
    for (let r = 0; r < 128; r++)
      for (let c = 0; c < 128; c++) {
        const chunk = (r >> 3) * 16 + (c >> 3)
        const state = { from: tile.water?.[chunk] ?? null, grids: [], painted: new Map<number, CellFlags>() }
        const cell = (r & 7) * 8 + (c & 7)
        if (state.from?.layers.some((_, l) => this.wetIn(state, l, cell)))
          cells.push([tile.x * 128 + c, tile.y * 128 + r])
      }
    return this.paintCells(stroke, cells, { ...brush, belowGround: false }, false)
  }

  /** Whether some corner of a cell (map-wide column, row) has its ground below the brush's surface. */
  private belowSurface(col: number, row: number, brush: WaterBrush): boolean {
    return [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1]
    ].some(([ox, oz]) => {
      const x = (col + ox!) * UNIT_SIZE - ZEROPOINT
      const z = (row + oz!) * UNIT_SIZE - ZEROPOINT
      const ground = this.groundAt(x, z)
      return ground === null || ground < levelAt(brush, x, z)
    })
  }

  /** Fills (or dries) liquid cells given as map-wide (column, row), 4 yards each. */
  private paintCells(stroke: WaterStroke, cells: [number, number][], brush: WaterBrush, dry: boolean): Set<WaterTile> {
    const touched = new Set<WaterTile>()
    const changed = new Map<number, { tile: WaterTile; chunk: number }>()
    for (const [col, row] of cells) {
      const tile = this.tileAt(col >> 7, row >> 7)
      if (!tile) continue
      if (!dry && brush.belowGround && !this.belowSurface(col, row, brush)) continue
      const chunk = ((row >> 3) & 15) * 16 + ((col >> 3) & 15)
      const cell = (row & 7) * 8 + (col & 7)
      const key = (tile.y * 64 + tile.x) * 256 + chunk
      const state = this.state(stroke, tile, chunk, key)
      const count = Math.max(state.grids.length, state.from?.layers.length ?? 0)
      if (dry && !Array.from({ length: count }, (_, l) => this.wetIn(state, l, cell)).some(Boolean)) continue
      // Every layer of another liquid (all of them when drying) gives the cell up.
      let target = -1
      for (let l = 0; l < count; l++) {
        const type = state.grids[l]?.type ?? state.from?.layers[l]?.type
        if (!dry && type === brush.type && target < 0) {
          target = l
          continue
        }
        if (!this.wetIn(state, l, cell)) continue
        this.grid(state, l, brush).cells[cell] = 0
      }
      if (!dry) {
        if (target < 0) target = count
        const grid = this.grid(state, target, brush)
        grid.cells[cell] = 1
        state.painted.set(cell, { fishable: brush.fishable ?? true, deep: brush.deep ?? false })
        // The cell's four corners go to the level, and their depth follows the ground under them.
        const c0 = col & 7
        const r0 = row & 7
        const chunkX = (col >> 3) * CHUNK_SIZE - ZEROPOINT
        const chunkZ = (row >> 3) * CHUNK_SIZE - ZEROPOINT
        for (const [vc, vr] of [
          [c0, r0],
          [c0 + 1, r0],
          [c0, r0 + 1],
          [c0 + 1, r0 + 1]
        ] as const) {
          const v = vr * 9 + vc
          const vx = chunkX + vc * UNIT_SIZE
          const vz = chunkZ + vr * UNIT_SIZE
          const level = levelAt(brush, vx, vz)
          grid.heights[v] = level
          const ground = this.groundAt(vx, vz)
          grid.depths[v] =
            brush.depth !== undefined ? depthByte(brush.depth) : ground === null ? 255 : depthByte(level - ground)
        }
      }
      changed.set(key, { tile, chunk })
    }
    for (const [key, { tile, chunk }] of changed) {
      const { from, grids, painted } = stroke.chunks.get(key)!
      this.record(stroke, tile)
      if (!tile.water) tile.water = new Array<ChunkLiquid | null>(256).fill(null)
      const count = Math.max(grids.length, from?.layers.length ?? 0)
      const layers = Array.from({ length: count }, (_, l) =>
        grids[l] ? layerOf(grids[l]!, this.formatOf(grids[l]!.type)) : (from?.layers[l] ?? null)
      )
      tile.water[chunk] = chunkOf(from, layers, painted)
      touched.add(tile)
    }
    return touched
  }

  /** The stroke as one undo step (per tile), or null when it changed nothing. */
  finish(stroke: WaterStroke): WaterEdit[] | null {
    const out: WaterEdit[] = []
    for (const e of stroke.edits.values()) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      e.after = tile.water ? [...tile.water] : null
      out.push(e)
    }
    return out.length ? out : null
  }

  restore(edits: WaterEdit[], which: 'before' | 'after'): Set<WaterTile> {
    const touched = new Set<WaterTile>()
    for (const e of edits) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      tile.water = e[which] ? [...e[which]!] : null
      touched.add(tile)
    }
    return touched
  }

  private record(stroke: WaterStroke, tile: WaterTile): void {
    const index = tile.y * 64 + tile.x
    if (!stroke.edits.has(index))
      stroke.edits.set(index, { tile: index, before: tile.water ? [...tile.water] : null, after: null })
  }

  private state(stroke: WaterStroke, tile: WaterTile, chunk: number, key: number): ChunkState {
    let state = stroke.chunks.get(key)
    if (!state) stroke.chunks.set(key, (state = { from: tile.water?.[chunk] ?? null, grids: [], painted: new Map() }))
    return state
  }

  /** Layer `l`'s grid, made from the layer the first time (or empty, for a new layer of the brush's liquid). */
  private grid(
    state: { from: ChunkLiquid | null; grids: (LiquidGrid | undefined)[] },
    l: number,
    brush: WaterBrush
  ): LiquidGrid {
    const layer = state.from?.layers[l] ?? null
    return (state.grids[l] ??= gridOf(layer, layer?.type ?? brush.type, brush.level))
  }

  /** Whether layer `l` of the chunk has liquid in a cell (as the stroke has left it so far). */
  private wetIn(
    state: { from: ChunkLiquid | null; grids: (LiquidGrid | undefined)[] },
    l: number,
    cell: number
  ): boolean {
    const grid = state.grids[l]
    if (grid) return grid.cells[cell] === 1
    const layer = state.from?.layers[l]
    if (!layer) return false
    const i = (cell % 8) - layer.x
    const j = Math.floor(cell / 8) - layer.y
    return i >= 0 && j >= 0 && i < layer.width && j < layer.height && cellExists(layer, i, j)
  }

  private cellAt(x: number, z: number): { tile: WaterTile; chunk: number; col: number; row: number } | null {
    const col = Math.floor((x + ZEROPOINT) / UNIT_SIZE)
    const row = Math.floor((z + ZEROPOINT) / UNIT_SIZE)
    const tile = this.tileAt(col >> 7, row >> 7)
    if (!tile) return null
    return { tile, chunk: ((row >> 3) & 15) * 16 + ((col >> 3) & 15), col: col & 7, row: row & 7 }
  }
}

/** Depth in yards as the byte MH2O stores (about 9 a yard, 0–255). */
export function depthByte(yards: number): number {
  return Math.max(0, Math.min(255, Math.round(yards * DEPTH_PER_YARD)))
}
