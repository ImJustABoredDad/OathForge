import type { Reaction } from './model'
import type { LightPresetInfo } from './light-presets'
import type { AdtObjects, ChunkLiquid, LightParamsData, ModelRef } from './world'

/**
 * Map page editing: zones and areas to jump to, and the spawn and waypoint changes the
 * editor collects and writes in one go when Save is pressed.
 *
 * Positions here are server coordinates (X north, Y west, Z up); facings are radians.
 */

/** An area (AreaTable.dbc) found on a map's terrain, with a spot inside it to fly to. */
export interface MapArea {
  id: number
  name: string
  /** Render coordinates (x, z) of the terrain chunk nearest the middle of the area. */
  x: number
  z: number
  /** Terrain chunks (33⅓ yards square) of the area. */
  chunks: number
}

/** A zone (an area with no parent) and the areas inside it. */
export interface MapZone extends MapArea {
  areas: MapArea[]
}

export interface MapAreas {
  zones: MapZone[]
  /** Every area id on the map → its zone id (zones map to themselves). */
  zoneOf: Record<number, number>
}

/** What the editor needs to spawn a template: its name and model. */
export interface SpawnTemplate {
  kind: 'creature' | 'gameobject'
  entry: number
  name: string
  subname: string
  reaction?: Reaction
  model: ModelRef | null
  wmo: boolean
  /** Creature display scale × creature_template.scale, or the game object's size. */
  scale: number
  /** creature_template.scale (creatures; 1 for game objects). */
  templateScale: number
}

/** A row of the Map page's entity tray: a template, its name and the display to preview. */
export interface TemplateListItem {
  entry: number
  name: string
  /** creature_template.modelid1…4's first set one, or gameobject_template.displayId (0: none). */
  displayId: number
}

/**
 * A spawn to insert or update. New spawns have a negative guid (the editor's own number) and
 * every field; existing ones only the fields that changed.
 */
export interface SpawnEdit {
  kind: 'creature' | 'gameobject'
  guid: number
  isNew: boolean
  entry: number
  map: number
  position?: [number, number, number]
  orientation?: number
  zoneId?: number
  areaId?: number
  spawnTime?: number
  phaseMask?: number
  spawnMask?: number
  /** Creatures. */
  movementType?: number
  wanderDistance?: number
  /** Game objects: rotation quaternion (x, y, z, w) and the state it spawns in. */
  rotation?: [number, number, number, number]
  state?: number
}

/** One waypoint action (the waypoint_scripts rows of an id) in words. */
export interface WaypointAction {
  id: number
  summary: string
  /** The emotes it has the creature do: seconds after arriving, the animation (0: stand), and whether it's kept up. */
  emotes?: { after: number; animation: number; state: boolean }[]
}

export interface WaypointEdit {
  position: [number, number, number]
  /** Radians, or null for none. */
  orientation: number | null
  delay: number
  moveType: number
  /** waypoint_data.action: the waypoint_scripts id run on reaching the point (0: none). */
  action: number
  /** waypoint_data.action_chance: the percent chance that the action runs. */
  actionChance: number
  /** waypoint_data.velocity: yards per second to this point, 0 for the creature's own speed (AzerothCore only). */
  velocity?: number
  /** waypoint_data.smoothTransition: the way through the point is a curve, not a corner (AzerothCore only). */
  smooth?: boolean
}

/**
 * A waypoint path written whole (waypoint_data rows 1…n). A new path has a negative id; its
 * creature (`guid`, maybe a new one) gets it in creature_addon.path_id.
 */
export interface PathEdit {
  id: number
  guid: number
  points: WaypointEdit[]
}

export interface WorldEdits {
  map: number
  spawns: SpawnEdit[]
  deleted: { kind: 'creature' | 'gameobject'; guid: number }[]
  paths: PathEdit[]
  /** Paths taken off a creature: its creature_addon.path_id is cleared and the points deleted. */
  removedPaths: { id: number; guid: number }[]
  /** creature_template.scale changes (the scale tool: every spawn of the entry). */
  creatureScales: { entry: number; scale: number }[]
}

/** Data of spawns about to be deleted that goes with them (what the warning lists). */
export interface DeleteImpactItem {
  label: string
  count: number
}

export interface WorldEditResult {
  /** The editor's negative guids → the guids the database gave, by kind. */
  creatures: Record<number, number>
  gameObjects: Record<number, number>
  /** New paths' negative ids → their ids. */
  paths: Record<number, number>
  /** "Save to SQL files" is on: the changes went to a file, not the database. */
  exported?: boolean
}

/**
 * One terrain tile's edited heights, as the Editor's edit mode saves them: the whole tile (256 chunks × 145
 * vertices, in the order of the ADT's MCVT), absolute heights, and the normals made from them (render space,
 * 3 signed bytes per vertex, 127 = 1), so the saved ADT keeps everything else it had.
 */
export interface ChunkTextureEdit {
  /** Chunk index (chunkY * 16 + chunkX). */
  chunk: number
  /** The chunk's layers, bottom first (1–4): index into the tile's texture list, MCLY flags and effect id. */
  textures: number[]
  flags: number[]
  effects: number[]
  /** Alpha maps of layers 1…n−1, 64 × 64 bytes each (rows along the ADT's Y), 0 = layer below only. */
  alpha: Uint8Array
  /** Which layer's ground effect grows in each of the 8 × 8 cells (left out: the layer that shows most there). */
  cells?: Uint8Array
  /** 1 in the cells where no ground effect grows (left out: as the file has them). */
  noEffect?: Uint8Array
}

/** A tile's edited texture layers: its whole texture list (the old one first, new ones after) and the chunks painted. */
export interface TextureEdit {
  textures: string[]
  chunks: ChunkTextureEdit[]
}

/** A chunk's vertex colours (MCCV): 145 vertices in the ADT's order, RGBA each, 127 = unchanged. */
export interface ChunkColorEdit {
  chunk: number
  colors: Uint8Array
}

/** A chunk's baked shadow (MCSH): 64 × 64, row by row along the ADT's Y, 1 = in shadow. */
export interface ChunkShadowEdit {
  chunk: number
  shadow: Uint8Array
}

export interface TerrainEdit {
  x: number
  y: number
  heights: Float32Array
  normals: Int8Array
  /** The chunks' hole masks (256, index chunkY * 16 + chunkX), when the tile's holes were edited. */
  holes?: Uint16Array
  /** The chunks' area ids (256), when the tile's areas were edited. */
  areaIds?: Uint32Array
  /** Which chunks are impassable (256, 1 = MCNK flag 0x2 set), when the tile's impass flags were edited. */
  impass?: Uint8Array
  /** The texture layers of the chunks painted (the writer makes their MCLY and MCAL again and moves what follows). */
  paint?: TextureEdit
  /** The vertex colours of the chunks shaded (a chunk without MCCV gets one, and the map's WDT the flag that turns them on). */
  colors?: ChunkColorEdit[]
  /** The shadow maps of the chunks whose shadows were painted. */
  shadows?: ChunkShadowEdit[]
  /** The tile's placed models and WMOs, all of them, when they were edited (MMDX…MODF and every MCRF are made again). */
  objects?: AdtObjects
  /** The tile's liquids, all 256 chunks, when its water was edited (MH2O is written again from them). */
  water?: (ChunkLiquid | null)[]
}

export interface TerrainSaveResult {
  /** The folder the files went to (the Maps export folder). */
  folder: string
  /** The files written, as World\Maps\… paths (the map's WDT too when vertex colours needed it turned on). */
  files: string[]
}

/** Map.dbc's instance types, for the new-map wizard. */
export const MAP_INSTANCE_TYPES = ['World', 'Dungeon', 'Raid', 'Battleground', 'Arena'] as const

/** What the new-map wizard needs to know first (worldNewMapInfo). */
export interface NewMapInfo {
  /** The lowest map id above every one in Map.dbc. */
  nextId: number
  /** Directories in use (lower case): a new map needs another. */
  directories: string[]
  /** Where the map's files go (the Maps export folder). */
  mapsFolder: string
  /** Where Map.dbc goes (the DBC export folder). */
  dbcFolder: string
  /** The DBC export folder is the DBC folder the app reads: writing Map.dbc there changes it (asked first). */
  dbcIsSource: boolean
  /** A ground texture that is in the client, to start with. */
  defaultTexture: string
}

/** A new map (worldCreateMap): flat tiles at one height with one texture, and its row in Map.dbc. */
export interface NewMapOptions {
  id: number
  /** The folder and file names (World\Maps\<directory>\<directory>.wdt): letters, digits and _. */
  directory: string
  /** The name players see. */
  name: string
  /** 0 world, 1 dungeon, 2 raid, 3 battleground, 4 arena. */
  instanceType: number
  /** Tile indices (y * 64 + x). */
  tiles: number[]
  /** Ground height (yards). */
  height: number
  /** A Tileset\…\*.blp path. */
  texture: string
  /** A WMO-only map (a dungeon or city without terrain): the root .wmo the WDT places; tiles, height and texture are not used. */
  wmo?: string
  /** Needed when Map.dbc goes into the DBC folder itself (NewMapInfo.dbcIsSource). */
  writeDbcFolder?: boolean
}

/** What the new-map wizard and Add tiles wrote. */
export interface NewMapResult {
  id: number
  /** The files written, as World\Maps\… paths (and DBFilesClient\Map.dbc for a new map). */
  files: string[]
  /** The Maps export folder. */
  folder: string
  /** Where Map.dbc was written (new maps only). */
  dbcPath?: string
}

/** What renaming, deleting or restoring a map wrote. */
export interface MapDbcResult {
  /** The Map.dbc written (in the DBC export folder). */
  dbcPath: string
  /** Deleting: the map's folder in the Maps export folder, now in the Recycle Bin. */
  removed?: string
}

/** What the minimap tool offers for an opened map (worldMinimapInfo). */
export interface MinimapInfo {
  /** Every tile of the map (y * 64 + x). */
  tiles: number[]
  /** Tiles with an edited copy in the Maps export folder. */
  edited: number[]
  /** The Maps export folder. */
  folder: string
}

/** One minimap picture (worldSaveMinimap): 256 × 256 RGBA, north up, west on the left. */
export interface MinimapTile {
  x: number
  y: number
  size: number
  rgba: Uint8Array
}

/**
 * A grey picture (edit mode's heightmaps and texture weight maps): one value per pixel, row by row from the top,
 * 0–255 for 8 bits or 0–65535 for 16. Written and read as PNG.
 */
export interface GrayImage {
  width: number
  height: number
  data: Uint16Array
  bits: 8 | 16
  /** Text stored in the file (PNG tEXt: keyword → text). */
  text?: Record<string, string>
}

/**
 * One Light.dbc record of a map, for edit mode's light editor. Positions are render coordinates (the file stores
 * them ×36 in Noggit's axes); a light at the file's 0,0,0 is the map's global light (no position, no radii).
 */
export interface LightRecord {
  /** Light.dbc id (0 for a new one: the next free id is given on save). */
  id: number
  global: boolean
  position: [number, number, number]
  /** Full strength within `inner` yards, gone at `outer`. */
  inner: number
  outer: number
  /** The 8 LightParams ids: clear, clear underwater, storm, storm underwater, and the four death/special ones. */
  params: number[]
}

/** A band of LightIntBand.dbc: up to 16 keys over the day (half-minutes, 0–2879) and 0xRRGGBB colours. */
export interface LightColorBand {
  times: number[]
  colors: number[]
}

/** A sky model a light can have (LightSkybox.dbc): an M2 dome drawn around the camera. */
export interface SkyModel {
  /** Its LightSkybox.dbc id; 0: the client has the model but no record for it (Save adds one). */
  id: number
  /** The .m2 in the client's archives. */
  path: string
  /** LightSkybox.dbc's flags: 1 the model changes over the day, 2 drawn over the normal sky (sun, stars, clouds). */
  flags: number
}

/** One of the Lights tool's presets (LIGHT_PRESETS) with what its Light.dbc record uses, as the client ships it. */
export interface LightPreset extends LightPresetInfo {
  /** The record's 8 LightParams ids. */
  params: number[]
  /** Its clear-weather LightParams: the colours over the day, and the water alphas. */
  look: LightParamsData
  /** LightParams id → its sky model (null: none), for the clear-weather and storm ones. */
  skies: Record<number, SkyModel | null>
}

/** A map's lights and the colour bands (18 per LightParams id) of the params they use in clear weather. */
export interface MapLightsData {
  lights: LightRecord[]
  /** LightParams id → its 18 bands (0 diffuse, 1 ambient, 2–6 sky top to horizon, 7 fog, 14–17 water…). */
  bands: Record<number, LightColorBand[]>
  /** LightParams id → its sky model (null: none), for the clear-weather and storm params of the lights. */
  skies: Record<number, SkyModel | null>
  /** The LightParams ids other maps' lights use too: changing one changes those maps. */
  usedElsewhere: number[]
  /** The light the client uses on a map without a global one (Light.dbc 1), its bands and sky among the others; null: none. */
  fallback: LightRecord | null
  /** Where Light.dbc and LightIntBand.dbc are saved (the DBC export folder), and whether that is the DBC folder. */
  dbcFolder: string
  dbcIsSource: boolean
  /** The first LightParams id no record uses yet (a light given its own colours gets the next free one). */
  nextParams: number
}

/** Edit mode's light editor's Save: the map's lights (one left out is deleted) and changed colour bands. */
export interface MapLightsEdit {
  lights: LightRecord[]
  bands: Record<number, LightColorBand[]>
  /**
   * New LightParams ids → the id they copy (a light given its own colours): Save copies that LightParams record and
   * its LightFloatBand rows (fog distances…) to the new id, so the client has the whole set.
   */
  copies?: Record<number, number>
  /** LightParams id → the sky model it gets (null: none); LightParams.dbc and, for a new model, LightSkybox.dbc are written. */
  skies?: Record<number, SkyModel | null>
  /** Write into the DBC folder when the export folder is it (confirmed by the user). */
  writeDbcFolder?: boolean
}
