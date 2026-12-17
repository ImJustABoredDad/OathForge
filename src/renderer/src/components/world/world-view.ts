import {
  CanvasTexture,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  LinearSRGBColorSpace,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type ShaderMaterial
} from 'three'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { restyleGizmo } from './gizmo-style'
import {
  TILE_SIZE,
  ZEROPOINT,
  type MapObject,
  type MapObjects,
  type GameEvent,
  type TerrainTile,
  type WaypointPath,
  type WmoPlacement,
  type WorldMapInfo
} from '@shared/world'
import type { Reaction } from '@shared/model'
import { errorMessage, h } from '../../lib/dom'
import { CameraControls, NoggitCamera } from './camera'
import {
  applyFog,
  applyLighting,
  applySun,
  createWorldUniforms,
  DEFAULT_MINUTES,
  LightField,
  type WorldUniforms
} from './lighting'
import { createModelMaterial, ModelTextures } from './materials'
import { ModelTextureArrays } from './texture-arrays'
import { DoodadLayer, ModelAssets, WmoLayer, type ModelAsset, type ViewCone } from './models'
import { RequestQueue } from './queue'
import { TerrainMesh, TerrainTextures, terrainHeight } from './terrain'
import { createLiquidMeshes, LiquidMaterials, Sky } from './water'
import { LabelLayer, type Label } from './labels'
import { creatureKey, MoverLayer, type MoverProgress } from './movers'
import { ServerGround } from './server-ground'
import { NavmeshLayer } from './navmesh'

/** Creatures are drawn out to this far (yards) at most: beyond it they are too small to make out. */
const CREATURE_REACH = 300
/**
 * How far a creature or game object a yard across is drawn; bigger ones farther (see models.ts,
 * doodadReach). The server shows units within 100 yards on continents (Visibility.Distance.Continents),
 * so a human (radius about 1.2) is drawn to about 106 yards, a dragon much farther.
 */
const CREATURE_NEAR = 70
const OBJECT_NEAR = 150
/** How close (screen pixels) a click must be to an object to select it, at the least. */
const PICK_RADIUS = 12
/** Names are shown over the nearest creatures and objects within this range (yards), this many at most. */
const LABEL_RANGE = 60
const LABEL_LIMIT = 40
/** Waypoint numbers shown along the selected path, at most. */
const POINT_LABEL_LIMIT = 120
/** How often the set of named objects is picked again (ms); their places are updated every frame. */
const LABEL_PICK_MS = 150

/**
 * The Map page's 3D view: streams a map's tiles around the camera (nearest first, up to the
 * view distance), with their models, WMOs, water and sky, and flies a Noggit-style camera over it.
 * Creatures, game objects and waypoint paths from the world database go with the tile they stand on.
 */

/** Noggit's vertical field of view. */
const FOV = 54
/** Tiles further than the view distance plus this are unloaded (so they don't flicker in and out). */
const UNLOAD_MARGIN = 300
/** Noggit puts the camera this high above the ground when it jumps somewhere. */
const ABOVE_GROUND = 50
/** Time per frame spent posing animated models and running emitters (per layer). */
const ANIMATE_BUDGET_MS = 3
/** The sky model is drawn this far from the camera (inside the far plane). */
const SKY_DOME_RADIUS = 1000
/** WoW models are Z-up; the view is Y-up: (x, y, z) → (x, z, −y), as in placements. */
const WOW_TO_VIEW = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1)
/** How close (screen pixels) the cursor must be to a waypoint to pick it. */
const POINT_PICK_RADIUS = 10
/** Waypoint lines and dots are drawn this far above their points (they are drawn over everything anyway). */
const PATH_LIFT = 0.05
/** Half the size of the box a WMO game object is given (its real bounds aren't known until it loads). */
const OBJECT_WMO_RADIUS = 60
/** Game objects that are WMOs get ids above the ADT placements' (uniqueIds are 32-bit, placements are below this). */
const OBJECT_WMO_BASE = 0x40000000

export interface WorldViewStatus {
  /** Render coordinates. */
  position: Vector3
  yaw: number
  pitch: number
  speed: number
  invertMouse: boolean
  tile: [number, number] | null
  area: string
  /** AreaTable id of the terrain under the camera (0: none, or not loaded). */
  areaId: number
  tilesLoaded: number
  tilesWanted: number
  /** Requests still to do (tiles, models, textures). */
  loading: number
  models: number
  drawn: number
  /** Models posed this pass, and particle emitters running. */
  animated: number
  emitters: number
  /** Creatures and game objects placed (with their tiles). */
  creatures: number
  /** Creatures walking or wandering (drawn as they move). */
  moving: number
  objects: number
  /** The map's creatures and objects are still being read from the database. */
  objectsLoading: boolean
  fps: number
  drawCalls: number
  triangles: number
}

/** An editing tool on the view (see the Map editor). */
export interface ViewTool {
  /** A left-button press: true to take the drag (move / up follow, and no selection on release). */
  down(e: PointerEvent): boolean
  move(e: PointerEvent): void
  up(e: PointerEvent): void
  /** A left click the view would use to select: true when the tool used it instead. */
  click(e: PointerEvent): boolean
}

export interface WorldViewOptions {
  viewDistance: number
  showCreatures: boolean
  showObjects: boolean
  showNames: boolean
  /** Every creature's waypoint path, not only the selected one's. */
  showPaths: boolean
  /** The server's navigation mesh drawn over the terrain (needs mmaps). */
  showNavmesh: boolean
  showModels: boolean
  showWmos: boolean
  showWater: boolean
  fog: boolean
  /** Surfaces are lit by the map's sun and ambient light; off: drawn as their textures. */
  lighting: boolean
  /** The baked shadows: the terrain's shadow maps and the buildings' vertex paint. */
  shadows: boolean
  /** The time of day the lights are shown at, in minutes since midnight (0–1440). */
  timeOfDay: number
  /** The phases shown (a phaseMask): only spawns in one of them are drawn. 1 = phase 1; ALL_PHASES = every spawn. */
  phaseMask: number
  /**
   * Game events: spawns of the events running now are drawn, the others not (as in game).
   * Off: as with no event running.
   */
  gameEvents: boolean
}

/** WorldViewOptions.phaseMask that shows every spawn, whatever its phase. */
export const ALL_PHASES = 0xffffffff

/** A bounding sphere in render space. */
interface Sphere {
  x: number
  y: number
  z: number
  r: number
}

interface TileState {
  x: number
  y: number
  state: 'loading' | 'ready' | 'missing' | 'failed'
  cancelled: boolean
  data: TerrainTile | null
  terrain: TerrainMesh | null
  water: Mesh[]
  textures: string[]
  /** Texture array layer per tile texture, once they're in. */
  layers: number[]
  /** Creatures and game objects placed with the tile. */
  objects: MapObject[]
}

interface SkyDome {
  mesh: Mesh
  asset: ModelAsset
  path: string
  scale: number
}

/** Index of the tile holding a render position, or -1 outside the 64 × 64 grid. */
function tileIndexAt(x: number, z: number): number {
  const tx = Math.floor((x + ZEROPOINT) / TILE_SIZE)
  const ty = Math.floor((z + ZEROPOINT) / TILE_SIZE)
  return tx < 0 || ty < 0 || tx > 63 || ty > 63 ? -1 : ty * 64 + tx
}

const objectKey = (o: MapObject): string => `${o.kind === 'creature' ? 'c' : 'g'}${o.guid}`
const wmoIdOf = (o: MapObject): number => OBJECT_WMO_BASE + o.guid

/** Selection ring colours, as the game's target circle: by how the creature treats players. */
const RING_COLORS: Record<Reaction, number> = { hostile: 0xff2a2a, neutral: 0xffee33, friendly: 0x44ff44 }
const OBJECT_RING_COLOR = 0xffe9a0

let ringTexture: CanvasTexture | null = null

/**
 * The target circle's look: a bright rim with a soft glow fading in towards the middle and a
 * little outside it. White; the ring's material colours it.
 */
function targetCircleTexture(): CanvasTexture {
  if (ringTexture) return ringTexture
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const c = size / 2
  const glow = g.createRadialGradient(c, c, 0, c, c, c)
  glow.addColorStop(0, 'rgba(255,255,255,0)')
  glow.addColorStop(0.55, 'rgba(255,255,255,0)')
  glow.addColorStop(0.78, 'rgba(255,255,255,0.22)')
  glow.addColorStop(0.88, 'rgba(255,255,255,0.75)')
  glow.addColorStop(0.915, 'rgba(255,255,255,1)')
  glow.addColorStop(0.94, 'rgba(255,255,255,0.85)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = glow
  g.fillRect(0, 0, size, size)
  ringTexture = new CanvasTexture(canvas)
  ringTexture.anisotropy = 4
  return ringTexture
}

/**
 * A ring on the ground (radius 1, scaled to fit): selection, hover, a waypoint, drawn like the
 * game's target circle. It is depth tested, so the model it marks (and anything else in front)
 * hides the part behind it; the polygon offset keeps it from flickering into the ground it lies on.
 */
function makeRing(color: number, opacity: number): Mesh {
  // Planar UVs (the texture is a circle on a square), so the glow follows the radius.
  const geometry = new RingGeometry(0.5, 1, 64, 2).rotateX(-Math.PI / 2)
  // The flat shape (radius 1); placeRing writes the draped one into the position attribute.
  geometry.userData.flat = Float32Array.from(geometry.attributes.position!.array)
  const ring = new Mesh(
    geometry,
    new MeshBasicMaterial({
      color,
      map: targetCircleTexture(),
      transparent: true,
      opacity,
      depthWrite: false,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4
    })
  )
  ring.visible = false
  ring.renderOrder = 3
  ring.frustumCulled = false
  return ring
}

/** Frees the geometry and materials of everything in a group. */
function disposeTree(group: Group): void {
  group.traverse((child) => {
    if (child instanceof LineSegments || child instanceof Points) {
      child.geometry.dispose()
      ;(child.material as LineBasicMaterial | PointsMaterial).dispose()
    }
  })
}

/** A waypoint path as lines between its points and a dot on each point; orange when walked, blue when not. */
/**
 * The selected creature's waypoint path: lines between its points and a dot on each, drawn over
 * everything (walls and hills don't hide it). Orange when the creature walks it, blue when it's
 * only stored. Paths are shown only for the selected creature.
 */
function pathGroup(path: WaypointPath): Group {
  const group = new Group()
  const color = path.walked ? 0xf2a33a : 0x4f9dff
  const count = path.points.length / 3
  // Lifted above the ground: points are on it.
  const points = new Float32Array(path.points)
  for (let i = 1; i < points.length; i += 3) points[i] = points[i]! + PATH_LIFT
  const segments = new Float32Array(Math.max(0, count - 1) * 6)
  for (let i = 0; i < count - 1; i++) segments.set(points.subarray(i * 3, i * 3 + 6), i * 6)
  const lineGeometry = new BufferGeometry()
  lineGeometry.setAttribute('position', new BufferAttribute(segments, 3))
  const lines = new LineSegments(lineGeometry, new LineBasicMaterial({ color, depthTest: false }))
  const pointGeometry = new BufferGeometry()
  pointGeometry.setAttribute('position', new BufferAttribute(points, 3))
  const dots = new Points(
    pointGeometry,
    new PointsMaterial({ color, size: 9, sizeAttenuation: false, depthTest: false })
  )
  lines.renderOrder = dots.renderOrder = 2
  group.add(lines, dots)
  group.name = `path ${path.id}`
  return group
}

/**
 * Every waypoint path of the map at once (the Waypoints layer): one batch of lines and one of
 * dots, hidden by walls and hills like the world, dimmer than the selected creature's path.
 */
function allPathsGroup(paths: Iterable<WaypointPath>): Group {
  const segments: number[] = []
  const segmentColors: number[] = []
  const dots: number[] = []
  const dotColors: number[] = []
  for (const path of paths) {
    const [r, g, b] = path.walked ? [0.95, 0.64, 0.23] : [0.31, 0.62, 1]
    const count = path.points.length / 3
    for (let i = 0; i < count; i++) {
      dots.push(path.points[i * 3]!, path.points[i * 3 + 1]! + PATH_LIFT, path.points[i * 3 + 2]!)
      dotColors.push(r, g, b)
      if (i === count - 1) continue
      for (const k of [i, i + 1]) {
        segments.push(path.points[k * 3]!, path.points[k * 3 + 1]! + PATH_LIFT, path.points[k * 3 + 2]!)
        segmentColors.push(r, g, b)
      }
    }
  }
  const lineGeometry = new BufferGeometry()
  lineGeometry.setAttribute('position', new BufferAttribute(new Float32Array(segments), 3))
  lineGeometry.setAttribute('color', new BufferAttribute(new Float32Array(segmentColors), 3))
  const pointGeometry = new BufferGeometry()
  pointGeometry.setAttribute('position', new BufferAttribute(new Float32Array(dots), 3))
  pointGeometry.setAttribute('color', new BufferAttribute(new Float32Array(dotColors), 3))
  const group = new Group()
  group.add(
    new LineSegments(lineGeometry, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.6 })),
    new Points(
      pointGeometry,
      new PointsMaterial({ vertexColors: true, size: 5, sizeAttenuation: false, transparent: true, opacity: 0.8 })
    )
  )
  group.name = 'all paths'
  return group
}
export class WorldView {
  readonly el: HTMLElement
  readonly camera = new NoggitCamera()
  /** Called a few times a second with what the status bar shows. */
  onStatus: ((status: WorldViewStatus) => void) | null = null
  /** The camera stopped moving (save its place). */
  onSettled: (() => void) | null = null
  /** Speed or mouse direction changed with a key. */
  onControlsChanged: (() => void) | null = null
  /** A problem to show over the view (null to clear it). */
  onNotice: ((text: string | null) => void) | null = null
  /** An object was selected (click), or the selection was cleared (null). */
  onSelect: ((o: MapObject | null) => void) | null = null
  /** The mouse is over an object (null: over nothing), at these client coordinates. */
  onHover: ((o: MapObject | null, x: number, y: number) => void) | null = null
  /** The map's creatures and objects came in from the database (or the map was closed: empty). */
  onObjects: ((objects: readonly MapObject[]) => void) | null = null
  /** Following the selected creature stopped (the selection changed). */
  onFollowChanged: ((following: boolean) => void) | null = null
  /** The editing tool: gets left-button presses before the view selects anything. */
  tool: ViewTool | null = null
  /** Which objects can be picked (hovered, clicked); all when null. */
  pickFilter: ((o: MapObject) => boolean) | null = null
  /** The gizmo was dragged: where its target is now (render) and its turn about the up axis (radians). */
  onGizmoChange: ((position: Vector3, yaw: number, scale: number) => void) | null = null

  private readonly canvas: HTMLCanvasElement
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly view = new PerspectiveCamera(FOV, 1, 1, 2000)
  /** The view's cone (direction and half-angle to its corners), for culling models out of view. */
  private readonly cone: ViewCone = { look: new Vector3(0, 0, 1), halfAngle: Math.PI }
  private readonly controls: CameraControls
  private readonly uniforms: WorldUniforms = createWorldUniforms()
  private readonly sky = new Sky(this.uniforms.uFogColor)
  private readonly terrainGroup = new Group()
  private readonly waterGroup = new Group()
  private readonly tileQueue = new RequestQueue(3)
  private readonly assetQueue = new RequestQueue(6)
  private readonly terrainTextures: TerrainTextures
  private readonly liquid = new LiquidMaterials(this.uniforms, this.assetQueue)
  private readonly modelTextures = new ModelTextures(this.assetQueue)
  /** Model textures as texture array layers (made with the renderer). */
  private readonly modelArrays: ModelTextureArrays
  private readonly assets: ModelAssets
  private readonly doodads: DoodadLayer
  private readonly creatures: DoodadLayer
  private readonly gameObjects: DoodadLayer
  private readonly movers: MoverLayer
  private readonly selectRing = makeRing(RING_COLORS.neutral, 1)
  private readonly hoverRing = makeRing(0xffffff, 0.45)
  private readonly pointRing = makeRing(0x5ee0ff, 0.95)
  private readonly labels = new LabelLayer()
  /** Axis arrows (or a turning ring) on what the editor is moving; drags move gizmoTarget. */
  private readonly gizmo: TransformControls
  private readonly gizmoTarget = new Object3D()
  private readonly wmos: WmoLayer
  private readonly resize: ResizeObserver
  private readonly skyMatrix = new Matrix4()
  /** Every creature and game object on screen, by its layer key; the selected one and its path. */
  private readonly placed = new Map<string, MapObject>()
  private selected: MapObject | null = null
  private hovered: MapObject | null = null
  private highlight: Group | null = null
  /** The selected creature's waypoint path, and the point picked in the info panel (-1: none). */
  private selectedPath: WaypointPath | null = null
  private pointIndex = -1
  /** Every creature and object of the map (placed or not), for search. */
  private allObjects: MapObject[] = []
  private objectRequest = 0
  private objectsLoading = false
  /** Following the selected creature: the camera moves as it moves. */
  private following = false
  /** Flown to before it was drawn moving: flown to again once it is. */
  private focusPending: MapObject | null = null
  private readonly followFrom = new Vector3()
  /** Objects named on screen, picked every LABEL_PICK_MS. */
  private named: MapObject[] = []
  private lastLabelPick = 0
  private pointer: { x: number; y: number } | null = null
  private pointerDirty = false

  private map: WorldMapInfo | null = null
  /** The server's maps, vmaps and mmaps for the open map (heights, collision, navigation) when they're found. */
  readonly serverGround = new ServerGround(() => this.invalidate())
  private readonly navmesh = new NavmeshLayer(this.serverGround, () => this.invalidate())
  private tiles = new Map<number, TileState>()
  private builds: TileState[] = []
  private skyDome: SkyDome | null = null
  /** The sky model the lights ask for, and a count that changes with each change (to drop late loads). */
  private skyPath: string | null = null
  private skyToken = 0
  /** The map's objects by the tile they stand on, the ones on no tile, and the waypoint paths by id. */
  private objectBuckets = new Map<number, MapObject[]>()
  private looseObjects: MapObject[] = []
  private pathsById = new Map<number, WaypointPath>()
  /** The Waypoints layer (every path), when it's on. */
  private allPaths: Group | null = null
  private options: WorldViewOptions = {
    viewDistance: 2000,
    showCreatures: true,
    showObjects: true,
    showNames: true,
    showPaths: false,
    showNavmesh: false,
    showModels: true,
    showWmos: true,
    showWater: true,
    fog: true,
    lighting: true,
    shadows: true,
    timeOfDay: DEFAULT_MINUTES,
    phaseMask: 1,
    gameEvents: true
  }
  /** The map's game events (read with its spawns), and the entries of the ones running. */
  private events: GameEvent[] = []
  private runningEvents = new Set<number>()
  private needsRender = true
  private lastFrame = 0
  private lastStream = 0
  private readonly lastStreamAt = new Vector3(Infinity, 0, 0)
  private lastStatus = 0
  private lastWater = 0
  private readonly lastLightAt = new Vector3(Infinity, 0, 0)
  /** The open map's lights at the time of day shown. */
  private lightField: LightField | null = null
  private frames = 0
  private fps = 0
  private fpsSince = 0
  private settleTimer = 0
  private snapToGround = false
  private snapAbove = ABOVE_GROUND
  private disposed = false

  constructor() {
    this.canvas = h('canvas', { class: 'world-canvas', tabindex: '0' })
    this.el = h('div', { class: 'world-view' }, this.canvas, this.labels.el)
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(window.devicePixelRatio)
    // Colours are used as the client uses them: no sRGB conversion anywhere.
    this.renderer.outputColorSpace = LinearSRGBColorSpace
    this.renderer.setClearColor(this.uniforms.uFogColor.value)
    this.terrainTextures = new TerrainTextures(this.renderer, this.assetQueue)
    this.modelArrays = new ModelTextureArrays(this.renderer, this.assetQueue)
    this.assets = new ModelAssets(this.assetQueue, this.modelTextures, this.modelArrays, this.uniforms)
    this.doodads = new DoodadLayer(this.assets, this.view, () => this.invalidate())
    this.creatures = new DoodadLayer(this.assets, this.view, () => this.invalidate(), CREATURE_NEAR)
    this.gameObjects = new DoodadLayer(this.assets, this.view, () => this.invalidate(), OBJECT_NEAR)
    this.creatures.root.name = 'creatures'
    this.gameObjects.root.name = 'game objects'
    const serverGround = this.serverGround
    this.movers = new MoverLayer(
      this.assets,
      this.creatures,
      {
        height: (x, z, y) => this.groundNear(x, z, y),
        get navigable() {
          return serverGround.has.navigation
        },
        route: async (from, to) => (await serverGround.path(from, to, 'walk'))?.points ?? null,
        prefetch: (x, z, radius) => serverGround.prefetch(x, z, radius)
      },
      () => this.invalidate()
    )
    this.wmos = new WmoLayer(
      this.assets,
      this.doodads,
      this.camera.position,
      () => this.invalidate(),
      (liquid, matrix) => {
        const meshes = createLiquidMeshes(liquid, matrix, (type) => this.liquid.forType(type))
        for (const m of meshes) this.waterGroup.add(m)
        return () => {
          for (const m of meshes) {
            this.waterGroup.remove(m)
            m.geometry.dispose()
          }
        }
      }
    )
    this.terrainGroup.name = 'terrain'
    this.waterGroup.name = 'water'
    this.scene.add(
      this.navmesh.root,
      this.sky.mesh,
      this.terrainGroup,
      this.waterGroup,
      this.wmos.root,
      this.doodads.root,
      this.creatures.root,
      this.gameObjects.root,
      this.movers.root,
      this.selectRing,
      this.hoverRing,
      this.pointRing
    )
    // The scene and the layers never move: without this three works out the world matrix of
    // every mesh in them again each frame. Their meshes say when they moved (matrixWorldNeedsUpdate).
    for (const o of [
      this.scene,
      this.terrainGroup,
      this.waterGroup,
      this.wmos.root,
      this.doodads.root,
      this.creatures.root,
      this.gameObjects.root,
      this.movers.root
    ]) {
      o.matrixAutoUpdate = false
      o.updateMatrix()
    }

    this.gizmo = new TransformControls(this.view, this.canvas)
    this.gizmo.setSize(0.9)
    restyleGizmo(this.gizmo)
    this.gizmoTarget.name = 'gizmo target'
    this.scene.add(this.gizmoTarget, this.gizmo.getHelper())
    this.gizmo.addEventListener('change', () => this.invalidate())
    this.gizmo.addEventListener('objectChange', () => {
      // A turn about Y only: its angle from the quaternion (Euler angles flip past 90°).
      const q = this.gizmoTarget.quaternion
      this.onGizmoChange?.(this.gizmoTarget.position, 2 * Math.atan2(q.y, q.w), this.gizmoTarget.scale.x)
    })

    this.controls = new CameraControls(this.camera, this.canvas, {
      moved: () => this.cameraMoved(),
      changed: () => {
        this.onControlsChanged?.()
        this.emitStatus(true)
      },
      pick: (x, y) => this.pick(x, y)
    })
    // A click (no drag) selects what's under the cursor; left drags do nothing (right drags look around)
    // unless the tool takes them. A double click also flies to it.
    let down: { x: number; y: number; button: number; tool: boolean } | null = null
    this.canvas.addEventListener('pointerdown', (e) => {
      const tool = e.button === 0 && !!this.tool?.down(e)
      down = { x: e.clientX, y: e.clientY, button: e.button, tool }
      if (tool) {
        e.preventDefault()
        this.canvas.setPointerCapture(e.pointerId)
        this.canvas.style.cursor = 'grabbing'
      }
    })
    this.canvas.addEventListener('pointerup', (e) => {
      const start = down
      down = null
      if (start?.tool) {
        if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId)
        this.tool?.up(e)
        this.pointer = { x: e.clientX, y: e.clientY }
        this.pointerDirty = true
        return
      }
      if (!start || start.button !== 0 || e.button !== 0) return
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return
      if (this.tool?.click(e)) return
      this.selectObject(this.pickObject(e.clientX, e.clientY))
    })
    this.canvas.addEventListener('dblclick', (e) => {
      const o = this.pickObject(e.clientX, e.clientY)
      if (o) this.focusObject(o)
    })
    // Hovering shows what a click would pick (checked once per frame at most).
    this.canvas.addEventListener('pointermove', (e) => {
      if (down?.tool) {
        this.tool?.move(e)
        return
      }
      this.pointer = e.buttons ? null : { x: e.clientX, y: e.clientY }
      this.pointerDirty = true
    })
    this.canvas.addEventListener('pointerleave', () => {
      this.pointer = null
      this.pointerDirty = true
    })
    this.resize = new ResizeObserver(() => this.fitSize())
    this.resize.observe(this.el)
    this.warmUp()
    this.renderer.setAnimationLoop((now) => this.frame(now))
  }

  /**
   * Compiles the model shader's variants (instanced or not, one- or two-sided, with paint or
   * not) and the liquid shader in the background now: compiling one the first time a model
   * needs it stalls a frame.
   */
  private warmUp(): void {
    const scene = new Scene()
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(9), 3))
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(6), 2))
    geometry.setAttribute('wmoPaint', new BufferAttribute(new Uint8Array(12), 4, true))
    const materials: ShaderMaterial[] = []
    for (const flags of [0, 0x4]) {
      for (const blend of [0, 2]) {
        const batch = { submesh: 0, texture: -1, blend, flags, opacity: 1, priority: 0, envMap: false }
        for (const vertexColor of [false, true]) {
          const material = createModelMaterial(batch, null, this.uniforms, { vertexColor })
          materials.push(material)
          scene.add(new Mesh(geometry, material), new InstancedMesh(geometry, material, 1))
        }
      }
    }
    scene.add(new Mesh(geometry, this.liquid.forType(0)))
    void this.renderer
      .compileAsync(scene, this.view)
      .catch(() => {})
      .finally(() => {
        geometry.dispose()
        for (const m of materials) m.dispose()
      })
  }

  setOptions(options: Partial<WorldViewOptions>): void {
    const spawnsChanged =
      (options.phaseMask !== undefined && options.phaseMask !== this.options.phaseMask) ||
      (options.gameEvents !== undefined && options.gameEvents !== this.options.gameEvents) ||
      (options.showObjects !== undefined && options.showObjects !== this.options.showObjects)
    const lightChanged =
      (options.timeOfDay !== undefined && options.timeOfDay !== this.options.timeOfDay) ||
      (options.lighting !== undefined && options.lighting !== this.options.lighting) ||
      (options.shadows !== undefined && options.shadows !== this.options.shadows)
    this.options = { ...this.options, ...options }
    if (lightChanged) this.setTimeOfDay()
    if (spawnsChanged) this.refreshSpawned()
    this.creatures.root.visible = this.options.showCreatures
    // Walking creatures are drawn by the mover layer, not the creature one.
    this.movers.root.visible = this.options.showCreatures
    this.gameObjects.root.visible = this.options.showObjects
    this.doodads.root.visible = this.options.showModels
    this.wmos.root.visible = this.options.showWmos
    this.waterGroup.visible = this.options.showWater
    if (this.options.showPaths !== !!this.allPaths) this.rebuildPaths()
    this.lastLabelPick = 0
    this.pointerDirty = true
    this.view.far = this.options.viewDistance + UNLOAD_MARGIN
    this.view.updateProjectionMatrix()
    applyFog(this.uniforms, this.options.viewDistance, this.options.fog)
    this.lastStreamAt.set(Infinity, 0, 0)
    this.invalidate()
  }

  /** Opens a map; `start` is a saved camera [x, y, z, yaw, pitch], or null to start in the middle of it. */
  openMap(info: WorldMapInfo, start: number[] | null): void {
    this.closeMap()
    this.map = info
    this.lightField = new LightField(info, this.options.timeOfDay)
    void this.serverGround.open(info.id)
    this.liquid.setTypes(info.liquidKinds, info.liquidTextures)
    if (info.wmo) this.wmos.add(info.wmo)
    this.loadObjects(info)

    // A spot outside the server's map (|X| or |Y| beyond 17066) can't be a real place: older versions
    // put WMO-only maps there (see readModf), so such a saved camera starts over inside the WMO.
    const onMap = (v: number): boolean => Math.abs(v) <= ZEROPOINT
    if (start && start.length === 5 && start.every(Number.isFinite) && onMap(start[0]!) && onMap(start[2]!)) {
      this.camera.position.set(start[0]!, start[1]!, start[2]!)
      this.camera.setYaw(start[3]!)
      this.camera.setPitch(start[4]!)
      this.snapToGround = false
    } else {
      this.placeAtStart(info)
    }
    this.lastLightAt.set(Infinity, 0, 0)
    this.updateLighting()
    this.lastStreamAt.set(Infinity, 0, 0)
    this.invalidate()
    this.emitStatus(true)
  }

  /** Camera as saved in settings: [x, y, z, yaw, pitch]. */
  cameraState(): number[] {
    const p = this.camera.position
    const round = (v: number): number => Math.round(v * 100) / 100
    return [round(p.x), round(p.y), round(p.z), round(this.camera.yaw), round(this.camera.pitch)]
  }

  /**
   * Moves the camera to a server position (X north, Y west, Z up): at height z, or `above` yards
   * over the ground (50 unless given) once its tile is in.
   */
  goTo(x: number, y: number, z?: number, above = ABOVE_GROUND): void {
    this.camera.position.set(-y, z ?? 0, -x)
    this.snapAbove = above
    this.snapToGround = z === undefined
    if (this.snapToGround) this.trySnap()
    this.cameraMoved()
  }

  dispose(): void {
    this.disposed = true
    this.gizmo.detach()
    this.navmesh.dispose()
    this.gizmo.dispose()
    window.clearTimeout(this.settleTimer)
    this.renderer.setAnimationLoop(null)
    this.resize.disconnect()
    this.controls.dispose()
    this.closeMap()
    this.assets.dispose()
    this.modelTextures.dispose()
    this.modelArrays.dispose()
    this.terrainTextures.dispose()
    this.liquid.dispose()
    this.sky.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  // ── Map ──────────────────────────────────────────────────────────

  private closeMap(): void {
    this.tileQueue.clear()
    for (const tile of this.tiles.values()) this.unloadTile(tile)
    this.tiles.clear()
    this.builds = []
    this.wmos.clear()
    this.doodads.clear()
    this.selectObject(null)
    this.setHovered(null, 0, 0)
    this.movers.clear()
    this.placed.clear()
    this.creatures.clear()
    this.gameObjects.clear()
    this.objectBuckets.clear()
    this.looseObjects = []
    this.pathsById.clear()
    this.rebuildPaths()
    this.allObjects = []
    this.named = []
    this.labels.clear()
    this.objectsLoading = false
    this.onObjects?.([])
    this.setSkyPath(null)
    this.onNotice?.(null)
    this.serverGround.close()
    this.lightField = null
    this.map = null
  }

  /** Shows the sky model at `path` (null: none) in place of the one shown; the lights pick it. */
  private setSkyPath(path: string | null): void {
    if (path === this.skyPath) return
    if (this.skyDome) {
      this.scene.remove(this.skyDome.mesh)
      this.assets.releaseM2(this.skyDome.path, 'sky')
      this.skyDome = null
    }
    this.skyPath = path
    const token = ++this.skyToken
    if (!path) return
    void this.assets
      .m2(path, () => 0, 'sky')
      .then((asset) => {
        // Gone, or replaced while it loaded: give the reference back.
        if (!asset || token !== this.skyToken) {
          this.assets.releaseM2(path, 'sky')
          return
        }
        const mesh = new Mesh(asset.geometry, asset.materials)
        mesh.matrixAutoUpdate = false
        mesh.frustumCulled = false
        mesh.renderOrder = -2
        this.scene.add(mesh)
        this.skyDome = { mesh, asset, path, scale: SKY_DOME_RADIUS / Math.max(1, asset.radius) }
        this.invalidate()
      })
  }

  /** Noggit-like start: over the middle of the map's tiles, 50 yards above the ground once it's in. */
  private placeAtStart(info: WorldMapInfo): void {
    this.camera.setYaw(0)
    this.camera.setPitch(20)
    if (info.wmo && !info.tileCount) {
      const min = new Vector3(...info.wmo.min)
      const max = new Vector3(...info.wmo.max)
      const center = min.clone().add(max).multiplyScalar(0.5)
      this.camera.position.set(center.x, center.y + (max.y - min.y) * 0.25, center.z)
      this.snapToGround = false
      return
    }
    let sx = 0
    let sy = 0
    let n = 0
    for (let i = 0; i < 4096; i++) {
      if (!info.tiles[i]) continue
      sx += i % 64
      sy += Math.floor(i / 64)
      n++
    }
    let best = -1
    let bestDistance = Infinity
    const cx = n ? sx / n : 32
    const cy = n ? sy / n : 32
    for (let i = 0; i < 4096; i++) {
      if (!info.tiles[i]) continue
      const d = ((i % 64) - cx) ** 2 + (Math.floor(i / 64) - cy) ** 2
      if (d < bestDistance) {
        bestDistance = d
        best = i
      }
    }
    const tx = best >= 0 ? best % 64 : 32
    const ty = best >= 0 ? Math.floor(best / 64) : 32
    this.camera.position.set((tx + 0.5) * TILE_SIZE - ZEROPOINT, 200, (ty + 0.5) * TILE_SIZE - ZEROPOINT)
    this.snapToGround = true
  }

  // ── Creatures and objects ────────────────────────────────────────

  /** Whether an object's layer is shown (hidden ones can't be picked or named). */
  private shown(o: MapObject): boolean {
    if (o.kind === 'creature') return this.options.showCreatures
    return o.wmo ? this.options.showObjects && this.options.showWmos : this.options.showObjects
  }

  /** Where an object's feet are now (render): its live place if it moves, else its spawn. */
  private feetOf(o: MapObject, out: Vector3): Vector3 {
    const live = this.movers.position(objectKey(o))
    return live ? out.copy(live) : out.set(o.matrix[12]!, o.matrix[13]!, o.matrix[14]!)
  }

  /** An object's bounding sphere where it is now (a small one around its feet until its model is in). */
  private boundsOf(o: MapObject): Sphere {
    const key = objectKey(o)
    const live = this.movers.bounds(key)
    if (live) return live
    const layer = o.kind === 'creature' ? this.creatures : this.gameObjects
    const placed = o.wmo ? null : layer.bounds(key)
    if (placed && placed.r > 0) return placed
    return { x: o.matrix[12]!, y: o.matrix[13]! + 1, z: o.matrix[14]!, r: 1.2 }
  }

  /**
   * The creature or game object under the cursor: of the ones whose outline (bounding sphere,
   * on screen) holds the cursor, the one it's most inside, nearer ones first when that's close.
   */
  pickObject(clientX: number, clientY: number): MapObject | null {
    const rect = this.canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    this.camera.apply(this.view)
    const p = new Vector3()
    const focal = rect.height / 2 / Math.tan((FOV * Math.PI) / 360)
    const reach = Math.min(this.options.viewDistance, CREATURE_REACH * 2)
    let best: MapObject | null = null
    let bestScore = Infinity
    const cam = this.camera.position
    const far = (reach + 60) ** 2
    for (const o of this.placed.values()) {
      // Cheap test first: far from the camera (moving creatures stay near their spawn).
      const dx = o.matrix[12]! - cam.x
      const dz = o.matrix[14]! - cam.z
      if (dx * dx + dz * dz > far) continue
      if (!this.shown(o) || (this.pickFilter && !this.pickFilter(o))) continue
      const b = this.boundsOf(o)
      const d = p.set(b.x, b.y, b.z).distanceTo(this.camera.position)
      if (d > reach || d < 0.5) continue
      // Only what's drawn (see the layers' reach).
      const near = o.kind === 'creature' ? CREATURE_NEAR : OBJECT_NEAR
      if (!o.wmo && d - b.r > near + b.r * 30) continue
      p.project(this.view)
      if (p.z < -1 || p.z > 1) continue
      const x = rect.left + ((p.x + 1) / 2) * rect.width
      const y = rect.top + ((1 - p.y) / 2) * rect.height
      // The sphere's radius on screen; models fill a bit less than their sphere.
      const radius = Math.max(PICK_RADIUS, ((b.r * 0.75) / d) * focal)
      const off = Math.hypot(x - clientX, y - clientY)
      if (off > radius) continue
      const score = off / radius + d / 400
      if (score < bestScore) {
        bestScore = score
        best = o
      }
    }
    return best
  }

  /** Selects an object (null: none). A ring marks it, and its waypoint path is drawn bright and numbered. */
  selectObject(o: MapObject | null): void {
    if (o !== this.selected && this.following) this.setFollow(false)
    this.selected = o
    this.pointIndex = -1
    this.selectedPath = null
    if (this.highlight) {
      this.scene.remove(this.highlight)
      disposeTree(this.highlight)
      this.highlight = null
    }
    if (o?.kind === 'creature' && o.path) {
      const path = this.pathsById.get(o.path)
      if (path) {
        this.selectedPath = path
        this.highlight = pathGroup(path)
        this.highlight.renderOrder = 2
        this.scene.add(this.highlight)
      }
    }
    // The selected creature keeps moving however far the camera goes.
    this.movers.pin(o?.kind === 'creature' && this.movers.moves(o) ? objectKey(o) : null)
    this.lastLabelPick = 0
    this.updateRings()
    this.invalidate()
    this.onSelect?.(o)
  }

  get selection(): MapObject | null {
    return this.selected
  }

  /** Every creature and game object of the map, placed on screen or not. */
  get objects(): readonly MapObject[] {
    return this.allObjects
  }

  /** What the selected creature is doing, if it moves and is drawn moving. */
  progress(): MoverProgress | null {
    return this.selected ? this.movers.progress(objectKey(this.selected)) : null
  }

  /** Selects an object and flies to it: the camera stops a little way off, looking at it. */
  focusObject(o: MapObject): void {
    if (o !== this.selected) this.selectObject(o)
    // A creature that moves isn't where it was spawned: fly again once it's drawn where it is.
    this.focusPending = o.kind === 'creature' && this.movers.moves(o) && !this.movers.position(objectKey(o)) ? o : null
    const feet = this.feetOf(o, new Vector3())
    const b = this.boundsOf(o)
    const size = Math.max(2, b.r)
    // From in front of it (where a player would stand to talk to it): it faces open space, mostly.
    const m = o.matrix
    const front = new Vector3(m[0]!, 0, m[2]!)
    this.lookAtFrom(new Vector3(feet.x, feet.y + size * 0.6, feet.z), Math.max(10, size * 5), front)
  }

  /** Flies to a server position (a waypoint), looking at it from a few yards off. */
  focusPoint(x: number, y: number, z: number): void {
    this.lookAtFrom(new Vector3(-y, z + 1, -x), 25)
  }

  /**
   * Puts the camera `distance` yards from `target`, on `side` (or the side it's on now), a little above it,
   * looking at it. Low, so it stays under the ceiling indoors (nothing is collided with).
   */
  private lookAtFrom(target: Vector3, distance: number, side?: Vector3): void {
    const from = side?.lengthSq() ? side.clone() : this.camera.position.clone().sub(target)
    from.y = 0
    if (from.lengthSq() < 0.01) from.set(0, 0, -1)
    from.normalize().multiplyScalar(distance * 0.95)
    from.y = distance * 0.28
    this.camera.position.copy(target).add(from)
    const dir = target.clone().sub(this.camera.position).normalize()
    this.camera.setYaw((Math.atan2(dir.x, dir.z) * 180) / Math.PI)
    this.camera.setPitch((-Math.asin(dir.y) * 180) / Math.PI)
    this.snapToGround = false
    if (this.selected) this.feetOf(this.selected, this.followFrom)
    this.cameraMoved()
    this.emitStatus(true)
  }

  /** Follows the selected creature: the camera moves along with it (it can still be turned and flown). */
  setFollow(on: boolean): void {
    const can = on && !!this.selected
    if (can === this.following) return
    // It's brought back into view first, then kept there.
    if (can) this.focusObject(this.selected!)
    this.following = can
    if (can) this.feetOf(this.selected!, this.followFrom)
    this.onFollowChanged?.(can)
  }

  get isFollowing(): boolean {
    return this.following
  }

  /** Marks one point of the selected creature's path (its index in the path; -1: none). */
  highlightPoint(index: number): void {
    this.pointIndex = index
    this.updateRings()
    this.lastLabelPick = 0
    this.invalidate()
  }

  // ── Editing ──────────────────────────────────────────────────────

  /**
   * Puts the gizmo on a render position (null: hides it): arrows along the three axes to move
   * it, or a ring about the up axis to turn it (`yaw`, radians, as orientation counts).
   */
  setGizmo(
    at: { x: number; y: number; z: number } | null,
    yaw = 0,
    mode: 'translate' | 'rotate' | 'scale' = 'translate'
  ): void {
    if (!at) {
      if (this.gizmo.object) {
        this.gizmo.detach()
        this.invalidate()
      }
      return
    }
    if (this.gizmo.dragging) return
    this.gizmoTarget.position.set(at.x, at.y, at.z)
    this.gizmoTarget.rotation.set(0, yaw, 0)
    this.gizmoTarget.scale.setScalar(1)
    this.gizmoTarget.updateMatrixWorld()
    this.gizmo.setMode(mode)
    this.gizmo.showX = this.gizmo.showZ = mode !== 'rotate'
    if (this.gizmo.object !== this.gizmoTarget) this.gizmo.attach(this.gizmoTarget)
    this.invalidate()
  }

  /** The cursor is over one of the gizmo's handles (a press there drags the gizmo). */
  get gizmoHot(): boolean {
    return !!this.gizmo.object && this.gizmo.axis !== null
  }

  /** Holds a creature at its spawn point while the editor drags or turns it (null: lets it walk again). */
  freezeCreature(o: MapObject | null): void {
    if (o && this.following) this.setFollow(false)
    this.movers.freeze(o?.kind === 'creature' ? objectKey(o) : null)
    this.lastLabelPick = 0
    this.invalidate()
  }

  /** Adds a creature or game object (a new spawn); it's drawn once its tile is on screen. */
  addObject(o: MapObject): void {
    this.allObjects.push(o)
    this.bucket(o)
    this.refreshMovers()
    this.onObjects?.(this.allObjects)
    this.invalidate()
  }

  /** Whether an object is on the map (not deleted). */
  hasObject(o: MapObject): boolean {
    return this.allObjects.includes(o)
  }

  /** Takes a creature or game object off the map (deleted). */
  removeObject(o: MapObject): void {
    if (o === this.selected) this.selectObject(null)
    if (o === this.hovered) this.setHovered(null, 0, 0)
    this.unbucket(o)
    const i = this.allObjects.indexOf(o)
    if (i >= 0) this.allObjects.splice(i, 1)
    this.refreshMovers()
    this.onObjects?.(this.allObjects)
    this.invalidate()
  }

  /**
   * Puts an object at a new place (render-space matrix: position, facing, scale). A drawn
   * creature or object is moved where it is (its model stays loaded), and filed with its new tile.
   */
  moveObject(o: MapObject, matrix: number[]): void {
    const key = objectKey(o)
    const layer = o.kind === 'creature' ? this.creatures : this.gameObjects
    const index = tileIndexAt(matrix[12]!, matrix[14]!)
    const tile = index >= 0 && this.map?.tiles[index] ? this.tiles.get(index) : undefined
    // In place when it stays drawn: its new tile is on screen (or it's on no tile at all).
    const stays = !!this.map && (!this.map.tiles[index] || index < 0 || !!tile?.terrain)
    if (!o.wmo && this.placed.get(key) === o && stays && layer.has(key)) {
      this.unfile(o)
      o.matrix = matrix
      layer.move(key, matrix)
      this.file(o)
    } else {
      this.unbucket(o)
      o.matrix = matrix
      this.bucket(o)
    }
    this.refreshMovers()
    this.updateRings()
    this.lastLabelPick = 0
    this.invalidate()
  }

  /** Sets (or, with null, removes) a waypoint path; the selected creature's is drawn again. */
  setPath(id: number, path: WaypointPath | null): void {
    if (path) this.pathsById.set(id, path)
    else this.pathsById.delete(id)
    this.rebuildPaths()
    this.refreshMovers()
    this.refreshHighlight()
  }

  /** Draws the Waypoints layer again (paths or the option changed). */
  private rebuildPaths(): void {
    if (this.allPaths) {
      this.scene.remove(this.allPaths)
      disposeTree(this.allPaths)
      this.allPaths = null
    }
    if (!this.options.showPaths || !this.pathsById.size) return
    this.allPaths = allPathsGroup(this.pathsById.values())
    this.allPaths.renderOrder = 1
    this.scene.add(this.allPaths)
    this.invalidate()
  }
  /** Draws the selected creature's path again (its points or its path id changed). */
  refreshHighlight(): void {
    if (this.highlight) {
      this.scene.remove(this.highlight)
      disposeTree(this.highlight)
      this.highlight = null
    }
    const o = this.selected
    const path = o?.kind === 'creature' && o.path ? this.pathsById.get(o.path) : undefined
    this.selectedPath = path ?? null
    if (path) {
      this.highlight = pathGroup(path)
      this.highlight.renderOrder = 2
      this.scene.add(this.highlight)
    }
    if (this.pointIndex * 3 >= (path?.points.length ?? 0)) this.pointIndex = -1
    this.updateRings()
    this.lastLabelPick = 0
    this.invalidate()
  }

  /** Every spawn of a template on the map (the scale tool changes them all). */
  objectsOf(kind: MapObject['kind'], entry: number): MapObject[] {
    return this.allObjects.filter((o) => o.kind === kind && o.entry === entry)
  }
  /** A waypoint path by id (render coordinates). */
  pathOf(id: number): WaypointPath | undefined {
    return this.pathsById.get(id)
  }

  /** The point of the selected creature's path under the cursor (its index), or -1. */
  pickPoint(clientX: number, clientY: number): number {
    const path = this.selectedPath
    if (!path) return -1
    const rect = this.canvas.getBoundingClientRect()
    this.camera.apply(this.view)
    const p = new Vector3()
    let best = -1
    let bestOff = POINT_PICK_RADIUS
    for (let i = 0; i < path.points.length / 3; i++) {
      p.set(path.points[i * 3]!, path.points[i * 3 + 1]! + PATH_LIFT, path.points[i * 3 + 2]!).project(this.view)
      if (p.z < -1 || p.z > 1) continue
      const off = Math.hypot(
        rect.left + ((p.x + 1) / 2) * rect.width - clientX,
        rect.top + ((1 - p.y) / 2) * rect.height - clientY
      )
      if (off < bestOff) {
        bestOff = off
        best = i
      }
    }
    return best
  }

  /** The waypoint marked in the view (its index in the selected path), or -1. */
  get markedPoint(): number {
    return this.pointIndex
  }

  /** A creature or game object by kind and guid. */
  findObject(kind: MapObject['kind'], guid: number): MapObject | null {
    return this.allObjects.find((o) => o.kind === kind && o.guid === guid) ?? null
  }

  /** Reads the map's creatures, objects and paths again (after a save or a discard). */
  reloadObjects(propagate = false): Promise<void> {
    const map = this.map
    if (!map) return Promise.resolve()
    this.selectObject(null)
    this.setHovered(null, 0, 0)
    for (const o of [...this.placed.values()]) this.unplaceObject(o)
    for (const tile of this.tiles.values()) tile.objects = []
    this.movers.clear()
    this.objectBuckets.clear()
    this.looseObjects = []
    this.pathsById.clear()
    this.rebuildPaths()
    this.allObjects = []
    this.named = []
    this.invalidate()
    this.onObjects?.([])
    return this.loadObjects(map, propagate)
  }

  /** Files an object with the tile it stands on, and draws it if that tile is on screen. */
  private bucket(o: MapObject): void {
    const map = this.map
    if (!map) return
    const index = tileIndexAt(o.matrix[12]!, o.matrix[14]!)
    if (index >= 0 && map.tiles[index]) {
      let list = this.objectBuckets.get(index)
      if (!list) this.objectBuckets.set(index, (list = []))
      list.push(o)
      const tile = this.tiles.get(index)
      if (tile?.terrain) {
        // The tile's list is the bucket (it may not have had one when the tile came in).
        if (tile.objects !== list) tile.objects = list
        this.placeObject(o)
      }
    } else {
      this.looseObjects.push(o)
      this.placeObject(o)
    }
  }

  /** Files an object (already drawn) with the tile it now stands on, or with the loose ones. */
  private file(o: MapObject): void {
    const map = this.map
    if (!map) return
    const index = tileIndexAt(o.matrix[12]!, o.matrix[14]!)
    if (index >= 0 && map.tiles[index]) {
      let list = this.objectBuckets.get(index)
      if (!list) this.objectBuckets.set(index, (list = []))
      list.push(o)
      const tile = this.tiles.get(index)
      if (tile?.terrain && tile.objects !== list) tile.objects = list
    } else {
      this.looseObjects.push(o)
    }
  }

  private unbucket(o: MapObject): void {
    if (this.placed.get(objectKey(o)) === o) this.unplaceObject(o)
    this.unfile(o)
  }

  /** Takes an object out of its tile's list (it stays drawn). */
  private unfile(o: MapObject): void {
    const index = tileIndexAt(o.matrix[12]!, o.matrix[14]!)
    const list = (index >= 0 && this.objectBuckets.get(index)) || this.looseObjects
    const i = list.indexOf(o)
    if (i >= 0) list.splice(i, 1)
    else {
      const j = this.looseObjects.indexOf(o)
      if (j >= 0) this.looseObjects.splice(j, 1)
    }
  }

  /** The phases shown (WorldViewOptions.phaseMask). */
  get phaseMask(): number {
    return this.options.phaseMask
  }

  /** Every game event of the map read last, and whether it runs now. */
  get gameEvents(): readonly GameEvent[] {
    return this.events
  }

  /**
   * Whether a spawn is there: in one of the phases shown, and, as the world server has it,
   * out of every event that isn't running and every running one that takes it away (−entry).
   * With game events off, the world is as with none running.
   */
  spawned(o: MapObject): boolean {
    if ((o.phaseMask & this.options.phaseMask) === 0) return false
    if (!o.events) return true
    let inEvent = false
    let ofRunning = false
    for (const e of o.events) {
      const on = this.options.gameEvents && this.runningEvents.has(Math.abs(e))
      if (e > 0) {
        inEvent = true
        if (on) ofRunning = true
      } else if (on) return false
    }
    return !inEvent || ofRunning
  }

  /**
   * Whether a spawn gets a model now. Game objects that are WMOs (ships, elevators, towers) are
   * drawn with the map's WMOs, whose layer the Objects button doesn't hide, so they're left out
   * here while it's off.
   */
  private drawable(o: MapObject): boolean {
    return this.spawned(o) && !(o.wmo && !this.options.showObjects)
  }

  /**
   * Draws the spawns that are there, and takes the others away (the phase, the game events
   * option, or a spawn's phase mask changed). Hidden ones can't be picked, named or selected.
   */
  refreshSpawned(): void {
    for (const o of [...this.placed.values()]) if (!this.drawable(o)) this.unplaceObject(o)
    const drawn = [...this.looseObjects]
    for (const tile of this.tiles.values()) if (tile.terrain) drawn.push(...tile.objects)
    for (const o of drawn) if (this.placed.get(objectKey(o)) !== o) this.placeObject(o)
    if (this.selected && !this.spawned(this.selected)) this.selectObject(null)
    if (this.hovered && !this.spawned(this.hovered)) this.setHovered(null, 0, 0)
    this.refreshMovers()
    this.lastLabelPick = 0
    this.invalidate()
  }

  private refreshMovers(): void {
    this.movers.setCreatures(
      this.allObjects.filter((o) => o.kind === 'creature' && this.spawned(o)),
      this.pathsById
    )
    // The selected creature may have started (or stopped) moving: it keeps moving wherever the camera is.
    const o = this.selected
    this.movers.pin(o?.kind === 'creature' && this.movers.moves(o) ? objectKey(o) : null)
  }

  /** Puts a ring under the selected object, the hovered one and the marked waypoint, where they are now. */
  private updateRings(): void {
    const ring = (mesh: Mesh, o: MapObject | null): void => {
      mesh.visible = !!o && this.shown(o)
      if (!o || !mesh.visible) return
      this.placeRing(mesh, this.feetOf(o, mesh.position), Math.max(0.7, Math.min(this.boundsOf(o).r * 0.6, 30)))
    }
    ring(this.selectRing, this.selected)
    const s = this.selected
    ;(this.selectRing.material as MeshBasicMaterial).color.setHex(
      s?.kind === 'creature' ? RING_COLORS[s.reaction ?? 'neutral'] : OBJECT_RING_COLOR
    )
    ring(this.hoverRing, this.hovered && this.hovered !== this.selected ? this.hovered : null)
    const path = this.selectedPath
    const i = this.pointIndex
    this.pointRing.visible = !!path && i >= 0 && i * 3 < path.points.length
    if (this.pointRing.visible) {
      this.pointRing.position.set(path!.points[i * 3]!, path!.points[i * 3 + 1]!, path!.points[i * 3 + 2]!)
      this.placeRing(this.pointRing, this.pointRing.position, 0.8)
    }
  }

  /**
   * Lays a ring around `center` on the ground: on the terrain, each point at the terrain's
   * height there (so feet stand on it, not in it, on slopes too); elsewhere (a floor, a
   * bridge) flat at the centre's height.
   */
  private placeRing(mesh: Mesh, center: Vector3, radius: number): void {
    mesh.position.copy(center)
    mesh.scale.setScalar(1)
    const attr = mesh.geometry.attributes.position as BufferAttribute
    const flat = mesh.geometry.userData.flat as Float32Array
    const out = attr.array as Float32Array
    const g = this.groundAt(center.x, center.z)
    const onTerrain = g !== null && Math.abs(g - center.y) < 1.5
    for (let i = 0; i < flat.length; i += 3) {
      const x = flat[i]! * radius
      const z = flat[i + 2]! * radius
      const ground = onTerrain ? this.groundAt(center.x + x, center.z + z) : null
      out[i] = x
      out[i + 1] = (ground ?? center.y) - center.y + 0.04
      out[i + 2] = z
    }
    attr.needsUpdate = true
    mesh.geometry.computeBoundingSphere()
  }

  private setHovered(o: MapObject | null, x: number, y: number): void {
    const turn = this.gizmo.mode === 'rotate' && o && o === this.selected
    this.canvas.style.cursor = this.gizmoHot || turn ? 'grab' : o ? 'pointer' : ''
    if (o === this.hovered && !o) return
    this.hovered = o
    this.updateRings()
    this.invalidate()
    this.onHover?.(o, x, y)
  }

  /** Names over the nearest creatures and objects, and numbers along the selected path. */
  private updateLabels(now: number): void {
    const rect = this.canvas.getBoundingClientRect()
    const labels: Label[] = []
    const p = new Vector3()
    if (this.options.showNames) {
      if (now - this.lastLabelPick > LABEL_PICK_MS) {
        this.lastLabelPick = now
        const found = new Map<MapObject, number>()
        const cam = this.camera.position
        const reach = LABEL_RANGE * LABEL_RANGE
        // Creatures only: many game objects are invisible helpers with technical names. Standing
        // ones by their spawn point (cheap, no lookups), then the ones walking, where they are.
        for (const o of this.placed.values()) {
          if (o.kind !== 'creature' || !o.name) continue
          const m = o.matrix
          const dx = m[12]! - cam.x
          const dy = m[13]! - cam.y
          const dz = m[14]! - cam.z
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 < reach && this.shown(o)) found.set(o, Math.sqrt(d2))
        }
        for (const [o, at] of this.movers.live()) {
          if (!o.name || !this.shown(o)) continue
          const d = at.distanceTo(cam)
          if (d < LABEL_RANGE) found.set(o, d)
          else found.delete(o)
        }
        this.named = [...found]
          .sort((a, b) => a[1] - b[1])
          .slice(0, LABEL_LIMIT)
          .map(([o]) => o)
      }
      for (const o of this.named) {
        if (o === this.selected) continue
        labels.push(this.nameLabel(o, o.kind === 'creature' ? 'creature' : 'object'))
      }
    }
    if (this.selected && this.shown(this.selected)) labels.push(this.nameLabel(this.selected, 'selected'))
    // A hovered game object is named too (the tooltip says more).
    const hover = this.hovered
    if (hover && hover !== this.selected && hover.kind !== 'creature') labels.push(this.nameLabel(hover, 'object'))
    const path = this.selectedPath
    if (path) {
      const count = path.points.length / 3
      const cam = this.camera.position
      const order: { i: number; d: number }[] = []
      for (let i = 0; i < count; i++) {
        p.set(path.points[i * 3]!, path.points[i * 3 + 1]!, path.points[i * 3 + 2]!)
        order.push({ i, d: p.distanceTo(cam) })
      }
      order.sort((a, b) => a.d - b.d)
      // Points at the same place (a creature that waits in turns) share one label.
      const seen = new Map<string, Label>()
      for (const { i, d } of order.slice(0, POINT_LABEL_LIMIT)) {
        if (d > this.options.viewDistance) break
        const x = path.points[i * 3]!
        const y = path.points[i * 3 + 1]!
        const z = path.points[i * 3 + 2]!
        const where = `${x.toFixed(1)},${z.toFixed(1)}`
        const kind = i === this.pointIndex ? 'point-active' : 'point'
        const same = seen.get(where)
        if (same) {
          if (same.text.length < 24) same.text += `, ${path.pointIds[i]}`
          if (kind === 'point-active') same.kind = kind
          continue
        }
        const label: Label = { key: `p${i}`, text: String(path.pointIds[i]), x, y: y + 0.6, z, kind }
        seen.set(where, label)
        labels.push(label)
      }
    }
    this.labels.update(labels, this.view, rect.width, rect.height)
  }

  private nameLabel(o: MapObject, kind: string): Label {
    const b = this.boundsOf(o)
    const feet = this.feetOf(o, new Vector3())
    // Over its head: the top of its bounding sphere, but never far above its feet (big spheres).
    const top = Math.min(b.y + b.r * 0.85, feet.y + Math.max(2.5, b.r * 1.6))
    return {
      key: objectKey(o),
      text: o.name,
      sub: o.subname || undefined,
      reaction: o.kind === 'creature' ? (o.reaction ?? 'neutral') : undefined,
      x: feet.x,
      y: top + 0.4,
      z: feet.z,
      kind
    }
  }

  /**
   * Reads the map's creatures, game objects and waypoint paths in the background. Objects are
   * placed with their tile as it loads; the ones on no tile (maps without terrain) go in now.
   */
  private loadObjects(info: WorldMapInfo, propagate = false): Promise<void> {
    const request = ++this.objectRequest
    this.objectsLoading = true
    return window.api.world
      .objects(info.id)
      .then((data) => {
        if (this.map !== info || request !== this.objectRequest) return
        this.objectsLoading = false
        this.indexObjects(data)
        this.onObjects?.(this.allObjects)
        this.emitStatus(true)
      })
      .catch((err) => {
        if (this.map !== info || request !== this.objectRequest) return
        this.objectsLoading = false
        if (propagate) throw err
        this.onNotice?.(`Couldn’t read creatures and objects: ${errorMessage(err)}`)
      })
  }

  private indexObjects(data: MapObjects): void {
    const map = this.map!
    this.pathsById = new Map(data.paths.map((p) => [p.id, p]))
    this.rebuildPaths()
    this.objectBuckets = new Map()
    this.looseObjects = []
    this.allObjects = [...data.creatures, ...data.gameObjects]
    this.events = data.gameEvents
    this.runningEvents = new Set(data.gameEvents.filter((e) => e.active).map((e) => e.entry))
    for (const o of this.allObjects) {
      const index = tileIndexAt(o.matrix[12]!, o.matrix[14]!)
      if (index >= 0 && map.tiles[index]) {
        let list = this.objectBuckets.get(index)
        if (!list) this.objectBuckets.set(index, (list = []))
        list.push(o)
      } else {
        this.looseObjects.push(o)
      }
    }
    for (const o of this.looseObjects) this.placeObject(o)
    this.refreshMovers()
    // Tiles that are already on screen get theirs now.
    for (const tile of this.tiles.values()) if (tile.terrain) this.placeTileObjects(tile)
    this.invalidate()
  }

  /** Places a tile's creatures and objects (once it's on screen). */
  private placeTileObjects(tile: TileState): void {
    const list = this.objectBuckets.get(tile.y * 64 + tile.x)
    if (!list) return
    tile.objects = list
    for (const o of list) this.placeObject(o)
  }

  /** A creature or game object as its model (no model: nothing to draw, the path still shows). */
  private placeObject(o: MapObject): void {
    if (!this.drawable(o)) return
    this.placed.set(objectKey(o), o)
    if (!o.model) return
    if (o.wmo) {
      const [x, y, z] = [o.matrix[12]!, o.matrix[13]!, o.matrix[14]!]
      const placement: WmoPlacement = {
        uniqueId: wmoIdOf(o),
        path: o.model.path,
        matrix: o.matrix,
        doodadSet: 0,
        min: [x - OBJECT_WMO_RADIUS, y - OBJECT_WMO_RADIUS, z - OBJECT_WMO_RADIUS],
        max: [x + OBJECT_WMO_RADIUS, y + OBJECT_WMO_RADIUS, z + OBJECT_WMO_RADIUS]
      }
      this.wmos.add(placement)
    } else if (o.kind === 'creature') {
      this.creatures.add(objectKey(o), o.model, o.matrix)
    } else {
      this.gameObjects.add(objectKey(o), o.model, o.matrix)
    }
  }

  private unplaceObject(o: MapObject): void {
    this.placed.delete(objectKey(o))
    if (!o.model) return
    if (o.wmo) this.wmos.remove(wmoIdOf(o))
    else if (o.kind === 'creature') {
      // A moving creature is in the mover layer, not here; drop it there first.
      this.movers.drop(creatureKey(o))
      this.creatures.remove(objectKey(o))
    } else this.gameObjects.remove(objectKey(o))
  }

  // ── Streaming ────────────────────────────────────────────────────

  private stream(now: number): void {
    const map = this.map
    if (!map || !map.tileCount) return
    const pos = this.camera.position
    if (now - this.lastStream < 200 && this.lastStreamAt.distanceToSquared(pos) < 16 * 16) return
    this.lastStream = now
    this.lastStreamAt.copy(pos)
    const reach = this.options.viewDistance
    const tx = Math.floor((pos.x + ZEROPOINT) / TILE_SIZE)
    const ty = Math.floor((pos.z + ZEROPOINT) / TILE_SIZE)
    const r = Math.ceil(reach / TILE_SIZE) + 1
    for (let y = Math.max(0, ty - r); y <= Math.min(63, ty + r); y++) {
      for (let x = Math.max(0, tx - r); x <= Math.min(63, tx + r); x++) {
        const index = y * 64 + x
        if (!map.tiles[index] || this.tiles.has(index)) continue
        if (this.tileDistance(x, y) > reach) continue
        this.loadTile(x, y)
      }
    }
    // A couple per frame: unloading frees GPU memory and removes hundreds of doodads.
    let unloaded = 0
    for (const [index, tile] of this.tiles) {
      if (this.tileDistance(tile.x, tile.y) <= reach + UNLOAD_MARGIN) continue
      this.unloadTile(tile)
      this.tiles.delete(index)
      if (++unloaded >= 2) {
        this.lastStreamAt.set(Infinity, 0, 0) // come back next frame for the rest
        break
      }
    }
  }

  /** Horizontal distance from the camera to the nearest point of a tile. */
  private tileDistance(x: number, y: number): number {
    const pos = this.camera.position
    const minX = x * TILE_SIZE - ZEROPOINT
    const minZ = y * TILE_SIZE - ZEROPOINT
    const dx = Math.max(minX - pos.x, 0, pos.x - (minX + TILE_SIZE))
    const dz = Math.max(minZ - pos.z, 0, pos.z - (minZ + TILE_SIZE))
    return Math.hypot(dx, dz)
  }

  private loadTile(x: number, y: number): void {
    const map = this.map!
    const tile: TileState = {
      x,
      y,
      state: 'loading',
      cancelled: false,
      data: null,
      terrain: null,
      water: [],
      textures: [],
      layers: [],
      objects: []
    }
    this.tiles.set(y * 64 + x, tile)
    const priority = (): number => this.tileDistance(x, y)
    void this.tileQueue
      .run(priority, () => window.api.world.tile(map.id, x, y))
      .then(async (data) => {
        if (tile.cancelled) return
        if (!data) {
          tile.state = 'missing'
          return
        }
        tile.data = data
        tile.textures = data.textures
        const layers = await this.terrainTextures.acquire(data.textures, priority)
        if (tile.cancelled) {
          this.terrainTextures.release(data.textures)
          return
        }
        tile.layers = layers
        tile.state = 'ready'
        this.builds.push(tile)
        this.invalidate()
      })
      .catch((err) => {
        if (tile.cancelled) return
        console.warn(`Tile ${x}_${y}:`, err)
        tile.state = 'failed'
      })
  }

  /** Puts one loaded tile on screen (the GPU upload happens on the next draw, so one per frame). */
  private buildNext(): void {
    // Nearest first.
    this.builds = this.builds.filter((t) => !t.cancelled)
    if (!this.builds.length) return
    this.builds.sort((a, b) => this.tileDistance(a.x, a.y) - this.tileDistance(b.x, b.y))
    const tile = this.builds.shift()!
    const data = tile.data!
    tile.terrain = new TerrainMesh(data, tile.layers, this.terrainTextures, this.uniforms)
    this.terrainGroup.add(tile.terrain.mesh)
    if (data.liquid) {
      const at = new Matrix4().makeTranslation(data.origin[0], 0, data.origin[2])
      tile.water = createLiquidMeshes(data.liquid, at, (type) => this.liquid.forType(type))
      for (const m of tile.water) this.waterGroup.add(m)
    }
    const list = data.doodads
    for (let i = 0; i < list.models.length; i++) {
      this.doodads.add(`d${list.ids[i]}`, list.paths[list.models[i]!]!, list.matrices.subarray(i * 16, i * 16 + 16))
    }
    for (const w of data.wmos) this.wmos.add(w)
    this.placeTileObjects(tile)
    if (this.snapToGround) this.trySnap()
    this.invalidate()
  }

  private unloadTile(tile: TileState): void {
    tile.cancelled = true
    if (tile.terrain) {
      this.terrainGroup.remove(tile.terrain.mesh)
      tile.terrain.dispose()
      this.terrainTextures.release(tile.textures)
    }
    for (const m of tile.water) {
      this.waterGroup.remove(m)
      m.geometry.dispose()
    }
    for (const o of tile.objects) this.unplaceObject(o)
    tile.objects = []
    if (tile.terrain && tile.data) {
      for (const id of tile.data.doodads.ids) this.doodads.remove(`d${id}`)
      for (const w of tile.data.wmos) this.wmos.remove(w.uniqueId)
    } else if (tile.state === 'ready' && tile.data) {
      // Loaded but never put on screen: only its texture layers are held.
      this.terrainTextures.release(tile.textures)
    }
    tile.terrain = null
    tile.water = []
    tile.data = null
  }

  /** The loaded tile under a render position. */
  private tileAt(x: number, z: number): TileState | undefined {
    const index = tileIndexAt(x, z)
    return index < 0 ? undefined : this.tiles.get(index)
  }

  private groundAt(x: number, z: number): number | null {
    const tile = this.tileAt(x, z)
    return tile?.terrain ? terrainHeight(tile.terrain.tile, x, z) : null
  }

  /** The terrain height at a render position, if its tile is on screen. */
  groundHeight(x: number, z: number): number | null {
    return this.groundAt(x, z)
  }

  /**
   * The ground near a height: the server's (terrain or the floor of a building, whichever is nearest
   * to y) when its data is in, else the terrain the client has.
   */
  groundNear(x: number, z: number, y: number): number | null {
    return this.serverGround.heightAt(x, z, y) ?? this.groundAt(x, z)
  }

  /** The AreaTable id of the terrain chunk at a render position (0 when its tile isn't on screen). */
  areaAt(x: number, z: number): number {
    const tile = this.tileAt(x, z)
    if (!tile?.terrain) return 0
    const lx = x - tile.terrain.tile.origin[0]
    const lz = z - tile.terrain.tile.origin[2]
    const chunk =
      Math.min(15, Math.max(0, Math.floor(lz / (TILE_SIZE / 16)))) * 16 +
      Math.min(15, Math.max(0, Math.floor(lx / (TILE_SIZE / 16))))
    return tile.terrain.tile.areaIds[chunk] ?? 0
  }

  /** The terrain point under the cursor (render), or null over the sky or a tile that isn't in. */
  groundPoint(clientX: number, clientY: number): Vector3 | null {
    return this.pick(clientX, clientY)
  }

  private trySnap(): void {
    const p = this.camera.position
    const ground = this.groundAt(p.x, p.z)
    if (ground === null) return
    p.y = ground + this.snapAbove
    this.snapAbove = ABOVE_GROUND
    this.snapToGround = false
    this.cameraMoved()
  }

  /** The ray from the camera through a screen point, or null when the point is outside the view. */
  private viewRay(clientX: number, clientY: number): { origin: Vector3; dir: Vector3 } | null {
    const rect = this.canvas.getBoundingClientRect()
    if (clientX < rect.left || clientY < rect.top || clientX > rect.right || clientY > rect.bottom) return null
    this.camera.apply(this.view)
    const ndc = new Vector3(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
      0.5
    )
    const dir = ndc.unproject(this.view).sub(this.view.position).normalize()
    return { origin: this.view.position.clone(), dir }
  }

  /** Whether buildings can be picked: the server's vmaps are found for this map. */
  get collision(): boolean {
    return this.serverGround.has.collision
  }

  /**
   * The point under the cursor, buildings included: the terrain point, or where the view ray first
   * meets a building (the server's vmaps) before it. Without collision data it's the terrain point.
   */
  async surfacePoint(clientX: number, clientY: number): Promise<Vector3 | null> {
    const terrain = this.pick(clientX, clientY)
    if (!this.serverGround.has.collision) return terrain
    const ray = this.viewRay(clientX, clientY)
    if (!ray) return terrain
    const end = terrain ?? ray.origin.clone().addScaledVector(ray.dir, this.options.viewDistance)
    return (await this.serverGround.raycast(ray.origin, end)) ?? terrain
  }

  /** The terrain point under the cursor, found by walking along the view ray. */
  private pick(clientX: number, clientY: number): Vector3 | null {
    const ray = this.viewRay(clientX, clientY)
    if (!ray) return null
    const dir = ray.dir
    const p = ray.origin
    const step = 2
    let prev: Vector3 | null = null
    for (let t = 0; t < this.options.viewDistance; t += step) {
      const at = p.clone().addScaledVector(dir, t)
      const ground = this.groundAt(at.x, at.z)
      if (ground !== null && at.y <= ground) {
        // Refine between the last point above ground and this one.
        let lo = prev ?? at
        let hi = at
        for (let i = 0; i < 12; i++) {
          const mid = lo.clone().add(hi).multiplyScalar(0.5)
          const g = this.groundAt(mid.x, mid.z)
          if (g !== null && mid.y <= g) hi = mid
          else lo = mid
        }
        hi.y = this.groundAt(hi.x, hi.z) ?? hi.y
        return hi
      }
      prev = at
    }
    return null
  }

  /** A new time of day (or lighting or shadows on/off): the sun, the shading and the colours at the camera. */
  private setTimeOfDay(): void {
    applySun(this.uniforms, this.options.timeOfDay, this.options.lighting, this.options.shadows)
    this.lightField?.setTime(this.options.timeOfDay)
    this.lastLightAt.set(Infinity, 0, 0)
    this.updateLighting()
  }

  /** The light where the camera is (global light with local ones blended in), when it moved a bit. */
  private updateLighting(): void {
    const map = this.map
    if (!map || !this.lightField || this.lastLightAt.distanceToSquared(this.camera.position) < 4 * 4) return
    this.lastLightAt.copy(this.camera.position)
    const lighting = this.lightField!.at(this.camera.position)
    this.setSkyPath(lighting.skybox)
    applyLighting(this.uniforms, lighting)
    this.sky.setColors(lighting)
    this.renderer.setClearColor(this.uniforms.uFogColor.value)
    this.invalidate()
  }

  // ── Frames ───────────────────────────────────────────────────────

  private invalidate(): void {
    this.needsRender = true
  }

  private cameraMoved(): void {
    this.invalidate()
    window.clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => this.onSettled?.(), 1200)
  }

  private frame(now: number): void {
    if (this.disposed || !this.el.isConnected || !this.el.clientWidth) return
    const dt = this.lastFrame ? (now - this.lastFrame) / 1000 : 0
    this.lastFrame = now
    this.controls.update(dt)
    // Before anything that faces the camera (emitters, the sky dome).
    this.camera.apply(this.view)
    this.stream(now)
    this.buildNext()
    this.view.getWorldDirection(this.cone.look)
    const tanV = Math.tan(((this.view.fov / 2) * Math.PI) / 180)
    this.cone.halfAngle = Math.atan(Math.hypot(tanV, tanV * this.view.aspect))
    this.doodads.update(this.camera.position, this.options.viewDistance, this.cone)
    this.creatures.update(this.camera.position, Math.min(this.options.viewDistance, CREATURE_REACH), this.cone)
    this.gameObjects.update(this.camera.position, this.options.viewDistance, this.cone)
    this.wmos.update(this.options.viewDistance)
    this.updateLighting()
    this.navmesh.update(this.camera.position, this.options.showNavmesh)
    // Every layer animates (each within its own budget); a moving one redraws the view.
    const moved = [
      this.doodads.animate(now, dt, ANIMATE_BUDGET_MS),
      this.creatures.animate(now, dt, ANIMATE_BUDGET_MS),
      this.gameObjects.animate(now, dt, ANIMATE_BUDGET_MS)
    ]
    let moving = moved.some(Boolean)
    if (this.movers.update(now, this.camera.position, this.options.viewDistance)) moving = true
    this.followSelected()
    if (this.pointerDirty) {
      this.pointerDirty = false
      const at = this.pointer
      this.setHovered(at ? this.pickObject(at.x, at.y) : null, at?.x ?? 0, at?.y ?? 0)
    }
    this.updateRings()
    if (this.skyDome) {
      if (this.skyDome.asset.animator?.update(now)) moving = true
      this.placeSkyDome()
    }
    // Water animates about 30 times a second while it's on screen.
    const water = this.options.showWater && this.waterGroup.children.length > 0
    if (water && now - this.lastWater > 33) {
      this.lastWater = now
      moving = true
    }
    if (water) this.liquid.update(now / 1000)
    if (moving) this.needsRender = true
    if (this.needsRender) {
      this.needsRender = false
      this.sky.mesh.position.copy(this.camera.position)
      this.sky.mesh.updateMatrixWorld()
      this.renderer.render(this.scene, this.view)
      this.updateLabels(now)
      this.frames++
    }
    if (now - this.fpsSince >= 1000) {
      this.fps = Math.round((this.frames * 1000) / (now - this.fpsSince))
      this.frames = 0
      this.fpsSince = now
    }
    this.emitStatus(false, now)
  }

  /** Following: moves the camera by as much as the selected creature moved since the last frame. */
  private followSelected(): void {
    const pending = this.focusPending
    if (pending && (pending !== this.selected || this.movers.position(objectKey(pending)))) {
      this.focusPending = null
      if (pending === this.selected) this.focusObject(pending)
    }
    if (!this.following || !this.selected) return
    const now = this.feetOf(this.selected, new Vector3())
    const delta = now.clone().sub(this.followFrom)
    this.followFrom.copy(now)
    if (delta.lengthSq() < 1e-8) return
    this.camera.position.add(delta)
    this.camera.apply(this.view)
    this.cameraMoved()
  }

  /** Centres the sky dome on the camera, Y up, at SKY_DOME_RADIUS. */
  private placeSkyDome(): void {
    const dome = this.skyDome!
    const p = this.camera.position
    this.skyMatrix.makeTranslation(p.x, p.y, p.z).multiply(new Matrix4().makeScale(dome.scale, dome.scale, dome.scale))
    dome.mesh.matrix.copy(this.skyMatrix).multiply(WOW_TO_VIEW)
    dome.mesh.matrixWorldNeedsUpdate = true
  }

  private emitStatus(force: boolean, now = performance.now()): void {
    if (!this.onStatus || (!force && now - this.lastStatus < 200)) return
    this.lastStatus = now
    const p = this.camera.position
    const areaId = this.areaAt(p.x, p.z)
    const area = (areaId && this.map?.areas[areaId]) || ''
    let loaded = 0
    for (const t of this.tiles.values()) if (t.terrain || t.state === 'missing') loaded++
    const doodads = this.doodads.stats
    const info = this.renderer.info.render
    this.onStatus({
      position: p,
      yaw: this.camera.yaw,
      pitch: this.camera.pitch,
      speed: this.camera.speed,
      invertMouse: this.camera.mouseDirection < 0,
      tile: this.map?.tileCount
        ? [Math.floor((p.x + ZEROPOINT) / TILE_SIZE), Math.floor((p.z + ZEROPOINT) / TILE_SIZE)]
        : null,
      area,
      areaId,
      tilesLoaded: loaded,
      tilesWanted: this.tiles.size,
      loading: this.tileQueue.pending + this.tileQueue.busy + this.assetQueue.pending + this.assetQueue.busy,
      models: doodads.models,
      drawn: doodads.drawn,
      animated: doodads.animated,
      emitters: doodads.emitters + this.creatures.stats.emitters + this.gameObjects.stats.emitters,
      creatures: this.creatures.stats.placed,
      moving: this.movers.count,
      objects: this.gameObjects.stats.placed,
      objectsLoading: this.objectsLoading,
      fps: this.fps,
      drawCalls: info.calls,
      triangles: info.triangles
    })
  }

  private fitSize(): void {
    const w = this.el.clientWidth
    const hgt = this.el.clientHeight
    if (!w || !hgt) return
    this.renderer.setSize(w, hgt, false)
    this.view.aspect = w / hgt
    this.view.updateProjectionMatrix()
    this.invalidate()
  }
}
