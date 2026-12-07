import { placementMatrix } from './placement'
import { ZEROPOINT } from './world'

/**
 * Where creatures and game objects stand in the Map view, from their spawn rows. Server
 * coordinates (X north, Y west, Z up) become render (−Y, Z, −X).
 */

const DEGREES = 180 / Math.PI

/**
 * The matrix of a spawn: position, facing (server orientation, radians) and scale. The
 * placement's yaw is orientation + 90° (a model faces +X), and placementMatrix takes the yaw
 * minus its own 90° offset, so the angle passed in is orientation + 180°.
 */
export function spawnMatrix(x: number, y: number, z: number, orientation: number, scale: number): number[] {
  return placementMatrix([ZEROPOINT - y, z, ZEROPOINT - x], [0, orientation * DEGREES + 180, 0], scale)
}

/**
 * The matrix of a game object turned by its rotation quaternion (gameobject.rotation0–3, server
 * space: X north, Y west, Z up), which can tilt it as well as turn it. The model's space is the
 * server's, so the model matrix is P · R(q) · S, where P takes server axes to render ones:
 * (x, y, z) → (−y, z, −x).
 */
export function rotatedMatrix(
  x: number,
  y: number,
  z: number,
  q: [number, number, number, number],
  scale: number
): number[] {
  const n = Math.hypot(...q) || 1
  const [qx, qy, qz, qw] = q.map((v) => v / n) as [number, number, number, number]
  // Row-major rotation in server space.
  const r = [
    [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
    [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
    [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)]
  ]
  // P · R: render rows are −(server Y row), server Z row, −(server X row).
  const m = [r[1]!.map((v) => -v), r[2]!, r[0]!.map((v) => -v)]
  const out = new Array<number>(16).fill(0)
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) out[col * 4 + row] = m[row]![col]! * scale
  out[12] = -y
  out[13] = z
  out[14] = -x
  out[15] = 1
  return out
}

/** A game object's matrix: by its rotation when it has one, else by its orientation. */
export function objectMatrix(
  x: number,
  y: number,
  z: number,
  orientation: number,
  rotation: [number, number, number, number],
  scale: number
): number[] {
  return rotation.some((v) => v !== 0)
    ? rotatedMatrix(x, y, z, rotation, scale)
    : spawnMatrix(x, y, z, orientation, scale)
}

/** The rotation of a game object turned `orientation` radians about Z only (as `.gobject turn` sets it). */
export function yawRotation(orientation: number): [number, number, number, number] {
  return [0, 0, Math.sin(orientation / 2), Math.cos(orientation / 2)]
}

/** Render position → server (X, Y, Z). */
export function toServer(x: number, y: number, z: number): [number, number, number] {
  return [-z, -x, y]
}
