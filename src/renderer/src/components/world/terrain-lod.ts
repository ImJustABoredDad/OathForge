import { BufferAttribute } from 'three'
import { ALPHA_ATLAS_SIZE, buildTerrainIndices } from '@shared/world'

/**
 * What all terrain tiles have in common, and their triangles seen from afar. A tile's 145 vertices a chunk are always
 * laid out alike, so its texture coordinates and (without holes) its triangles are the same as every other tile's:
 * they're on the GPU once. Far tiles are drawn with fewer triangles over the same vertices: 2 × 2 or 4 × 4 cells
 * become one fan of triangles. A tile's edges keep all their vertices, so tiles of different detail meet without gaps.
 */

/** 0: every cell; 1: cells taken 2 × 2; 2: 4 × 4. */
export type TerrainDetail = 0 | 1 | 2

/** From how far (yards) a tile is drawn with detail 1 and 2: what is left out is about a pixel high there. */
const DETAIL_FROM = [700, 1800]
/** A tile gets its detail back this much nearer than where it lost it, so it doesn't change to and fro. */
const DETAIL_MARGIN = 60

export function detailAt(distance: number, now: TerrainDetail): TerrainDetail {
  const from = (level: number): number => DETAIL_FROM[level - 1]! - (now >= level ? DETAIL_MARGIN : 0)
  return distance > from(2) ? 2 : distance > from(1) ? 1 : 0
}

const wholeByDetail: (BufferAttribute | undefined)[] = []
let wholeIndices: Uint32Array | null = null

/** The triangles of a tile without holes, in the form the tile data has them. */
export function wholeTileIndices(): Uint32Array {
  return (wholeIndices ??= buildTerrainIndices(new Uint16Array(256)))
}

export function hasHoles(holes: ArrayLike<number>): boolean {
  for (let i = 0; i < holes.length; i++) if (holes[i]) return true
  return false
}

/**
 * A tile's triangles for the GPU. Tiles without holes share one buffer per detail: take it off a geometry (setIndex(null))
 * before disposing of that, or three.js deletes the buffer under the other tiles.
 */
export function terrainIndex(holes: ArrayLike<number>, detail: TerrainDetail): BufferAttribute {
  const make = (): BufferAttribute =>
    new BufferAttribute(detail ? coarseIndices(holes, 1 << detail) : Uint16Array.from(buildTerrainIndices(holes)), 1)
  return hasHoles(holes) ? make() : (wholeByDetail[detail] ??= make())
}

/** Fans over `step` × `step` cells. Chunks with holes keep every cell, and so do edges next to them and the tile's own. */
function coarseIndices(holes: ArrayLike<number>, step: number): Uint16Array {
  const out: number[] = []
  const rim: number[] = []
  for (let chunk = 0; chunk < 256; chunk++) {
    const first = chunk * 145
    const at = (r: number, c: number): number => first + r * 17 + c
    if (holes[chunk]) {
      for (let r = 0; r < 8; r++)
        for (let c = 0; c < 8; c++) {
          if ((holes[chunk]! >> ((r >> 1) * 4 + (c >> 1))) & 1) continue
          const [tl, tr, bl, br, m] = [at(r, c), at(r, c + 1), at(r + 1, c), at(r + 1, c + 1), at(r, c) + 9]
          out.push(m, tr, tl, m, br, tr, m, bl, br, m, tl, bl)
        }
      continue
    }
    const cx = chunk & 15
    const cy = chunk >> 4
    const top = cy === 0 || !!holes[chunk - 16]
    const bottom = cy === 15 || !!holes[chunk + 16]
    const left = cx === 0 || !!holes[chunk - 1]
    const right = cx === 15 || !!holes[chunk + 1]
    for (let r = 0; r < 8; r += step)
      for (let c = 0; c < 8; c += step) {
        // Round the block, starting top left: along the top, down the right, back along the bottom and up the left.
        rim.length = 0
        for (let i = 0; i < step; i += top && r === 0 ? 1 : step) rim.push(at(r, c + i))
        for (let i = 0; i < step; i += right && c + step === 8 ? 1 : step) rim.push(at(r + i, c + step))
        for (let i = 0; i < step; i += bottom && r + step === 8 ? 1 : step) rim.push(at(r + step, c + step - i))
        for (let i = 0; i < step; i += left && c === 0 ? 1 : step) rim.push(at(r + step - i, c))
        const middle = at(r + step / 2, c + step / 2)
        for (let i = 0; i < rim.length; i++) out.push(middle, rim[(i + 1) % rim.length]!, rim[i]!)
      }
  }
  return Uint16Array.from(out)
}

let uvs: BufferAttribute | null = null

/**
 * Every tile's texture coordinates, as the tile reader makes them (main/world/adt.ts): the detail textures' (8 to a
 * chunk) and the alpha atlas'. On the GPU once, like the triangles: take it off a geometry before disposing of that.
 */
export function terrainUvs(): BufferAttribute {
  if (uvs) return uvs
  const out = new Float32Array(256 * 145 * 4)
  let n = 0
  for (let chunk = 0; chunk < 256; chunk++)
    for (let row = 0; row < 17; row++) {
      const inner = row % 2
      for (let c = 0; c < 9 - inner; c++) {
        const fx = (c + inner / 2) / 8
        const fz = row / 16
        out[n++] = fx * 8
        out[n++] = fz * 8
        out[n++] = ((chunk & 15) * 64 + fx * 63 + 0.5) / ALPHA_ATLAS_SIZE
        out[n++] = ((chunk >> 4) * 64 + fz * 63 + 0.5) / ALPHA_ATLAS_SIZE
      }
    }
  return (uvs = new BufferAttribute(out, 4))
}
