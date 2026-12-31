import { DEFAULT_WEIGHTS, type GearWeights } from './item/gear-weights'
import type { VersionDatabases } from './versions'
import { DEFAULT_GRAPHICS, DEFAULT_VIEW_DISTANCE, type GraphicsPreset, type GraphicsSettings } from './graphics'

/**
 * Every setting the app has. All of it is stored in one file, settings.json, in the
 * app's data folder (next to the exe; see folders.ts dataFolder). To add a setting: add it to the right
 * section here and give it a default below. Values missing from the file, or of the
 * wrong type, fall back to these defaults.
 */

export interface MySqlSettings {
  host: string
  port: number
  user: string
  /** Kept in memory as plain text; written to the file encrypted (see SettingsStore). */
  password: string
  authDatabase: string
  worldDatabase: string
  charactersDatabase: string
  /** Database the DBC page imports DBC files into (one table per file). */
  dbcDatabase: string
  /** Saves are written to SQL files in Exports\SQL; the databases are left unchanged. */
  saveToSql: boolean
  /**
   * Retired and not read: the game version decides which set the app and its core plugins run (see QueryCatalog).
   */
  querySet: string
}

/** Where the app's exports go (see main/exports.ts). */
export interface ExportSettings {
  /**
   * The main Exports folder, with Sessions and DBC inside. Empty: an Exports folder next to
   * Oath Forge (Documents\Oath Forge\Exports when that can't be written).
   */
  path: string
}

export interface ClientDataSettings {
  /** Folder with the extracted .dbc files (Faction.dbc, Spell.dbc…). Empty = not set. */
  dbcPath: string
  /** Export DBC files to dbcExportPath instead of the DBC folder inside the main Exports folder. */
  customDbcExport: boolean
  /** Folder the DBC page exports DBC files to, when customDbcExport is on. */
  dbcExportPath: string
  /** The 3.3.5 client folder (with Data*.MPQ), for models, textures and icons. Empty = not set. */
  clientPath: string
  /**
   * Read the server's maps, vmaps and mmaps (ground heights, collision and navigation on the Map
   * page) from the three folders below. Off: the maps, vmaps and mmaps folders next to the DBC
   * folder (its parent, the server's Data folder).
   */
  customServerData: boolean
  /** The folders, when customServerData is on. An empty one uses the default place for that kind. */
  mapsPath: string
  vmapsPath: string
  mmapsPath: string
  /** The program Launch Client starts: a full path, or a file name in the client folder. Empty = the client’s own program. */
  launchExe: string
  /** Delete the client's Cache folder each time the client is launched from the sidebar. */
  clearCacheOnLaunch: boolean
  /** Close a client already running from the client folder before launching a new one. */
  closeRunningOnLaunch: boolean
}

/** The 3D view on the Creatures and Items pages. */
export interface ModelViewSettings {
  /** Shown next to the editor. */
  visible: boolean
  /** Who wears armor shown on the Items page: ChrRaces id, 0 male / 1 female. */
  race: number
  gender: number
  /** Turns the model slowly. */
  rotate: boolean
}

/** Sort order of a record list (Creatures, Items…). sortBy is one of that list's sort keys. */
export interface ListSortSettings {
  sortBy: string
  descending: boolean
}

export interface LootPageSettings {
  /** The loot table tab that was open last (a LootTableId). */
  table: string
}

/** The Noteworthy page (internal id `other`): tables that don't need a page of their own. */
export interface OtherPageSettings {
  /** The tab that was open last (OTHER_TABS id). */
  tab: string
}

/** The Titles page's Preview tab: the player shown wearing the title. */
export interface TitlePreviewSettings {
  name: string
  guild: string
  /** 0 male, 1 female. */
  gender: number
  /** Name plate colour (CSS). */
  color: string
}

export interface DbcPageSettings {
  /** The DBC page tab that was open last. */
  tab: string
  /** Item sync: also overwrite items whose Item.dbc values differ from item_template. */
  updateDifferentItems: boolean
  /** Export only tables that changed since they were last exported. */
  onlyChanged: boolean
}

/** The Display ID Finder page. */
export interface DisplayFinderSettings {
  /** Which list was open last. */
  kind: 'creature' | 'item' | 'gameobject' | 'wmo' | 'spell' | 'set'
}

/** The Map page. */
export interface MapViewSettings {
  /** Map.dbc id of the map open last; opened again next time (map 1 when there is none). */
  mapId: number
  /** The camera per map id, where it was left: [x, y, z, yaw, pitch] (render coordinates, degrees). */
  cameras: Record<string, number[]>
  /** How far terrain and models are drawn, in yards (Noggit's view distance). */
  viewDistance: number
  /** How much the view draws besides that, and how finely (the Graphics window). */
  graphics: GraphicsSettings
  /** The user's own settings, kept while a preset is on (empty: there were none). */
  customGraphics: Partial<GraphicsPreset>
  /** Camera speed in yards per second (Shift+wheel or the speed button). */
  moveSpeed: number
  /** Swaps up and down for mouse look (Noggit's I key). */
  invertMouse: boolean
  /** Creatures and game objects from the world database (a waypoint path shows only for the selected creature). */
  showCreatures: boolean
  showObjects: boolean
  /** Names over the nearest creatures and objects. */
  showNames: boolean
  /** Every waypoint path (the Waypoints layer); off unless turned on. */
  showPaths: boolean
  /** The server's navigation mesh over the terrain (needs the Data folder's mmaps); off unless turned on. */
  showNavmesh: boolean
  /** Game events: only the spawns of the events running now (off: as with no event running). */
  gameEvents: boolean
  /** The sun and ambient light on surfaces (the Lighting layer); off: surfaces are drawn as their textures. */
  lighting: boolean
  /** The baked shadows of the terrain and buildings (the Shadows layer). */
  shadows: boolean
  /** Time of day the map's lights are shown at, minutes since midnight (0–1439). */
  timeOfDay: number
  /** Warn on Save when deleted spawns have data that goes with them (until "Don't ask again"). */
  warnDeleteData: boolean
  /** The spawn panel (creature and object lists) is open. */
  spawnPanelOpen: boolean
  /** Width of the spawn panel, px (dragged on its edge). */
  trayWidth: number
  /** The info panel's sections that are folded, by name. */
  foldedSections: string[]
  /** What is drawn besides the terrain. */
  showModels: boolean
  showWmos: boolean
  /** The models inside WMOs (furniture, lamps…). */
  showWmoDoodads: boolean
  showWater: boolean
  fog: boolean
  /** Chunk and tile edges drawn on the terrain (the Grid layer). */
  showGrid: boolean
  /** The terrain's triangle edges drawn over it (the Wireframe layer); textures and models stay. */
  wireframe: boolean
  /** The ground itself (off: only models, buildings, water and spawns; for working under or inside things). */
  showTerrain: boolean
  /** Height lines on the terrain: a thin one every 5 yards, a strong one every 25. */
  showContours: boolean
  /** Ground too steep to walk on tinted red. */
  showSlopes: boolean
  /** Each chunk tinted by its zone (AreaTable). */
  showAreas: boolean
  /** Chunks marked impassable tinted. */
  showImpass: boolean
  /** The ground effects near the camera: the grass, flowers and stones the client scatters over the ground. */
  showGroundEffects: boolean
  /** Saved camera spots per map id: a name and [x, y, z, yaw, pitch] (the bookmarks menu). */
  bookmarks: Record<string, { name: string; camera: number[] }[]>
}

/** Plugins (folders in the Plugins folder next to Oath Forge). */
export interface PluginSettings {
  /** The ids of the plugins that are turned on. */
  enabled: string[]
  /** Ask before turning a plugin on (until "Don't ask again"). */
  warnOnEnable: boolean
  /** The ids of the core plugins (the app's own tools) that are turned off; they are on by default. */
  coreDisabled: string[]
  /** The plugins made for an older Oath Forge that the user lets run: "<id>@<version>@<the app's series>". */
  runOld: string[]
}

/** Updates of the plugins, and what happens to those made for an older Oath Forge (renderer components/old-plugins.ts). */
export interface PluginUpdateSettings {
  /** Install the website's newer versions when the app starts. */
  auto: boolean
  /** Ask before running a plugin made for an older Oath Forge. */
  askOld: boolean
}

/** How the app looks: dark or light, and the colour of buttons, links and selections. */
export interface AppearanceSettings {
  theme: 'dark' | 'light'
  /** The accent colour as #rrggbb. Independent of the theme. */
  accentColor: string
}

export const DEFAULT_ACCENT_COLOR = '#f28c28'

/**
 * The game version the app is set up for: '' for the built-in TrinityCore 3.3.5, 'azerothcore' for the built-in AzerothCore
 * (shared/versions.ts), or a game version plugin's id.
 */
export interface GameVersionSettings {
  selected: string
  /** The database names last used with each version, put back when it is picked again. */
  databases: Record<string, VersionDatabases>
}

/** Which query set each plugin uses (plugin id → set id). A plugin that isn't listed uses the game version's set, or its default one. */
export interface PluginQuerySettings {
  selected: Record<string, string>
}

/** One value a plugin keeps in settings.json. */
export type SettingValue = string | number | boolean | null

/** The settings plugins declare (core.settings, plugin.json "settings"), by plugin id then setting key. */
export type PluginSettingValues = Record<string, Record<string, SettingValue>>

/** Takes the plugin settings out of a parsed file: plugin → key → plain value; anything else is dropped. */
export function normalizePluginSettings(raw: unknown): PluginSettingValues {
  const result: PluginSettingValues = {}
  if (typeof raw !== 'object' || raw === null) return result
  for (const [plugin, values] of Object.entries(raw)) {
    if (typeof values !== 'object' || values === null) continue
    const clean: Record<string, SettingValue> = {}
    for (const [key, value] of Object.entries(values))
      if (
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
      )
        clean[key] = value
    result[plugin] = clean
  }
  return result
}

/** The count of which tools are used, for the website's admin panel (main/usage.ts). */
export interface UsageSettings {
  share: boolean
  /** The user has been told of it. Nothing is counted before. */
  told: boolean
}

/** The order the user dragged the sidebar into (renderer layout/menu-order.ts). Empty: the app's own. */
export interface SidebarSettings {
  /** The groups' names. */
  groups: string[]
  /** The page ids, of all groups. */
  pages: string[]
}

export interface WindowSettings {
  /** null until the window has been moved or closed once; the OS then picks a position. */
  x: number | null
  y: number | null
  width: number
  height: number
  maximized: boolean
}

export interface Settings {
  mysql: MySqlSettings
  clientData: ClientDataSettings
  exports: ExportSettings
  appearance: AppearanceSettings
  creatureList: ListSortSettings
  itemList: ListSortSettings
  itemSetList: ListSortSettings
  gameobjectList: ListSortSettings
  lootList: ListSortSettings
  questList: ListSortSettings
  lootPage: LootPageSettings
  otherPage: OtherPageSettings
  /** Client → Noteworthy: the tab that was open last. */
  clientNoteworthyPage: OtherPageSettings
  npcTextList: ListSortSettings
  vendorList: ListSortSettings
  extendedCostList: ListSortSettings
  titleList: ListSortSettings
  professionList: ListSortSettings
  spellList: ListSortSettings
  titlePreview: TitlePreviewSettings
  dbcPage: DbcPageSettings
  modelView: ModelViewSettings
  displayList: ListSortSettings
  setMakerWeights: GearWeights
  setList: ListSortSettings
  displayFinder: DisplayFinderSettings
  mapView: MapViewSettings
  plugins: PluginSettings
  pluginUpdates: PluginUpdateSettings
  pluginQueries: PluginQuerySettings
  gameVersion: GameVersionSettings
  /** What plugins keep here: their own settings, shown on the Settings page under the plugin's name. */
  pluginSettings: PluginSettingValues
  usage: UsageSettings
  sidebar: SidebarSettings
  window: WindowSettings
}

export type SettingsSection = keyof Settings

export const defaultSettings: Settings = {
  mysql: {
    host: '127.0.0.1',
    port: 3306,
    user: 'root',
    password: '',
    authDatabase: 'auth',
    worldDatabase: 'world',
    charactersDatabase: 'characters',
    dbcDatabase: 'dbc',
    saveToSql: false,
    querySet: 'trinitycore-3.3.5'
  },
  exports: { path: '' },
  appearance: { theme: 'dark', accentColor: DEFAULT_ACCENT_COLOR },
  clientData: {
    dbcPath: '',
    customDbcExport: false,
    dbcExportPath: '',
    clientPath: '',
    customServerData: false,
    mapsPath: '',
    vmapsPath: '',
    mmapsPath: '',
    launchExe: '',
    clearCacheOnLaunch: false,
    closeRunningOnLaunch: false
  },
  creatureList: {
    sortBy: 'entry',
    descending: false
  },
  itemSetList: { sortBy: 'entry', descending: false },
  itemList: {
    sortBy: 'entry',
    descending: false
  },
  gameobjectList: {
    sortBy: 'entry',
    descending: false
  },
  lootList: {
    sortBy: 'entry',
    descending: false
  },
  questList: {
    sortBy: 'entry',
    descending: false
  },
  otherPage: {
    tab: 'npc-text'
  },
  clientNoteworthyPage: { tab: 'item-sets' },
  npcTextList: {
    sortBy: 'entry',
    descending: false
  },
  vendorList: {
    sortBy: 'entry',
    descending: false
  },
  extendedCostList: { sortBy: 'entry', descending: false },
  titleList: {
    sortBy: 'entry',
    descending: false
  },
  professionList: {
    sortBy: 'entry',
    descending: false
  },
  spellList: {
    sortBy: 'entry',
    descending: false
  },
  titlePreview: {
    name: 'Arthas',
    guild: '',
    gender: 0,
    color: '#4f9dff'
  },
  lootPage: {
    table: 'creature'
  },
  dbcPage: {
    tab: 'import-export',
    onlyChanged: false,
    updateDifferentItems: true
  },
  modelView: {
    visible: true,
    race: 1,
    gender: 0,
    rotate: false
  },
  displayList: {
    sortBy: 'entry',
    descending: false
  },
  setMakerWeights: { ...DEFAULT_WEIGHTS },
  setList: {
    sortBy: 'name',
    descending: false
  },
  displayFinder: {
    kind: 'creature'
  },
  mapView: {
    mapId: 1,
    cameras: {},
    viewDistance: DEFAULT_VIEW_DISTANCE,
    graphics: DEFAULT_GRAPHICS,
    customGraphics: {},
    moveSpeed: 200.6,
    invertMouse: false,
    showCreatures: true,
    showObjects: true,
    showNames: true,
    showPaths: false,
    showNavmesh: false,
    gameEvents: true,
    lighting: true,
    shadows: true,
    timeOfDay: 725,
    warnDeleteData: true,
    spawnPanelOpen: true,
    trayWidth: 312,
    foldedSections: [],
    showModels: true,
    showWmos: true,
    showWmoDoodads: true,
    showWater: true,
    fog: true,
    showGrid: false,
    wireframe: false,
    showTerrain: true,
    showContours: false,
    showSlopes: false,
    showAreas: false,
    showImpass: false,
    showGroundEffects: false,
    bookmarks: {}
  },
  plugins: {
    enabled: [],
    warnOnEnable: true,
    coreDisabled: [],
    runOld: []
  },
  pluginUpdates: { auto: false, askOld: true },
  pluginQueries: { selected: {} },
  gameVersion: { selected: '', databases: {} },
  pluginSettings: {},
  sidebar: { groups: [], pages: [] },
  usage: { share: true, told: false },
  window: {
    x: null,
    y: null,
    width: 1400,
    height: 900,
    maximized: false
  }
}

/** The DBC export folder the user set, or '' when exports go to the Exports folder's DBC folder. */
export function dbcExportFolder(c: Pick<ClientDataSettings, 'customDbcExport' | 'dbcExportPath'>): string {
  return c.customDbcExport ? c.dbcExportPath.trim() : ''
}

/** The appearance with a theme and colour that are valid: anything else becomes the default. */
export function normalizeAppearance(a: AppearanceSettings): AppearanceSettings {
  return {
    theme: a.theme === 'light' ? 'light' : 'dark',
    accentColor: /^#[0-9a-f]{6}$/i.test(a.accentColor) ? a.accentColor.toLowerCase() : DEFAULT_ACCENT_COLOR
  }
}
