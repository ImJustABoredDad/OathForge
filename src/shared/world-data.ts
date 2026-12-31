import type { M2Model, TextureData } from './model'
import type { LiquidFrames, MapObject, MapObjects, ModelRef, TerrainTile, WorldTextureRequest, WorldWmo } from './world'

/**
 * The 3D view's own way to the world's files: message ports from the main process and the world process
 * (main/world/process.ts) straight to a worker of the window (renderer: components/world/world-data.ts). window.api has the same calls, but what comes through it is copied twice
 * on the window's own thread, which stops the view for as long as it takes: a map tile is 7 MB.
 */
export interface WorldDataCalls {
  tile(mapId: number, x: number, y: number): Promise<TerrainTile | null>
  model(ref: ModelRef): Promise<M2Model>
  wmo(path: string): Promise<WorldWmo>
  texture(request: WorldTextureRequest): Promise<TextureData | null>
  liquid(pattern: string): Promise<LiquidFrames | null>
  objects(mapId: number): Promise<MapObjects>
}

export type WorldDataCall = keyof WorldDataCalls

export interface WorldDataRequest {
  id: number
  call: WorldDataCall
  args: unknown[]
}

export type WorldDataReply =
  /** With a port the world process answers over: large results come from there, not through the main process. */
  | { results: true }
  | { id: number; result: unknown }
  | { id: number; error: string }
  /** Some of a map's spawns, ahead of the result: all of them in one message would stop the view while it is read. */
  | { id: number; spawns: { list: 'creatures' | 'gameObjects'; items: MapObject[] } }

/** Spawns in one message. */
export const SPAWNS_AT_ONCE = 1500

/** What the window and the preload script say to each other to get the port. */
export const WORLD_DATA_WANTED = 'oathforge:world-data-wanted'
export const WORLD_DATA_PORT = 'oathforge:world-data-port'
