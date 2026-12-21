import type { Dispose, ProviderName } from '@shared/plugin-api'
import { findLootIssues } from '../components/loot/issues'
import { lootGrid } from '../components/loot/grid'
import { MapEditor } from '../components/map-editor/editor'
import { InfoPanel } from '../components/map-editor/info'
import { readSpawnDrag, SpawnPanel } from '../components/map-editor/spawn-panel'
import { TerrainEditor } from '../components/map-editor/terrain-editor'
import { createTerrainPanel } from '../components/map-editor/terrain-panel'
import { createGameObjectPreview } from '../components/preview/gameobject-preview'
import { createItemPreview } from '../components/preview/item-preview'
import { giverQuestsTab, questRows } from '../components/record/giver-tab'
import { WorldView } from '../components/world/world-view'
import { defaultIndex } from '../data/indexes'

/**
 * Providers: the pieces the app's tools share, held by name so that none of them depends on
 * another and every one can be swapped or wrapped by a plugin (`core.providers`).
 *
 * A tool never imports a piece that belongs to another tool. It asks for it here:
 *   provider('giverQuestsTab')(options)
 * The app supplies a default for each name. A plugin can `replace` a provider with its own, or
 * wrap the one below it (the function it is given is the previous layer). The newest layer is
 * used first; when a plugin stops, its layers go and the one below takes over again. The lookup
 * happens on every call, so a swap takes effect the next time the piece is used.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any

/**
 * The provider names and what each is for. Each default is a thunk read on first use, so the
 * tools' code can import this file (and each other's pieces through it) without a load-order cycle.
 */
const DEFAULTS = {
  /** (options) → the Quests tab of a quest giver's editor (creatures, game objects: the quests it starts and ends). */
  giverQuestsTab: () => giverQuestsTab,
  /** (count, 'creature' | 'gameobject') → the Delete dialog's note about those quest rows. */
  giverQuestRows: () => questRows,
  /** () → the live tooltip + 3D preview beside an item's editor. */
  itemPreview: () => createItemPreview,
  /** () → the tooltip + 3D preview beside a game object's editor. */
  gameObjectPreview: () => createGameObjectPreview,
  /** (ctx, title) → the loot rows grid of a loot editor. */
  lootGrid: () => lootGrid,
  /** (record, kind, options) → the problems found in a loot table. */
  lootIssues: () => findLootIssues,
  /** () → a 3D world view (terrain, models, water, lights from the client files). */
  worldView: () => () => new WorldView(),
  /** (options) → the map editor on a world view: placing, moving and path editing of spawns. */
  mapEditor: () => (...a: ConstructorParameters<typeof MapEditor>) => new MapEditor(...a),
  /** (options) → the panel describing the selected spawn. */
  mapInfoPanel: () => (...a: ConstructorParameters<typeof InfoPanel>) => new InfoPanel(...a),
  /** (open, onToggle, onResize) → the tray of creatures and objects to drag onto the map. */
  spawnTray: () => (...a: ConstructorParameters<typeof SpawnPanel>) => new SpawnPanel(...a),
  /** (event) → what a spawn drag carries, or null. */
  readSpawnDrag: () => readSpawnDrag,
  /** (options) → the terrain editor of edit mode: sculpt tools, undo, save to the Maps export folder. */
  terrainEditor: () => (...a: ConstructorParameters<typeof TerrainEditor>) => new TerrainEditor(...a),
  /** (editor, {save, discard}) → the terrain tools' panel. */
  terrainPanel: () => createTerrainPanel,
  /** (name) → the in-memory list of a table ('items', 'creatures'…): a RecordIndex. */
  recordIndex: () => defaultIndex
} satisfies Record<ProviderName, () => AnyFn>

export type { ProviderName }
/** Both ways: a name in the shared list must have a default, and a default must be in the list. */
export const PROVIDER_NAMES = Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]
const _names: ProviderName[] = PROVIDER_NAMES
void _names

interface Layer {
  owner: string
  make: (below: AnyFn) => AnyFn
}
const layers = new Map<string, Layer[]>()
const chains = new Map<string, AnyFn>()
const resolved = new Map<string, AnyFn>()
const listeners = new Set<() => void>()

function build(name: string): AnyFn {
  let fn: AnyFn = (DEFAULTS as Record<string, () => AnyFn>)[name]!()
  for (const layer of layers.get(name) ?? []) fn = layer.make(fn)
  return fn
}

/** The current piece called `name`. Call it each time it is needed (don't keep it) so a swap is seen. */
export function provider<N extends ProviderName>(name: N): ReturnType<(typeof DEFAULTS)[N]> {
  let fn = chains.get(name)
  if (!fn) {
    fn = (...args: unknown[]) => {
      let current = resolved.get(name)
      if (!current) resolved.set(name, (current = build(name)))
      return current(...args)
    }
    chains.set(name, fn)
  }
  return fn as ReturnType<(typeof DEFAULTS)[N]>
}

/** Puts `make(below)` on top of a provider. Returns the function that takes it off again. */
export function replaceProvider(name: ProviderName, make: (below: AnyFn) => AnyFn, owner = 'app'): Dispose {
  const layer: Layer = { owner, make }
  layers.set(name, [...(layers.get(name) ?? []), layer])
  resolved.delete(name)
  listeners.forEach((l) => l())
  return () => {
    layers.set(
      name,
      (layers.get(name) ?? []).filter((l) => l !== layer)
    )
    resolved.delete(name)
    listeners.forEach((l) => l())
  }
}

/** Who is on top of each provider (the Plugins page can say "replaced by …"). */
export function providerOwners(): Record<string, string[]> {
  return Object.fromEntries(PROVIDER_NAMES.map((n) => [n, (layers.get(n) ?? []).map((l) => l.owner)]))
}

export function onProvidersChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * A value built from a provider at the moment it is read, not once at load: for the lists of tabs and
 * the like that are written as constants. Each property read asks `make()` again, so a provider
 * a plugin swaps later is the one the editor gets.
 */
export function late<T extends object>(make: () => T): T {
  return new Proxy({} as T, {
    get: (_t, key) => (make() as Record<PropertyKey, unknown>)[key],
    has: (_t, key) => key in make(),
    ownKeys: () => Reflect.ownKeys(make()),
    getOwnPropertyDescriptor: (_t, key) => {
      const d = Reflect.getOwnPropertyDescriptor(make(), key)
      return d ? { ...d, configurable: true } : undefined
    }
  })
}
