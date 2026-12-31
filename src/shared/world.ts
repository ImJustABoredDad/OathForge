import type { Reaction } from './model'
import type { M2Model, TextureData } from './model'

/**
 * The Map page: whole maps (WDT + ADT tiles) read from the client's archives, as the main
 * process sends them to the 3D view.
 *
 * Coordinates sent to the view are "render" coordinates, Y up:
 *   render = (-worldY, worldZ, -worldX)
 * where world is the server's coordinate system (.gps: X north, Y west, Z up). This is
 * Noggit's internal system shifted by ZEROPOINT on x and z, so the map is centred on 0
 * (best float precision). ADT placements (MDDF/MODF) are stored in Noggit's system:
 *   render = (file.x - ZEROPOINT, file.y, file.z - ZEROPOINT)
 */

/** 64 tiles per side; one tile is 533⅓ yards. */
export const TILE_SIZE = 1600 / 3
export const CHUNK_SIZE = TILE_SIZE / 16
export const UNIT_SIZE = CHUNK_SIZE / 8
export const ZEROPOINT = 32 * TILE_SIZE

/** Terrain textures are resampled to this size (one layer of the view's texture array). */
export const TERRAIN_TEXTURE_SIZE = 256
/** Size of a tile's alpha atlas: 16 × 16 chunks of 64 × 64. */
export const ALPHA_ATLAS_SIZE = 1024

/** One Map.dbc record that has a WDT in the client's archives. */
export interface MapListItem {
  id: number
  name: string
  directory: string
  /** 0 world, 1 dungeon, 2 raid, 3 battleground, 4 arena. */
  instanceType: number
  /** The Maps export folder has files of it: a map made here, or one edited. */
  exported: boolean
}

/** Lighting at one time of day, from a LightParams record's bands (see LightParamsData). RGB 0–1. */
export interface MapLighting {
  ambient: [number, number, number]
  diffuse: [number, number, number]
  /** Sky colours, top to horizon (LightIntBand 2–6). */
  sky: [number, number, number][]
  fog: [number, number, number]
  riverClose: [number, number, number]
  riverFar: [number, number, number]
  oceanClose: [number, number, number]
  oceanFar: [number, number, number]
  /** 0–1. */
  riverShallowAlpha: number
  riverDeepAlpha: number
  oceanShallowAlpha: number
  oceanDeepAlpha: number
  /** LightSkybox.dbc's model (an M2 sky dome drawn around the camera), or null. */
  skybox: string | null
}

/** One LightIntBand: colour keys over the day. times are half-minutes since midnight (0–2880), values 0xRRGGBB. */
export interface LightBand {
  times: number[]
  values: number[]
}

/**
 * One LightParams.dbc record with its 18 LightIntBand rows (0 diffuse, 1 ambient, 2–6 sky top to
 * horizon, 7 fog, 14–17 ocean and river water), the water alphas and the sky model. The viewer
 * samples the bands at the time of day it shows (shared/light.ts).
 */
export interface LightParamsData {
  bands: LightBand[]
  riverShallowAlpha: number
  riverDeepAlpha: number
  oceanShallowAlpha: number
  oceanDeepAlpha: number
  /** LightSkybox.dbc's model (an M2 sky dome drawn around the camera), or null. */
  skybox: string | null
}

/** A local light (Light.dbc with a position): full strength within `inner` yards, fading out at `outer`. */
export interface MapLight {
  /** Render coordinates. */
  position: [number, number, number]
  inner: number
  outer: number
  /** Key into WorldMapInfo.lightParams. */
  params: number
}

/** A WMO placed in the world (MODF in an ADT, or the WDT's own WMO for maps without terrain). */
export interface WmoPlacement {
  uniqueId: number
  path: string
  /** Render-space column-major 4×4 matrix (the WMO's Z-up space → render space). */
  matrix: number[]
  /** MODF doodad set: set 0 (global) is always drawn, plus this one. */
  doodadSet: number
  /** Render-space bounds (MODF extents). */
  min: [number, number, number]
  max: [number, number, number]
}

/**
 * One MDDF record of an ADT as the file stores it, for edit mode's object tool. Positions are the file's
 * (x, height, z): render = (x − ZEROPOINT, height, z − ZEROPOINT). Rotation is degrees (see shared/placement.ts).
 */
export interface AdtDoodad {
  uniqueId: number
  /** The path as the file names it (MMDX; often …\.mdx). */
  path: string
  position: [number, number, number]
  rotation: [number, number, number]
  /** 1024 = full size. */
  scale: number
  flags: number
  /** The tile's chunks (chunkY * 16 + chunkX) whose MCRF lists it: the client draws it when one of them is in view. */
  chunks: number[]
}

/** One MODF record of an ADT as the file stores it (positions and extents in the file's space, like AdtDoodad). */
export interface AdtWmo {
  uniqueId: number
  path: string
  position: [number, number, number]
  rotation: [number, number, number]
  /** The bounding box in the file's space. */
  extentsMin: [number, number, number]
  extentsMax: [number, number, number]
  flags: number
  doodadSet: number
  nameSet: number
  /** The record's last 2 bytes (unused in 3.3.5; kept as they were). */
  scale: number
  chunks: number[]
}

/** An ADT's placed models (MDDF) and WMOs (MODF). */
export interface AdtObjects {
  doodads: AdtDoodad[]
  wmos: AdtWmo[]
}

/**
 * Placed M2s, packed into a few arrays (thousands of small objects are slow to send):
 * placement i uses model paths[models[i]] and matrices[i * 16 … i * 16 + 15], a
 * column-major 4×4 (the M2's Z-up space → render space, or WMO space for a WMO's doodads).
 */
export interface DoodadList {
  paths: string[]
  models: Uint16Array
  matrices: Float32Array
  /** MDDF uniqueId per placement (ADT doodads only; a WMO's are numbered by position). */
  ids: Uint32Array
}

export interface WorldMapInfo {
  id: number
  name: string
  directory: string
  /** WDT MPHD flags (0x4: 8-bit alpha maps). */
  flags: number
  /** 64 × 64, index y * 64 + x (ADT file name <dir>_<x>_<y>.adt): 1 when the tile exists. */
  tiles: Uint8Array
  tileCount: number
  /** Maps without terrain (most dungeons): the one WMO they are made of. */
  wmo: WmoPlacement | null
  /** The LightParams records the map's lights use, by LightParams.dbc id (0: the built-in fallback). */
  lightParams: Record<number, LightParamsData>
  /** The global light's key into lightParams. */
  globalLight: number
  /** Local lights, blended over the global one near them. */
  lights: MapLight[]
  /** AreaTable id → name, for the status bar. */
  areas: Record<number, string>
  /** LiquidType id → 0 water, 1 ocean, 2 magma, 3 slime. */
  liquidKinds: Record<number, number>
  /** LiquidType id → texture pattern of its animated frames ("XTextures\River\lake_a.%d.blp"). */
  liquidTextures: Record<number, string>
  /** LiquidType id → its name (edit mode's water brush lists them). */
  liquidNames: Record<number, string>
  /** LiquidType id → the vertex format its material stores (LiquidMaterial.dbc LVF; see shared/liquid.ts). */
  liquidFormats: Record<number, number>
}

/**
 * One liquid layer of a chunk (an MH2O instance) as the file stores it: a box of cells inside the chunk's 8 × 8,
 * which of them are wet, and the vertex data (heights, depths, texture coordinates by format) byte for byte.
 */
export interface LiquidLayer {
  /** LiquidType.dbc id. */
  type: number
  /** Vertex format (LVF): 0 heights + depths, 1 heights + uv, 2 depths only, 3 heights + uv + depths. */
  format: number
  minHeight: number
  maxHeight: number
  /** The box of cells, in cells from the chunk's corner. */
  x: number
  y: number
  width: number
  height: number
  /** One bit per cell of the box, row by row (null: every cell is wet). */
  exists: Uint8Array | null
  /** (width + 1) × (height + 1) vertices' data, laid out by `format`; null: none (flat at minHeight). */
  vertexData: Uint8Array | null
}

/** A chunk's liquids: its layers and the MH2O attributes (8 bytes fishable, 8 bytes deep; a bit per cell), or null. */
export interface ChunkLiquid {
  layers: LiquidLayer[]
  attributes: Uint8Array | null
}

/** Liquid surfaces of one tile (MH2O), as one triangle list. */
export interface LiquidMesh {
  /** Render coordinates relative to the tile origin, 3 floats per vertex. */
  positions: Float32Array
  /** Per vertex: LiquidType id (see WorldMapInfo.liquidKinds). */
  types: Uint16Array
  /** Per vertex: water depth, 0–255 (255 when the file has none). */
  depths: Uint8Array
  indices: Uint32Array
}

/** One ADT, ready to draw. */
/**
 * A tile's triangle list: every cell of a chunk is 4 triangles around its centre vertex, none for the cells in a
 * hole. Vertices are 145 per chunk in the ADT's order (9 outer, 8 inner, … per row pair).
 */
export function buildTerrainIndices(holes: ArrayLike<number>): Uint32Array {
  let cells = 0
  for (let chunk = 0; chunk < 256; chunk++)
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 8; c++) if (!((holes[chunk]! >> ((r >> 1) * 4 + (c >> 1))) & 1)) cells++
  const out = new Uint32Array(cells * 12)
  let n = 0
  for (let chunk = 0; chunk < 256; chunk++) {
    const first = chunk * 145
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if ((holes[chunk]! >> ((r >> 1) * 4 + (c >> 1))) & 1) continue
        const tl = first + r * 17 + c
        const tr = tl + 1
        const bl = tl + 17
        const br = bl + 1
        const m = tl + 9
        out.set([m, tr, tl, m, br, tr, m, bl, br, m, tl, bl], n)
        n += 12
      }
    }
  }
  return out
}

export interface TerrainTile {
  x: number
  y: number
  /** Render position of the tile's corner; positions are relative to it. */
  origin: [number, number, number]
  /** 145 vertices per chunk, 256 chunks. */
  positions: Float32Array
  /** 3 signed bytes per vertex (normalized). */
  normals: Int8Array
  /** MCCV vertex colours, 4 bytes per vertex (RGB, 127 = ×1). */
  colors: Uint8Array
  /** Per vertex: detail texture coordinates (×8 per chunk) and alpha atlas coordinates (0–1). */
  uvs: Float32Array
  /**
   * Per vertex: the chunk's 4 layers as layers of the terrain texture array (65535 = no layer). Made by the view from
   * `chunkLayers`; the reader leaves the indices into `textures` here (255 = none).
   */
  layers: Uint16Array
  /** MCLY per chunk, 4 layers each (index chunk * 4 + layer): index into `textures` (255 = no layer). */
  chunkLayers: Uint8Array
  /** The layers' MCLY flags (animation, overbright…) and effect ids, same indices. */
  layerFlags: Uint32Array
  layerEffects: Uint32Array
  /**
   * Which layer's ground effect grows in each cell (MCNK 0x40, 2 bits a cell in the file): 64 per chunk, 8 × 8 cells
   * row by row along the ADT's Y (index chunk * 64 + row * 8 + column).
   */
  effectCells: Uint8Array
  /** 1 in the cells where nothing grows whatever their layer (MCNK 0x50, a bit a cell); same indices. */
  noEffect: Uint8Array
  /** The triangles (see buildTerrainIndices): none in holes. */
  indices: Uint32Array
  /** MCNK holes per chunk: bit (row * 4 + column) cuts the 2 × 2 cells of that part of the chunk (16 parts). */
  holes: Uint16Array
  /** 1024 × 1024 RGBA: layer 1–3 alpha in RGB, MCSH shadow in A. */
  alpha: Uint8Array
  textures: string[]
  /** MCNK area id per chunk (index chunkY * 16 + chunkX). */
  areaIds: Uint32Array
  /** Heights per chunk vertex for ground queries: 256 × 145 absolute heights. */
  heights: Float32Array
  minHeight: number
  maxHeight: number
  doodads: DoodadList
  wmos: WmoPlacement[]
  liquid: LiquidMesh | null
  /** MH2O per chunk (256, index chunkY * 16 + chunkX; null: dry), or null when the file has no MH2O. */
  water: (ChunkLiquid | null)[] | null
  /** Chunks with vertex colours in the file (MCCV), 1 each; the others are drawn neutral (127). */
  hasColors: Uint8Array
  /** MCNK flags per chunk (0x2: impassable, 0x40: has MCCV…). */
  chunkFlags: Uint32Array
  /** The placements as the file has them (`doodads` and `wmos` above are made from these). */
  objects: AdtObjects
}

/**
 * A ground effect (GroundEffectTexture.dbc): the grass, flowers and stones the client scatters over the terrain cells
 * that name it. Rows that scatter exactly the same are one entry.
 */
export interface GroundEffect {
  /** The lowest id of its rows (what edit mode paints with). */
  id: number
  /** Every row that is this effect, `id` first. */
  ids: number[]
  /** Its models (World\\NoDXT\\Detail\\….m2) and how often each is picked against the others. */
  doodads: { path: string; weight: number }[]
  density: number
  /** The terrain type whose footstep sounds it has (GroundEffectTexture's sound field). */
  sound: number
}

/** A WMO for the world view: merged geometry plus every doodad set. */
export interface WorldWmo {
  model: M2Model
  doodadSets: { name: string; start: number; count: number }[]
  /** Every doodad of every set; matrices in the WMO's own space. */
  doodads: DoodadList
  /** The groups' liquids (MLIQ), in the WMO's own space. */
  liquid: LiquidMesh | null
}

export interface WorldTextureRequest {
  path: string
  /** Largest side wanted; the BLP's mip level closest to it is decoded. */
  maxSize: number
  /**
   * Resample to exactly this square size (a power of two) and add every mip level after the
   * pixels, halving down to 1 × 1 (terrain texture array layers, uploaded level by level).
   */
  square?: number
  /**
   * Like `square`, with the size picked from the texture: its larger side rounded up to a power
   * of two, at least 64 and at most `maxSize` (model texture array layers come in those sizes).
   */
  squareFit?: boolean
}

export type WorldTexture = TextureData

/** Every frame of an animated liquid texture, each size × size RGBA, back to back. */
export interface LiquidFrames {
  frames: number
  size: number
  rgba: Uint8Array
}

/**
 * A model to draw: an M2 (or, for a game object, a WMO), and what changes for it. Creature
 * displays replace their own textures with skins (the M2's texture types 11–13) and the
 * character's baked body (type 1), hair (6), fur (8) and cape (2); character models draw only
 * the geosets of their look.
 */
export interface ModelRef {
  path: string
  skins?: { type: number; file: string }[]
  /** A character model: the geoset ids it shows (body, hair style, armor shapes…); every one when left out. */
  geosets?: number[]
  /** The animation to play (AnimationData.dbc id: 0 Stand, 4 Walk, 5 Run); Stand when left out or missing. */
  animation?: number
  /** Models carried on the model's attachment points (a character's helm and shoulders). */
  attachments?: { ref: ModelRef; point: number }[]
}

/** A creature or game object spawn (world database: creature / gameobject tables). */
export interface MapObject {
  kind: 'creature' | 'gameobject'
  guid: number
  entry: number
  name: string
  /** Creatures: creature_template.subname (the <title> shown under the name), or ''. */
  subname?: string
  /**
   * Creatures: how its faction treats players, as one colour for the name and selection ring:
   * friendly to either side green (a city guard is green), else hostile to either red, else yellow.
   */
  reaction?: Reaction
  /** What to draw; null when the display has no model or isn't in the client's DBC files. */
  model: ModelRef | null
  /** A WMO (building, ship…), drawn with the WMOs. */
  wmo: boolean
  /** Render-space column-major 4×4: position, facing and scale. */
  matrix: number[]
  /** Creatures: the waypoint path they follow (creature_addon.path_id), or 0. */
  path: number
  /** Creatures: MovementType (0 stand, 1 random within wander, 2 waypoints). */
  movement: number
  /** Creatures: wander_distance (yards), for random movement. */
  wander: number
  /** Creatures: currentwaypoint, the point of the path to start from (0: the first). */
  startPoint: number
  /** Creatures: walking and running speed in yards per second (2.5 and 7 × the template's speed_walk / speed_run). */
  walkSpeed: number
  runSpeed: number
  /** The phases it's in (creature / gameobject.phaseMask): bit 1 is phase 1, the default. */
  phaseMask: number
  /**
   * The game events it belongs to (game_event_creature / game_event_gameobject.eventEntry):
   * an entry spawns it only while that event runs, −entry removes it while that event runs.
   * Left out when it's in none (always there).
   */
  events?: number[]
  /** Creatures: it follows another spawn (creature_formations): the leader's guid, and where it keeps (yards, degrees). */
  formation?: { leader: number; dist: number; angle: number }
}

/** A game event (game_event) and whether the world server has it running now. */
export interface GameEvent {
  entry: number
  name: string
  active: boolean
}

/** A waypoint path (waypoint_data): its points in render coordinates, in order. */
export interface WaypointPath {
  id: number
  /** The point numbers (waypoint_data.point), in order. */
  pointIds: Uint32Array
  /** How long to wait at each point, in milliseconds (waypoint_data.delay). */
  delays: Uint32Array
  /** The facing (server radians) taken while waiting at each point; NaN when the point has none. */
  facings: Float32Array
  /** How each point is reached (waypoint_data.move_type: 0 walk, 1 run, 2 land, 3 take off). */
  moveTypes: Uint8Array
  /** waypoint_data.action and action_chance of each point. */
  actions: Uint32Array
  actionChances: Uint8Array
  /** Yards per second to each point (0: the creature's own speed) and whether the way through it is a curve (waypoint_data.velocity, smoothTransition); only on a server that has them (AzerothCore). */
  velocities?: Float32Array
  smooth?: Uint8Array
  /** 3 floats per point. */
  points: Float32Array
  /** Some creature on it has MovementType 2 (waypoints): the path is walked, not only stored. */
  walked: boolean
}

export interface MapObjects {
  creatures: MapObject[]
  gameObjects: MapObject[]
  paths: WaypointPath[]
  /** Every game event, with the ones running now (worked out as the world server does, for this moment). */
  gameEvents: GameEvent[]
}

/** What the info panel shows about a creature or game object, read from the world database on demand. */
export interface ObjectDetails {
  kind: 'creature' | 'gameobject'
  guid: number
  entry: number
  name: string
  subname: string
  /** Server coordinates (X, Y, Z) and facing in degrees. */
  position: [number, number, number]
  orientation: number
  /** Creatures: level range, rank (0 normal, 1 elite…), the display and its model. */
  level?: [number, number]
  rank?: number
  displayId?: number
  modelPath?: string
  scale?: number
  /** Creatures: MovementType and wander radius. */
  movementType?: number
  wanderDistance?: number
  /** Creatures: the waypoint path, if it has one. */
  path?: {
    id: number
    walked: boolean
    /** The path is creature_template_addon's: every spawn of the entry without its own path uses it. */
    fromTemplate: boolean
    waypoints: {
      point: number
      position: [number, number, number]
      orientation: number | null
      delay: number
      moveType: number
      action: number
      actionChance: number
      /** AzerothCore only (see WaypointPath.velocities). */
      velocity?: number
      smooth?: boolean
    }[]
  }
  /** Game objects: type (GameObjectType) and size. */
  gameObjectType?: number
  size?: number
  /** Respawn time (seconds), phase mask and spawn mask (difficulties) of the spawn. */
  spawnTime: number
  phaseMask: number
  spawnMask: number
  /** Creatures: faction, NPC flags and the walk / run speed multipliers, from the template. */
  faction?: number
  npcFlags?: number
  speedWalk?: number
  speedRun?: number
  /** Game objects: the state it spawns in (0 active / open, 1 ready / closed). */
  state?: number
  /** Game objects: rotation quaternion (gameobject.rotation0–3). */
  rotation?: [number, number, number, number]
}
