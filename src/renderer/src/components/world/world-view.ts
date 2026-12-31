import {
  BatchedMesh,
  DataTexture,
  FloatType,
  RGBAFormat,
  Euler,
  Box3,
  CanvasTexture,
  Raycaster,
  Sphere as ThreeSphere,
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
  OrthographicCamera,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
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
  type LightBand,
  type LightParamsData,
  type MapLight,
  type TerrainTile,
  type WaypointPath,
  type WmoPlacement,
  type WorldMapInfo
} from '@shared/world'
import type { M2Batch, Reaction } from '@shared/model'
import { DEFAULT_GRAPHICS, DEFAULT_VIEW_DISTANCE, wholeGraphics, type GraphicsSettings } from '@shared/graphics'
import { errorMessage, h } from '../../lib/dom'
import { CALM_FRAME_MS, frameLoop, HIDDEN_FRAME_MS } from '../../lib/frame-loop'
import { CameraControls, NoggitCamera } from './camera'
import {
  applyFog,
  applyLighting,
  applyMinimapLight,
  applySun,
  createWorldUniforms,
  DEFAULT_MINUTES,
  LightField,
  type WorldUniforms
} from './lighting'
import { createModelMaterial, ModelTextures, type ModelMaterialOptions } from './materials'
import { ModelTextureArrays } from './texture-arrays'
import { GROUND_EFFECT_REACH, GroundEffectLayer } from './ground-effects'
import { cellEffect } from './terrain-paint'
import { DoodadLayer, ModelAssets, WmoLayer, type ModelAsset, type ViewCone } from './models'
import { RequestQueue } from './queue'
import { worldData } from './world-data'
import { createTerrainMaterial, TerrainMesh, TerrainTextures, terrainHeight } from './terrain'
import { createParticleMaterial } from '../model-view/particles'
import { createLiquidMeshes, LiquidMaterials, Sky } from './water'
import { buildLiquidMesh } from '@shared/liquid'
import { renderObjects } from '@shared/placement'
import { LabelLayer, type Label } from './labels'
import { creatureKey, MoverLayer, type MoverProgress } from './movers'
import { ServerGround } from './server-ground'
import { NavmeshLayer } from './navmesh'

/** Creatures are drawn out to this far (yards) at most, unless the graphics settings say otherwise. */
const CREATURE_REACH = 300
/** How far ground effects are drawn while edit mode's tool for them is picked (more than in the game: it works from above). */
const TOOL_EFFECT_REACH = 140
/** …and how far ahead of the camera the middle of them may be: where it looks at the ground. */
const TOOL_EFFECT_AHEAD = 260
/** Over the cells the picked ground effect grows in, and the ones another does (RGBA). */
export const EFFECT_TINT: [number, number, number, number] = [110, 200, 120, 95]
export const OTHER_EFFECT_TINT: [number, number, number, number] = [110, 150, 200, 60]
/**
 * How far a creature or game object a yard across is drawn; bigger ones farther (see models.ts,
 * doodadReach). The server shows units within 100 yards on continents (Visibility.Distance.Continents),
 * so a human (radius about 1.2) is drawn to about 106 yards, a dragon much farther.
 */
const CREATURE_NEAR = 70
const OBJECT_NEAR = 150
/** Objects placed further than this from the line under the cursor can't be under it: no model is that wide (yards). */
const PICK_BESIDE = 120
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
/** lookDownAt: how steeply it looks down (degrees), and the least room over the ground on the way to the spot. */
const LOOK_DOWN_PITCH = 40
const LOOK_DOWN_CLEARANCE = 40
/** Time per frame spent posing animated models and running emitters (per layer). */
const ANIMATE_BUDGET_MS = 3
/** The shortest a frame takes (ms): more a second than this no screen shows. */
const FASTEST_FRAME_MS = 1000 / 240
/** Time per frame spent placing the models, creatures and objects of tiles that came in. */
const FILL_BUDGET_MS = 2
/** The sky model is drawn this far from the camera (inside the far plane). */
const SKY_DOME_RADIUS = 1000
/** The client’s models are Z-up; the view is Y-up: (x, y, z) → (x, z, −y), as in placements. */
const CLIENT_TO_VIEW = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1)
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
  /** Something of the tool's that can be grabbed is at a client position (the cursor shows it). */
  hot?(clientX: number, clientY: number): boolean
}

export interface WorldViewOptions {
  viewDistance: number
  /** How much is drawn, and how finely (the Graphics window). */
  graphics: GraphicsSettings
  showCreatures: boolean
  showObjects: boolean
  showNames: boolean
  /** Every creature's waypoint path, not only the selected one's. */
  showPaths: boolean
  /** The server's navigation mesh drawn over the terrain (needs mmaps). */
  showNavmesh: boolean
  showModels: boolean
  showWmos: boolean
  /** The models placed inside WMOs (furniture, lamps…); off: the buildings are empty. */
  showWmoDoodads: boolean
  showWater: boolean
  fog: boolean
  /** Surfaces are lit by the map's sun and ambient light; off: drawn as their textures. */
  lighting: boolean
  /** The baked shadows: the terrain's shadow maps and the buildings' vertex paint. */
  shadows: boolean
  /** The time of day the lights are shown at, in minutes since midnight (0–1440). */
  timeOfDay: number
  /** Chunk and tile edges drawn on the terrain. */
  showGrid: boolean
  /** The terrain's triangles' edges drawn over it. */
  wireframe: boolean
  /** The terrain itself (off: see into caves and under the ground). */
  showTerrain: boolean
  /** Height contour lines on the terrain (every 5 yards, every 25 stronger). */
  showContours: boolean
  /** Ground too steep to walk up tinted red. */
  showSlopes: boolean
  /** Each area id's colour over its chunks, and impassable chunks in red (edit mode's tools show theirs anyway). */
  showAreas: boolean
  showImpass: boolean
  /** The ground effects near the camera (grass, flowers, stones; edit mode's tool for them shows them anyway). */
  showGroundEffects: boolean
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
  /** How many of its models (data.doodads) and of `objects` were placed so far: they go in over a few frames. */
  doodadsIn: number
  objectsIn: number
  /** Terrain edited in edit mode and not yet saved: the tile stays loaded, or the edit would be lost. */
  pinned?: boolean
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
  /**
   * The gizmo was dragged: where it is, its turn about the up axis, its scale, and its full turn as Euler angles in
   * 'YZX' order (radians), for gizmos set with all three axes.
   */
  onGizmoChange:
    ((position: Vector3, yaw: number, scale: number, euler: { x: number; y: number; z: number }) => void) | null = null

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
  private readonly tileQueue = new RequestQueue(6)
  private readonly assetQueue = new RequestQueue(10)
  /** The ground's textures: behind the models of the tiles nearby, a far tile would stay a hole for seconds. */
  private readonly groundQueue = new RequestQueue(4)
  private readonly terrainTextures: TerrainTextures
  private readonly liquid = new LiquidMaterials(this.uniforms, this.assetQueue)
  private readonly modelTextures = new ModelTextures(this.assetQueue)
  /** Model textures as texture array layers (made with the renderer). */
  private readonly modelArrays: ModelTextureArrays
  private readonly assets: ModelAssets
  private readonly doodads: DoodadLayer
  private readonly creatures: DoodadLayer
  private readonly gameObjects: DoodadLayer
  /** The ground effects near the camera: their models, and what grows where. */
  private readonly clutter: DoodadLayer
  private readonly groundEffects: GroundEffectLayer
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
  /** The view's size in CSS pixels (asking the page for it each frame makes it lay itself out). */
  private width = 0
  private height = 0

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
    viewDistance: DEFAULT_VIEW_DISTANCE,
    graphics: DEFAULT_GRAPHICS,
    showCreatures: true,
    showObjects: true,
    showNames: true,
    showPaths: false,
    showNavmesh: false,
    showModels: true,
    showWmos: true,
    showWmoDoodads: true,
    showWater: true,
    fog: true,
    lighting: true,
    shadows: true,
    timeOfDay: DEFAULT_MINUTES,
    showGrid: false,
    wireframe: false,
    showTerrain: true,
    showContours: false,
    showSlopes: false,
    showAreas: false,
    showImpass: false,
    showGroundEffects: false,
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
  /** The render x, z lookDownAt looks at, while the camera waits for the ground. */
  private snapTarget: { x: number; z: number } | null = null
  private disposed = false

  constructor() {
    this.canvas = h('canvas', { class: 'world-canvas', tabindex: '0' })
    this.el = h('div', { class: 'world-view' }, this.canvas, this.labels.el)
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(window.devicePixelRatio)
    // Colours are used as the client uses them: no sRGB conversion anywhere.
    this.renderer.outputColorSpace = LinearSRGBColorSpace
    this.renderer.setClearColor(this.uniforms.uFogColor.value)
    this.terrainTextures = new TerrainTextures(this.renderer, this.groundQueue)
    this.modelArrays = new ModelTextureArrays(this.renderer, this.assetQueue)
    this.assets = new ModelAssets(this.assetQueue, this.modelTextures, this.modelArrays, this.uniforms)
    this.doodads = new DoodadLayer(this.assets, this.view, () => this.invalidate())
    this.creatures = new DoodadLayer(this.assets, this.view, () => this.invalidate(), CREATURE_NEAR)
    this.gameObjects = new DoodadLayer(this.assets, this.view, () => this.invalidate(), OBJECT_NEAR)
    this.clutter = new DoodadLayer(this.assets, this.view, () => this.invalidate(), GROUND_EFFECT_REACH)
    this.clutter.root.name = 'ground effects'
    this.clutter.root.visible = false
    this.groundEffects = new GroundEffectLayer(
      this.clutter,
      (x, y) => this.terrainOf(x, y)?.tile,
      () => this.invalidate(),
      () => {
        // Which cells grow something is known now.
        if (this.areaTint === 'effects') for (const mesh of this.terrainTiles()) this.tintTile(mesh)
      }
    )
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
      this.overlay,
      this.wmos.root,
      this.doodads.root,
      this.creatures.root,
      this.gameObjects.root,
      this.clutter.root,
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
      this.clutter.root,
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
      const e = new Euler().setFromQuaternion(q, 'YZX')
      this.onGizmoChange?.(this.gizmoTarget.position, 2 * Math.atan2(q.y, q.w), this.gizmoTarget.scale.y, {
        x: e.x,
        y: e.y,
        z: e.z
      })
    })

    this.controls = new CameraControls(this.camera, this.canvas, {
      moved: () => this.cameraMoved(),
      changed: () => {
        this.onControlsChanged?.()
        this.emitStatus(true)
      },
      pick: (x, y) => this.pick(x, y)
    })
    this.applyGraphics()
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
      const waypoint = this.pickAnyPoint(e.clientX, e.clientY)
      if (waypoint) {
        this.selectObject(waypoint.creature)
        this.highlightPoint(waypoint.point)
        return
      }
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
    this.stopFrames = frameLoop((now) => this.frame(now))
  }

  /**
   * Compiles the model shader's variants (instanced or not, one- or two-sided, with paint or
   * not) and the liquid shader in the background now: compiling one the first time a model
   * needs it stalls a frame.
   */
  private warmUp(): void {
    // Shader errors are only worth waiting for the driver while developing.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV
    const scene = new Scene()
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(9), 3))
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(6), 2))
    geometry.setAttribute('wmoPaint', new BufferAttribute(new Uint8Array(12), 4, true))
    const bones = new DataTexture(new Float32Array(16), 4, 1, RGBAFormat, FloatType)
    const materials = this.warm
    const drawn = (batch: M2Batch, options: ModelMaterialOptions, make: (m: ShaderMaterial) => Mesh): void => {
      const material = createModelMaterial(batch, null, this.uniforms, options)
      materials.push(material)
      scene.add(make(material))
    }
    for (const flags of [0, 0x4]) {
      for (const blend of [0, 2]) {
        const batch = { submesh: 0, texture: -1, blend, flags, opacity: 1, priority: 0, envMap: false }
        drawn(batch, { vertexColor: true }, (m) => new Mesh(geometry, m))
        drawn(batch, {}, (m) => {
          const mesh = new BatchedMesh(1, 3, 3, m)
          mesh.addGeometry(geometry) // the shader depends on which attributes there are
          return mesh
        })
        for (const billboard of [false, true])
          for (const skinned of [null, bones])
            drawn(batch, { billboard, bones: skinned }, (m) => new InstancedMesh(geometry, m, 1))
      }
    }
    scene.add(new Mesh(geometry, this.liquid.forType(0)))
    const terrain = createTerrainMaterial(this.uniforms)
    materials.push(terrain)
    scene.add(new Mesh(geometry, terrain))
    const corners = new BufferGeometry()
    for (const blend of [0, 2]) {
      const material = createParticleMaterial(blend, null, {})
      materials.push(material)
      scene.add(new Mesh(corners, material))
    }
    void this.renderer
      .compileAsync(scene, this.view)
      .catch(() => {}) // a shader that doesn't compile shows when something is drawn with it
      .finally(() => {
        // The materials stay until the view goes: three.js lets go of a program with its last material.
        for (const o of scene.children) if (o instanceof InstancedMesh || o instanceof BatchedMesh) o.dispose()
        geometry.dispose()
        bones.dispose()
      })
  }
  private readonly warm: ShaderMaterial[] = []

  setOptions(options: Partial<WorldViewOptions>): void {
    const spawnsChanged =
      (options.phaseMask !== undefined && options.phaseMask !== this.options.phaseMask) ||
      (options.gameEvents !== undefined && options.gameEvents !== this.options.gameEvents) ||
      (options.showObjects !== undefined && options.showObjects !== this.options.showObjects)
    const lightChanged =
      (options.timeOfDay !== undefined && options.timeOfDay !== this.options.timeOfDay) ||
      (options.lighting !== undefined && options.lighting !== this.options.lighting) ||
      (options.shadows !== undefined && options.shadows !== this.options.shadows)
    const graphics = options.graphics && wholeGraphics(options.graphics)
    this.options = { ...this.options, ...options, graphics: graphics ?? this.options.graphics }
    if (graphics) this.applyGraphics()
    if (lightChanged) this.setTimeOfDay()
    if (spawnsChanged) this.refreshSpawned()
    this.creatures.root.visible = this.options.showCreatures
    // Walking creatures are drawn by the mover layer, not the creature one.
    this.movers.root.visible = this.options.showCreatures
    this.gameObjects.root.visible = this.options.showObjects
    this.doodads.root.visible = this.options.showModels
    this.wmos.root.visible = this.options.showWmos
    // A WMO's furniture goes with it.
    this.wmos.setDoodadsShown(this.options.showWmos && this.options.showWmoDoodads)
    this.waterGroup.visible = this.options.showWater
    this.uniforms.uGrid.value = this.options.showGrid ? 1 : 0
    this.uniforms.uContour.value = this.options.showContours ? 5 : 0
    this.uniforms.uSlope.value = this.options.showSlopes ? 1 : 0
    this.terrainGroup.visible = this.options.showTerrain
    for (const t of this.terrainTiles()) t.setWireframe(this.options.wireframe)
    this.applyChunkTint()
    this.applyGroundEffects()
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
  private applyGraphics(): void {
    const g = this.options.graphics
    const ratio = (window.devicePixelRatio * g.resolution) / 100
    if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio)
    this.terrainTextures.setFilter(g.textureFilter)
    // Models are seen from all sides: half of what the ground has does.
    this.modelArrays.setFilter(Math.max(1, g.textureFilter / 2))
    this.doodads.detail = this.gameObjects.detail = this.wmos.detail = g.modelDistance / 100
    this.creatures.detail = g.creatureDistance / CREATURE_REACH
    for (const layer of [this.doodads, this.creatures, this.gameObjects]) layer.effects = g.effects / 100
    this.movers.limit = g.walkers
    this.groundEffects.density = g.grassDensity / 100
    this.detailFrom.x = Infinity
  }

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

  /** Puts the camera back where cameraState() was taken ([x, y, z, yaw, pitch]; a bookmark). */
  setCameraState(state: readonly number[]): void {
    if (state.length !== 5 || !state.every(Number.isFinite)) return
    this.camera.position.set(state[0]!, state[1]!, state[2]!)
    this.camera.setYaw(state[3]!)
    this.camera.setPitch(state[4]!)
    this.snapToGround = false
    this.lastStreamAt.set(Infinity, 0, 0)
    this.lastLightAt.set(Infinity, 0, 0)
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
   * over the ground or water (50 unless given) once its tile is in.
   */
  goTo(x: number, y: number, z?: number, above = ABOVE_GROUND): void {
    // Until the ground is in, no lower than it was: not under the map.
    this.camera.position.set(-y, z ?? Math.max(this.camera.position.y, above), -x)
    this.snapAbove = above
    this.snapTarget = null
    this.snapToGround = z === undefined
    if (this.snapToGround) this.trySnap()
    this.cameraMoved()
  }

  /**
   * Moves the camera south of a server position, looking north and down at it from `above` yards over its ground
   * or water (higher when there is higher ground on the way), once the tiles there are in.
   */
  lookDownAt(x: number, y: number, above: number): void {
    const back = above / Math.tan((LOOK_DOWN_PITCH * Math.PI) / 180)
    this.camera.setYaw(180)
    this.camera.setPitch(LOOK_DOWN_PITCH)
    this.camera.position.set(-y, Math.max(this.camera.position.y, above), -x + back)
    this.snapAbove = above
    this.snapTarget = { x: -y, z: -x }
    this.snapToGround = true
    this.trySnap()
    this.cameraMoved()
  }

  dispose(): void {
    this.disposed = true
    this.gizmo.detach()
    this.navmesh.dispose()
    this.gizmo.dispose()
    window.clearTimeout(this.settleTimer)
    this.stopFrames()
    this.resize.disconnect()
    this.controls.dispose()
    this.closeMap()
    this.assets.dispose()
    this.modelTextures.dispose()
    this.modelArrays.dispose()
    this.terrainTextures.dispose()
    this.liquid.dispose()
    this.sky.dispose()
    for (const m of this.warm) m.dispose()
    this.renderer.dispose()
    // Takes a tenth of a second: once the page that opens instead has drawn.
    window.setTimeout(() => this.renderer.forceContextLoss(), 300)
  }

  // ── Map ──────────────────────────────────────────────────────────

  private closeMap(): void {
    this.held.clear()
    this.tileQueue.clear()
    for (const tile of this.tiles.values()) this.unloadTile(tile)
    this.tiles.clear()
    this.builds = []
    this.wmos.clear()
    this.doodads.clear()
    this.groundEffects.clear()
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
    this.snapAbove = ABOVE_GROUND
    this.snapTarget = null
    this.snapToGround = true
    this.trySnap()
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
   * The objects of the tiles within so many yards of the camera, and the ones on no tile. Not all of them need be on
   * screen (see placed), nor within the distance: a map has tens of thousands, so callers test that first.
   */
  private *placedNear(yards: number): Iterable<MapObject> {
    for (const tile of this.tiles.values()) if (this.tileDistance(tile.x, tile.y) <= yards) yield* tile.objects
    yield* this.looseObjects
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
    const { creatureDistance, modelDistance } = this.options.graphics
    const reach = Math.min(this.options.viewDistance, creatureDistance * 2)
    let best: MapObject | null = null
    let bestScore = Infinity
    const cam = this.camera.position
    const far = (reach + 60) ** 2
    const ray = p.set(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2, 0.5)
    ray.unproject(this.view).sub(cam).normalize()
    const [rx, ry, rz] = [ray.x, ray.y, ray.z]
    const candidates = new Set<MapObject>()
    for (const o of this.placedNear(reach + 60)) {
      // Cheap tests first: far from the camera, or from the line under the cursor.
      const m = o.matrix
      const dx = m[12]! - cam.x
      const dz = m[14]! - cam.z
      const flat = dx * dx + dz * dz
      if (flat > far) continue
      const dy = m[13]! - cam.y
      const along = dx * rx + dy * ry + dz * rz
      if (flat + dy * dy - along * along < PICK_BESIDE * PICK_BESIDE) candidates.add(o)
    }
    // The ones walking may be far from where they were spawned.
    for (const [o] of this.movers.live()) candidates.add(o)
    for (const o of candidates) {
      if (this.placed.get(objectKey(o)) !== o || !this.shown(o) || (this.pickFilter && !this.pickFilter(o))) continue
      const b = this.boundsOf(o)
      const d = p.set(b.x, b.y, b.z).distanceTo(this.camera.position)
      if (d > reach || d < 0.5) continue
      // Only what's drawn (see the layers' reach).
      const [near, detail] =
        o.kind === 'creature' ? [CREATURE_NEAR, creatureDistance / CREATURE_REACH] : [OBJECT_NEAR, modelDistance / 100]
      if (!o.wmo && d - b.r > (near + b.r * 30) * detail) continue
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
    mode: 'translate' | 'rotate' | 'scale' = 'translate',
    /** A full turn (Euler angles, 'YZX' order, radians): the rotate gizmo then shows all three rings. */
    euler?: { x: number; y: number; z: number }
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
    if (euler) this.gizmoTarget.rotation.set(euler.x, euler.y, euler.z, 'YZX')
    else this.gizmoTarget.rotation.set(0, yaw, 0, 'XYZ')
    this.gizmoTarget.scale.setScalar(1)
    this.gizmoTarget.updateMatrixWorld()
    this.gizmo.setMode(mode)
    // Scale: one handle (models scale evenly); rotate: the up axis only unless a full turn was given.
    this.gizmo.setSpace(mode === 'rotate' && euler ? 'local' : 'world')
    // Scale's one handle is named XYZ, so it needs all three shown too.
    this.gizmo.showX = this.gizmo.showZ = mode !== 'rotate' || !!euler
    this.gizmo.showY = true
    if (this.gizmo.object !== this.gizmoTarget) this.gizmo.attach(this.gizmoTarget)
    this.invalidate()
  }

  /** The cursor is over one of the gizmo's handles (a press there drags the gizmo). */
  get gizmoHot(): boolean {
    return !!this.gizmo.object && this.gizmo.axis !== null
  }

  /** Sends a walking creature back to a point of its path (its index) to walk on from there. */
  playFrom(o: MapObject, point: number): void {
    this.movers.pin(objectKey(o))
    this.movers.playFrom(objectKey(o), point)
    this.lastLabelPick = 0
    this.invalidate()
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
    // Once the drag rests: it goes through every creature of the map.
    this.moversDue = performance.now() + 200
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
      // Points on the same spot: the marked one wins, so it is the one dragged.
      if (off < bestOff || (i === this.pointIndex && off < POINT_PICK_RADIUS && off <= bestOff + 0.5)) {
        bestOff = off
        best = i
      }
    }
    return best
  }

  /**
   * The waypoint under the cursor on any path drawn (the Waypoints layer), and the creature that walks it
   * (of several, the one nearest the point); null when there is none.
   */
  pickAnyPoint(clientX: number, clientY: number): { creature: MapObject; point: number } | null {
    if (!this.options.showPaths) return null
    const rect = this.canvas.getBoundingClientRect()
    this.camera.apply(this.view)
    const walkers = new Map<number, MapObject[]>()
    for (const o of this.allObjects) {
      if (o.kind !== 'creature' || !o.path || !this.spawned(o) || (this.pickFilter && !this.pickFilter(o))) continue
      const list = walkers.get(o.path)
      if (list) list.push(o)
      else walkers.set(o.path, [o])
    }
    const p = new Vector3()
    let best: { creature: MapObject; point: number } | null = null
    let bestOff = POINT_PICK_RADIUS
    for (const [id, creatures] of walkers) {
      const points = this.pathsById.get(id)?.points
      if (!points) continue
      for (let i = 0; i < points.length / 3; i++) {
        const [x, y, z] = [points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!]
        p.set(x, y + PATH_LIFT, z).project(this.view)
        if (p.z < -1 || p.z > 1) continue
        const off = Math.hypot(
          rect.left + ((p.x + 1) / 2) * rect.width - clientX,
          rect.top + ((1 - p.y) / 2) * rect.height - clientY
        )
        if (off >= bestOff) continue
        const away = (o: MapObject): number => Math.hypot(o.matrix[12]! - x, o.matrix[13]! - y, o.matrix[14]! - z)
        bestOff = off
        best = { creature: creatures.reduce((a, b) => (away(b) < away(a) ? b : a)), point: i }
      }
    }
    return best
  }

  /** Where a render position shows, in client pixels (null: behind the camera). */
  screenPoint(x: number, y: number, z: number): { x: number; y: number } | null {
    this.camera.apply(this.view)
    const p = new Vector3(x, y, z).project(this.view)
    if (p.z < -1 || p.z > 1) return null
    const rect = this.canvas.getBoundingClientRect()
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height }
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
    this.finishFill(index)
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
    this.finishFill(index)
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
    this.finishFill(index)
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

  /** When refreshMovers has to run (0: not). */
  private moversDue = 0

  private refreshMovers(): void {
    this.moversDue = 0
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
    const grab = this.gizmoHot || turn || (!!this.pointer && !!this.tool?.hot?.(x, y))
    this.canvas.style.cursor = grab ? 'grab' : o ? 'pointer' : ''
    if (o === this.hovered && !o) return
    this.hovered = o
    this.updateRings()
    this.invalidate()
    this.onHover?.(o, x, y)
  }

  /** Names over the nearest creatures and objects, and numbers along the selected path. */
  private updateLabels(now: number): void {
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
        for (const o of this.placedNear(LABEL_RANGE)) {
          if (o.kind !== 'creature' || !o.name) continue
          const m = o.matrix
          const dx = m[12]! - cam.x
          const dy = m[13]! - cam.y
          const dz = m[14]! - cam.z
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 < reach && this.placed.get(objectKey(o)) === o && this.shown(o)) found.set(o, Math.sqrt(d2))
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
    this.labels.update(labels, this.view, this.width, this.height)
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
    return worldData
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
    // For the emotes walkers do at their points; without them they only stand there.
    void window.api.world
      .waypointActions()
      .then((actions) => this.movers.setActions(actions))
      .catch(() => {})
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

  /** Has a tile's creatures and objects (once it's on screen), and its models that wait, placed over the next frames. */
  private placeTileObjects(tile: TileState): void {
    tile.objects = this.objectBuckets.get(tile.y * 64 + tile.x) ?? []
    tile.objectsIn = 0
    this.filling.add(tile)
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
    // The minimap tool only needs the tile under the camera and the ones next to it.
    const reach = this.minimapRun ? TILE_SIZE : this.options.viewDistance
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
      if (tile.pinned || this.held.has(index) || this.tileDistance(tile.x, tile.y) <= reach + UNLOAD_MARGIN) continue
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

  /** Files asked for that haven't come in yet. */
  private requests(): number {
    return [this.tileQueue, this.groundQueue, this.assetQueue].reduce((n, q) => n + q.pending + q.busy, 0)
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
      objects: [],
      doodadsIn: 0,
      objectsIn: 0
    }
    this.tiles.set(y * 64 + x, tile)
    const priority = (): number => this.tileDistance(x, y)
    void this.tileQueue
      .run(priority, () => worldData.tile(map.id, x, y))
      .then(async (data) => {
        if (tile.cancelled) return
        if (!data) {
          tile.state = 'missing'
          if (this.snapToGround) this.trySnap()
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
        if (this.snapToGround) this.trySnap()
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
    tile.terrain.onTexture = () => this.invalidate()
    this._terrainVersion++
    if (this.options.wireframe) tile.terrain.setWireframe(true)
    if (this.areaTint) this.tintTile(tile.terrain)
    this.terrainGroup.add(tile.terrain.mesh)
    this.groundEffects.refresh()
    if (data.liquid) {
      const at = new Matrix4().makeTranslation(data.origin[0], 0, data.origin[2])
      tile.water = createLiquidMeshes(data.liquid, at, (type) => this.liquid.forType(type))
      for (const m of tile.water) this.waterGroup.add(m)
    }
    for (const w of data.wmos) this.wmos.add(w)
    this.placeTileObjects(tile)
    this.detailFrom.x = Infinity
    if (this.snapToGround) this.trySnap()
    this.invalidate()
  }

  /** Tiles on screen whose models are still being placed. */
  private readonly filling = new Set<TileState>()

  /** Places the models, creatures and objects of the tiles that came in, a few milliseconds' worth each frame. */
  private fillTiles(): void {
    if (!this.filling.size) return
    const deadline = performance.now() + FILL_BUDGET_MS
    for (const tile of this.filling) {
      if (!this.fill(tile, deadline)) break
    }
    this.invalidate()
  }

  /** Places what waits of a tile, until `deadline`; false when there is more. */
  private fill(tile: TileState, deadline = Infinity): boolean {
    const list = tile.data!.doodads
    let n = 0
    while (tile.doodadsIn < list.ids.length) {
      if (++n % 16 === 0 && performance.now() > deadline) return false
      const i = tile.doodadsIn++
      this.doodads.add(`d${list.ids[i]}`, list.paths[list.models[i]!]!, list.matrices.subarray(i * 16, i * 16 + 16))
    }
    while (tile.objectsIn < tile.objects.length) {
      if (++n % 16 === 0 && performance.now() > deadline) return false
      const o = tile.objects[tile.objectsIn++]!
      if (this.placed.get(objectKey(o)) !== o) this.placeObject(o)
    }
    this.filling.delete(tile)
    return true
  }

  /** Places what waits of a tile now: its lists are about to change. */
  private finishFill(index: number): void {
    const tile = this.tiles.get(index)
    if (tile && this.filling.has(tile)) this.fill(tile)
  }

  private readonly detailFrom = new Vector3(Infinity, 0, 0)

  /** Draws far tiles with fewer triangles (looked at again every few yards the camera moves). */
  private updateDetail(): void {
    const at = this.camera.position
    if (this.detailFrom.distanceToSquared(at) < 20 * 20) return
    this.detailFrom.copy(at)
    const sharp = this.options.graphics.terrainDetail / 100
    for (const tile of this.tiles.values()) {
      if (!tile.terrain) continue
      const above = Math.max(0, at.y - tile.terrain.tile.maxHeight)
      if (tile.terrain.setDistance(Math.hypot(this.tileDistance(tile.x, tile.y), above) / sharp)) this.invalidate()
    }
  }

  private unloadTile(tile: TileState): void {
    tile.cancelled = true
    this.filling.delete(tile)
    if (tile.terrain) {
      this._terrainVersion++
      this.groundEffects.refresh()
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
      // Only the ones it placed: others may be there for the tile next to it.
      for (let i = 0; i < tile.doodadsIn; i++) this.doodads.remove(`d${tile.data.doodads.ids[i]}`)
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

  /**
   * The height something at a render position should stand at: the highest floor (the server's vmaps) or terrain
   * below it, with a little room above for one just sunk in. Under all of those: the nearest ground to it.
   */
  async floorHeight(x: number, y: number, z: number): Promise<number | null> {
    const top = y + 3
    const floor = await this.serverGround.raycast(new Vector3(x, top, z), new Vector3(x, y - 500, z))
    const terrain = this.groundAt(x, z)
    const below = [floor?.y, terrain].filter((h): h is number => h !== undefined && h !== null && h <= top)
    return below.length ? Math.max(...below) : this.groundNear(x, z, y)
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

  /**
   * The top of the terrain or the water over it at a render position: null where the map has nothing, undefined
   * while its tile is still to come.
   */
  private surfaceAt(x: number, z: number): number | null | undefined {
    const index = tileIndexAt(x, z)
    if (index < 0 || !this.map?.tiles[index]) return null
    const tile = this.tiles.get(index)
    if (tile?.state === 'missing' || tile?.state === 'failed') return null
    if (!tile?.terrain || !tile.data) return undefined
    let top = this.groundAt(x, z)
    const liquid = tile.data.liquid
    if (liquid) {
      // The highest corner of the liquid cells around the spot (a cell is a bit over 4 yards).
      const lx = x - tile.data.origin[0]
      const lz = z - tile.data.origin[2]
      for (const v of liquid.indices) {
        if (Math.abs(liquid.positions[v * 3]! - lx) > 5 || Math.abs(liquid.positions[v * 3 + 2]! - lz) > 5) continue
        const y = liquid.positions[v * 3 + 1]!
        if (top === null || y > top) top = y
      }
    }
    return top
  }

  /** Puts the camera over the ground goTo, lookDownAt or a map's start wants it over, once the tiles are in. */
  private trySnap(): void {
    const p = this.camera.position
    const target = this.snapTarget
    if (!target) {
      const surface = this.surfaceAt(p.x, p.z)
      if (surface === undefined) return
      p.y = (surface ?? 0) + this.snapAbove
    } else {
      // The surface at the spot looked at, and the highest from there back to the camera.
      const STEPS = 16
      let at: number | null = null
      let highest = -Infinity
      for (let i = 0; i <= STEPS; i++) {
        const t = i / STEPS
        const surface = this.surfaceAt(target.x + (p.x - target.x) * t, target.z + (p.z - target.z) * t)
        if (surface === undefined) return
        if (i === 0) at = surface
        if (surface !== null) highest = Math.max(highest, surface)
      }
      const base = at ?? (highest > -Infinity ? highest : 0)
      p.y = Math.max(base + this.snapAbove, highest + LOOK_DOWN_CLEARANCE)
      const back = Math.hypot(p.x - target.x, p.z - target.z)
      this.camera.setPitch((Math.atan2(p.y - base, back) * 180) / Math.PI)
    }
    this.snapAbove = ABOVE_GROUND
    this.snapTarget = null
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

  /**
   * The light editor's preview: the map's local lights and global light as given, with these LightParams' colour
   * bands (an empty band keeps the one the map had) and sky models (null: none). `sets`: LightParams the map didn't
   * come with, for the copies made from them. Nothing is saved.
   */
  previewLights(
    lights: MapLight[],
    globalLight: number,
    bands: Record<number, LightBand[]>,
    copies: Record<number, number> = {},
    skies: Record<number, string | null> = {},
    sets: Record<number, LightParamsData> = {}
  ): void {
    const map = this.map
    if (!map) return
    for (const [key, list] of Object.entries(bands)) {
      const id = Number(key)
      // A new set copied from another takes that one's water and sky until it is saved.
      const from = copies[id] ?? id
      const base = map.lightParams[from] ?? sets[from] ?? map.lightParams[id] ?? map.lightParams[0]!
      map.lightParams[id] = {
        ...base,
        bands: base.bands.map((b, i) => (list[i]?.times.length ? list[i]! : b)),
        skybox: id in skies ? skies[id]! : base.skybox
      }
    }
    map.lights = lights
    map.globalLight = map.lightParams[globalLight] ? globalLight : map.globalLight
    this.lightField = new LightField(map, this.options.timeOfDay)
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

  // ── Terrain editing (edit mode) ───────────────────────────────────

  /** Things a tool draws over the world (a brush ring…), in render space. */
  readonly overlay = new Group()

  /** Asks for a new frame (something drawn changed). */
  redraw(): void {
    this.movedAt = performance.now()
    this.invalidate()
  }

  /** The terrain of a loaded tile that is on screen, or undefined. */
  terrainOf(x: number, y: number): TerrainMesh | undefined {
    return this.tiles.get(y * 64 + x)?.terrain ?? undefined
  }

  /** The terrain textures of the tiles on screen (paths, each once): what edit mode's texture brush offers first. */
  terrainTextureNames(): string[] {
    const seen = new Map<string, string>()
    for (const tile of this.tiles.values())
      for (const path of tile.terrain?.tile.textures ?? [])
        if (!seen.has(path.toLowerCase())) seen.set(path.toLowerCase(), path)
    return [...seen.values()].sort((a, b) => a.localeCompare(b))
  }

  /** Draws a tile's liquids again from its `water` (edit mode's water brush changed them). */
  refreshWater(x: number, y: number): void {
    const tile = this.tiles.get(y * 64 + x)
    if (!tile?.data || !tile.terrain) return
    for (const m of tile.water) {
      this.waterGroup.remove(m)
      m.geometry.dispose()
    }
    tile.water = []
    const liquid = buildLiquidMesh(tile.data.water)
    tile.data.liquid = liquid
    if (liquid) {
      const at = new Matrix4().makeTranslation(tile.data.origin[0], 0, tile.data.origin[2])
      tile.water = createLiquidMeshes(liquid, at, (type) => this.liquid.forType(type))
      for (const m of tile.water) this.waterGroup.add(m)
    }
    this.invalidate()
  }

  /**
   * Draws a tile's placed models and WMOs again from its `objects` (edit mode's object tool changed them): what is
   * gone is taken off, what is new is placed, what moved is moved.
   */
  refreshObjects(x: number, y: number): void {
    const tile = this.tiles.get(y * 64 + x)
    const data = tile?.data
    if (!data || !tile.terrain) return
    this.finishFill(y * 64 + x)
    const next = renderObjects(data.objects)
    const before = new Map<number, number>()
    data.doodads.ids.forEach((id, i) => before.set(id, i))
    const after = new Set<number>()
    next.doodads.ids.forEach((id, i) => {
      after.add(id)
      const key = `d${id}`
      const matrix = next.doodads.matrices.subarray(i * 16, i * 16 + 16)
      const path = next.doodads.paths[next.doodads.models[i]!]!
      const was = before.get(id)
      if (was === undefined) {
        // It may be placed already, by the tile it came from: then it goes where this tile has it.
        const placed = this.doodads.has(key)
        this.doodads.add(key, path, matrix)
        if (placed) this.doodads.move(key, matrix)
        return
      }
      if (data.doodads.paths[data.doodads.models[was]!]!.toLowerCase() !== path.toLowerCase()) {
        this.doodads.replace(key, path, matrix)
        return
      }
      const old = data.doodads.matrices.subarray(was * 16, was * 16 + 16)
      if (old.some((v, k) => v !== matrix[k])) this.doodads.move(key, matrix)
    })
    for (const id of before.keys()) if (!after.has(id)) this.doodads.remove(`d${id}`)
    const oldWmos = new Map(data.wmos.map((w) => [w.uniqueId, w]))
    const newIds = new Set(next.wmos.map((w) => w.uniqueId))
    for (const w of next.wmos) {
      const was = oldWmos.get(w.uniqueId)
      if (!was) {
        const placed = this.wmos.has(w.uniqueId)
        this.wmos.add(w)
        if (placed) this.wmos.move(w)
      } else if (JSON.stringify(was) !== JSON.stringify(w)) this.wmos.move(w)
    }
    for (const id of oldWmos.keys()) if (!newIds.has(id)) this.wmos.remove(id)
    data.doodads = next.doodads
    tile.doodadsIn = next.doodads.ids.length
    data.wmos = next.wmos
    this.invalidate()
  }

  /** refreshObjects for many tiles at once. */
  refreshObjectsOf(tiles: Iterable<{ x: number; y: number }>): void {
    this.doodads.together(() => {
      for (const t of tiles) this.refreshObjects(t.x, t.y)
    })
  }

  /** The tiles the open map has, as y * 64 + x. */
  mapTiles(): number[] {
    const out: number[] = []
    this.map?.tiles.forEach((there, i) => there && out.push(i))
    return out
  }

  /** Another number whenever a tile came on screen or left. */
  get terrainVersion(): number {
    return this._terrainVersion
  }
  private _terrainVersion = 0

  /** Tiles kept loaded wherever the camera is (y * 64 + x). */
  private readonly held = new Set<number>()

  /** Loads these tiles (y * 64 + x) wherever the camera is and keeps them until the next call: none lets all go. */
  holdTiles(tiles: Iterable<number>): void {
    this.held.clear()
    for (const index of tiles) {
      if (!this.map?.tiles[index]) continue
      this.held.add(index)
      if (!this.tiles.has(index)) this.loadTile(index % 64, Math.floor(index / 64))
    }
    this.lastStreamAt.set(Infinity, 0, 0)
    this.invalidate()
  }

  /** How many held tiles are still on their way. */
  get heldLoading(): number {
    let n = 0
    for (const index of this.held) {
      const tile = this.tiles.get(index)
      if (tile && !tile.terrain && (tile.state === 'loading' || tile.state === 'ready')) n++
    }
    return n
  }

  /** The tile is within the view distance. */
  tileInReach(x: number, y: number): boolean {
    return this.tileDistance(x, y) <= this.options.viewDistance
  }

  /** The terrain tiles on screen (each has its TerrainTile, objects included). */
  terrainTiles(): TerrainMesh[] {
    const out: TerrainMesh[] = []
    for (const tile of this.tiles.values()) if (tile.terrain) out.push(tile.terrain)
    return out
  }

  /**
   * Where a placed model or WMO of the terrain is, in render space: a WMO's box from its geometry (its MODF extents
   * until it is loaded), a model's bounding sphere as a box (a point until it is loaded). Null when it isn't placed.
   */
  placementBox(kind: 'doodad' | 'wmo', uniqueId: number): { box: Box3; loaded: boolean } | null {
    if (kind === 'wmo') {
      const box = this.wmos.box(uniqueId)
      if (box) return { box, loaded: true }
      for (const tile of this.tiles.values()) {
        const w = tile.data?.wmos.find((p) => p.uniqueId === uniqueId)
        if (w) return { box: new Box3(new Vector3(...w.min), new Vector3(...w.max)), loaded: false }
      }
      return null
    }
    const exact = this.doodads.box(`d${uniqueId}`)
    if (exact) return { box: exact, loaded: true }
    const b = this.doodads.bounds(`d${uniqueId}`)
    if (!b) return null
    const r = Math.max(b.r, 0.5)
    return {
      box: new Box3(new Vector3(b.x - r, b.y - r, b.z - r), new Vector3(b.x + r, b.y + r, b.z + r)),
      loaded: b.r > 0
    }
  }

  /**
   * The placed models and WMOs whose position is inside a rectangle of the screen (client coordinates, any two
   * corners) and in front of the camera: edit mode's box selection. Hidden ones are left out.
   */
  placementsInRect(x0: number, y0: number, x1: number, y1: number): { kind: 'doodad' | 'wmo'; uniqueId: number }[] {
    const rect = this.canvas.getBoundingClientRect()
    this.camera.apply(this.view)
    this.view.updateMatrixWorld()
    const left = Math.min(x0, x1)
    const right = Math.max(x0, x1)
    const top = Math.min(y0, y1)
    const bottom = Math.max(y0, y1)
    const p = new Vector3()
    const inside = (x: number, y: number, z: number): boolean => {
      p.set(x, y, z).project(this.view)
      if (p.z < -1 || p.z > 1) return false
      const sx = rect.left + ((p.x + 1) / 2) * rect.width
      const sy = rect.top + ((1 - p.y) / 2) * rect.height
      return sx >= left && sx <= right && sy >= top && sy <= bottom
    }
    const out: { kind: 'doodad' | 'wmo'; uniqueId: number }[] = []
    const seen = new Set<string>()
    for (const tile of this.tiles.values()) {
      if (!tile.terrain || !tile.data) continue
      const d = tile.data.doodads
      d.ids.forEach((id, i) => {
        const key = `d${id}`
        if (seen.has(key) || this.doodads.hidden.has(key) || !this.options.showModels) return
        const m = d.matrices
        if (!inside(m[i * 16 + 12]!, m[i * 16 + 13]!, m[i * 16 + 14]!)) return
        seen.add(key)
        out.push({ kind: 'doodad', uniqueId: id })
      })
      for (const w of tile.data.wmos) {
        const key = `w${w.uniqueId}`
        if (seen.has(key) || this.wmos.isHidden(w.uniqueId) || !this.options.showWmos) continue
        const m = w.matrix
        if (!inside(m[12]!, m[13]!, m[14]!)) continue
        seen.add(key)
        out.push({ kind: 'wmo', uniqueId: w.uniqueId })
      }
    }
    return out
  }

  /** Hides (or shows again) placed models and WMOs in the view only: edit mode's Hide. Nothing is saved. */
  setPlacementsHidden(refs: { kind: 'doodad' | 'wmo'; uniqueId: number }[], hidden: boolean): void {
    for (const r of refs) {
      if (r.kind === 'doodad') this.doodads.setHidden(`d${r.uniqueId}`, hidden)
      else this.wmos.setHidden(r.uniqueId, hidden)
      if (hidden) this.hiddenPlacements.set(`${r.kind}:${r.uniqueId}`, r)
      else this.hiddenPlacements.delete(`${r.kind}:${r.uniqueId}`)
    }
    this.invalidate()
  }

  isPlacementHidden(kind: 'doodad' | 'wmo', uniqueId: number): boolean {
    return this.hiddenPlacements.has(`${kind}:${uniqueId}`)
  }

  /** Loads a placed WMO's geometry now, however far away it is. */
  wantWmo(uniqueId: number): void {
    this.wmos.want(uniqueId)
  }

  /** Shows every placement Hide took away. */
  showAllPlacements(): void {
    this.setPlacementsHidden([...this.hiddenPlacements.values()], false)
  }

  /** How many placements are hidden. */
  get hiddenPlacementCount(): number {
    return this.hiddenPlacements.size
  }

  private readonly hiddenPlacements = new Map<string, { kind: 'doodad' | 'wmo'; uniqueId: number }>()

  /**
   * The terrain's placed model or WMO under the cursor (edit mode): a WMO where the view ray meets its triangles, a
   * model where it meets its bounding sphere, whichever is nearest; nothing when the ground is in front.
   */
  pickPlacement(clientX: number, clientY: number): { kind: 'doodad' | 'wmo'; uniqueId: number } | null {
    const ray = this.viewRay(clientX, clientY)
    if (!ray) return null
    const ground = this.pick(clientX, clientY)
    let best = ground ? ground.distanceTo(ray.origin) : Infinity
    let found: { kind: 'doodad' | 'wmo'; uniqueId: number } | null = null
    const doodadIds = new Set<number>()
    const wmoIds = new Set<number>()
    for (const tile of this.tiles.values()) {
      if (!tile.terrain || !tile.data) continue
      for (const id of tile.data.doodads.ids) doodadIds.add(id)
      for (const w of tile.data.wmos) wmoIds.add(w.uniqueId)
    }
    if (this.options.showWmos) {
      const raycaster = new Raycaster(ray.origin, ray.dir, 0, best)
      const meshes = this.wmos.meshes()
      const candidates = [...meshes].filter(([id, m]) => wmoIds.has(id) && m.visible)
      for (const [id, mesh] of candidates) {
        mesh.updateMatrixWorld()
        const hit = raycaster.intersectObject(mesh, false)[0]
        if (hit && hit.distance < best) {
          best = hit.distance
          found = { kind: 'wmo', uniqueId: id }
        }
      }
    }
    if (this.options.showModels) {
      const sphere = new ThreeSphere()
      const r = new Raycaster(ray.origin, ray.dir)
      for (const id of doodadIds) {
        if (this.doodads.hidden.has(`d${id}`)) continue
        const b = this.doodads.bounds(`d${id}`)
        if (!b || b.r <= 0) continue
        sphere.center.set(b.x, b.y, b.z)
        sphere.radius = b.r
        if (!r.ray.intersectsSphere(sphere)) continue
        if (sphere.center.distanceTo(ray.origin) - sphere.radius >= best) continue
        // The sphere is only a first test: the model's own triangles must be hit.
        const distance = this.doodads.raycast(`d${id}`, r) ?? Infinity
        if (distance < best) {
          best = distance
          found = { kind: 'doodad', uniqueId: id }
        }
      }
    }
    return found
  }

  /** The open map's liquid types (LiquidType.dbc): names, kinds (0 water, 1 ocean, 2 magma, 3 slime) and vertex formats. */
  get liquidTypes(): {
    names: Readonly<Record<number, string>>
    kinds: Readonly<Record<number, number>>
    formats: Readonly<Record<number, number>>
  } {
    return {
      names: this.map?.liquidNames ?? {},
      kinds: this.map?.liquidKinds ?? {},
      formats: this.map?.liquidFormats ?? {}
    }
  }

  /** The direction the sunlight travels at the time of day shown (render space, from the sun toward the ground). */
  get sunDirection(): [number, number, number] {
    const d = this.uniforms.uLightDir.value
    return [d.x, d.y, d.z]
  }

  /** The highest terrain of the loaded tiles (what a shadow ray has to clear). */
  get terrainTop(): number {
    let top = -Infinity
    for (const tile of this.tiles.values()) if (tile.terrain) top = Math.max(top, tile.terrain.tile.maxHeight)
    return Number.isFinite(top) ? top : 0
  }

  /** Keeps a tile loaded (or lets it go again): edited terrain that isn't saved must not be unloaded. */
  /** While the minimap tool draws: models are shown all around the camera. */
  private minimapRun = false

  /** Puts the camera where cameraState() said ([x, y, z, yaw, pitch]). */
  restoreCamera(state: number[]): void {
    if (state.length !== 5 || !state.every(Number.isFinite)) return
    this.camera.position.set(state[0]!, state[1]!, state[2]!)
    this.camera.setYaw(state[3]!)
    this.camera.setPitch(state[4]!)
    this.snapToGround = false
    this.minimapRun = false
    this.cameraMoved()
    this.invalidate()
  }

  /**
   * The minimap tool: a picture of one tile seen from straight above (north up, west on the left), `size` × `size`
   * RGBA with the top row first, as the client's minimap tiles are. The camera is moved over the tile, so the tile, its
   * neighbours and their models load (put it back with restoreCamera when done); creatures, game objects, the sky,
   * fog and edit mode's marks are left out. Resolves null when the map has no such tile or `cancelled` says stop.
   */
  async renderMinimap(
    x: number,
    y: number,
    options: {
      size?: number
      models?: boolean
      water?: boolean
      light?: 'minimap' | 'view'
      cancelled?: () => boolean
    } = {}
  ): Promise<Uint8Array | null> {
    const map = this.map
    if (!map?.tiles[y * 64 + x]) return null
    const size = options.size ?? 256
    const cx = x * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2
    const cz = y * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2
    this.minimapRun = true
    this.camera.position.set(cx, this.camera.position.y, cz)
    this.camera.setPitch(-89)
    this.snapToGround = false
    this.cameraMoved()
    this.invalidate()
    // Wait for the tile, then for everything around it to load (two quiet checks in a row).
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const index = y * 64 + x
    let quiet = 0
    for (let tries = 0; tries < 600 && quiet < 3; tries++) {
      if (options.cancelled?.()) return null
      await wait(100)
      const tile = this.tiles.get(index)
      if (tile?.state === 'missing' || tile?.state === 'failed') return null
      if (!tile?.terrain) continue
      const ground = this.groundAt(cx, cz)
      if (ground !== null && Math.abs(this.camera.position.y - (ground + 120)) > 1) {
        this.camera.position.y = ground + 120
        this.cameraMoved()
      }
      const busy = this.requests()
      const placing = this.builds.length + this.filling.size + this.wmos.busy
      quiet = busy + placing === 0 ? quiet + 1 : 0
    }
    const tile = this.tiles.get(index)
    if (!tile?.terrain || options.cancelled?.()) return null
    let top = -Infinity
    for (const h of tile.terrain.tile.heights) if (h > top) top = h

    // Straight down from above the highest point; the picture's top is north (−z in render space).
    const half = TILE_SIZE / 2
    const camera = new OrthographicCamera(-half, half, half, -half, 1, 20000)
    camera.position.set(cx, top + 2000, cz)
    camera.up.set(0, 0, -1)
    camera.lookAt(cx, top, cz)
    camera.updateMatrixWorld()

    const hidden: Object3D[] = [
      this.sky.mesh,
      this.creatures.root,
      this.gameObjects.root,
      this.clutter.root,
      this.movers.root,
      this.navmesh.root,
      this.overlay,
      this.selectRing,
      this.hoverRing,
      this.pointRing,
      this.gizmo.getHelper(),
      ...(this.highlight ? [this.highlight] : []),
      ...(this.allPaths ? [this.allPaths] : []),
      ...(options.models === false ? [this.doodads.root, this.wmos.root] : []),
      ...(options.water === false ? [this.waterGroup] : [])
    ]
    const was = hidden.map((o) => o.visible)
    for (const o of hidden) o.visible = false
    const nearFar = [this.uniforms.uFogNear.value, this.uniforms.uFogFar.value]
    applyFog(this.uniforms, this.options.viewDistance, false)
    const restoreLight = options.light === 'view' ? null : applyMinimapLight(this.uniforms)
    // Twice the size, then four pixels into one: smoother edges than drawing at the size.
    const big = size * 2
    const target = new WebGLRenderTarget(big, big, { depthBuffer: true })
    const pixels = new Uint8Array(big * big * 4)
    try {
      this.renderer.setRenderTarget(target)
      this.renderer.setClearColor(0x000000, 1)
      this.renderer.clear()
      this.renderer.render(this.scene, camera)
      this.renderer.readRenderTargetPixels(target, 0, 0, big, big, pixels)
    } finally {
      this.renderer.setRenderTarget(null)
      this.renderer.setClearColor(this.uniforms.uFogColor.value)
      target.dispose()
      hidden.forEach((o, i) => (o.visible = was[i]!))
      this.uniforms.uFogNear.value = nearFar[0]!
      this.uniforms.uFogFar.value = nearFar[1]!
      restoreLight?.()
      this.invalidate()
    }
    // WebGL reads the bottom row first.
    const out = new Uint8Array(size * size * 4)
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        for (let c = 0; c < 3; c++) {
          let sum = 0
          for (const [dy, dx] of [
            [0, 0],
            [0, 1],
            [1, 0],
            [1, 1]
          ] as const)
            sum += pixels[((big - 1 - (row * 2 + dy)) * big + col * 2 + dx) * 4 + c]!
          out[(row * size + col) * 4 + c] = Math.round(sum / 4)
        }
        out[(row * size + col) * 4 + 3] = 255
      }
    }
    return out
  }

  pinTile(x: number, y: number, pinned: boolean): void {
    const tile = this.tiles.get(y * 64 + x)
    if (tile) tile.pinned = pinned
  }

  /** The chunk colours shown: the edit tool's (area or impass), else the Areas or Impassable layer's. */
  private areaTint: 'area' | 'impass' | 'effects' | null = null
  private toolTint: 'area' | 'impass' | 'effects' | null = null
  /** The ground effect ids setChunkTint('effects') shows in green (the picked effect's). */
  private tintedEffects: ReadonlySet<number> = new Set()

  /** Shows (or hides) a colour per area id over every chunk of the terrain: edit mode's area tool. */
  setAreaTint(on: boolean): void {
    this.setChunkTint(on ? 'area' : null)
  }

  /**
   * Lays a colour over the terrain: one per area id ('area'), red over impassable chunks ('impass'), over the cells
   * ground effects grow in ('effects': green where one of `effects` grows, blue where another does), or none (null).
   */
  setChunkTint(mode: 'area' | 'impass' | 'effects' | null, effects: Iterable<number> = []): void {
    this.toolTint = mode
    if (mode === 'effects') {
      const next = new Set(effects)
      const same = next.size === this.tintedEffects.size && [...next].every((id) => this.tintedEffects.has(id))
      if (!same) this.areaTint = null
      this.tintedEffects = next
    }
    this.applyChunkTint()
  }

  /** Edit mode's ground effect tool is picked: they show whatever the layer says. */
  private toolEffects = false

  /** Shows the ground effects near the camera while edit mode's tool for them is picked. */
  showToolEffects(on: boolean): void {
    this.toolEffects = on
    this.applyGroundEffects()
  }

  /**
   * What the ground effects are grown around: the camera, or for edit mode's tool the ground it looks at (from high
   * up, all that grows around the camera itself is out of view).
   */
  effectCentre(): Vector3 {
    const at = this.camera.position
    if (!this.toolEffects) return at
    const look = this.cone.look
    const flat = Math.hypot(look.x, look.z)
    const ground = this.groundAt(at.x, at.z)
    if (ground === null || flat < 1e-3) return at
    // Level or upward looks meet no ground: as far ahead as it goes when low, which is next to the camera.
    const up = Math.max(0, at.y - ground)
    const ahead = Math.min(TOOL_EFFECT_AHEAD, look.y < -0.05 ? (up * flat) / -look.y : up)
    return this.effectSpot.set(at.x + (look.x / flat) * ahead, ground, at.z + (look.z / flat) * ahead)
  }
  private readonly effectSpot = new Vector3()

  private applyGroundEffects(): void {
    this.groundEffects.reach = this.toolEffects ? TOOL_EFFECT_REACH : this.options.graphics.grassDistance
    this.groundEffects.setShown((this.options.showGroundEffects || this.toolEffects) && this.options.showTerrain)
    this.invalidate()
  }

  /** The terrain changed (layers, cells, heights, holes): the ground effects near the camera are grown again where it did. */
  refreshGroundEffects(): void {
    this.groundEffects.refresh()
  }

  /** The ground effect ids the layers of the tiles on screen have. */
  groundEffectIds(): Set<number> {
    const out = new Set<number>()
    for (const { tile } of this.terrainTiles()) for (const id of tile.layerEffects) if (id) out.add(id)
    return out
  }

  private applyChunkTint(): void {
    const mode = this.toolTint ?? (this.options.showAreas ? 'area' : this.options.showImpass ? 'impass' : null)
    if (mode === this.areaTint) return
    const on = !!mode
    this.areaTint = mode
    for (const tile of this.tiles.values()) {
      if (!tile.terrain) continue
      if (on) this.tintTile(tile.terrain)
      else tile.terrain.setTint(null)
    }
    this.invalidate()
  }

  /** Colours one tile's chunks again (its area ids or impass flags changed). */
  retint(x: number, y: number): void {
    const mesh = this.terrainOf(x, y)
    if (mesh && this.areaTint) this.tintTile(mesh)
    this.invalidate()
  }

  private tintTile(mesh: TerrainMesh): void {
    if (this.areaTint === 'effects') {
      mesh.setCellTint((chunk, cell) => {
        const id = cellEffect(mesh.tile, chunk, cell)
        return !id || !this.groundEffects.scatters(id)
          ? null
          : this.tintedEffects.has(id)
            ? EFFECT_TINT
            : OTHER_EFFECT_TINT
      })
      return
    }
    if (this.areaTint === 'impass') {
      const flags = mesh.tile.chunkFlags
      mesh.setTint((chunk) => ((flags[chunk] ?? 0) & 0x2 ? [230, 40, 40] : null))
      return
    }
    const ids = mesh.tile.areaIds
    mesh.setTint((chunk) => areaColor(ids[chunk] ?? 0))
  }

  /** The name of an AreaTable area ('' when unknown). */
  areaName(id: number): string {
    return this.map?.areas[id] ?? ''
  }

  /** The areas the open map knows (AreaTable id → name). */
  get areaNames(): Readonly<Record<number, string>> {
    return this.map?.areas ?? {}
  }

  /** The open map's id (null: none). */
  /** The time of day the lights are shown at (minutes since midnight). */
  get timeOfDay(): number {
    return this.options.timeOfDay
  }

  get mapId(): number | null {
    return this.map?.id ?? null
  }

  /** Loads every tile again from the files, e.g. to drop terrain edits. Objects are placed again with their tiles. */
  reloadTerrain(): void {
    for (const tile of this.tiles.values()) this.unloadTile(tile)
    this.tiles.clear()
    this.builds = []
    this.lastStreamAt.set(Infinity, 0, 0)
    this.invalidate()
  }

  private cameraMoved(): void {
    this.movedAt = performance.now()
    this.invalidate()
    window.clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => this.onSettled?.(), 1200)
  }

  private readonly stopFrames: () => void
  /** When the camera last moved, or an editing tool last changed something. */
  private movedAt = -Infinity

  /** One frame; returns how long to rest before the next (see frameLoop). */
  private frame(now: number): number {
    if (this.disposed || !this.el.isConnected || !this.el.clientWidth) return HIDDEN_FRAME_MS
    const begun = performance.now()
    const dt = this.lastFrame ? (now - this.lastFrame) / 1000 : 0
    this.lastFrame = now
    this.controls.update(dt)
    // Before anything that faces the camera (emitters, the sky dome).
    this.camera.apply(this.view)
    this.stream(now)
    this.buildNext()
    this.fillTiles()
    this.updateDetail()
    this.view.getWorldDirection(this.cone.look)
    const tanV = Math.tan(((this.view.fov / 2) * Math.PI) / 180)
    this.cone.halfAngle = Math.atan(Math.hypot(tanV, tanV * this.view.aspect))
    // The minimap tool looks straight down at a whole tile: every model around the camera, not only those ahead.
    const modelReach = this.minimapRun ? Math.max(this.options.viewDistance, 800) : this.options.viewDistance
    this.doodads.update(this.camera.position, modelReach, this.minimapRun ? undefined : this.cone)
    this.creatures.update(
      this.camera.position,
      Math.min(this.options.viewDistance, this.options.graphics.creatureDistance),
      this.cone,
      1
    )
    this.gameObjects.update(this.camera.position, this.options.viewDistance, this.cone, 1)
    this.wmos.update(modelReach)
    const around = this.effectCentre()
    this.groundEffects.update(around)
    // Small as they are, all that grow are drawn.
    this.clutter.near = this.groundEffects.reach + around.distanceTo(this.camera.position)
    this.clutter.update(this.camera.position, this.clutter.near, this.cone, 1)
    this.updateLighting()
    this.navmesh.update(this.camera.position, this.options.showNavmesh)
    // Every layer animates (each within its own budget); a moving one redraws the view.
    const moved = [
      this.doodads.animate(now, dt, ANIMATE_BUDGET_MS),
      this.creatures.animate(now, dt, ANIMATE_BUDGET_MS),
      this.gameObjects.animate(now, dt, ANIMATE_BUDGET_MS)
    ]
    let moving = moved.some(Boolean)
    if (this.moversDue && performance.now() > this.moversDue) this.refreshMovers()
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
    // As fast as it goes while the camera moves, a tool works or the map comes in; otherwise only the animations move.
    const lively = begun - this.movedAt < 250 || this.builds.length > 0 || this.filling.size > 0
    const { frameLimit } = this.options.graphics
    const spent = performance.now()
    if (!frameLimit) return Math.max(0, (lively ? FASTEST_FRAME_MS : CALM_FRAME_MS) - (spent - begun))
    // Counted from when the last frame was due, not from when it came: each comes a little late.
    const limit = 1000 / frameLimit
    this.frameDue = Math.max(this.frameDue + (lively ? limit : Math.max(limit, CALM_FRAME_MS)), spent)
    return this.frameDue - spent
  }
  /** With a frame limit: when the next frame should come. */
  private frameDue = 0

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
    dome.mesh.matrix.copy(this.skyMatrix).multiply(CLIENT_TO_VIEW)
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
      loading: this.requests(),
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
    this.width = w
    this.height = hgt
    this.renderer.setSize(w, hgt, false)
    this.view.aspect = w / hgt
    this.view.updateProjectionMatrix()
    this.invalidate()
  }
}

/** A steady colour for an area id (0: none), spread around the colour wheel so neighbours differ. */
export function areaColor(id: number): [number, number, number] | null {
  if (!id) return null
  const hue = ((id * 137.508) % 360) / 360
  const f = (n: number): number => {
    const k = (n + hue * 12) % 12
    return Math.round(255 * (0.55 - 0.4 * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [f(0), f(8), f(4)]
}
