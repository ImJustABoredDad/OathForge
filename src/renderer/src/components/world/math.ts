/** Small geometry helpers shared by the world view and the map editor. */

/**
 * True when a bounding sphere is fully outside a view cone: the angle to its centre, less the
 * angle the sphere spans, is wider than the cone. `dx dy dz` points from the camera to the
 * centre, `d` is its length (> r), `l` is the unit view direction.
 */
export function sphereOutsideCone(
  dx: number,
  dy: number,
  dz: number,
  d: number,
  r: number,
  lx: number,
  ly: number,
  lz: number,
  coneAngle: number
): boolean {
  const toCentre = Math.acos(Math.max(-1, Math.min(1, (dx * lx + dy * ly + dz * lz) / d)))
  return toCentre - Math.asin(r / d) > coneAngle
}

/** The uniform scale of a column-major 4×4 matrix (length of its first axis; 1 if empty). */
export function matrixScale(m: ArrayLike<number>): number {
  return Math.hypot(m[0]!, m[1]!, m[2]!) || 1
}
