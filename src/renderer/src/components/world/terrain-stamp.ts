/**
 * Edit mode's stamp brush: a height map (a built-in shape or a greyscale picture) pressed into the ground. The maths
 * only: making the shapes, reading a picture into one, and sampling it at a point of the brush (turned by the
 * stamp's rotation). The sculptor does the raising and lowering.
 */

/** A square height map, `size` × `size` values from 0 (no change) to 1 (full height), row by row. */
export interface StampMap {
  size: number
  values: Float32Array
}

export type StampShape = 'cone' | 'dome' | 'mesa' | 'crater' | 'ridge' | 'ripples' | 'hills' | 'image'

export const STAMP_SHAPES: { id: StampShape; label: string }[] = [
  { id: 'dome', label: 'Dome' },
  { id: 'cone', label: 'Cone (peak)' },
  { id: 'mesa', label: 'Mesa (flat top)' },
  { id: 'crater', label: 'Crater rim' },
  { id: 'ridge', label: 'Ridge' },
  { id: 'ripples', label: 'Ripples' },
  { id: 'hills', label: 'Rolling hills' },
  { id: 'image', label: 'Picture…' }
]

const SIZE = 128

/** Smooth step from 0 at `a` to 1 at `b`. */
function smooth(a: number, b: number, t: number): number {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

/** A repeatable value noise in 0–1 (for the rolling hills). */
function noise(x: number, y: number, seed: number): number {
  const hash = (ix: number, iy: number): number => {
    let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295
  }
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const top = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * sx
  const bottom = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * sx
  return top + (bottom - top) * sy
}

/** One of the built-in shapes ('image' gives a dome: a picture comes from stampFromPixels). */
export function makeStamp(shape: StampShape): StampMap {
  const values = new Float32Array(SIZE * SIZE)
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const u = ((col + 0.5) / SIZE) * 2 - 1
      const v = ((row + 0.5) / SIZE) * 2 - 1
      const r = Math.hypot(u, v)
      let value: number
      switch (shape) {
        case 'cone':
          value = Math.max(0, 1 - r)
          break
        case 'mesa':
          value = 1 - smooth(0.55, 0.9, r)
          break
        case 'crater':
          // A ring wall around a bowl a little lower than the ground outside.
          value = Math.exp(-(((r - 0.62) / 0.16) ** 2)) - 0.25 * (1 - smooth(0.2, 0.55, r))
          value *= 1 - smooth(0.85, 1, r)
          break
        case 'ridge':
          value = Math.exp(-((u / 0.22) ** 2)) * (1 - smooth(0.55, 1, Math.abs(v)))
          break
        case 'ripples':
          value = (0.5 + 0.5 * Math.cos(r * Math.PI * 6)) * (1 - smooth(0.6, 1, r))
          break
        case 'hills': {
          let n = 0
          let amp = 0.6
          let freq = 3
          for (let o = 0; o < 4; o++, amp *= 0.5, freq *= 2) n += amp * noise(u * freq + 10, v * freq + 10, o + 1)
          value = n * (1 - smooth(0.6, 1, r))
          break
        }
        default:
          value = 0.5 * (1 + Math.cos(Math.PI * Math.min(1, r)))
      }
      values[row * SIZE + col] = value
    }
  }
  return { size: SIZE, values }
}

/**
 * A stamp from a picture's pixels (RGBA, `width` × `height`, as ImageData gives them): brightness is height, and
 * transparent pixels count as no change. The picture is fitted into a square map by its longer side.
 */
export function stampFromPixels(rgba: ArrayLike<number>, width: number, height: number): StampMap {
  const values = new Float32Array(SIZE * SIZE)
  const side = Math.max(width, height)
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const px = Math.floor(((col + 0.5) / SIZE) * side - (side - width) / 2)
      const py = Math.floor(((row + 0.5) / SIZE) * side - (side - height) / 2)
      if (px < 0 || py < 0 || px >= width || py >= height) continue
      const i = (py * width + px) * 4
      const grey = (0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!) / 255
      values[row * SIZE + col] = grey * (rgba[i + 3]! / 255)
    }
  }
  return { size: SIZE, values }
}

/**
 * The stamp's value at a point of the brush: (dx, dz) from the brush's centre in yards, the brush's radius
 * (half the stamp's side) and its rotation in degrees. 0 outside the stamp. Bilinear between the map's values.
 */
export function sampleStamp(stamp: StampMap, dx: number, dz: number, radius: number, rotation: number): number {
  const a = (-rotation * Math.PI) / 180
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  const u = (dx * cos - dz * sin) / radius
  const v = (dx * sin + dz * cos) / radius
  if (u <= -1 || u >= 1 || v <= -1 || v >= 1) return 0
  const n = stamp.size
  const x = ((u + 1) / 2) * n - 0.5
  const y = ((v + 1) / 2) * n - 0.5
  const x0 = Math.max(0, Math.min(n - 1, Math.floor(x)))
  const y0 = Math.max(0, Math.min(n - 1, Math.floor(y)))
  const x1 = Math.min(n - 1, x0 + 1)
  const y1 = Math.min(n - 1, y0 + 1)
  const fx = Math.min(1, Math.max(0, x - x0))
  const fy = Math.min(1, Math.max(0, y - y0))
  const at = (cx: number, cy: number): number => stamp.values[cy * n + cx]!
  const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * fx
  const bottom = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * fx
  return top + (bottom - top) * fy
}
