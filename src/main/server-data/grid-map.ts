import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The server's `maps` folder: one .map file per 533.33-yard tile with a 128x128 cell height grid
 * (129x129 corners plus 128x128 centres), holes and liquid. Read exactly as TrinityCore's
 * GridMap does (Map.cpp), so heights match what the server uses.
 *
 * File name: <map id, 3 digits><x, 2 digits><y, 2 digits>, x/y being 32 - coordinate / 533.33.
 */

export const TILE_YARDS = 533.33333
const RESOLUTION = 128
const CENTER = 32

const FLAG_NO_HEIGHT = 1
const FLAG_INT16 = 2
const FLAG_INT8 = 4
const LIQUID_NO_TYPE = 1
const LIQUID_NO_HEIGHT = 2

const HOLE_H = [0x1111, 0x2222, 0x4444, 0x8888]
const HOLE_V = [0x000f, 0x00f0, 0x0f00, 0xf000]

export interface LiquidSample {
  /** Water surface. */
  level: number
  /** MAP_LIQUID_TYPE_*: 1 water, 2 ocean, 4 magma, 8 slime. */
  type: number
}

export class GridTile {
  constructor(
    private readonly flatHeight: number,
    private readonly v9: Float32Array | null,
    private readonly v8: Float32Array | null,
    private readonly holes: Uint16Array | null,
    private readonly liquid: {
      level: number
      flags: number
      offX: number
      offY: number
      width: number
      height: number
      map: Float32Array | null
      types: Uint8Array | null
    } | null
  ) {}

  private isHole(row: number, col: number): boolean {
    if (!this.holes) return false
    const cellRow = Math.trunc(row / 8)
    const cellCol = Math.trunc(col / 8)
    const holeRow = Math.trunc((row % 8) / 2)
    const holeCol = Math.trunc((col - cellCol * 8) / 2)
    const hole = this.holes[cellRow * 16 + cellCol]!
    return (hole & HOLE_H[holeCol]! & HOLE_V[holeRow]!) !== 0
  }

  /** Terrain height at server coordinates, or null on a hole. */
  height(x: number, y: number): number | null {
    const { v9, v8 } = this
    if (!v9 || !v8) return this.flatHeight
    let fx = RESOLUTION * (CENTER - x / TILE_YARDS)
    let fy = RESOLUTION * (CENTER - y / TILE_YARDS)
    let xi = Math.trunc(fx)
    let yi = Math.trunc(fy)
    fx -= xi
    fy -= yi
    xi &= RESOLUTION - 1
    yi &= RESOLUTION - 1
    if (this.isHole(xi, yi)) return null
    // h1..h4 are the cell's corners, h5 (twice its stored value) the centre: pick the triangle.
    const h5 = 2 * v8[xi * 128 + yi]!
    let a: number
    let b: number
    let c: number
    if (fx + fy < 1) {
      const h1 = v9[xi * 129 + yi]!
      if (fx > fy) {
        const h2 = v9[(xi + 1) * 129 + yi]!
        a = h2 - h1
        b = h5 - h1 - h2
        c = h1
      } else {
        const h3 = v9[xi * 129 + yi + 1]!
        a = h5 - h1 - h3
        b = h3 - h1
        c = h1
      }
    } else {
      const h4 = v9[(xi + 1) * 129 + yi + 1]!
      if (fx > fy) {
        const h2 = v9[(xi + 1) * 129 + yi]!
        a = h2 + h4 - h5
        b = h4 - h2
        c = h5 - h4
      } else {
        const h3 = v9[xi * 129 + yi + 1]!
        a = h4 - h3
        b = h3 + h4 - h5
        c = h5 - h4
      }
    }
    return a * fx + b * fy + c
  }

  /** The liquid at a point, or null when the cell has none. */
  liquidAt(x: number, y: number): LiquidSample | null {
    const l = this.liquid
    if (!l || (!l.flags && !l.types)) return null
    const cx = Math.trunc(RESOLUTION * (CENTER - x / TILE_YARDS)) & (RESOLUTION - 1)
    const cy = Math.trunc(RESOLUTION * (CENTER - y / TILE_YARDS)) & (RESOLUTION - 1)
    const type = l.types ? l.types[(cx >> 3) * 16 + (cy >> 3)]! : l.flags
    if (!type) return null
    const lx = cx - l.offY
    const ly = cy - l.offX
    if (lx < 0 || lx >= l.height || ly < 0 || ly >= l.width) return null
    const level = l.map ? l.map[lx * l.width + ly]! : l.level
    // The extractor writes -500 where a type is set but there's no surface (the server compares it to the ground).
    return level <= -500 ? null : { level, type }
  }
}

/** Parses a .map file; null when it isn't one we understand. */
export function parseGridTile(data: Buffer): GridTile | null {
  if (data.length < 44 || data.toString('latin1', 0, 4) !== 'MAPS') return null
  // magic, version, build, then (offset, size) of the area, height, liquid and holes parts.
  const heightOffset = data.readUInt32LE(20)
  const liquidOffset = data.readUInt32LE(28)
  const holesOffset = data.readUInt32LE(36)

  let flat = 0
  let v9: Float32Array | null = null
  let v8: Float32Array | null = null
  if (heightOffset && data.toString('latin1', heightOffset, heightOffset + 4) === 'MHGT') {
    const flags = data.readUInt32LE(heightOffset + 4)
    flat = data.readFloatLE(heightOffset + 8)
    const max = data.readFloatLE(heightOffset + 12)
    if (!(flags & FLAG_NO_HEIGHT)) {
      let p = heightOffset + 16
      const read = (count: number): Float32Array => {
        const out = new Float32Array(count)
        if (flags & FLAG_INT16) {
          const m = (max - flat) / 65535
          for (let i = 0; i < count; i++, p += 2) out[i] = data.readUInt16LE(p) * m + flat
        } else if (flags & FLAG_INT8) {
          const m = (max - flat) / 255
          for (let i = 0; i < count; i++, p += 1) out[i] = data.readUInt8(p) * m + flat
        } else {
          for (let i = 0; i < count; i++, p += 4) out[i] = data.readFloatLE(p)
        }
        return out
      }
      v9 = read(129 * 129)
      v8 = read(128 * 128)
    }
  }

  let holes: Uint16Array | null = null
  if (holesOffset && holesOffset + 512 <= data.length) {
    holes = new Uint16Array(256)
    for (let i = 0; i < 256; i++) holes[i] = data.readUInt16LE(holesOffset + i * 2)
  }

  let liquid: ConstructorParameters<typeof GridTile>[4] = null
  if (liquidOffset && data.toString('latin1', liquidOffset, liquidOffset + 4) === 'MLIQ') {
    const flags = data.readUInt8(liquidOffset + 4)
    const liquidFlags = data.readUInt8(liquidOffset + 5)
    const offX = data.readUInt8(liquidOffset + 8)
    const offY = data.readUInt8(liquidOffset + 9)
    const width = data.readUInt8(liquidOffset + 10)
    const height = data.readUInt8(liquidOffset + 11)
    const level = data.readFloatLE(liquidOffset + 12)
    let p = liquidOffset + 16
    let types: Uint8Array | null = null
    if (!(flags & LIQUID_NO_TYPE)) {
      p += 16 * 16 * 2 // liquid entries
      types = new Uint8Array(data.subarray(p, p + 256))
      p += 256
    }
    let map: Float32Array | null = null
    if (!(flags & LIQUID_NO_HEIGHT)) {
      map = new Float32Array(width * height)
      for (let i = 0; i < map.length; i++, p += 4) map[i] = data.readFloatLE(p)
    }
    liquid = { level, flags: liquidFlags, offX, offY, width, height, map, types }
  }
  return new GridTile(flat, v9, v8, holes, liquid)
}

/** A maps folder's tiles, loaded one by one as they're asked for. */
export class GridMaps {
  private readonly tiles = new Map<string, GridTile | null>()

  constructor(private readonly folder: string) {}

  /** Whether the folder exists. */
  exists(): boolean {
    return existsSync(this.folder)
  }

  private file(mapId: number, gx: number, gy: number): string {
    return join(
      this.folder,
      `${String(mapId).padStart(3, '0')}${String(gx).padStart(2, '0')}${String(gy).padStart(2, '0')}.map`
    )
  }

  private tile(mapId: number, x: number, y: number): GridTile | null {
    const gx = Math.trunc(CENTER - x / TILE_YARDS)
    const gy = Math.trunc(CENTER - y / TILE_YARDS)
    if (gx < 0 || gx > 63 || gy < 0 || gy > 63) return null
    const key = `${mapId}:${gx}:${gy}`
    let tile = this.tiles.get(key)
    if (tile === undefined) {
      const path = this.file(mapId, gx, gy)
      try {
        tile = existsSync(path) ? parseGridTile(readFileSync(path)) : null
      } catch (err) {
        console.warn(`${path} can't be read:`, err)
        tile = null
      }
      if (this.tiles.size >= 96) this.tiles.delete(this.tiles.keys().next().value!)
      this.tiles.set(key, tile)
    }
    return tile
  }

  /** Terrain height, or null where there is no map tile or the point is a hole. */
  height(mapId: number, x: number, y: number): number | null {
    return this.tile(mapId, x, y)?.height(x, y) ?? null
  }

  liquid(mapId: number, x: number, y: number): LiquidSample | null {
    return this.tile(mapId, x, y)?.liquidAt(x, y) ?? null
  }

  /** Whether the tile under a point exists (an empty ocean tile still counts). */
  covers(mapId: number, x: number, y: number): boolean {
    return this.tile(mapId, x, y) !== null
  }
}
