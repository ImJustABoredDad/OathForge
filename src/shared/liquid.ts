import { CHUNK_SIZE, UNIT_SIZE, type ChunkLiquid, type LiquidLayer, type LiquidMesh } from './world'

/**
 * A tile's liquids (MH2O) as stored, and the triangles drawn from them. The reader keeps every layer as the file has
 * it (its vertex data byte for byte), so a tile whose water was not edited is written back the same; edit mode's
 * water brush works on whole chunks (`LiquidGrid`) and turns them back into one layer each.
 */

/** Vertex formats (MH2O's LiquidVertexFormat, LiquidMaterial.dbc's LVF): what a layer's vertex data holds. */
export const LVF_HEIGHT_DEPTH = 0
export const LVF_HEIGHT_UV = 1
/** No heights at all: the client and the server put such a layer at 0 (sea level), whatever its height range says. */
export const LVF_DEPTH = 2
export const LVF_HEIGHT_UV_DEPTH = 3

/** Water depth bytes are about 9 per yard (read off the client's own tiles), 255 at most. */
export const DEPTH_PER_YARD = 9

/** Vertices of a layer: one more than its cells each way. */
export const layerVertexCount = (layer: Pick<LiquidLayer, 'width' | 'height'>): number =>
  (layer.width + 1) * (layer.height + 1)

/** Bytes of vertex data a layer of this format and size holds. */
export function vertexDataSize(format: number, width: number, height: number): number {
  const n = (width + 1) * (height + 1)
  if (format === LVF_HEIGHT_DEPTH) return n * 5
  if (format === LVF_HEIGHT_UV) return n * 8
  if (format === LVF_DEPTH) return n
  if (format === LVF_HEIGHT_UV_DEPTH) return n * 9
  return 0
}

/** A layer's heights per vertex (format 2 has none: the layer's lowest height). */
export function layerHeights(layer: LiquidLayer): Float32Array {
  const n = layerVertexCount(layer)
  const out = new Float32Array(n).fill(layer.minHeight)
  const data = layer.vertexData
  if (!data || layer.format === LVF_DEPTH) return out
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (let i = 0; i < n && i * 4 + 4 <= data.byteLength; i++) {
    const v = view.getFloat32(i * 4, true)
    if (Number.isFinite(v)) out[i] = v
  }
  return out
}

/** A layer's depth bytes per vertex (255 where the format has none). */
export function layerDepths(layer: LiquidLayer): Uint8Array {
  const n = layerVertexCount(layer)
  const out = new Uint8Array(n).fill(255)
  const data = layer.vertexData
  if (!data) return out
  const at =
    layer.format === LVF_HEIGHT_DEPTH
      ? n * 4
      : layer.format === LVF_DEPTH
        ? 0
        : layer.format === LVF_HEIGHT_UV_DEPTH
          ? n * 8
          : -1
  if (at < 0) return out
  for (let i = 0; i < n && at + i < data.length; i++) out[i] = data[at + i]!
  return out
}

/** Whether a layer's cell (column, row inside the layer) has liquid. */
export function cellExists(layer: LiquidLayer, column: number, row: number): boolean {
  if (!layer.exists) return true
  const bit = row * layer.width + column
  return (((layer.exists[bit >> 3] ?? 0) >> (bit & 7)) & 1) === 1
}

/** The triangles of a tile's liquids, positions relative to the tile's corner; null when it has none. */
export function buildLiquidMesh(water: readonly (ChunkLiquid | null)[] | null): LiquidMesh | null {
  if (!water) return null
  const positions: number[] = []
  const types: number[] = []
  const depths: number[] = []
  const indices: number[] = []
  water.forEach((chunk, index) => {
    if (!chunk) return
    const chunkX = (index % 16) * CHUNK_SIZE
    const chunkZ = Math.floor(index / 16) * CHUNK_SIZE
    for (const layer of chunk.layers) {
      const { width: w, height: h } = layer
      if (!w || !h || layer.x + w > 8 || layer.y + h > 8) continue
      const heights = layerHeights(layer)
      const depth = layerDepths(layer)
      const first = positions.length / 3
      const vw = w + 1
      for (let j = 0; j <= h; j++) {
        for (let i = 0; i <= w; i++) {
          const k = j * vw + i
          positions.push(chunkX + (layer.x + i) * UNIT_SIZE, heights[k]!, chunkZ + (layer.y + j) * UNIT_SIZE)
          types.push(layer.type)
          depths.push(depth[k]!)
        }
      }
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          if (!cellExists(layer, i, j)) continue
          const tl = first + j * vw + i
          const tr = tl + 1
          const bl = tl + vw
          const br = bl + 1
          indices.push(tl, bl, tr, tr, bl, br)
        }
      }
    }
  })
  if (!indices.length) return null
  return {
    positions: new Float32Array(positions),
    types: new Uint16Array(types),
    depths: new Uint8Array(depths),
    indices: new Uint32Array(indices)
  }
}

// ── Editing ─────────────────────────────────────────────────────────

/**
 * One liquid layer of a chunk as the water brush edits it: the whole 8 × 8 cells, one type. `heights` and `depths`
 * are per vertex (9 × 9, row by row), `cells` 1 where a cell has liquid. A chunk can hold several layers (lake water
 * next to the sea): the brush edits the layer of its own liquid and adds one when the chunk has none.
 */
export interface LiquidGrid {
  type: number
  heights: Float32Array
  depths: Uint8Array
  cells: Uint8Array
}

/** A layer as a full grid; no layer: an empty grid of `type` at `level`. */
export function gridOf(layer: LiquidLayer | null, type: number, level: number): LiquidGrid {
  const grid: LiquidGrid = {
    type,
    heights: new Float32Array(81).fill(level),
    depths: new Uint8Array(81),
    cells: new Uint8Array(64)
  }
  if (!layer) return grid
  grid.type = layer.type
  const heights = layerHeights(layer)
  const depths = layerDepths(layer)
  // Vertices outside the layer take the height of the nearest one in it.
  const vw = layer.width + 1
  for (let row = 0; row <= 8; row++) {
    for (let col = 0; col <= 8; col++) {
      const i = Math.min(layer.width, Math.max(0, col - layer.x))
      const j = Math.min(layer.height, Math.max(0, row - layer.y))
      grid.heights[row * 9 + col] = heights[j * vw + i]!
      const inside = col >= layer.x && col <= layer.x + layer.width && row >= layer.y && row <= layer.y + layer.height
      grid.depths[row * 9 + col] = inside ? depths[j * vw + i]! : 0
    }
  }
  for (let j = 0; j < layer.height; j++)
    for (let i = 0; i < layer.width; i++) if (cellExists(layer, i, j)) grid.cells[(layer.y + j) * 8 + layer.x + i] = 1
  return grid
}

/**
 * A grid back as a layer: cut to the cells that have liquid, in `format` (the liquid type's vertex format), with
 * an exists bitmap when some cells inside that box are dry. Null when no cell has liquid.
 */
export function layerOf(grid: LiquidGrid, format: number): LiquidLayer | null {
  let x0 = 8
  let y0 = 8
  let x1 = -1
  let y1 = -1
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++)
      if (grid.cells[r * 8 + c]) {
        x0 = Math.min(x0, c)
        y0 = Math.min(y0, r)
        x1 = Math.max(x1, c)
        y1 = Math.max(y1, r)
      }
  if (x1 < 0) return null
  const width = x1 - x0 + 1
  const height = y1 - y0 + 1
  let fmt = [LVF_HEIGHT_DEPTH, LVF_HEIGHT_UV, LVF_DEPTH, LVF_HEIGHT_UV_DEPTH].includes(format)
    ? format
    : LVF_HEIGHT_DEPTH
  // Depths alone only work for liquid at sea level.
  if (fmt === LVF_DEPTH && !isAtSeaLevel(grid)) fmt = LVF_HEIGHT_DEPTH
  const n = (width + 1) * (height + 1)
  const data = new Uint8Array(vertexDataSize(fmt, width, height))
  const view = new DataView(data.buffer)
  let min = Infinity
  let max = -Infinity
  let all = true
  const exists = new Uint8Array(Math.ceil((width * height) / 8))
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const bit = j * width + i
      if (grid.cells[(y0 + j) * 8 + x0 + i]) exists[bit >> 3]! |= 1 << (bit & 7)
      else all = false
    }
  for (let j = 0; j <= height; j++) {
    for (let i = 0; i <= width; i++) {
      const k = j * (width + 1) + i
      const g = (y0 + j) * 9 + x0 + i
      const h = grid.heights[g]!
      // Only vertices of wet cells count for the layer's height range.
      const wet = [
        [j - 1, i - 1],
        [j - 1, i],
        [j, i - 1],
        [j, i]
      ].some(([r, c]) => r! >= 0 && c! >= 0 && r! < height && c! < width && grid.cells[(y0 + r!) * 8 + x0 + c!])
      if (wet) {
        min = Math.min(min, h)
        max = Math.max(max, h)
      }
      if (fmt !== LVF_DEPTH) view.setFloat32(k * 4, h, true)
      const depthAt =
        fmt === LVF_HEIGHT_DEPTH ? n * 4 : fmt === LVF_DEPTH ? 0 : fmt === LVF_HEIGHT_UV_DEPTH ? n * 8 : -1
      if (depthAt >= 0) data[depthAt + k] = grid.depths[g]!
      if (fmt === LVF_HEIGHT_UV || fmt === LVF_HEIGHT_UV_DEPTH) {
        // Texture coordinates for flowing liquids (magma): still, one repeat per cell.
        view.setUint16(n * 4 + k * 4, ((x0 + i) * 64) & 0xffff, true)
        view.setUint16(n * 4 + k * 4 + 2, ((y0 + j) * 64) & 0xffff, true)
      }
    }
  }
  return {
    type: grid.type,
    format: fmt,
    minHeight: min,
    maxHeight: max,
    x: x0,
    y: y0,
    width,
    height,
    exists: all ? null : exists,
    vertexData: data
  }
}

/** Whether every wet cell of a grid is at height 0. */
function isAtSeaLevel(grid: LiquidGrid): boolean {
  for (let r = 0; r < 8; r++)
    for (let c = 0; c < 8; c++) {
      if (!grid.cells[r * 8 + c]) continue
      const v = r * 9 + c
      if (grid.heights[v] || grid.heights[v + 1] || grid.heights[v + 9] || grid.heights[v + 10]) return false
    }
  return true
}

/**
 * A layer as it has to be stored: one of depths alone that isn't at sea level (earlier versions of the editor wrote
 * ocean that way, and the client drew it at 0) gets its heights; any other layer is returned as it is.
 */
export function withHeights(layer: LiquidLayer): LiquidLayer {
  if (layer.format !== LVF_DEPTH || (!layer.minHeight && !layer.maxHeight)) return layer
  const n = layerVertexCount(layer)
  const data = new Uint8Array(vertexDataSize(LVF_HEIGHT_DEPTH, layer.width, layer.height))
  const view = new DataView(data.buffer)
  for (let i = 0; i < n; i++) view.setFloat32(i * 4, layer.minHeight, true)
  data.set(layerDepths(layer), n * 4)
  return { ...layer, format: LVF_HEIGHT_DEPTH, maxHeight: layer.minHeight, vertexData: data }
}

/** A liquid cell's attributes: whether it can be fished in, and whether it is deep water (fatigue). */
export interface CellFlags {
  fishable: boolean
  deep: boolean
}

/**
 * A chunk made of these layers (empty ones left out), with its attributes: those of `painted` cells (0–63) as given,
 * the others as `from` had them (a newly wet one: fishable, not deep). Null when nothing is wet.
 */
export function chunkOf(
  from: ChunkLiquid | null,
  layers: (LiquidLayer | null)[],
  painted?: ReadonlyMap<number, CellFlags>
): ChunkLiquid | null {
  const kept = layers.filter((l): l is LiquidLayer => !!l)
  if (!kept.length) return null
  const wet = new Uint8Array(64)
  for (const layer of kept)
    for (let j = 0; j < layer.height; j++)
      for (let i = 0; i < layer.width; i++) if (cellExists(layer, i, j)) wet[(layer.y + j) * 8 + layer.x + i] = 1
  const attributes = new Uint8Array(16)
  const had = (cell: number): boolean =>
    !!from?.layers.some((l) => {
      const i = (cell % 8) - l.x
      const j = Math.floor(cell / 8) - l.y
      return i >= 0 && j >= 0 && i < l.width && j < l.height && cellExists(l, i, j)
    })
  const bit = (byte: number, cell: number): boolean =>
    ((from!.attributes![byte + (cell >> 3)]! >> (cell & 7)) & 1) === 1
  for (let cell = 0; cell < 64; cell++) {
    if (!wet[cell]) continue
    const flags = painted?.get(cell)
    if (flags?.fishable ?? (from?.attributes && had(cell) ? bit(0, cell) : true))
      attributes[cell >> 3]! |= 1 << (cell & 7)
    const deep = flags?.deep ?? (from?.attributes ? bit(8, cell) : false)
    if (deep) attributes[8 + (cell >> 3)]! |= 1 << (cell & 7)
  }
  return { layers: kept, attributes }
}
