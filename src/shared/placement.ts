import { ZEROPOINT, type AdtDoodad, type AdtObjects, type AdtWmo, type DoodadList, type WmoPlacement } from './world'

/**
 * Model matrices for MDDF/MODF placements, as Noggit builds them (SceneObject::updateTransformMatrix):
 *   T(pos) · eulerAngleYZX(rot.y − 90°, −rot.x, rot.z) · S(scale) · F
 * where F turns the model's Z-up space into the Y-up render space ((x, y, z) → (x, z, −y),
 * Noggit's fixCoordSystem). Positions are moved by −ZEROPOINT on x and z (see shared/world.ts).
 * Returns a column-major 4×4 matrix.
 */
export function placementMatrix(pos: [number, number, number], rot: [number, number, number], scale: number): number[] {
  const rad = Math.PI / 180
  const ry = ry3((rot[1] - 90) * rad)
  const rz = rz3(-rot[0] * rad)
  const rx = rx3(rot[2] * rad)
  const fix: M3 = [1, 0, 0, 0, 0, 1, 0, -1, 0]
  const r = mul3(mul3(mul3(ry, rz), rx), fix)
  // Row-major 3×3 → column-major 4×4.
  return [
    r[0] * scale,
    r[3] * scale,
    r[6] * scale,
    0,
    r[1] * scale,
    r[4] * scale,
    r[7] * scale,
    0,
    r[2] * scale,
    r[5] * scale,
    r[8] * scale,
    0,
    pos[0] - ZEROPOINT,
    pos[1],
    pos[2] - ZEROPOINT,
    1
  ]
}

/** Row-major 3×3. */
type M3 = [number, number, number, number, number, number, number, number, number]

function mul3(a: M3, b: M3): M3 {
  const out = new Array(9).fill(0) as M3
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!
  return out
}

function rx3(a: number): M3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [1, 0, 0, 0, c, -s, 0, s, c]
}

function ry3(a: number): M3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [c, 0, s, 0, 1, 0, -s, 0, c]
}

function rz3(a: number): M3 {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return [c, -s, 0, s, c, 0, 0, 0, 1]
}

/** The render-space matrix of an MDDF record (its path's .mdx / .mdl is read as .m2). */
export function doodadMatrix(d: Pick<AdtDoodad, 'position' | 'rotation' | 'scale'>): number[] {
  return placementMatrix(d.position, d.rotation, d.scale / 1024)
}

/** An M2's path as the archives have it: MMDX often still names the .mdx of older clients. */
export function doodadModelPath(path: string): string {
  return path.replace(/\.(mdx|mdl)$/i, '.m2')
}

/** An MODF record as the view places it. */
export function wmoPlacementOf(w: AdtWmo): WmoPlacement {
  const a = w.extentsMin
  const b = w.extentsMax
  return {
    uniqueId: w.uniqueId,
    path: w.path,
    matrix: placementMatrix(w.position, w.rotation, 1),
    doodadSet: w.doodadSet,
    min: [Math.min(a[0], b[0]) - ZEROPOINT, Math.min(a[1], b[1]), Math.min(a[2], b[2]) - ZEROPOINT],
    max: [Math.max(a[0], b[0]) - ZEROPOINT, Math.max(a[1], b[1]), Math.max(a[2], b[2]) - ZEROPOINT]
  }
}

/** The file position of a render position, and back (x and z shift by ZEROPOINT). */
export const fileOf = (x: number, y: number, z: number): [number, number, number] => [x + ZEROPOINT, y, z + ZEROPOINT]
export const renderOf = (p: readonly number[]): [number, number, number] => [
  p[0]! - ZEROPOINT,
  p[1]!,
  p[2]! - ZEROPOINT
]

/** Builds a DoodadList one placement at a time. */
export class DoodadPacker {
  private readonly paths: string[] = []
  private readonly index = new Map<string, number>()
  private readonly models: number[] = []
  private readonly ids: number[] = []
  private readonly matrices: number[] = []

  add(path: string, matrix: ArrayLike<number>, id = 0): void {
    const key = path.toLowerCase()
    let i = this.index.get(key)
    if (i === undefined) {
      i = this.paths.length
      this.paths.push(path)
      this.index.set(key, i)
    }
    this.models.push(i)
    this.ids.push(id)
    for (let k = 0; k < 16; k++) this.matrices.push(matrix[k]!)
  }

  done(): DoodadList {
    return {
      paths: this.paths,
      models: new Uint16Array(this.models),
      matrices: new Float32Array(this.matrices),
      ids: new Uint32Array(this.ids)
    }
  }
}

/** What the view draws for a tile's placements: the M2s packed, the WMOs placed. */
export function renderObjects(objects: AdtObjects): { doodads: DoodadList; wmos: WmoPlacement[] } {
  const packer = new DoodadPacker()
  for (const d of objects.doodads) packer.add(doodadModelPath(d.path), doodadMatrix(d), d.uniqueId)
  return { doodads: packer.done(), wmos: objects.wmos.map(wmoPlacementOf) }
}
