import type { DbcDefinition } from './dbc/definitions'
import type { DbcRow, ParsedDbc } from './dbc/codec'
import type { WorldJob, WorldJobResult } from './world/loader'

/**
 * The engine: the pieces of the main process (and the world worker threads) that know a game version's file
 * formats, held by name so that a plugin can replace or wrap any of them (plugin.json "engine"): the DBC
 * definitions, the DBC reader and codec, the client's file loader and the world reader. Each has the app's
 * default (3.3.5); the newest layer wins, `below` is the layer under it, and a plugin's layers go when it does.
 *
 * Like the renderer's providers (plugins/providers.ts), but in the main process, and the lookup is made at each use.
 */

/** What the DBC readers give: the records of a file by field (WDBC's 4-byte fields; a plugin may read other formats). */
export interface DbcReader {
  readonly path: string
  readonly records: number
  readonly fields: number
  uint(record: number, field: number): number
  float(record: number, field: number): number
  string(record: number, field: number): string
  /** The first non-empty of the 16 locale slots starting at `field`. */
  localized(record: number, field: number): string
}

/** What the client file loader gives: every file of the client's Data folder, through its archives in load order. */
export interface ClientFilesLike {
  has(file: string): boolean
  read(file: string): Buffer | null
  /** The names of the files under a path prefix (from the archives' listfiles); a loader without a listing may leave it out. */
  list?(prefix: string): string[]
  count(): number
  problems(): string[]
  close(): void
}

export interface EnginePieces {
  /** () → every DBC definition (file layouts), so another version's can be added or replaced. */
  'dbc.definitions': () => DbcDefinition[]
  /** (path) → a DBC file on disk. */
  'dbc.open': (path: string) => DbcReader
  /** (data, path) → a DBC file already in memory (from an archive). */
  'dbc.from': (data: Buffer, path: string) => DbcReader
  /** (data, definition) → the rows of a DBC file, for the import into MySQL. */
  'dbc.parse': (data: Buffer, def: DbcDefinition) => ParsedDbc
  /** (definition, rows) → a DBC file, for the export. */
  'dbc.build': (def: DbcDefinition, rows: DbcRow[]) => Buffer
  /** (clientPath) → the client's files: where models, textures and maps are read from (MPQ, CASC, a folder…). */
  'client.files': (clientPath: () => string) => ClientFilesLike
  /** (job, clientPath) → what the world workers read for the map: ADT tiles, models, WMOs, textures, liquids, areas. */
  'world.run': (job: WorldJob, clientPath: string) => WorldJobResult
}

export type EngineName = keyof EnginePieces
export const ENGINE_NAMES: EngineName[] = [
  'dbc.definitions',
  'dbc.open',
  'dbc.from',
  'dbc.parse',
  'dbc.build',
  'client.files',
  'world.run'
]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any
interface Layer {
  owner: string
  make: (below: AnyFn) => AnyFn
}

const defaults = new Map<string, AnyFn>()
const layers = new Map<string, Layer[]>()
const resolved = new Map<string, AnyFn>()
let version = 0
const listeners = new Set<() => void>()

/** The app's own piece for `name` (set once by the module that owns it, at load). */
export function setEngineDefault<N extends EngineName>(name: N, fn: EnginePieces[N]): void {
  defaults.set(name, fn as AnyFn)
  resolved.delete(name)
}

/** The piece as it is now, with every layer on it. */
export function engine<N extends EngineName>(name: N): EnginePieces[N] {
  let fn = resolved.get(name)
  if (!fn) {
    fn = defaults.get(name)
    if (!fn) throw new Error(`The engine piece "${name}" has no default.`)
    for (const layer of layers.get(name) ?? []) fn = layer.make(fn)
    resolved.set(name, fn)
  }
  return fn as EnginePieces[N]
}

/** The number that goes up whenever a piece is replaced or let go: caches built from a piece check it. */
export const engineVersion = (): number => version

export function onEngineChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Puts `make(below)` on top of a piece. Returns what takes it off again. */
export function replaceEngine<N extends EngineName>(
  name: N,
  make: (below: EnginePieces[N]) => EnginePieces[N],
  owner = 'app'
): () => void {
  const layer: Layer = { owner, make: make as unknown as Layer['make'] }
  layers.set(name, [...(layers.get(name) ?? []), layer])
  resolved.delete(name)
  version++
  listeners.forEach((l) => l())
  return () => {
    layers.set(
      name,
      (layers.get(name) ?? []).filter((l) => l !== layer)
    )
    resolved.delete(name)
    version++
    listeners.forEach((l) => l())
  }
}

/** Who has a layer on each piece. */
export function engineOwners(): Record<string, string[]> {
  return Object.fromEntries(ENGINE_NAMES.map((n) => [n, (layers.get(n) ?? []).map((l) => l.owner)]))
}

/** What an engine module is given: the engine, and the app's own readers to build on. */
export interface EngineContext {
  /** The plugin's id. */
  plugin: string
  /** The plugin's folder. */
  folder: string
  replace: <N extends EngineName>(name: N, make: (below: EnginePieces[N]) => EnginePieces[N]) => () => void
  use: <N extends EngineName>(name: N) => EnginePieces[N]
  /** Table definitions and value lists in the main process (validation and the SQL that is written): the same patches as core.schema.override in the page. */
  schema: {
    override: (table: string, patch: import('@shared/plugin-api').TablePatch) => () => void
    overrideEnum: (list: string, patch: import('@shared/plugin-api').EnumPatch) => () => void
  }
  /** The app's own readers: an MPQ archive, a WDBC file, DBC meta expansion. */
  base: EngineBase
  log: (...values: unknown[]) => void
}

export interface EngineBase {
  MpqArchive: typeof import('./client/mpq').MpqArchive
  expandDbcMeta: typeof import('./dbc/definitions').expandMeta
  parseWdbc: typeof import('./dbc/codec').defaultParseDbc
  buildWdbc: typeof import('./dbc/codec').defaultBuildDbc
}

/** An engine module: an ES module exporting install(ctx), which may return a cleanup. */
export type EngineModule = { install?: (ctx: EngineContext) => unknown; default?: (ctx: EngineContext) => unknown }
