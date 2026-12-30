import { ALPHA_ATLAS_SIZE, CHUNK_SIZE, ZEROPOINT } from '@shared/world'
import type { ChunkTextureEdit } from '@shared/world-edit'
import { falloff, type Falloff } from './terrain-sculpt'

/**
 * Edit mode's texture painting: the maths only. A chunk has up to 4 texture layers, each drawn over the ones below
 * by its 64 × 64 alpha map (the first has none). The brush works on how much of each texture shows at a spot (its
 * weight: the weights add up to 1) and turns that back into alpha maps, so painting a texture takes a share from
 * all the others and the layer order never matters to the painter. Tiles are read through `tileAt`, so this runs
 * without a view.
 */

/** What a tile gives this painter: its texture list, each chunk's layers and the alpha atlas they live in. */
export interface PaintTile {
  x: number
  y: number
  textures: string[]
  /** Per chunk 4 layers (index chunk * 4 + layer): index into `textures`, 255 = none. */
  chunkLayers: Uint8Array
  layerFlags: Uint32Array
  layerEffects: Uint32Array
  /** Per chunk 8 × 8 cells (chunk * 64 + row * 8 + column): the layer whose ground effect grows there, and 1 where none does. */
  effectCells: Uint8Array
  noEffect: Uint8Array
  /** 1024 × 1024 RGBA: layers 1–3 of every chunk in R, G and B (a chunk's 64 × 64 block), shadows in A. */
  alpha: Uint8Array
}

/** One chunk's layers and alpha maps (layers 1–3, 4096 bytes each) at a moment. */
export interface ChunkLayers {
  ids: Uint8Array
  flags: Uint32Array
  effects: Uint32Array
  alpha: Uint8Array
  /** The 8 × 8 cells' ground effect layers, and the ones where nothing grows. */
  cells: Uint8Array
  noEffect: Uint8Array
}

export interface PaintEdit {
  /** The tile, as y * 64 + x. */
  tile: number
  chunk: number
  before: ChunkLayers
  after: ChunkLayers
}

export interface PaintStroke {
  edits: Map<number, PaintEdit>
  /** Chunks that already had four other textures, so the stroke left them as they were. */
  full: Set<number>
  /** Chunks that gave up their faintest texture to make room for the new one. */
  replaced: Set<number>
  /** Full chunks where a swap changed every cell of what it takes out, not only the ones under the brush. */
  whole?: Set<number>
  /** The stroke paints ground effects: its cells stay as painted (a texture stroke works them out again). */
  effects?: boolean
}

export interface EffectBrush {
  /** Yards; the cell under the cursor is always painted. */
  radius: number
  /** Every id of the effect (rows that scatter the same): a layer with any of them is used as it is. */
  same?: readonly number[]
  /**
   * What an effect id scatters, as one id for all that scatter the same and 0 for the ones that scatter nothing (most
   * rows of GroundEffectTexture.dbc). A full chunk can give up such a layer's effect. Left out: every id is its own.
   */
  scatters?: (id: number) => number
  /** A chunk that grows four others gives up the one fewest cells grow: those cells grow its commonest one instead. */
  replaceRarest?: boolean
  /** Only the cells where this texture shows most. */
  onlyTexture?: string | null
  /** Only the cells that grow one of these effect ids now (swapping one for another). */
  onlyEffects?: ReadonlySet<number> | null
}

export interface PaintBrush {
  /** Yards. */
  radius: number
  falloff: Falloff
  /** A chunk with four textures gives up its faintest for a new one whatever its share (else only one that is hardly seen). */
  replaceWeakest?: boolean
  /** Hardness: the part of the radius (0–0.95) at full strength. */
  inner?: number
  /**
   * How much the brush may paint at a render position, 0–1 (1 everywhere when left out): edit mode's slope and
   * height limits. It scales the brush at each alpha map pixel.
   */
  mask?: (x: number, z: number) => number
}

/** MCLY flag bits of a layer's texture animation: rotation (0–7, eighths of a turn), speed (0–7) and on. */
export const LAYER_ANIMATION_MASK = 0x7f

const NONE = 255
const PIXELS = 64 * 64
/** A cell that has to be worked out again: its layer was taken off the chunk. */
const LOST = 255
/** An MCLY effect id that means none (0 does too). */
const NO_EFFECT_ID = 0xffffffff
/** One ground effect cell's side. */
const CELL_SIZE = CHUNK_SIZE / 8
/** A full chunk gives up its least shown texture for a new one when that texture covers at most this much of it. */
const REPLACEABLE = 0.1

export class TexturePainter {
  constructor(
    private readonly tileAt: (x: number, y: number) => PaintTile | undefined,
    /** The index of a texture in a tile's list, adding it (and getting it loaded) when the tile doesn't have it yet. */
    private readonly textureIndex: (tile: PaintTile, path: string) => number
  ) {}

  begin(): PaintStroke {
    return { edits: new Map(), full: new Set(), replaced: new Set() }
  }

  /** The texture that shows most at a render position, or null (no tile there, or no layers). */
  textureAt(x: number, z: number): string | null {
    const at = this.locate(x, z)
    if (!at) return null
    const ids = layerIds(at.tile, at.chunk)
    if (!ids.length) return null
    const gx = (x + ZEROPOINT) / CHUNK_SIZE
    const gz = (z + ZEROPOINT) / CHUNK_SIZE
    const col = clampPixel((gx - Math.floor(gx)) * 63)
    const row = clampPixel((gz - Math.floor(gz)) * 63)
    const w = weights(at.tile, at.chunk, ids.length, row * 64 + col)
    let best = 0
    for (let k = 1; k < w.length; k++) if (w[k]! > w[best]!) best = k
    return at.tile.textures[ids[best]!] ?? null
  }

  /**
   * One dab of the brush: moves the textures around the position toward `path` (or, erasing, away from it) by
   * `amount` (0–1, at the centre). Returns the tiles that changed.
   */
  paint(
    stroke: PaintStroke,
    x: number,
    z: number,
    brush: PaintBrush,
    path: string,
    amount: number,
    erase: boolean
  ): Set<PaintTile> {
    const touched = new Set<PaintTile>()
    const gx = (x + ZEROPOINT) / CHUNK_SIZE
    const gz = (z + ZEROPOINT) / CHUNK_SIZE
    const reach = brush.radius / CHUNK_SIZE
    const wanted = path.toLowerCase()
    for (let row = Math.floor(gz - reach); row <= Math.floor(gz + reach); row++) {
      for (let col = Math.floor(gx - reach); col <= Math.floor(gx + reach); col++) {
        const tile = this.tileAt(col >> 4, row >> 4)
        if (!tile) continue
        const chunk = (row & 15) * 16 + (col & 15)
        // The brush's pixels in this chunk: pixel j is at j / 63 of the chunk's width.
        const area = pixelsIn(col * CHUNK_SIZE - ZEROPOINT, row * CHUNK_SIZE - ZEROPOINT, x, z, brush)
        if (!area.length) continue
        const key = (tile.y * 64 + tile.x) * 256 + chunk
        // Which layer of the chunk is the texture (adding one when it has none).
        let ids = layerIds(tile, chunk)
        let layer = ids.findIndex((id) => tile.textures[id]?.toLowerCase() === wanted)
        let weakest = -1
        if (layer < 0) {
          if (erase) continue
          // A chunk with four textures makes room by giving up the one that shows least, if that is hardly seen.
          if (ids.length >= 4) {
            const least = leastShown(tile, chunk, ids.length)
            if (least.share > REPLACEABLE && !brush.replaceWeakest) {
              stroke.full.add(key)
              continue
            }
            weakest = least.layer
            if (least.share > REPLACEABLE) stroke.replaced.add(key)
          }
        }
        if (!stroke.edits.has(key)) {
          const snapshot = snapshotOf(tile, chunk)
          stroke.edits.set(key, { tile: tile.y * 64 + tile.x, chunk, before: snapshot, after: snapshot })
        }
        if (weakest >= 0) {
          // Its share goes to the other layers, then it's taken off.
          for (let p = 0; p < PIXELS; p++) blend(tile, chunk, ids.length, p, weakest, 1, true)
          removeLayer(tile, chunk, weakest, ids.length)
          ids = layerIds(tile, chunk)
        }
        if (layer < 0) {
          layer = ids.length
          const index = this.textureIndex(tile, path)
          tile.chunkLayers[chunk * 4 + layer] = index
          tile.layerFlags[chunk * 4 + layer] = 0
          tile.layerEffects[chunk * 4 + layer] = 0
          clearPlane(tile, chunk, layer)
          ids = layerIds(tile, chunk)
        }
        if (ids.length < 2) {
          // The only layer: nothing to blend it with.
          touched.add(tile)
          continue
        }
        const x0 = col * CHUNK_SIZE - ZEROPOINT
        const z0 = row * CHUNK_SIZE - ZEROPOINT
        for (const { pixel, t } of area) {
          let f = Math.min(1, amount * falloff(brush.falloff, t, brush.inner))
          if (f > 0 && brush.mask) {
            const step = CHUNK_SIZE / 63
            f *= Math.max(0, Math.min(1, brush.mask(x0 + (pixel & 63) * step, z0 + (pixel >> 6) * step)))
          }
          if (f > 0) blend(tile, chunk, ids.length, pixel, layer, f, erase)
        }
        touched.add(tile)
      }
    }
    return touched
  }

  // ── Ground effects (the grass, flowers and stones the client scatters) ──

  /** The ground effect that grows at a render position (its GroundEffectTexture id; 0: none). */
  effectAt(x: number, z: number): number {
    const at = this.locate(x, z)
    if (!at) return 0
    const col = Math.floor((x + ZEROPOINT) / CELL_SIZE) & 7
    const row = Math.floor((z + ZEROPOINT) / CELL_SIZE) & 7
    return cellEffect(at.tile, at.chunk, row * 8 + col)
  }

  /**
   * Makes a ground effect grow in the cells under the brush, or (effect null) nothing. A cell can only grow the
   * effect of one of its chunk's texture layers, so the chunk needs a layer with the effect: one that has it already,
   * one no other cell grows from, or else a layer nobody can see is added for it. What grows in the other cells never
   * changes (their footstep sounds can: a full chunk may give up the id of an effect that only has those). Chunks with four layers that all grow something else are counted in `stroke.full` and left alone
   * (or, with `replaceRarest`, give up their rarest one and are counted in `stroke.replaced`).
   * Returns the tiles that changed.
   */
  paintEffect(stroke: PaintStroke, x: number, z: number, brush: EffectBrush, effect: number | null): Set<PaintTile> {
    const touched = new Set<PaintTile>()
    const gx = (x + ZEROPOINT) / CHUNK_SIZE
    const gz = (z + ZEROPOINT) / CHUNK_SIZE
    const reach = brush.radius / CHUNK_SIZE
    for (let row = Math.floor(gz - reach); row <= Math.floor(gz + reach); row++)
      for (let col = Math.floor(gx - reach); col <= Math.floor(gx + reach); col++) {
        const tile = this.tileAt(col >> 4, row >> 4)
        if (!tile) continue
        const cells: number[] = []
        for (let c = 0; c < 64; c++) {
          const dx = (col + ((c & 7) + 0.5) / 8 - gx) * CHUNK_SIZE
          const dz = (row + ((c >> 3) + 0.5) / 8 - gz) * CHUNK_SIZE
          const under = Math.abs(dx) <= CELL_SIZE / 2 && Math.abs(dz) <= CELL_SIZE / 2
          if (under || Math.hypot(dx, dz) <= brush.radius) cells.push(c)
        }
        const chunk = (row & 15) * 16 + (col & 15)
        if (cells.length && this.paintCells(stroke, tile, chunk, cells, effect, brush)) touched.add(tile)
      }
    return touched
  }

  /** The same for every cell of a tile (or those where `onlyTexture` shows most). True when something changed. */
  fillEffect(
    stroke: PaintStroke,
    tile: PaintTile,
    effect: number | null,
    brush: Omit<EffectBrush, 'radius'> = {}
  ): boolean {
    const every = Array.from({ length: 64 }, (_, c) => c)
    let changed = false
    for (let chunk = 0; chunk < 256; chunk++)
      if (this.paintCells(stroke, tile, chunk, every, effect, brush)) changed = true
    return changed
  }

  /**
   * Makes every layer of a tile with one of the effect ids `from` have `to` instead: what grew the one grows the
   * other, in the same cells. True when a chunk changed.
   */
  swapEffect(stroke: PaintStroke, tile: PaintTile, from: readonly number[], to: number): boolean {
    stroke.effects = true
    const old = new Set(from)
    if (old.has(to)) return false
    let changed = false
    for (let chunk = 0; chunk < 256; chunk++) {
      const layers = layerIds(tile, chunk)
        .map((_, l) => chunk * 4 + l)
        .filter((i) => old.has(tile.layerEffects[i]!))
      if (!layers.length) continue
      this.remember(stroke, tile, chunk)
      for (const i of layers) tile.layerEffects[i] = to
      changed = true
    }
    return changed
  }

  private paintCells(
    stroke: PaintStroke,
    tile: PaintTile,
    chunk: number,
    wanted: number[],
    effect: number | null,
    brush: Omit<EffectBrush, 'radius'>
  ): boolean {
    stroke.effects = true
    const ids = layerIds(tile, chunk)
    if (!ids.length) return false
    const same = new Set([...(brush.same ?? []), ...(effect === null ? [] : [effect])])
    let cells = wanted.filter((c) =>
      effect === null ? !tile.noEffect[chunk * 64 + c] : !same.has(cellEffect(tile, chunk, c))
    )
    if (brush.onlyEffects) cells = cells.filter((c) => brush.onlyEffects!.has(cellEffect(tile, chunk, c)))
    if (!cells.length) return false
    if (brush.onlyTexture) {
      const texture = brush.onlyTexture.toLowerCase()
      const shown = shownLayers(ids.length, (l, p) => tile.alpha[atlasIndex(chunk, l, p)]!)
      cells = cells.filter((c) => tile.textures[ids[shown[c]!]!]?.toLowerCase() === texture)
      if (!cells.length) return false
    }
    const key = (tile.y * 64 + tile.x) * 256 + chunk
    if (effect === null) {
      this.remember(stroke, tile, chunk)
      for (const c of cells) tile.noEffect[chunk * 64 + c] = 1
      return true
    }
    const under = new Set(cells)
    const effectOf = (l: number): number => tile.layerEffects[chunk * 4 + l]!
    // The cells outside the brush that name a layer and aren't cleared: they keep what they grow.
    const others = ids.map(() => [] as number[])
    for (let c = 0; c < 64; c++)
      if (!under.has(c) && !tile.noEffect[chunk * 64 + c]) others[tile.effectCells[chunk * 64 + c]!]?.push(c)
    let layer = ids.findIndex((_, l) => same.has(effectOf(l)))
    const free = (l: number): boolean => !others[l]!.length
    if (layer < 0) layer = ids.findIndex((_, l) => free(l) && isNone(effectOf(l)))
    if (layer < 0) layer = ids.findIndex((_, l) => free(l))
    // A layer without an effect can have this one when the other cells of it are marked as growing nothing.
    if (layer < 0) layer = ids.findIndex((_, l) => isNone(effectOf(l)))
    const add = layer < 0
    const kind = (l: number): number => {
      const id = effectOf(l)
      return isNone(id) ? 0 : (brush.scatters?.(id) ?? id)
    }
    let merge = false
    const replacedCells: [cell: number, layer: number][] = []
    if (add && ids.length >= 4) {
      // A layer whose effect scatters nothing, the one fewest cells name.
      for (let l = 0; l < ids.length; l++)
        if (!kind(l) && (layer < 0 || others[l]!.length < others[layer]!.length)) layer = l
    }
    if (add && ids.length >= 4 && layer < 0) {
      // Two layers with the same effect: the cells of one can grow it from the other, which frees the first.
      layer = ids.findIndex((_, l) => ids.some((_, k) => k < l && kind(k) === kind(l)))
      merge = layer >= 0
      if (layer < 0 && brush.onlyEffects) {
        // No room for a fifth: what is taken out goes from the whole chunk, so the other kinds all stay.
        this.remember(stroke, tile, chunk)
        ids.forEach((_, l) => {
          if (brush.onlyEffects!.has(effectOf(l))) tile.layerEffects[chunk * 4 + l] = effect
        })
        ;(stroke.whole ??= new Set()).add(key)
        return true
      }
      if (layer < 0 && !brush.replaceRarest) {
        stroke.full.add(key)
        return false
      }
      if (layer < 0) {
        const byUse = ids.map((_, l) => l).sort((a, b) => others[a]!.length - others[b]!.length)
        layer = byUse[0]!
        for (const c of others[layer]!) replacedCells.push([c, byUse[3]!])
        stroke.replaced.add(key)
      }
    }
    this.remember(stroke, tile, chunk)
    for (const [c, into] of replacedCells) tile.effectCells[chunk * 64 + c] = into
    if (replacedCells.length) others[layer] = []
    if (merge) {
      const into = ids.findIndex((_, k) => kind(k) === kind(layer))
      for (const c of others[layer]!) tile.effectCells[chunk * 64 + c] = into
      others[layer] = []
    }
    const fresh = add && ids.length < 4
    if (fresh) {
      layer = ids.length
      tile.chunkLayers[chunk * 4 + layer] = ids[0]!
      tile.layerFlags[chunk * 4 + layer] = 0
      clearPlane(tile, chunk, layer)
      // Cells that named a layer the chunk hadn't got grew nothing.
      for (let i = chunk * 64; i < chunk * 64 + 64; i++) if (tile.effectCells[i] === layer) tile.noEffect[i] = 1
    } else if (!same.has(effectOf(layer))) {
      for (const c of others[layer]!) tile.noEffect[chunk * 64 + c] = 1
    }
    if (fresh || !same.has(effectOf(layer))) tile.layerEffects[chunk * 4 + layer] = effect
    for (const c of cells) {
      tile.effectCells[chunk * 64 + c] = layer
      tile.noEffect[chunk * 64 + c] = 0
    }
    return true
  }

  /**
   * Ends a stroke: takes layers nobody can see any more off the chunks painted, and gives back the undo step
   * (null when nothing changed) with the tiles whose layers changed.
   */
  finish(stroke: PaintStroke): { edits: PaintEdit[]; tiles: Set<PaintTile> } | null {
    const edits: PaintEdit[] = []
    const tiles = new Set<PaintTile>()
    for (const e of stroke.edits.values()) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      if (!stroke.effects) settleCells(tile, e.chunk, e.before)
      dropHiddenLayers(tile, e.chunk)
      const after = snapshotOf(tile, e.chunk)
      if (same(e.before, after)) continue
      edits.push({ ...e, after })
      tiles.add(tile)
    }
    return edits.length ? { edits, tiles } : null
  }

  /** Puts the layers `which` of an undo step back. Returns the tiles that changed. */
  restore(edits: PaintEdit[], which: 'before' | 'after'): Set<PaintTile> {
    const touched = new Set<PaintTile>()
    for (const e of edits) {
      const tile = this.tileAt(e.tile % 64, Math.floor(e.tile / 64))
      if (!tile) continue
      applySnapshot(tile, e.chunk, e[which])
      touched.add(tile)
    }
    return touched
  }

  // ── Whole-tile changes (each chunk is remembered in the stroke first, so they undo like a brush stroke) ──

  private remember(stroke: PaintStroke, tile: PaintTile, chunk: number): void {
    const key = (tile.y * 64 + tile.x) * 256 + chunk
    if (stroke.edits.has(key)) return
    const snapshot = snapshotOf(tile, chunk)
    stroke.edits.set(key, { tile: tile.y * 64 + tile.x, chunk, before: snapshot, after: snapshot })
  }

  /**
   * Swaps one texture for another on every chunk of a tile: where a chunk already has the new texture, the old one's
   * share goes to it. True when a chunk changed.
   */
  swapTexture(stroke: PaintStroke, tile: PaintTile, from: string, to: string): boolean {
    const a = from.toLowerCase()
    const b = to.toLowerCase()
    if (a === b) return false
    let changed = false
    for (let chunk = 0; chunk < 256; chunk++) {
      const ids = layerIds(tile, chunk)
      const old = ids.findIndex((id) => tile.textures[id]?.toLowerCase() === a)
      if (old < 0) continue
      this.remember(stroke, tile, chunk)
      changed = true
      const there = ids.findIndex((id) => tile.textures[id]?.toLowerCase() === b)
      if (there < 0) {
        tile.chunkLayers[chunk * 4 + old] = this.textureIndex(tile, to)
        continue
      }
      // Both on the chunk: the old texture's share goes to the new one, then the old layer comes off.
      for (let p = 0; p < PIXELS; p++) {
        const w = weights(tile, chunk, ids.length, p)
        w[there] = w[there]! + w[old]!
        w[old] = 0
        setWeights(tile, chunk, w, p)
      }
      removeLayer(tile, chunk, old, ids.length)
    }
    return changed
  }

  /** Covers every chunk of a tile with one texture only (its other layers and alpha maps go). */
  clearTile(stroke: PaintStroke, tile: PaintTile, path: string): void {
    const index = this.textureIndex(tile, path)
    for (let chunk = 0; chunk < 256; chunk++) {
      this.remember(stroke, tile, chunk)
      for (let l = 0; l < 4; l++) {
        tile.chunkLayers[chunk * 4 + l] = l === 0 ? index : NONE
        tile.layerFlags[chunk * 4 + l] = 0
        tile.layerEffects[chunk * 4 + l] = 0
        if (l >= 1) clearPlane(tile, chunk, l)
      }
      tile.effectCells.fill(LOST, chunk * 64, chunk * 64 + 64)
    }
  }

  /**
   * Sets the ground effect (GroundEffectTexture id: the small grass and stones the client scatters) and the animation
   * bits of every layer of a tile that uses the texture. Null leaves that part as it is.
   */
  setLayerOptions(
    stroke: PaintStroke,
    tile: PaintTile,
    path: string,
    options: { effect?: number | null; animation?: number | null }
  ): void {
    const wanted = path.toLowerCase()
    for (let chunk = 0; chunk < 256; chunk++) {
      const ids = layerIds(tile, chunk)
      ids.forEach((id, l) => {
        if (tile.textures[id]?.toLowerCase() !== wanted) return
        this.remember(stroke, tile, chunk)
        const i = chunk * 4 + l
        if (options.effect !== undefined && options.effect !== null) tile.layerEffects[i] = options.effect >>> 0
        if (options.animation !== undefined && options.animation !== null)
          tile.layerFlags[i] =
            ((tile.layerFlags[i]! & ~LAYER_ANIMATION_MASK) | (options.animation & LAYER_ANIMATION_MASK)) >>> 0
      })
    }
  }

  /** How a texture is used on a tile: its ground effect and animation bits (the first layer's), and on how many chunks. */
  layerOptions(tile: PaintTile, path: string): { effect: number; animation: number; chunks: number } {
    const wanted = path.toLowerCase()
    let found: { effect: number; animation: number } | null = null
    let chunks = 0
    for (let chunk = 0; chunk < 256; chunk++)
      layerIds(tile, chunk).forEach((id, l) => {
        if (tile.textures[id]?.toLowerCase() !== wanted) return
        chunks++
        found ??= {
          effect: tile.layerEffects[chunk * 4 + l]!,
          animation: tile.layerFlags[chunk * 4 + l]! & LAYER_ANIMATION_MASK
        }
      })
    return { ...(found ?? { effect: 0, animation: 0 }), chunks }
  }

  /** How much a texture shows over a whole tile: 1024 × 1024, 0–255 (a chunk is a 64 × 64 block, rows north first). */
  weightMap(tile: PaintTile, path: string): Uint8Array {
    const wanted = path.toLowerCase()
    const out = new Uint8Array(ALPHA_ATLAS_SIZE * ALPHA_ATLAS_SIZE)
    for (let chunk = 0; chunk < 256; chunk++) {
      const ids = layerIds(tile, chunk)
      const l = ids.findIndex((id) => tile.textures[id]?.toLowerCase() === wanted)
      if (l < 0) continue
      for (let p = 0; p < PIXELS; p++) {
        const w = weights(tile, chunk, ids.length, p)[l]!
        out[atlasIndex(chunk, 1, p) / 4] = Math.round(w * 255)
      }
    }
    return out
  }

  /**
   * Makes a texture show as much as a weight map says (1024 × 1024, 0–255, as weightMap gives); the other textures of
   * each chunk share the rest as they did. A chunk without the texture gets it where the map shows it, if it has
   * room (else it is counted in `full`). Returns the number of chunks changed.
   */
  setWeightMap(stroke: PaintStroke, tile: PaintTile, path: string, map: ArrayLike<number>): number {
    const wanted = path.toLowerCase()
    let changed = 0
    for (let chunk = 0; chunk < 256; chunk++) {
      let ids = layerIds(tile, chunk)
      let l = ids.findIndex((id) => tile.textures[id]?.toLowerCase() === wanted)
      const value = (p: number): number => (map[atlasIndex(chunk, 1, p) / 4] ?? 0) / 255
      if (l < 0) {
        let used = false
        for (let p = 0; p < PIXELS && !used; p++) used = value(p) > 0
        if (!used) continue
        if (ids.length >= 4) {
          stroke.full.add((tile.y * 64 + tile.x) * 256 + chunk)
          continue
        }
        this.remember(stroke, tile, chunk)
        l = ids.length
        tile.chunkLayers[chunk * 4 + l] = this.textureIndex(tile, path)
        tile.layerFlags[chunk * 4 + l] = 0
        tile.layerEffects[chunk * 4 + l] = 0
        clearPlane(tile, chunk, l)
        ids = layerIds(tile, chunk)
      } else this.remember(stroke, tile, chunk)
      changed++
      if (ids.length < 2) continue
      for (let p = 0; p < PIXELS; p++) {
        const w = weights(tile, chunk, ids.length, p)
        const want = value(p)
        const rest = 1 - w[l]!
        for (let k = 0; k < ids.length; k++)
          if (k !== l) w[k] = rest > 1e-6 ? (w[k]! / rest) * (1 - want) : (1 - want) / (ids.length - 1)
        w[l] = want
        setWeights(tile, chunk, w, p)
      }
    }
    return changed
  }

  /** What an ADT writes for a chunk: its layers (as indices into the tile's texture list) and alpha maps. */
  static chunkEdit(tile: PaintTile, chunk: number): ChunkTextureEdit {
    const ids = layerIds(tile, chunk)
    const alpha = new Uint8Array(Math.max(0, ids.length - 1) * PIXELS)
    for (let l = 1; l < ids.length; l++) readPlane(tile, chunk, l, alpha.subarray((l - 1) * PIXELS, l * PIXELS))
    return {
      chunk,
      textures: ids.slice(),
      flags: ids.map((_, l) => tile.layerFlags[chunk * 4 + l]!),
      effects: ids.map((_, l) => tile.layerEffects[chunk * 4 + l]!),
      alpha,
      cells: tile.effectCells.slice(chunk * 64, chunk * 64 + 64),
      noEffect: tile.noEffect.slice(chunk * 64, chunk * 64 + 64)
    }
  }

  private locate(x: number, z: number): { tile: PaintTile; chunk: number } | null {
    const col = Math.floor((x + ZEROPOINT) / CHUNK_SIZE)
    const row = Math.floor((z + ZEROPOINT) / CHUNK_SIZE)
    const tile = this.tileAt(col >> 4, row >> 4)
    return tile ? { tile, chunk: (row & 15) * 16 + (col & 15) } : null
  }
}

// ── A chunk's layers ───────────────────────────────────────────────

/** The chunk's layers in use (the first run of layers that have a texture). */
function layerIds(tile: PaintTile, chunk: number): number[] {
  const ids: number[] = []
  for (let l = 0; l < 4; l++) {
    const id = tile.chunkLayers[chunk * 4 + l]!
    if (id === NONE) break
    ids.push(id)
  }
  return ids
}

const isNone = (effect: number): boolean => effect === 0 || effect === NO_EFFECT_ID

/** The ground effect that grows in a cell (0–63) of a chunk; 0: none. */
export function cellEffect(
  tile: Pick<PaintTile, 'effectCells' | 'noEffect' | 'chunkLayers' | 'layerEffects'>,
  chunk: number,
  cell: number
): number {
  const i = chunk * 64 + cell
  const layer = tile.effectCells[i]!
  if (tile.noEffect[i] || layer > 3 || tile.chunkLayers[chunk * 4 + layer] === NONE) return 0
  const effect = tile.layerEffects[chunk * 4 + layer]!
  return isNone(effect) ? 0 : effect
}

/** The layer that shows most in each of a chunk's 8 × 8 cells: what the client's own files have in MCNK 0x40. */
function shownLayers(n: number, alphaAt: (layer: number, pixel: number) => number): Uint8Array {
  const out = new Uint8Array(64)
  if (n < 2) return out
  const total = new Float64Array(64 * 4)
  for (let p = 0; p < PIXELS; p++) {
    const cell = (p >> 9) * 8 + ((p & 63) >> 3)
    let below = 1
    for (let l = n - 1; l >= 1; l--) {
      const a = alphaAt(l, p) / 255
      total[cell * 4 + l]! += a * below
      below *= 1 - a
    }
    total[cell * 4]! += below
  }
  for (let c = 0; c < 64; c++) for (let l = 1; l < n; l++) if (total[c * 4 + l]! > total[c * 4 + out[c]!]!) out[c] = l
  return out
}

/**
 * After textures were painted: the cells that grew from the layer showing most there (as the client's files have
 * them) follow the textures as they are now, and so do cells whose layer is gone; cells painted by hand keep theirs.
 */
function settleCells(tile: PaintTile, chunk: number, before: ChunkLayers): void {
  const had = before.ids.findIndex((id) => id === NONE)
  const was = shownLayers(had < 0 ? 4 : had, (l, p) => before.alpha[(l - 1) * PIXELS + p]!)
  const now = shownLayers(layerIds(tile, chunk).length, (l, p) => tile.alpha[atlasIndex(chunk, l, p)]!)
  for (let c = 0; c < 64; c++) {
    const i = chunk * 64 + c
    if (before.cells[c] === was[c] || tile.effectCells[i] === LOST) tile.effectCells[i] = now[c]!
  }
}

const clampPixel = (v: number): number => Math.max(0, Math.min(63, Math.round(v)))

/** Where pixel (row, col) of a chunk's alpha map is in the atlas, for layer `l` (1–3: its channel). */
function atlasIndex(chunk: number, l: number, pixel: number): number {
  const row = ((chunk >> 4) << 6) + (pixel >> 6)
  const col = ((chunk & 15) << 6) + (pixel & 63)
  return (row * ALPHA_ATLAS_SIZE + col) * 4 + (l - 1)
}

function readPlane(tile: PaintTile, chunk: number, l: number, out: Uint8Array): void {
  for (let p = 0; p < PIXELS; p++) out[p] = tile.alpha[atlasIndex(chunk, l, p)]!
}

function clearPlane(tile: PaintTile, chunk: number, l: number): void {
  for (let p = 0; p < PIXELS; p++) tile.alpha[atlasIndex(chunk, l, p)] = 0
}

/** How much of each of the `n` layers shows at a pixel (they add up to 1). */
function weights(tile: PaintTile, chunk: number, n: number, pixel: number): number[] {
  const w = new Array<number>(n).fill(0)
  let below = 1 // what the layers above leave of the ones under them
  for (let l = n - 1; l >= 1; l--) {
    const a = tile.alpha[atlasIndex(chunk, l, pixel)]! / 255
    w[l] = a * below
    below *= 1 - a
  }
  w[0] = below
  return w
}

/**
 * Rounding that keeps small steps: a share worth less than one alpha step is rounded up or down by chance (so many
 * gentle dabs add up to what one strong one does, and a fading layer reaches 0 instead of stopping at 1).
 */
let seed = 1
function stochastic(v: number): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return Math.floor(v + seed / 4294967296)
}

/** Writes weights back as alpha maps: layer l gets its weight out of what the layers up to it hold. */
function setWeights(tile: PaintTile, chunk: number, w: number[], pixel: number): void {
  let up = 0
  for (let l = 0; l < w.length; l++) up += w[l]!
  for (let l = w.length - 1; l >= 1; l--) {
    const a = up > 1e-9 ? w[l]! / up : 0
    tile.alpha[atlasIndex(chunk, l, pixel)] = Math.max(0, Math.min(255, stochastic(a * 255)))
    up -= w[l]!
  }
}

/** Moves a pixel's weights toward layer `layer` by `f` (or, erasing, takes `f` of its share and gives it to the rest). */
function blend(
  tile: PaintTile,
  chunk: number,
  n: number,
  pixel: number,
  layer: number,
  f: number,
  erase: boolean
): void {
  const w = weights(tile, chunk, n, pixel)
  if (!erase) {
    for (let k = 0; k < n; k++) w[k] = k === layer ? w[k]! + (1 - w[k]!) * f : w[k]! * (1 - f)
  } else {
    const taken = w[layer]! * f
    if (taken <= 0) return
    const others = 1 - w[layer]!
    w[layer] = w[layer]! - taken
    if (others > 1e-6) {
      for (let k = 0; k < n; k++) if (k !== layer) w[k] = w[k]! + (taken * w[k]!) / others
    } else {
      // Nothing else showed here: the share goes to the base layer (or the next one when the base is erased).
      w[layer === 0 ? 1 : 0] = taken
    }
  }
  setWeights(tile, chunk, w, pixel)
}

/**
 * The pixels of the chunk whose corner is (x0, z0) that the brush at (x, z) reaches, with their distance as a share
 * of the radius.
 */
export function pixelsIn(
  x0: number,
  z0: number,
  x: number,
  z: number,
  brush: Pick<PaintBrush, 'radius'>
): { pixel: number; t: number }[] {
  const out: { pixel: number; t: number }[] = []
  const step = CHUNK_SIZE / 63
  const from = (v: number, origin: number): number => Math.max(0, Math.floor((v - brush.radius - origin) / step))
  const to = (v: number, origin: number): number => Math.min(63, Math.ceil((v + brush.radius - origin) / step))
  for (let row = from(z, z0); row <= to(z, z0); row++) {
    for (let col = from(x, x0); col <= to(x, x0); col++) {
      const dx = x0 + col * step - x
      const dz = z0 + row * step - z
      const t = Math.hypot(dx, dz) / brush.radius
      if (t < 1) out.push({ pixel: row * 64 + col, t })
    }
  }
  return out
}

/** The layer that shows least over a chunk and the share of the chunk it covers (0–1). */
function leastShown(tile: PaintTile, chunk: number, n: number): { layer: number; share: number } {
  const total = new Array<number>(n).fill(0)
  for (let p = 0; p < PIXELS; p++) {
    const w = weights(tile, chunk, n, p)
    for (let k = 0; k < n; k++) total[k]! += w[k]!
  }
  let layer = 0
  for (let k = 1; k < n; k++) if (total[k]! < total[layer]!) layer = k
  return { layer, share: total[layer]! / PIXELS }
}

/**
 * Takes layers that no pixel shows off a chunk: ones with no alpha, or covered everywhere by one above. A layer some
 * cell's ground effect grows from stays.
 */
function dropHiddenLayers(tile: PaintTile, chunk: number): void {
  let n = layerIds(tile, chunk).length
  const grows = (l: number): boolean => {
    if (isNone(tile.layerEffects[chunk * 4 + l]!)) return false
    for (let i = chunk * 64; i < chunk * 64 + 64; i++) if (tile.effectCells[i] === l && !tile.noEffect[i]) return true
    return false
  }
  for (let l = n - 1; l >= 0 && n > 1; l--) {
    let seen = false
    for (let p = 0; p < PIXELS && !seen; p++) {
      let covered = false
      for (let j = l + 1; j < n && !covered; j++) covered = tile.alpha[atlasIndex(chunk, j, p)] === 255
      if (covered) continue
      seen = l === 0 || tile.alpha[atlasIndex(chunk, l, p)]! > 0
    }
    if (seen || grows(l)) continue
    removeLayer(tile, chunk, l, n)
    n--
  }
  // Cells of a layer that went (nothing grew there): the layer that shows most.
  const cells = tile.effectCells.subarray(chunk * 64, chunk * 64 + 64)
  if (!cells.includes(LOST)) return
  const now = shownLayers(n, (l, p) => tile.alpha[atlasIndex(chunk, l, p)]!)
  for (let c = 0; c < 64; c++) {
    if (cells[c] !== LOST) continue
    cells[c] = now[c]!
    // It grew nothing, so it doesn't start to now.
    if (!isNone(tile.layerEffects[chunk * 4 + now[c]!]!)) tile.noEffect[chunk * 64 + c] = 1
  }
}

/** Takes layer `l` off a chunk of `n` layers: the layers above move down. */
function removeLayer(tile: PaintTile, chunk: number, l: number, n: number): void {
  for (let k = l; k < n - 1; k++) {
    tile.chunkLayers[chunk * 4 + k] = tile.chunkLayers[chunk * 4 + k + 1]!
    tile.layerFlags[chunk * 4 + k] = tile.layerFlags[chunk * 4 + k + 1]!
    tile.layerEffects[chunk * 4 + k] = tile.layerEffects[chunk * 4 + k + 1]!
    // The new base layer has no alpha map; the others take the one of the layer above.
    if (k >= 1)
      for (let p = 0; p < PIXELS; p++) tile.alpha[atlasIndex(chunk, k, p)] = tile.alpha[atlasIndex(chunk, k + 1, p)]!
  }
  tile.chunkLayers[chunk * 4 + n - 1] = NONE
  tile.layerFlags[chunk * 4 + n - 1] = 0
  tile.layerEffects[chunk * 4 + n - 1] = 0
  if (n - 1 >= 1) clearPlane(tile, chunk, n - 1)
  for (let i = chunk * 64; i < chunk * 64 + 64; i++) {
    const layer = tile.effectCells[i]!
    if (layer === l) tile.effectCells[i] = LOST
    else if (layer > l && layer !== LOST) tile.effectCells[i] = layer - 1
  }
}

// ── Undo ───────────────────────────────────────────────────────────

function snapshotOf(tile: PaintTile, chunk: number): ChunkLayers {
  const alpha = new Uint8Array(3 * PIXELS)
  for (let l = 1; l < 4; l++) readPlane(tile, chunk, l, alpha.subarray((l - 1) * PIXELS, l * PIXELS))
  return {
    ids: tile.chunkLayers.slice(chunk * 4, chunk * 4 + 4),
    flags: tile.layerFlags.slice(chunk * 4, chunk * 4 + 4),
    effects: tile.layerEffects.slice(chunk * 4, chunk * 4 + 4),
    alpha,
    cells: tile.effectCells.slice(chunk * 64, chunk * 64 + 64),
    noEffect: tile.noEffect.slice(chunk * 64, chunk * 64 + 64)
  }
}

function applySnapshot(tile: PaintTile, chunk: number, s: ChunkLayers): void {
  tile.chunkLayers.set(s.ids, chunk * 4)
  tile.layerFlags.set(s.flags, chunk * 4)
  tile.layerEffects.set(s.effects, chunk * 4)
  tile.effectCells.set(s.cells, chunk * 64)
  tile.noEffect.set(s.noEffect, chunk * 64)
  for (let l = 1; l < 4; l++) {
    const plane = s.alpha.subarray((l - 1) * PIXELS, l * PIXELS)
    for (let p = 0; p < PIXELS; p++) tile.alpha[atlasIndex(chunk, l, p)] = plane[p]!
  }
}

function same(a: ChunkLayers, b: ChunkLayers): boolean {
  if (a.ids.some((v, i) => v !== b.ids[i])) return false
  if (a.flags.some((v, i) => v !== b.flags[i]) || a.effects.some((v, i) => v !== b.effects[i])) return false
  if (a.cells.some((v, i) => v !== b.cells[i]) || a.noEffect.some((v, i) => v !== b.noEffect[i])) return false
  return a.alpha.every((v, i) => v === b.alpha[i])
}
