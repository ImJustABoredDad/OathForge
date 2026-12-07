import { ZEROPOINT } from './world'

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
