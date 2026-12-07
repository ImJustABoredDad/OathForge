import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  type Vector3
} from 'three'
import type { NavMeshTile } from '@shared/server-data'
import { TILE_SIZE } from '@shared/world'
import type { ServerGround } from './server-ground'

/**
 * The server's navigation mesh drawn over the terrain (the Navmesh layer): the polygons creatures
 * may walk on (green; steep ground orange, water blue, lava and slime red) with their outlines.
 * The tiles around the camera are asked of the main process one at a time and kept while near.
 */

/** Tiles kept: the camera's and its neighbours. */
const REACH = 1
/** The mesh is drawn this far above the ground so it doesn't flicker into it (yards). */
const LIFT = 0.3

const COLORS: [number, number, number][] = [
  [0.25, 0.85, 0.45],
  [1.0, 0.65, 0.2],
  [0.3, 0.55, 1.0],
  [1.0, 0.3, 0.25]
]

const fill = new MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.38,
  depthWrite: false,
  side: DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2
})
const outline = new LineBasicMaterial({ color: 0xe8fff0, transparent: true, opacity: 0.85, depthWrite: false })

/** Tile number of a render position, as the server files name them. */
function tileOf(x: number, z: number): [number, number] {
  // Server X = −render z, Y = −render x.
  return [Math.trunc(32 + z / TILE_SIZE), Math.trunc(32 + x / TILE_SIZE)]
}

export class NavmeshLayer {
  readonly root = new Group()
  private readonly tiles = new Map<string, Group | 'loading' | 'none'>()
  private lastTile = ''
  private lastMap: number | null = null

  constructor(
    private readonly ground: ServerGround,
    private readonly changed: () => void
  ) {
    this.root.name = 'navmesh'
    this.root.visible = false
  }

  /** Follows the camera; `on` is whether the layer is shown. */
  update(camera: Vector3, on: boolean): void {
    this.root.visible = on
    const map = this.ground.map
    if (map !== this.lastMap) {
      this.clear()
      this.lastMap = map
    }
    if (!on || map === null || !this.ground.has.navigation) return
    const [gx, gy] = tileOf(camera.x, camera.z)
    const here = `${gx}:${gy}`
    if (here === this.lastTile) return
    this.lastTile = here
    for (let dx = -REACH; dx <= REACH; dx++) for (let dy = -REACH; dy <= REACH; dy++) this.load(map, gx + dx, gy + dy)
    for (const [key, tile] of [...this.tiles]) {
      const [x, y] = key.split(':').map(Number) as [number, number]
      if (Math.max(Math.abs(x - gx), Math.abs(y - gy)) <= REACH + 1) continue
      if (tile instanceof Group) this.drop(tile)
      this.tiles.delete(key)
    }
  }

  private load(map: number, gx: number, gy: number): void {
    const key = `${gx}:${gy}`
    if (this.tiles.has(key) || gx < 0 || gx > 63 || gy < 0 || gy > 63) return
    this.tiles.set(key, 'loading')
    void window.api.serverData
      .navmesh(map, gx, gy)
      .then((tile) => {
        // Another map, or far away by now: the answer is dropped.
        if (this.lastMap !== map || this.tiles.get(key) !== 'loading') return
        if (!tile || tile.triangles.length === 0) {
          this.tiles.set(key, 'none')
          return
        }
        const group = build(tile)
        this.tiles.set(key, group)
        this.root.add(group)
        this.changed()
      })
      .catch(() => this.tiles.delete(key))
  }

  private drop(group: Group): void {
    this.root.remove(group)
    group.traverse((o) => {
      if (o instanceof Mesh || o instanceof LineSegments) o.geometry.dispose()
    })
  }

  private clear(): void {
    for (const tile of this.tiles.values()) if (tile instanceof Group) this.drop(tile)
    this.tiles.clear()
    this.lastTile = ''
  }

  dispose(): void {
    this.clear()
  }
}

function build(tile: NavMeshTile): Group {
  const group = new Group()
  // Server coordinates (X, Y, Z) to render (−Y, Z, −X).
  const toRender = (src: Float32Array): Float32Array => {
    const out = new Float32Array(src.length)
    for (let i = 0; i < src.length; i += 3) {
      out[i] = -src[i + 1]!
      out[i + 1] = src[i + 2]! + LIFT
      out[i + 2] = -src[i]!
    }
    return out
  }
  const positions = toRender(tile.triangles)
  const colors = new Float32Array(positions.length)
  for (let t = 0; t < tile.kinds.length; t++) {
    const c = COLORS[tile.kinds[t]!] ?? COLORS[0]!
    for (let v = 0; v < 3; v++) colors.set(c, t * 9 + v * 3)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  const mesh = new Mesh(geometry, fill)
  mesh.frustumCulled = false
  mesh.renderOrder = 3
  group.add(mesh)

  const lines = new BufferGeometry()
  lines.setAttribute('position', new BufferAttribute(toRender(tile.lines), 3))
  const edges = new LineSegments(lines, outline)
  edges.frustumCulled = false
  edges.renderOrder = 4
  group.add(edges)
  return group
}
