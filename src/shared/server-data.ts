/**
 * The server's own world data: the `maps`, `vmaps` and `mmaps` folders (TrinityCore's Data folder).
 * Heights, collision and navigation come from these when they're found, and the editor falls back
 * to what it reads from the client when they aren't. All coordinates here are the server's
 * (X north, Y west, Z up), like the database's.
 */

export interface ServerDataFolders {
  maps: string | null
  vmaps: string | null
  mmaps: string | null
}

/** Which kinds of server data a map has, and where they were found. */
export interface ServerDataStatus {
  /** The folders in use (set in Settings, or next to the DBC folder); null for one that isn't found. */
  folders: ServerDataFolders
  /** Whether the folders were set in Settings (customServerData) or found next to the DBC folder. */
  custom: boolean
  /** Folders set in Settings that don't exist, when there are any. */
  problem: string | null
  /** For the map asked about: terrain heights (.map), building collision (.vmtree), navigation (.mmap). */
  maps: boolean
  vmaps: boolean
  mmaps: boolean
}

/** The ground at one spot. */
export interface GroundSample {
  /**
   * The height the server would stand at: terrain or a building's floor, whichever is the better
   * match for the height asked from (TrinityCore's Map::GetHeight). Null where there is no data.
   */
  height: number | null
  /** Every walkable surface under the point, top first: floors and roofs of buildings, then terrain. */
  surfaces: number[]
  /** Where `height` came from. */
  source: 'vmap' | 'map' | null
  /** Terrain liquid at the spot: surface height and type (1 water, 2 ocean, 4 magma, 8 slime). */
  liquid: { level: number; type: number } | null
}

/** Which polygons a creature may use: what it can walk, swim, or anything. */
export type NavMode = 'walk' | 'swim' | 'any'

export interface ServerPath {
  /** False when no route exists (or there is no navigation data there). */
  found: boolean
  /** The goal can't be reached: the path ends at the nearest point the search got to. */
  partial: boolean
  points: [number, number, number][]
}

/** A navmesh tile for drawing. Server coordinates; `kinds` is per triangle: 0 ground, 1 steep, 2 water, 3 magma/slime. */
export interface NavMeshTile {
  triangles: Float32Array
  lines: Float32Array
  kinds: Uint8Array
}
