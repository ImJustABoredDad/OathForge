import { readChunks } from './chunks'
import { withHeader } from './adt-rebuild'
import { WDT_BIG_ALPHA, WDT_VERTEX_COLORS } from './wdt'

/**
 * The files of a new map (the map creation wizard) and of tiles added to a map: flat ADTs with one texture, the WDT
 * that lists the tiles and the WDL (the low-detail heights the client draws far away). Laid out the way the
 * client's own files are, so edit mode's writer, the client and TrinityCore's map extractor all read them.
 */

const ZEROPOINT = 32 * (1600 / 3)
const TILE_SIZE = 1600 / 3
const CHUNK_SIZE = TILE_SIZE / 16
const VERTS = 145
/** The MCNK flag Noggit sets on chunks it writes: the alpha maps are taken as they are. */
const DO_NOT_FIX_ALPHA = 0x8000
/** New maps: vertex shading allowed (edit mode's Shading tool) and 64 × 64 alpha maps. */
export const NEW_MAP_WDT_FLAGS = WDT_VERTEX_COLORS | WDT_BIG_ALPHA
/** A WDL block: 17 × 17 outer and 16 × 16 inner heights (MARE), then 16 hole masks (MAHO). */
const MARE_HEIGHTS = 17 * 17 + 16 * 16

export interface FlatTile {
  /** Ground height (yards). */
  height: number
  /** The texture the ground is covered with (a Tileset\…\*.blp path). */
  texture: string
}

function chunk(id: string, size: number, fill?: (body: Buffer) => void): Buffer {
  const body = Buffer.alloc(size)
  fill?.(body)
  return withHeader(id, body)
}

function check(tile: FlatTile, x: number, y: number): void {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 63 || y < 0 || y > 63)
    throw new Error(`There is no tile ${x}_${y}: tiles go from 0 to 63.`)
  if (!Number.isFinite(tile.height) || Math.abs(tile.height) > 30000)
    throw new Error('The ground height must be a number between -30000 and 30000.')
  if (!tile.texture.trim()) throw new Error('A ground texture is needed.')
}

/** A flat ADT: 256 chunks at one height with one texture layer, no models, no water. */
export function buildFlatAdt(x: number, y: number, tile: FlatTile): Buffer {
  check(tile, x, y)
  const mver = chunk('MVER', 4, (b) => b.writeUInt32LE(18))
  const texture = Buffer.from(`${tile.texture.trim()}\0`, 'latin1')
  // The order the client's own files use; the empty placement chunks are there for tools that expect them.
  const top: [string, Buffer][] = [
    ['MTEX', withHeader('MTEX', texture)],
    ['MMDX', chunk('MMDX', 0)],
    ['MMID', chunk('MMID', 0)],
    ['MWMO', chunk('MWMO', 0)],
    ['MWID', chunk('MWID', 0)],
    ['MDDF', chunk('MDDF', 0)],
    ['MODF', chunk('MODF', 0)]
  ]
  const MHDR_FIELD: Record<string, number> = { MTEX: 8, MMDX: 12, MMID: 16, MWMO: 20, MWID: 24, MDDF: 28, MODF: 32 }
  const mhdrStart = mver.length
  const mhdrData = mhdrStart + 8
  const mcinStart = mhdrStart + 8 + 64
  let at = mcinStart + 8 + 256 * 16
  const mhdr = chunk('MHDR', 64, (b) => {
    b.writeUInt32LE(mcinStart - mhdrData, 4)
    for (const [id, bytes] of top) {
      b.writeUInt32LE(at - mhdrData, MHDR_FIELD[id]!)
      at += bytes.length
    }
  })
  const mcnks: Buffer[] = []
  const mcin = chunk('MCIN', 256 * 16, (b) => {
    for (let i = 0; i < 256; i++) {
      const mcnk = flatChunk(x, y, i % 16, Math.floor(i / 16), tile.height)
      b.writeUInt32LE(at, i * 16)
      b.writeUInt32LE(mcnk.length, i * 16 + 4)
      mcnks.push(mcnk)
      at += mcnk.length
    }
  })
  return Buffer.concat([mver, mhdr, mcin, ...top.map(([, bytes]) => bytes), ...mcnks])
}

/** One terrain chunk (with its 8-byte header): flat, one texture layer, nothing else. */
function flatChunk(tileX: number, tileY: number, ix: number, iy: number, height: number): Buffer {
  const mcvt = chunk('MCVT', VERTS * 4)
  // 145 normals pointing up, stored (world X, world Y, up); the client's files keep 13 more bytes after them.
  const normals = chunk('MCNR', VERTS * 3, (b) => {
    for (let i = 0; i < VERTS; i++) b.writeInt8(127, i * 3 + 2)
  })
  const mcnr = Buffer.concat([normals, Buffer.alloc(13)])
  const mcly = chunk('MCLY', 16) // texture 0, no flags, no alpha map, no ground effect
  const mcrf = chunk('MCRF', 0)
  const mcal = chunk('MCAL', 0)
  const mclq = chunk('MCLQ', 0) // the client's files without water still have an empty one
  const mcse = chunk('MCSE', 0)
  const header = Buffer.alloc(128)
  const parts = [mcvt, mcnr, mcly, mcrf, mcal, mclq, mcse]
  // Offsets count from the chunk's id: 8 bytes of chunk header, then the 128-byte MCNK header.
  let ofs = 8 + 128
  const offsets = parts.map((p) => {
    const o = ofs
    ofs += p.length
    return o
  })
  header.writeUInt32LE(DO_NOT_FIX_ALPHA, 0x00)
  header.writeUInt32LE(ix, 0x04)
  header.writeUInt32LE(iy, 0x08)
  header.writeUInt32LE(1, 0x0c) // layers
  header.writeUInt32LE(offsets[0]!, 0x14) // MCVT
  header.writeUInt32LE(offsets[1]!, 0x18) // MCNR
  header.writeUInt32LE(offsets[2]!, 0x1c) // MCLY
  header.writeUInt32LE(offsets[3]!, 0x20) // MCRF
  header.writeUInt32LE(offsets[4]!, 0x24) // MCAL
  header.writeUInt32LE(8, 0x28) // MCAL's size with its header
  header.writeUInt32LE(offsets[6]!, 0x58) // MCSE
  header.writeUInt32LE(offsets[5]!, 0x60) // MCLQ
  header.writeUInt32LE(8, 0x64)
  // Position: (world X, world Y, height) of the chunk's corner.
  header.writeFloatLE(ZEROPOINT - tileY * TILE_SIZE - iy * CHUNK_SIZE, 0x68)
  header.writeFloatLE(ZEROPOINT - tileX * TILE_SIZE - ix * CHUNK_SIZE, 0x6c)
  header.writeFloatLE(height, 0x70)
  return withHeader('MCNK', Buffer.concat([header, ...parts]))
}

/** A WDT listing these tiles (indices y * 64 + x): MVER, MPHD, MAIN and an empty MWMO, as the client's own. */
export function buildWdt(tiles: Iterable<number>, flags = NEW_MAP_WDT_FLAGS): Buffer {
  const main = Buffer.alloc(64 * 64 * 8)
  for (const t of tiles) main.writeUInt32LE(1, tileIndex(t) * 8)
  return Buffer.concat([
    chunk('MVER', 4, (b) => b.writeUInt32LE(18)),
    chunk('MPHD', 32, (b) => b.writeUInt32LE(flags >>> 0)),
    withHeader('MAIN', main),
    chunk('MWMO', 0)
  ])
}

/** MPHD flag: the map is one WMO placed by the WDT (MWMO, MODF), with no terrain tiles. */
export const WDT_GLOBAL_WMO = 0x1

/**
 * The bounds of a root WMO (MOHD's bounding box, in the WMO's own axes: x, y across, z up), or null when the file
 * has no MOHD.
 */
export function wmoBounds(root: Buffer): { min: [number, number, number]; max: [number, number, number] } | null {
  const mohd = readChunks(root).find((c) => c.id === 'MOHD')
  if (!mohd || mohd.size < 60) return null
  const v = (o: number): [number, number, number] => [
    root.readFloatLE(mohd.start + o),
    root.readFloatLE(mohd.start + o + 4),
    root.readFloatLE(mohd.start + o + 8)
  ]
  return { min: v(36), max: v(48) }
}

/**
 * The WDT of a map that is one WMO (a dungeon or city without terrain): MPHD flag 0x1, no tiles, the WMO's name in
 * MWMO and one MODF record placing it at the origin unturned, its extents a box that holds it at any turn (the file
 * axes are x, height, z). The client and TrinityCore's extractors put such a WMO's origin at the map's 0,0.
 */
export function buildWmoWdt(
  path: string,
  bounds: { min: [number, number, number]; max: [number, number, number] }
): Buffer {
  const name = Buffer.from(`${path}\0`, 'latin1')
  const reach = Math.max(...bounds.min.slice(0, 2).map(Math.abs), ...bounds.max.slice(0, 2).map(Math.abs))
  const modf = Buffer.alloc(64)
  modf.writeUInt32LE(0, 0) // name offset in MWMO
  modf.writeUInt32LE(1, 4) // uniqueId
  // position and rotation stay 0
  const lower = [-reach, bounds.min[2], -reach]
  const upper = [reach, bounds.max[2], reach]
  lower.forEach((v, i) => modf.writeFloatLE(v, 32 + i * 4))
  upper.forEach((v, i) => modf.writeFloatLE(v, 44 + i * 4))
  return Buffer.concat([
    chunk('MVER', 4, (b) => b.writeUInt32LE(18)),
    chunk('MPHD', 32, (b) => b.writeUInt32LE(WDT_GLOBAL_WMO)),
    withHeader('MAIN', Buffer.alloc(64 * 64 * 8)),
    withHeader('MWMO', name),
    withHeader('MODF', modf)
  ])
}

/** A copy of a WDT with these tiles marked as existing. */
export function addWdtTiles(wdt: Buffer, tiles: Iterable<number>): Buffer {
  const main = readChunks(wdt).find((c) => c.id === 'MAIN')
  if (!main || main.size < 64 * 64 * 8) throw new Error('The map’s WDT has no tile list (MAIN).')
  const out = Buffer.from(wdt)
  for (const t of tiles) {
    const at = main.start + tileIndex(t) * 8
    out.writeUInt32LE((out.readUInt32LE(at) | 1) >>> 0, at)
  }
  return out
}

/**
 * A WDL with a block for every tile: the ones `existing` has (an older WDL of the map) are kept, the others are
 * flat at `height`. The client draws these heights beyond the loaded tiles.
 */
export function buildWdl(tiles: Iterable<number>, height: number, existing?: Buffer | null): Buffer {
  const wdl = existing ? readWdl(existing) : { head: [], blocks: new Map<number, WdlBlock>() }
  const flat = Buffer.alloc(MARE_HEIGHTS * 2)
  const h = Math.max(-32768, Math.min(32767, Math.round(height)))
  for (let i = 0; i < MARE_HEIGHTS; i++) flat.writeInt16LE(h, i * 2)
  for (const t of tiles)
    if (!wdl.blocks.has(tileIndex(t))) wdl.blocks.set(tileIndex(t), { mare: flat, maho: Buffer.alloc(32) })
  return writeWdl(wdl)
}

/**
 * A tile's WDL heights (MARE: 17 × 17 heights on the chunk corners, then 16 × 16 for the chunks' middles, row by row,
 * whole yards) from its terrain: 256 chunks × 145 absolute heights, as TerrainTile.heights has them.
 */
export function wdlBlockOf(heights: ArrayLike<number>): Buffer {
  const out = Buffer.alloc(MARE_HEIGHTS * 2)
  const at = (chunkRow: number, chunkCol: number, r: number, c: number): number => {
    const h = heights[(chunkRow * 16 + chunkCol) * 145 + r * 17 + c]!
    return Math.max(-32768, Math.min(32767, Math.round(Number.isFinite(h) ? h : 0)))
  }
  let i = 0
  for (let row = 0; row <= 16; row++)
    for (let col = 0; col <= 16; col++)
      out.writeInt16LE(at(Math.min(row, 15), Math.min(col, 15), row === 16 ? 8 : 0, col === 16 ? 8 : 0), i++ * 2)
  // The middles: the chunk's average height (closest to the client's own WDLs).
  for (let chunk = 0; chunk < 256; chunk++) {
    let sum = 0
    for (let v = 0; v < 145; v++) {
      const h = heights[chunk * 145 + v]!
      sum += Number.isFinite(h) ? h : 0
    }
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sum / 145))), i++ * 2)
  }
  return out
}

/**
 * A copy of a WDL with these tiles' heights (MARE data, see wdlBlockOf) replaced or added; everything else (the other
 * tiles, the far-terrain holes, the WMO chunks) stays.
 */
export function withWdlBlocks(existing: Buffer | null, heights: Map<number, Buffer>): Buffer {
  const wdl = existing ? readWdl(existing) : { head: [], blocks: new Map<number, WdlBlock>() }
  for (const [tile, mare] of heights) {
    const i = tileIndex(tile)
    wdl.blocks.set(i, { mare, maho: wdl.blocks.get(i)?.maho ?? Buffer.alloc(32) })
  }
  return writeWdl(wdl)
}

/** One tile of a WDL: its heights (MARE) and its far-terrain hole masks (MAHO, 16 × uint16). */
interface WdlBlock {
  mare: Buffer
  maho: Buffer
}

/** A WDL's chunks before MAOF (MWMO, MWID, MODF, whole with their headers) and its tiles. */
function readWdl(data: Buffer): { head: Buffer[]; blocks: Map<number, WdlBlock> } {
  const chunks = readChunks(data)
  const head = chunks
    .filter((c) => c.id === 'MWMO' || c.id === 'MWID' || c.id === 'MODF')
    .map((c) => Buffer.from(data.subarray(c.start - 8, c.start + c.size)))
  const blocks = new Map<number, WdlBlock>()
  const maof = chunks.find((c) => c.id === 'MAOF')
  if (!maof || maof.size < 4096 * 4) return { head, blocks }
  for (let i = 0; i < 4096; i++) {
    const at = data.readUInt32LE(maof.start + i * 4)
    if (!at || at + 8 + MARE_HEIGHTS * 2 > data.length) continue
    if (data.toString('latin1', at, at + 4) !== 'ERAM') continue
    const mare = Buffer.from(data.subarray(at + 8, at + 8 + MARE_HEIGHTS * 2))
    const next = at + 8 + data.readUInt32LE(at + 4)
    const hasHoles = next + 8 + 32 <= data.length && data.toString('latin1', next, next + 4) === 'OHAM'
    const maho = hasHoles ? Buffer.from(data.subarray(next + 8, next + 8 + 32)) : Buffer.alloc(32)
    blocks.set(i, { mare, maho })
  }
  return { head, blocks }
}

function writeWdl(wdl: { head: Buffer[]; blocks: Map<number, WdlBlock> }): Buffer {
  const has = (id: string): Buffer | undefined =>
    wdl.head.find((c) => c.toString('latin1', 0, 4) === id.split('').reverse().join(''))
  const head = Buffer.concat([
    chunk('MVER', 4, (b) => b.writeUInt32LE(18)),
    has('MWMO') ?? chunk('MWMO', 0),
    has('MWID') ?? chunk('MWID', 0),
    has('MODF') ?? chunk('MODF', 0)
  ])
  const maof = Buffer.alloc(64 * 64 * 4)
  const body: Buffer[] = []
  let at = head.length + 8 + maof.length
  for (let i = 0; i < 4096; i++) {
    const block = wdl.blocks.get(i)
    if (!block) continue
    maof.writeUInt32LE(at, i * 4)
    const bytes = Buffer.concat([withHeader('MARE', block.mare), withHeader('MAHO', block.maho)])
    body.push(bytes)
    at += bytes.length
  }
  return Buffer.concat([head, withHeader('MAOF', maof), ...body])
}

function tileIndex(t: number): number {
  if (!Number.isInteger(t) || t < 0 || t > 4095) throw new Error(`There is no tile number ${t}.`)
  return t
}

/** What a map directory may be called: letters, digits and _, starting with a letter (it becomes file names). */
export const MAP_DIRECTORY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
