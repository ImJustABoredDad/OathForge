import { CHUNK_SIZE, ZEROPOINT } from '@shared/world'

/**
 * Edit mode's chunk-level tools: holes (a chunk is 4 × 4 parts that can each be cut out), area ids (one per
 * chunk) and impass (MCNK flag 0x2: players can't walk onto the chunk). The maths only: which parts and chunks a round brush reaches, painting them, and the undo records.
 * The tiles are read through `tileAt`, so this runs without a view.
 */

/** What a tile gives these tools: its holes, area ids and MCNK flags, 256 chunks each (index chunkY * 16 + chunkX). */
export interface ChunkTile {
  x: number
  y: number
  holes: Uint16Array
  areaIds: Uint32Array
  chunkFlags: Uint32Array
}

export type ChunkField = 'holes' | 'area' | 'impass'

/** MCNK flag: the chunk is impassable. */
export const IMPASS_FLAG = 0x2
const FIELDS: ChunkField[] = ['holes', 'area', 'impass']

/** One chunk's value before and after a stroke. */
export interface ChunkEdit {
  field: ChunkField
  /** The tile, as y * 64 + x. */
  tile: number
  chunk: number
  before: number
  after: number
}

export interface ChunkStroke {
  edits: Map<number, ChunkEdit>
}

const PART_SIZE = CHUNK_SIZE / 4

export class ChunkPainter {
  constructor(private readonly tileAt: (x: number, y: number) => ChunkTile | undefined) {}

  begin(): ChunkStroke {
    return { edits: new Map() }
  }

  /** The area id of the chunk at a render position (0 when its tile isn't loaded). */
  areaAt(x: number, z: number): number {
    const at = this.locate(x, z)
    return at ? (at.tile.areaIds[at.chunk] ?? 0) : 0
  }

  /** Cuts (or fills) the 2 × 2-cell parts of chunks the brush reaches. Returns the tiles that changed. */
  holes(stroke: ChunkStroke, x: number, z: number, radius: number, cut: boolean): Set<ChunkTile> {
    const touched = new Set<ChunkTile>()
    for (const part of this.reach(x, z, radius, PART_SIZE)) {
      const tile = this.tileAt(part.col >> 6, part.row >> 6)
      if (!tile) continue
      const chunk = ((part.row >> 2) & 15) * 16 + ((part.col >> 2) & 15)
      const bit = 1 << ((part.row & 3) * 4 + (part.col & 3))
      const before = tile.holes[chunk]!
      const after = cut ? before | bit : before & ~bit
      if (after === before) continue
      this.record(stroke, 'holes', tile, chunk, before, after)
      tile.holes[chunk] = after
      touched.add(tile)
    }
    return touched
  }

  /** Gives the chunks the brush reaches an area id. Returns the tiles that changed. */
  area(stroke: ChunkStroke, x: number, z: number, radius: number, id: number): Set<ChunkTile> {
    const touched = new Set<ChunkTile>()
    for (const c of this.reach(x, z, radius, CHUNK_SIZE)) {
      const tile = this.tileAt(c.col >> 4, c.row >> 4)
      if (!tile) continue
      const chunk = (c.row & 15) * 16 + (c.col & 15)
      const before = tile.areaIds[chunk]!
      if (before === id) continue
      this.record(stroke, 'area', tile, chunk, before, id)
      tile.areaIds[chunk] = id
      touched.add(tile)
    }
    return touched
  }

  /**
   * One value for every chunk of a tile: holes (0: all filled), an area id, or impass (1: on). Returns true when a
   * chunk changed.
   */
  wholeTile(stroke: ChunkStroke, tile: ChunkTile, field: ChunkField, value: number): boolean {
    let changed = false
    for (let chunk = 0; chunk < 256; chunk++) {
      const before =
        field === 'holes' ? tile.holes[chunk]! : field === 'area' ? tile.areaIds[chunk]! : tile.chunkFlags[chunk]!
      const after = field === 'impass' ? (value ? before | IMPASS_FLAG : before & ~IMPASS_FLAG) >>> 0 : value
      if (after === before) continue
      this.record(stroke, field, tile, chunk, before, after)
      if (field === 'holes') tile.holes[chunk] = after
      else if (field === 'area') tile.areaIds[chunk] = after
      else tile.chunkFlags[chunk] = after
      changed = true
    }
    return changed
  }

  /** Marks the chunks the brush reaches impassable (or passable again). Returns the tiles that changed. */
  impass(stroke: ChunkStroke, x: number, z: number, radius: number, on: boolean): Set<ChunkTile> {
    const touched = new Set<ChunkTile>()
    for (const c of this.reach(x, z, radius, CHUNK_SIZE)) {
      const tile = this.tileAt(c.col >> 4, c.row >> 4)
      if (!tile) continue
      const chunk = (c.row & 15) * 16 + (c.col & 15)
      const before = tile.chunkFlags[chunk]!
      const after = (on ? before | IMPASS_FLAG : before & ~IMPASS_FLAG) >>> 0
      if (after === before) continue
      this.record(stroke, 'impass', tile, chunk, before, after)
      tile.chunkFlags[chunk] = after
      touched.add(tile)
    }
    return touched
  }

  /** Whether the chunk at a render position is impassable. */
  impassAt(x: number, z: number): boolean {
    const at = this.locate(x, z)
    return !!at && !!((at.tile.chunkFlags[at.chunk] ?? 0) & IMPASS_FLAG)
  }

  /** The stroke as one undo step, or null when it changed nothing. */
  finish(stroke: ChunkStroke): ChunkEdit[] | null {
    const edits = [...stroke.edits.values()].filter((e) => e.before !== e.after)
    return edits.length ? edits : null
  }

  /** Puts the values `which` of an undo step back. Returns the tiles that changed. */
  restore(edits: ChunkEdit[], which: 'before' | 'after'): Set<ChunkTile> {
    const touched = new Set<ChunkTile>()
    for (const e of edits) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      if (e.field === 'holes') tile.holes[e.chunk] = e[which]
      else if (e.field === 'area') tile.areaIds[e.chunk] = e[which]
      else tile.chunkFlags[e.chunk] = e[which]
      touched.add(tile)
    }
    return touched
  }

  private record(
    stroke: ChunkStroke,
    field: ChunkField,
    tile: ChunkTile,
    chunk: number,
    before: number,
    after: number
  ): void {
    const tileIndex = tile.y * 64 + tile.x
    const key = (tileIndex * 256 + chunk) * 3 + FIELDS.indexOf(field)
    const known = stroke.edits.get(key)
    if (known) known.after = after
    else stroke.edits.set(key, { field, tile: tileIndex, chunk, before, after })
  }

  /** The chunk that holds a render position, with its tile. */
  private locate(x: number, z: number): { tile: ChunkTile; chunk: number } | null {
    const col = Math.floor((x + ZEROPOINT) / CHUNK_SIZE)
    const row = Math.floor((z + ZEROPOINT) / CHUNK_SIZE)
    const tile = this.tileAt(col >> 4, row >> 4)
    return tile ? { tile, chunk: (row & 15) * 16 + (col & 15) } : null
  }

  /**
   * The cells of a grid of `size` squares (columns and rows counted from the world's corner) whose middle is inside
   * the brush, and always the one under its centre, so a tiny brush still paints.
   */
  private *reach(x: number, z: number, radius: number, size: number): Generator<{ col: number; row: number }> {
    const gx = (x + ZEROPOINT) / size
    const gz = (z + ZEROPOINT) / size
    const r = radius / size
    const centreCol = Math.floor(gx)
    const centreRow = Math.floor(gz)
    for (let row = Math.floor(gz - r); row <= Math.floor(gz + r); row++) {
      for (let col = Math.floor(gx - r); col <= Math.floor(gx + r); col++) {
        const dx = col + 0.5 - gx
        const dz = row + 0.5 - gz
        if ((col === centreCol && row === centreRow) || dx * dx + dz * dz <= r * r) yield { col, row }
      }
    }
  }
}
