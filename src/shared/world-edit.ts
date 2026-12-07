import type { Reaction } from './model'
import type { ModelRef } from './world'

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

export interface WaypointEdit {
  position: [number, number, number]
  /** Radians, or null for none. */
  orientation: number | null
  delay: number
  moveType: number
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
}
