import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Mesh,
  MeshBasicMaterial,
  type Material,
  type Object3D,
  TorusGeometry
} from 'three'
import type { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** The parts of TransformControls' private gizmo this restyle touches. */
interface GizmoParts {
  gizmo: Record<string, Object3D>
  picker: Record<string, Object3D>
  helper: Record<string, Object3D>
  materialLib: Record<string, Material & { opacity: number }>
}

const AXIS_COLORS = { x: 0xe5534b, y: 0x57ab5a, z: 0x539bf5, active: 0xf2cc60 }

/**
 * Swaps three.js' stock gizmo for a cleaner one: one thin arrow per axis (no back arrows,
 * no centre box, no side planes), a single flat square for moving along the ground, a full
 * thin ring for turning, and no drag markers. Handles keep their names, so picking and
 * highlighting work as before. Geometry is in world-axis space, as TransformControls bakes it.
 */
export function restyleGizmo(controls: TransformControls): void {
  controls.setColors(AXIS_COLORS.x, AXIS_COLORS.y, AXIS_COLORS.z, AXIS_COLORS.active)
  // The XY / YZ planes are removed below rather than hidden: hiding them by name would also
  // hide the scale gizmo's XYZ handle (TransformControls hides any name containing "XY").
  controls.showE = controls.showXYZE = false

  const parts = (controls as unknown as { _gizmo: GizmoParts })._gizmo
  const lib = parts.materialLib
  lib.xAxisTransparent.opacity = lib.yAxisTransparent.opacity = lib.zAxisTransparent.opacity = 0.35

  // Translate: replace every visible handle.
  const translate = parts.gizmo.translate
  clear(translate, () => true)
  translate.add(
    named('X', arrow(), lib.xAxis, (g) => g.rotateZ(-Math.PI / 2)),
    named('Y', arrow(), lib.yAxis, (g) => g),
    named('Z', arrow(), lib.zAxis, (g) => g.rotateX(Math.PI / 2)),
    named('XZ', square(), lib.yAxisTransparent, (g) => g)
  )
  // Pickers: drop the free (screen-plane) move and the planes we hide; resize the ground one.
  clear(parts.picker.translate, (o) => o.name === 'XYZ' || o.name === 'XY' || o.name === 'YZ' || o.name === 'XZ')
  parts.picker.translate.add(named('XZ', square(0.22), lib.yAxisTransparent, (g) => g))

  // Rotate: a full thin ring about Y instead of the half arc (it turns to face the camera).
  const rotate = parts.gizmo.rotate
  clear(rotate, (o) => o.name === 'Y')
  const ring = new TorusGeometry(0.5, 0.012, 8, 96).rotateX(Math.PI / 2)
  const tip = new CylinderGeometry(0, 0.045, 0.12, 12).rotateX(Math.PI / 2).translate(0.5, 0, 0)
  rotate.add(named('Y', mergeGeometries([ring, tip, tip.clone().rotateY(Math.PI)])!, lib.yAxis, (g) => g))
  // The other two rings (shown only for things that turn about all three axes).
  const plain = (): BufferGeometry => new TorusGeometry(0.5, 0.012, 8, 96)
  rotate.add(
    named('X', plain(), lib.xAxis, (g) => g.rotateY(Math.PI / 2)),
    named('Z', plain(), lib.zAxis, (g) => g)
  )

  // Scale: one cube in the middle that scales evenly (the creature's size), on a short stem.
  const scale = parts.gizmo.scale
  const white = new MeshBasicMaterial({
    color: 0xe6e6e6,
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    transparent: true
  })
  clear(scale, () => true)
  scale.add(
    named('XYZ', new BoxGeometry(0.11, 0.11, 0.11), white, (g) => g.translate(0, 0.62, 0)),
    named('XYZ', new CylinderGeometry(0.008, 0.008, 0.5, 8), white, (g) => g.translate(0, 0.31, 0))
  )
  clear(parts.picker.scale, () => true)
  parts.picker.scale.add(named('XYZ', new BoxGeometry(0.24, 0.24, 0.24), lib.active, (g) => g.translate(0, 0.62, 0)))
  clear(parts.helper.scale, (o) => o.name !== 'AXIS')
  // The axis line through the turn ring looks like a prohibited symbol on hover.
  clear(parts.helper.rotate, () => true)
  clear(parts.helper.translate, (o) => o.name !== 'AXIS')
  for (const line of parts.helper.translate.children)
    ((line as Mesh).material as Material & { opacity: number }).opacity = 0.25
}

/** A shaft from just off the centre to a slim cone tip, along +Y. */
function arrow(): BufferGeometry {
  const shaft = new CylinderGeometry(0.008, 0.008, 0.44, 8).translate(0, 0.08 + 0.22, 0)
  const cone = new CylinderGeometry(0, 0.032, 0.12, 20).translate(0, 0.52 + 0.06, 0)
  return mergeGeometries([shaft, cone])!
}

/** A flat square in the ground plane, off the centre between X and Z. */
function square(size = 0.12): BufferGeometry {
  const g = new CylinderGeometry(size * Math.SQRT1_2, size * Math.SQRT1_2, 0.002, 4, 1)
  return g.rotateY(Math.PI / 4).translate(0.2, 0, 0.2)
}

function named(
  name: string,
  geometry: BufferGeometry,
  material: Material,
  orient: (g: BufferGeometry) => BufferGeometry
): Mesh {
  const mesh = new Mesh(orient(geometry), material)
  mesh.name = name
  return mesh
}

function clear(group: Object3D, drop: (o: Object3D) => boolean): void {
  for (const child of [...group.children]) {
    if (!drop(child)) continue
    group.remove(child)
    ;(child as Mesh).geometry?.dispose()
  }
}
