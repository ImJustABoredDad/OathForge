import type { ItemPatch } from './item/modifier'
import type { CreatureListItem, CreatureRecord, CreatureUsage } from './creature/tables'
import type { GameObjectListItem, GameObjectRecord, GameObjectUsage } from './gameobject/tables'
import type { ConnectionTestResult } from './database'
import type {
  DbcExportOptions,
  DbcImportOptions,
  DbcJob,
  DbcStatus,
  ItemSyncOptions,
  ItemSyncStatus
} from './dbc-database'
import type { GearSetDraft } from './item/set-maker'
import type { ItemListItem, ItemRecord, ItemUsage } from './item/tables'
import type { ItemCard, LookupKind, LookupResult, ResolveResponse } from './lookups'
import type {
  CreatureTooltipInfo,
  DisplayDetails,
  DisplayKind,
  DisplayListItem,
  SetCatalog,
  DisplaySet,
  OutfitPiece,
  DisplayUser,
  ItemSceneOptions,
  ItemTooltipInfo,
  ItemTooltipRequest,
  M2Animation,
  M2Model,
  SceneResult,
  TextureData
} from './model'
import type { LogEntry } from './logs'
import type { LootListItem, LootRecord, LootTableId, LootUsage } from './loot/tables'
import type { BroadcastTextInfo, NpcTextListItem, NpcTextRecord, NpcTextUsage } from './npc-text/tables'
import type { VendorListItem, VendorRecord } from './npc-vendor/tables'
import type { ItemSetListItem, ItemSetRecord } from './item/set-tables'
import type { CostVendorUse, ExtendedCostListItem, ExtendedCostRecord } from './extended-cost/tables'
import type { CharTitleListItem, CharTitleRecord } from './title/tables'
import type { SpellIconItem, SpellListItem, SpellLists, SpellRecord, SpellUsage } from './spell/tables'
import type {
  ProfessionListItem,
  ProfessionRecord,
  ProfessionUsage,
  RecipeInfo,
  SkillSpell,
  SkillTier
} from './profession/tables'
import type { QuestListItem, QuestRecord, QuestUsage } from './quest/tables'
import type { MySqlSettings, Settings, SettingsSection } from './settings'
import type { RecordingResult, RecordingState } from './recording'
import type { UpdateInfo, UpdateProgress, UpdateResult } from './updates'
import type { Account } from './account'
import type { BugReport } from './bugs'
import type {
  LiquidFrames,
  MapListItem,
  MapObjects,
  ObjectDetails,
  ModelRef,
  GroundEffect,
  TerrainTile,
  WorldMapInfo,
  WorldTextureRequest,
  WorldWmo
} from './world'
import type { PluginFileCheck, PluginInfo, PluginQueryRequest, PluginTemplate, PluginWindowRequest } from './plugins'
import type { LibraryPlugin, PluginOffer, PluginRefusal } from './plugin-store'
import type { PluginQuerySetGroup, QuerySetInfo } from './queries'
import type { ExportFolders } from './exports'
import type { GroundSample, NavMeshTile, NavMode, ServerDataStatus, ServerPath } from './server-data'
import type {
  DeleteImpactItem,
  MapAreas,
  MinimapInfo,
  MinimapTile,
  NewMapInfo,
  NewMapOptions,
  MapDbcResult,
  NewMapResult,
  SpawnTemplate,
  TemplateListItem,
  TerrainEdit,
  TerrainSaveResult,
  MapLightsData,
  MapLightsEdit,
  SkyModel,
  LightPreset,
  WaypointAction,
  WorldEditResult,
  WorldEdits,
  GrayImage
} from './world-edit'

/** Channel names shared by the main process (ipcMain.handle) and the preload script. */
/**
 * The record editors. Each method is the channel `<prefix>:<method>`, which calls the repository
 * method of the same name with the same arguments (see main/ipc.ts and the preload).
 */
export const RECORD_APIS = {
  creatures: {
    prefix: 'creature',
    methods: ['list', 'load', 'save', 'changeId', 'create', 'delete', 'nextEntry', 'usage']
  },
  gameobjects: {
    prefix: 'gameobject',
    methods: ['list', 'load', 'save', 'changeId', 'create', 'delete', 'nextEntry', 'usage']
  },
  items: {
    prefix: 'item',
    methods: [
      'list',
      'load',
      'save',
      'changeId',
      'create',
      'createSet',
      'createSeries',
      'modifierRows',
      'applyModifiers',
      'delete',
      'nextEntry',
      'usage'
    ]
  },
  loot: { prefix: 'loot', methods: ['list', 'load', 'save', 'create', 'delete', 'nextEntry', 'usage'] },
  itemSets: { prefix: 'item-set', methods: ['listSets', 'load', 'save', 'create', 'delete', 'nextEntry', 'assigned'] },
  extendedCosts: {
    prefix: 'extended-cost',
    methods: ['listCosts', 'load', 'save', 'create', 'delete', 'nextEntry', 'vendors']
  },
  titles: { prefix: 'title', methods: ['list', 'load', 'save', 'create', 'delete', 'nextEntry'] },
  spells: {
    prefix: 'spell',
    methods: ['list', 'load', 'save', 'create', 'delete', 'nextEntry', 'usage', 'lists', 'icons']
  },
  professions: {
    prefix: 'profession',
    methods: [
      'list',
      'load',
      'save',
      'create',
      'delete',
      'nextEntry',
      'usage',
      'tiers',
      'nextSpellId',
      'recipeInfo',
      'skillSpells'
    ]
  },
  quests: { prefix: 'quest', methods: ['list', 'load', 'save', 'changeId', 'create', 'delete', 'nextEntry', 'usage'] },
  npcText: {
    prefix: 'npc-text',
    methods: ['list', 'load', 'save', 'changeId', 'create', 'delete', 'nextEntry', 'usage', 'broadcastTexts']
  },
  npcVendor: { prefix: 'npc-vendor', methods: ['list', 'load', 'save', 'create', 'delete', 'usage'] }
} as const satisfies { [K in keyof Api]?: { prefix: string; methods: readonly (keyof Api[K])[] } }

export type RecordApiName = keyof typeof RECORD_APIS

/** The record editors with a list(). */
export type ListApiName = {
  [K in RecordApiName]: 'list' extends (typeof RECORD_APIS)[K]['methods'][number] ? K : never
}[RecordApiName]

export const recordChannel = (prefix: string, method: string): string => `${prefix}:${method}`

export const IpcChannel = {
  listText: 'list:text',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  mysqlTest: 'mysql:test',
  dbcCheck: 'dbc:check',
  pickFolder: 'dialog:pick-folder',
  pickExe: 'dialog:pick-exe',
  saveImage: 'dialog:save-image',
  openImage: 'dialog:open-image',
  lookupResolve: 'lookup:resolve',
  lookupSearch: 'lookup:search',
  lookupItems: 'lookup:items',
  dbcDbStatus: 'dbc-db:status',
  dbcDbImport: 'dbc-db:import',
  dbcDbExport: 'dbc-db:export',
  dbcDbCompare: 'dbc-db:compare',
  dbcDbDelete: 'dbc-db:delete',
  dbcItemStatus: 'dbc-db:item-status',
  dbcItemSync: 'dbc-db:item-sync',
  clientCheck: 'client:check',
  clientLaunch: 'client:launch',
  modelCreature: 'model:creature',
  modelFile: 'model:file',
  modelItem: 'model:item',
  modelAnimation: 'model:animation',
  modelTexture: 'model:texture',
  tooltipItem: 'tooltip:item',
  tooltipCreature: 'tooltip:creature',
  displaySets: 'display:sets',
  displayGetSet: 'display:get-set',
  displayOutfit: 'display:outfit',
  displayList: 'display:list',
  displayDetails: 'display:details',
  displayScene: 'display:scene',
  displayUsers: 'display:users',
  worldMaps: 'world:maps',
  worldMap: 'world:map',
  worldTile: 'world:tile',
  /** The 3D view's own port to the world's files (shared/world-data.ts). */
  worldDataPort: 'world:data-port',
  worldModel: 'world:model',
  worldWmo: 'world:wmo',
  worldTexture: 'world:texture',
  worldTerrainTextures: 'world:terrain-textures',
  worldModelFiles: 'world:model-files',
  worldGroundEffects: 'world:ground-effects',
  worldSkyModels: 'world:sky-models',
  worldLightPresets: 'world:light-presets',
  worldNewUniqueIds: 'world:new-unique-ids',
  worldNewMapInfo: 'world:new-map-info',
  worldCreateMap: 'world:create-map',
  worldAddTiles: 'world:add-tiles',
  worldDeletedMaps: 'world:deleted-maps',
  worldRenameMap: 'world:rename-map',
  worldDeleteMap: 'world:delete-map',
  worldRestoreMap: 'world:restore-map',
  worldMinimapInfo: 'world:minimap-info',
  worldSaveMinimap: 'world:save-minimap',
  worldLiquid: 'world:liquid',
  worldObjects: 'world:objects',
  worldObjectDetails: 'world:object-details',
  worldAreas: 'world:areas',
  worldSpawnTemplate: 'world:spawn-template',
  worldTemplateList: 'world:template-list',
  exportFolders: 'exports:folders',
  logWrite: 'logs:write',
  logOpen: 'logs:open',
  logOpenFolder: 'logs:open-folder',
  worldSaveEdits: 'world:save-edits',
  worldWaypointActions: 'world:waypoint-actions',
  worldSaveTerrain: 'world:save-terrain',
  worldMapLights: 'world:map-lights',
  worldSaveLights: 'world:save-lights',
  worldDeleteImpact: 'world:delete-impact',
  serverDataStatus: 'server-data:status',
  serverDataHeights: 'server-data:heights',
  serverDataPath: 'server-data:path',
  serverDataNavmesh: 'server-data:navmesh',
  serverDataLineOfSight: 'server-data:line-of-sight',
  serverDataRaycast: 'server-data:raycast',
  pluginList: 'plugin:list',
  pluginSetEnabled: 'plugin:set-enabled',
  pluginOpenFolder: 'plugin:open-folder',
  pluginCreate: 'plugin:create',
  pluginWriteTypes: 'plugin:write-types',
  pluginReadData: 'plugin:read-data',
  pluginWriteData: 'plugin:write-data',
  pluginOpenWindow: 'plugin:open-window',
  pluginEmit: 'plugin:emit',
  pluginCheck: 'plugin:check',
  pluginQuery: 'plugin:query',
  pluginQuerySets: 'plugin:query-sets',
  pluginCopyQuerySet: 'plugin:copy-query-set',
  pluginQueryFolder: 'plugin:query-folder',
  pluginWriteFile: 'plugin:write-file',
  pluginNodeStart: 'plugin:node-start',
  pluginNodeStop: 'plugin:node-stop',
  pluginNodeCall: 'plugin:node-call',
  pluginDevTools: 'plugin:devtools',
  pluginLibrary: 'plugin:library',
  pluginInstall: 'plugin:install',
  pluginOffers: 'plugin:offers',
  pluginTakeLinked: 'plugin:take-linked',
  /** Main → main window: the website's Install button was pressed (ask plugins.linked() for which). */
  pluginLinked: 'plugin:linked',
  pluginCoreQueryProblem: 'plugin:core-query-problem',
  pluginUpdate: 'plugin:update',
  pluginUninstall: 'plugin:uninstall',
  pluginRefusal: 'plugin:refusal',
  pluginLapsed: 'plugin:lapsed',
  /** Main → every window: a file in a plugin's folder changed (sent with the plugin's id). */
  pluginChanged: 'plugin:changed',
  /** Main → every window: a plugin event (sent with name and data). */
  pluginEvent: 'plugin:event',
  queryList: 'query:list',
  queryOpenFolder: 'query:open-folder',
  recordingState: 'recording:state',
  recordingStart: 'recording:start',
  recordingStop: 'recording:stop',
  recordingOpenFolder: 'recording:open-folder',
  /** Main → every window: recording started, stopped or recorded a statement (sent with the RecordingState). */
  recordingChanged: 'recording:changed',
  /** Main → main window: it was asked to close while recording (the close was stopped). */
  recordingCloseRequested: 'recording:close-requested',
  accountGet: 'account:get',
  accountRefresh: 'account:refresh',
  accountLogin: 'account:login',
  accountSignup: 'account:signup',
  accountLogout: 'account:logout',
  /** Main → every window: someone signed in or out, or the account changed (sent with the Account or null). */
  accountChanged: 'account:changed',
  usageOpened: 'usage:opened',
  bugAbout: 'bug:about',
  bugLog: 'bug:log',
  bugSend: 'bug:send',
  updateCheck: 'update:check',
  updateInstall: 'update:install',
  updateCancel: 'update:cancel',
  updateFinished: 'update:finished',
  /** Main → the page that asked: how far the update's download is (sent with the UpdateProgress). */
  updateProgress: 'update:progress',
  /** Main → page: the DBC job changed (sent with the DbcJob). */
  dbcJobChanged: 'dbc-db:job-changed'
} as const

export interface DbcCheckResult {
  ok: boolean
  /** Required files that are missing from the folder. */
  missing: string[]
  error?: string
}

export interface ClientCheckResult {
  ok: boolean
  /** Archives found, e.g. 19. */
  archives: number
  error?: string
}

/** What the preload script exposes to the renderer as `window.api`. */
export interface Api {
  /**
   * What <name>.list(kind) gives, as JSON. The app reads its long lists this way: tens of thousands of rows passed as
   * objects are copied one by one on the window's thread, which stops it for up to a fifth of a second.
   */
  listText(name: ListApiName | 'displays', kind?: string): Promise<string>
  settings: {
    get(): Promise<Settings>
    /** Replaces one section, writes settings.json and returns the saved settings. */
    update<K extends SettingsSection>(section: K, value: Settings[K]): Promise<Settings>
  }
  mysql: {
    test(config: MySqlSettings): Promise<ConnectionTestResult>
  }
  dbc: {
    check(path: string): Promise<DbcCheckResult>
  }
  /** The client's archives: models, textures, icons (Settings → Data Settings → Client Folder). Only reads. */
  client: {
    check(path: string): Promise<ClientCheckResult>
    /**
     * Starts the client from its saved folder, or the program set in its place; first, when set,
     * closes the client already running from it and deletes its Cache folder. Error message, or null.
     */
    launch(): Promise<string | null>
    /** A creature display with its look and the given equipment (item entries: main hand, off hand, ranged). */
    creatureScene(displayId: number, equipment: number[]): Promise<SceneResult>
    /** An item display: alone (weapons…) or worn by a character (armor). */
    itemScene(displayId: number, inventoryType: number, options: ItemSceneOptions): Promise<SceneResult>
    /** Any model (.m2) or root WMO in the client's archives by path, a WMO with its default doodads. */
    fileScene(path: string): Promise<SceneResult>
    animation(modelPath: string, sequence: number): Promise<M2Animation | null>
    /** A BLP texture as RGBA; null when the file isn't in the archives. */
    texture(path: string): Promise<TextureData | null>
    itemTooltip(request: ItemTooltipRequest): Promise<ItemTooltipInfo | { unavailable: string }>
    creatureTooltip(factionTemplate: number): Promise<CreatureTooltipInfo | null>
  }
  /** The Display ID Finder: CreatureDisplayInfo / ItemDisplayInfo records. Only reads. */
  displays: {
    /** All armor appearances, each with its own Set Viewer ID. */
    sets(): Promise<SetCatalog>
    /** Look up a Set Viewer ID. Each piece includes entry, displayId, slot and inventoryType. Unknown IDs return null. */
    getSet(id: number): Promise<DisplaySet | null>
    outfit(pieces: OutfitPiece[], options: ItemSceneOptions): Promise<SceneResult>
    list(kind: DisplayKind): Promise<DisplayListItem[]>
    details(kind: DisplayKind, id: number): Promise<DisplayDetails | null>
    /** The display's model; items are shown alone or worn, as their file names suggest. */
    scene(kind: DisplayKind, id: number, options: ItemSceneOptions): Promise<SceneResult>
    /** Creatures (modelid1–4), items (displayid) or game objects (displayId) in the world database that use it. */
    users(kind: DisplayKind, id: number): Promise<DisplayUser[]>
  }
  /** The Map page: whole maps from the client's archives. Only reads. */
  world: {
    /** Map.dbc records that have a WDT, by id. */
    maps(): Promise<MapListItem[] | { unavailable: string }>
    /** Opens a map: which tiles exist, its lighting, area and liquid names. Call before tile(). */
    map(id: number): Promise<WorldMapInfo | { unavailable: string }>
    /** One ADT of an opened map; null when the file isn't there. */
    tile(mapId: number, x: number, y: number): Promise<TerrainTile | null>
    /** An M2 placed in the world (geometry, textures, bones for the still pose). */
    model(ref: ModelRef): Promise<M2Model>
    wmo(path: string): Promise<WorldWmo>
    /** A texture at the mip level that fits maxSize; null when the file isn't in the archives. */
    texture(request: WorldTextureRequest): Promise<TextureData | null>
    /** The terrain textures in the client's archives (Tileset\…\*.blp), for edit mode's texture brush; empty without a file list. */
    terrainTextures(): Promise<string[]>
    /** The models (.m2) and WMOs (root files) under World\\ in the client's archives, for edit mode's object tool; empty without a file list. */
    modelFiles(): Promise<string[]>
    /** The ground effects of GroundEffectTexture.dbc that scatter something (rows that scatter the same are one entry). */
    groundEffects(): Promise<GroundEffect[]>
    /** The client's sky models: LightSkybox.dbc's (records with the same model and flags once) and those in Environments\\Stars it doesn't list. */
    skyModels(): Promise<SkyModel[]>
    /** The Lights tool's presets: the client's own zone lights (shared/light-presets.ts); ones it hasn't got are left out. */
    lightPresets(): Promise<LightPreset[]>
    /** uniqueIds for new placed models or WMOs of an opened map: above every one in its ADTs and every one handed out before (0: only reads the map's, so later calls are quick). */
    newUniqueIds(mapId: number, count: number): Promise<number[]>
    /** What the new-map wizard starts from: the next free map id, the folder names in use and where the files go. */
    newMapInfo(): Promise<NewMapInfo>
    /** Creates a map (Create in the new-map wizard): flat ADTs, WDT and WDL in the Maps export folder, Map.dbc with its row in the DBC export folder. */
    createMap(options: NewMapOptions): Promise<NewMapResult>
    /** Adds flat tiles (y * 64 + x) to an opened map: new ADTs, and copies of its WDT and WDL, in the Maps export folder. */
    addTiles(mapId: number, tiles: number[], height: number, texture: string): Promise<NewMapResult>
    /** Maps deleted from the exported Map.dbc that the DBC folder or the client still has (restoreMap brings them back). */
    deletedMaps(): Promise<MapListItem[]>
    /** Gives any map another name, in Map.dbc in the DBC export folder. `writeDbcFolder`: needed when that is the DBC folder (NewMapInfo.dbcIsSource). */
    renameMap(id: number, name: string, writeDbcFolder?: boolean): Promise<MapDbcResult>
    /** Deletes any map: its row from Map.dbc in the DBC export folder, and its files in the Maps export folder (to the Recycle Bin). The client's files and the world database stay as they are. Asks nothing: ask the user first. */
    deleteMap(id: number, writeDbcFolder?: boolean): Promise<MapDbcResult>
    /** Puts a deleted map's row back, as the DBC folder or the client has it. */
    restoreMap(id: number, writeDbcFolder?: boolean): Promise<MapDbcResult>
    /** An opened map's tiles and the ones with an edited copy in the Maps export folder, for the minimap tool. */
    minimapInfo(mapId: number): Promise<MinimapInfo>
    /** Writes minimap pictures (256 × 256 RGBA, north up) as the client's BLPs, and md5translate.trs, to the Maps export folder. */
    saveMinimap(mapId: number, tiles: MinimapTile[]): Promise<TerrainSaveResult>
    /** Every frame of a liquid's animated texture (LiquidType.dbc's pattern); null when there is none. */
    liquid(pattern: string): Promise<LiquidFrames | null>
    /** Creatures, game objects and waypoint paths of a map, from the world database (reads only). */
    objects(mapId: number): Promise<MapObjects>
    /** One creature or game object with its waypoints, for the info panel (reads only). */
    objectDetails(kind: 'creature' | 'gameobject', guid: number): Promise<ObjectDetails | null>
    /**
     * The zones and areas on an opened map's terrain, with a spot in each (reads every ADT once and keeps what it
     * found until the client's files change). `background`: give way to everything else the map reads; asking again
     * without it speeds a read in progress up.
     */
    areas(mapId: number, background?: boolean): Promise<MapAreas>
    /** A creature or game object template's name and model, to spawn it (reads only). */
    spawnTemplate(kind: 'creature' | 'gameobject', entry: number): Promise<SpawnTemplate | null>
    /** A page of templates for the entity tray, by entry (reads only). */
    templateList(
      kind: 'creature' | 'gameobject',
      query: string,
      descending: boolean,
      offset: number,
      limit: number
    ): Promise<TemplateListItem[]>
    /** Writes the Map editor's changes in one transaction (the Save button). */
    saveEdits(edits: WorldEdits): Promise<WorldEditResult>
    /** The waypoint_scripts ids a waypoint's action can be, each in words. */
    waypointActions(): Promise<WaypointAction[]>
    /**
     * Edit mode's Save: writes the edited terrain tiles of an opened map as ADT files to the Maps export folder
     * (never into the client's own files). The ADT is the tile as the Editor last read it with only its heights and
     * normals changed; every other chunk of it comes through untouched.
     */
    saveTerrain(mapId: number, tiles: TerrainEdit[]): Promise<TerrainSaveResult>
    /** Edit mode's light editor: a map's Light.dbc records and the colour bands they use (export copies first). */
    mapLights(mapId: number): Promise<MapLightsData>
    /**
     * Writes a map's lights to Light.dbc and the given bands to LightIntBand.dbc (and changed skies to
     * LightParams.dbc and LightSkybox.dbc) in the DBC export folder (never
     * the DBC folder unless the export folder is it and writeDbcFolder is set). ids: each light's id, in order.
     */
    saveLights(mapId: number, edit: MapLightsEdit): Promise<{ files: string[]; ids: number[] }>
    /** What else is stored for spawns about to be deleted (waypoints, formations, scripts…). Read only. */
    deleteImpact(deleted: WorldEdits['deleted']): Promise<DeleteImpactItem[]>
  }
  /** The server's maps, vmaps and mmaps (its Data folder): ground heights, collision, navigation. Only reads. */
  serverData: {
    /** The folder in use and which kinds of data `mapId` has there. */
    status(mapId: number | null): Promise<ServerDataStatus>
    /** The ground under each [x, y, z] (server coordinates), judged from its height like the server does. */
    heights(mapId: number, points: [number, number, number][], depth?: number): Promise<GroundSample[]>
    /** A navmesh path between two points: what the server's PathGenerator would walk. */
    path(
      mapId: number,
      from: [number, number, number],
      to: [number, number, number],
      mode: NavMode,
      /** Add points along the path at this spacing (yards), on the ground; 0: just the corners. */
      step?: number
    ): Promise<ServerPath>
    /** One mmap tile's polygons for drawing (the tile numbers of the file names); null when there is none. */
    navmesh(mapId: number, gx: number, gy: number): Promise<NavMeshTile | null>
    /** Where the segment a→b first meets a building (0–1 of the way), or null when clear. Terrain isn't included. */
    raycast(mapId: number, a: [number, number, number], b: [number, number, number]): Promise<number | null>
    /** Whether a straight line between two points is clear of buildings. */
    lineOfSight(mapId: number, a: [number, number, number], b: [number, number, number]): Promise<boolean>
  }
  /** The log files (logs folder next to the app). Plugins: use core.logger, which writes to the plugin's own file. */
  logs: {
    /** Adds an entry to the app's log, or to a plugin's. */
    write(entry: LogEntry): Promise<void>
    /** Opens OathForge.log. */
    open(): Promise<void>
    /** Opens the logs folder in Explorer. */
    openFolder(): Promise<void>
  }
  /** Where exports go: the main Exports folder, Sessions and DBC (the folders actually in use). */
  exportFolders(): Promise<ExportFolders>
  dialog: {
    /** Returns the chosen folder, or null when cancelled. */
    pickFolder(title: string, defaultPath?: string): Promise<string | null>
    /** Returns the chosen program (.exe), or null when cancelled. */
    pickExe(title: string, defaultPath?: string): Promise<string | null>
    /** Asks where to save a grey picture and writes it as PNG; returns the path, or null when cancelled. */
    saveImage(title: string, defaultName: string, image: GrayImage): Promise<string | null>
    /** Asks for a PNG picture and reads it as grey (colours become their brightness); null when cancelled. */
    openImage(title: string): Promise<(GrayImage & { name: string }) | null>
  }
  creatures: {
    /** Every creature (entry, name, subname, levels, rank). */
    list(): Promise<CreatureListItem[]>
    load(entry: number): Promise<CreatureRecord | null>
    /** Writes all three tables in one transaction and returns the saved record. */
    save(record: CreatureRecord): Promise<CreatureRecord>
    changeId(from: number, to: number): Promise<CreatureRecord>
    /** Inserts a new creature, either blank or copied from `copyFrom` (all three tables). */
    create(entry: number, name: string, copyFrom?: number): Promise<CreatureRecord>
    delete(entry: number, deleteSpawns: boolean): Promise<void>
    nextEntry(): Promise<number>
    usage(entry: number): Promise<CreatureUsage>
  }
  gameobjects: {
    /** Every game object (entry, name, type, display). */
    list(): Promise<GameObjectListItem[]>
    load(entry: number): Promise<GameObjectRecord | null>
    /** Writes both tables in one transaction and returns the saved record. */
    save(record: GameObjectRecord): Promise<GameObjectRecord>
    changeId(from: number, to: number): Promise<GameObjectRecord>
    /** Inserts a new game object, either blank or copied from `copyFrom` (both tables). */
    create(entry: number, name: string, copyFrom?: number): Promise<GameObjectRecord>
    delete(entry: number, deleteSpawns: boolean): Promise<void>
    nextEntry(): Promise<number>
    usage(entry: number): Promise<GameObjectUsage>
  }
  items: {
    /** Every item (entry, name, quality, levels, class, slot). */
    list(): Promise<ItemListItem[]>
    load(entry: number): Promise<ItemRecord | null>
    save(record: ItemRecord): Promise<ItemRecord>
    changeId(from: number, to: number): Promise<ItemRecord>
    /** Creates eight new weighted armor items in one transaction. */
    createSet(draft: GearSetDraft): Promise<ItemRecord[]>
    createSeries(records: ItemRecord[]): Promise<ItemRecord[]>
    modifierRows(entries: number[]): Promise<ItemPatch['before'][]>
    applyModifiers(patches: ItemPatch[]): Promise<number>
    /** Inserts a new item, either with default values or copied from `copyFrom`. */
    create(entry: number, name: string, copyFrom?: number): Promise<ItemRecord>
    delete(entry: number): Promise<void>
    nextEntry(): Promise<number>
    /** Where the item is used: loot tables, vendors, creature equipment. */
    usage(entry: number): Promise<ItemUsage>
  }
  /** The *_loot_template tables; every call names the table. */
  loot: {
    /** Every Entry of the table with its row count and what uses it. */
    list(table: LootTableId): Promise<LootListItem[]>
    load(table: LootTableId, entry: number): Promise<LootRecord | null>
    /** Replaces all rows of the entry in one transaction and returns them as saved. */
    save(table: LootTableId, record: LootRecord): Promise<LootRecord>
    /**
     * Without `copyFrom`: returns an empty, unsaved entry (rows are written by Save).
     * With `copyFrom`: copies that entry's rows to the new entry.
     */
    create(table: LootTableId, entry: number, copyFrom?: number): Promise<LootRecord>
    delete(table: LootTableId, entry: number): Promise<void>
    nextEntry(table: LootTableId): Promise<number>
    usage(table: LootTableId, entry: number): Promise<LootUsage>
  }
  /** ItemSet.dbc in the DBC database (Client → Noteworthy → Item Sets). Saving pieces also sets item_template.itemset. */
  itemSets: {
    listSets(): Promise<ItemSetListItem[]>
    load(id: number): Promise<ItemSetRecord | null>
    save(record: ItemSetRecord): Promise<ItemSetRecord>
    create(id: number, name: string, copyFrom?: number): Promise<ItemSetRecord>
    delete(id: number): Promise<void>
    nextEntry(): Promise<number>
    /** Items whose item_template.itemset is this set. */
    assigned(id: number): Promise<number[]>
  }
  /** ItemExtendedCost.dbc in the DBC database (Client → Noteworthy → Extended Costs): vendor prices. */
  extendedCosts: {
    listCosts(): Promise<ExtendedCostListItem[]>
    load(id: number): Promise<ExtendedCostRecord | null>
    save(record: ExtendedCostRecord): Promise<ExtendedCostRecord>
    create(id: number, name: string, copyFrom?: number): Promise<ExtendedCostRecord>
    delete(id: number): Promise<void>
    nextEntry(): Promise<number>
    /** The npc_vendor listings that use this cost. */
    vendors(id: number): Promise<CostVendorUse[]>
  }
  /** CharTitles.dbc in the DBC database (DBC page, Titles tab). */
  titles: {
    list(): Promise<CharTitleListItem[]>
    load(id: number): Promise<CharTitleRecord | null>
    save(record: CharTitleRecord): Promise<CharTitleRecord>
    /** New: `name` as both titles; Duplicate: a copy of `copyFrom`. Both get the first free bit index. */
    create(id: number, name: string, copyFrom?: number): Promise<CharTitleRecord>
    delete(id: number): Promise<void>
    nextEntry(): Promise<number>
  }
  /** Spell.dbc in the DBC database (Spells page). */
  spells: {
    list(): Promise<SpellListItem[]>
    load(id: number): Promise<SpellRecord | null>
    save(record: SpellRecord): Promise<SpellRecord>
    /** New: a spell named `name` with the usual defaults; Duplicate: a copy of `copyFrom`. */
    create(id: number, name: string, copyFrom?: number): Promise<SpellRecord>
    delete(id: number): Promise<void>
    nextEntry(): Promise<number>
    usage(id: number): Promise<SpellUsage>
    /** The rows of the small tables the dropdowns use (cast times, durations, ranges, radii, focus objects). */
    lists(): Promise<SpellLists>
    /** Every SpellIcon.dbc row. */
    icons(): Promise<SpellIconItem[]>
  }
  /** SkillLine.dbc, SkillLineAbility.dbc, SkillRaceClassInfo.dbc and the recipe spells in the DBC database (Skills page). */
  professions: {
    list(): Promise<ProfessionListItem[]>
    load(id: number): Promise<ProfessionRecord | null>
    /** Writes the skill, its recipes and race/class rows, and the recipe spells in `record.spells`. */
    save(record: ProfessionRecord): Promise<ProfessionRecord>
    /** New: a profession named `name`; Duplicate: a copy of `copyFrom` without its recipes. */
    create(id: number, name: string, copyFrom?: number): Promise<ProfessionRecord>
    delete(id: number): Promise<void>
    nextEntry(): Promise<number>
    usage(id: number): Promise<ProfessionUsage>
    /** SkillTiers.dbc: the values of each tier's ranks. */
    tiers(): Promise<SkillTier[]>
    /** The next free spell id. */
    nextSpellId(): Promise<number>
    /** What the spells make and need (spells not in the database are left out). */
    recipeInfo(ids: number[]): Promise<RecipeInfo[]>
    /** The spells that teach the skill's ranks (they have the Skill effect for it). */
    skillSpells(skill: number): Promise<SkillSpell[]>
  }
  /** quest_template and the quest tables around it (Quests page). */
  quests: {
    /** Every quest: ID, title, levels, zone or sort. */
    list(): Promise<QuestListItem[]>
    load(id: number): Promise<QuestRecord | null>
    /** Writes every table of the quest in one transaction. */
    save(record: QuestRecord): Promise<QuestRecord>
    changeId(from: number, to: number): Promise<QuestRecord>
    /** A new quest titled `name`, or a copy of every table of `copyFrom`. */
    create(id: number, name: string, copyFrom?: number): Promise<QuestRecord>
    /** Deletes the quest from every quest table (with its map markers and translations). */
    delete(id: number): Promise<void>
    nextEntry(): Promise<number>
    /** Other quests that point at it. */
    usage(id: number): Promise<QuestUsage>
  }
  /** npc_text (Noteworthy page). */
  npcText: {
    /** Every row: ID, its first text, how many gossip menus show it. */
    list(): Promise<NpcTextListItem[]>
    load(id: number): Promise<NpcTextRecord | null>
    save(record: NpcTextRecord): Promise<NpcTextRecord>
    changeId(from: number, to: number): Promise<NpcTextRecord>
    /** Inserts a row of defaults, or a copy of `copyFrom`. `name` is unused. */
    create(id: number, name: string, copyFrom?: number): Promise<NpcTextRecord>
    /** Deletes the row and its npc_text_locale rows. */
    delete(id: number): Promise<void>
    nextEntry(): Promise<number>
    /** gossip_menu rows that show the text. */
    usage(id: number): Promise<NpcTextUsage>
    /** broadcast_text rows, to compare with the texts. */
    broadcastTexts(ids: number[]): Promise<BroadcastTextInfo[]>
  }
  /** npc_vendor: the items each creature sells (Noteworthy page). */
  npcVendor: {
    /** Every creature with npc_vendor rows, with how many. */
    list(): Promise<VendorListItem[]>
    load(entry: number): Promise<VendorRecord | null>
    /** Rewrites the vendor's rows (and the creature's NPC flags) in one transaction. */
    save(record: VendorRecord): Promise<VendorRecord>
    /** An empty list for a creature that sells nothing yet, or a copy of `copyFrom`'s rows. `name` is unused. */
    create(entry: number, name: string, copyFrom?: number): Promise<VendorRecord>
    /** Removes the vendor's items (the creature is kept); returns how many. */
    delete(entry: number): Promise<number>
    /** Vendors that include this vendor's list. */
    usage(entry: number): Promise<{ includedBy: number[] }>
  }
  lookups: {
    resolve(kind: LookupKind, ids: (number | string)[]): Promise<ResolveResponse>
    search(kind: LookupKind, query: string): Promise<LookupResult[]>
    /** Name, quality, icon and slot of items (item_template), for list rows; missing ids are left out. */
    items(ids: number[]): Promise<ItemCard[]>
  }
  /** The DBC database: DBC files imported into MySQL and exported back. */
  dbcDatabase: {
    /** What's imported and exported; only reads. */
    status(): Promise<DbcStatus>
    /** The import, export, compare and delete calls start a job and return at once; follow it with onJob. */
    import(options: DbcImportOptions): Promise<DbcJob>
    export(options: DbcExportOptions): Promise<DbcJob>
    /** Builds the files from the database in memory and compares them with the DBC folder. Writes nothing. */
    compare(tables?: string[]): Promise<DbcJob>
    /** Drops the whole DBC database. */
    delete(): Promise<DbcJob>
    /** Compares item_template with Item.dbc's table; only reads. */
    itemStatus(): Promise<ItemSyncStatus>
    /** Writes item_template's values into Item.dbc's table (a job). */
    syncItems(options: ItemSyncOptions): Promise<DbcJob>
    /** Calls back every time the job changes; returns a function that stops it. */
    onJob(callback: (job: DbcJob) => void): () => void
  }
  /** Plugins: folders in the Plugins folder (see plugin-api.ts). */
  plugins: {
    list(): Promise<PluginInfo[]>
    setEnabled(id: string, on: boolean): Promise<void>
    /** Opens the plugins folder, or one plugin's folder, in Explorer. */
    openFolder(id?: string): Promise<void>
    /** A new plugin from a template; returns its id. */
    create(name: string, template: PluginTemplate): Promise<string>
    /** Rewrites core.d.ts in the plugin's folder. */
    writeTypes(id: string): Promise<void>
    readData(id: string): Promise<unknown>
    writeData(id: string, value: unknown): Promise<void>
    openWindow(request: PluginWindowRequest): Promise<void>
    /** Sends an event to every window (this one included). */
    emit(event: string, data?: unknown): Promise<void>
    onEvent(callback: (event: string, data: unknown) => void): () => void
    /** Checks plugin.json, the files and the scripts' syntax (reads only). */
    check(id: string): Promise<PluginFileCheck>
    /** Raw SQL for plugins (core.database), or named statements of a plugin's query set (core.database.queries). */
    query(request: PluginQueryRequest): Promise<unknown>
    /** The query sets of every plugin that ships some, with the one in use. */
    querySets(): Promise<PluginQuerySetGroup[]>
    /** What is wrong with the query files the app and its core plugins run (the game version decides which), or null. */
    coreQueryProblem(): Promise<string | null>
    /** Writes a copy of the plugin's default query set (custom.sql in its queries folder) to change; returns its path. */
    copyQuerySet(id: string): Promise<string>
    /** Opens the plugin's queries folder in Explorer. */
    openQueryFolder(id: string): Promise<void>
    /** Writes a text file inside the plugin's folder. */
    writeFile(id: string, path: string, text: string): Promise<void>
    /** Starts the plugin's node script when it has one and it isn't running (or when restart is true). */
    nodeStart(id: string, restart: boolean): Promise<void>
    nodeStop(id: string): Promise<void>
    nodeCall(id: string, name: string, args: unknown[]): Promise<unknown>
    /** Every plugin the website offers, next to the installed version. `fresh`: not the list of a few minutes ago. */
    library(fresh?: boolean): Promise<LibraryPlugin[]>
    /** Downloads a plugin of the website into the plugins folder; it stays off. */
    install(id: string): Promise<void>
    /** The installed plugins the website offers, with its version of them. `fresh`: not the list of a few minutes ago. */
    offers(fresh?: boolean): Promise<PluginOffer[]>
    /** Downloads the website's version of an installed plugin and puts it in place of the one that is there. */
    update(id: string): Promise<void>
    /** Turns a plugin off and moves its folder to the Recycle Bin; its settings and stored data stay. */
    uninstall(id: string): Promise<void>
    /** Why a plugin may not be turned on (a subscription plugin without a subscription), or null. */
    refusal(id: string): Promise<string | null>
    /** The subscription plugins that are on but no longer may be. */
    lapsed(): Promise<PluginRefusal[]>
    /** The plugin the website's Install button asked for, or null. Told once. */
    linked(): Promise<string | null>
    /** Calls back when that button was pressed while the app runs. */
    onLinked(callback: () => void): () => void
    /** Opens the developer tools of the window that asks. */
    devTools(): Promise<void>
    /** Calls back when a file in a plugin's folder changes (with the plugin's id). */
    onChanged(callback: (id: string) => void): () => void
  }
  /** The Record button: records the SQL that changes the world database, written out on stop. */
  recording: {
    state(): Promise<RecordingState>
    start(): Promise<RecordingState>
    /** Stops and writes the session folder (<Exports>\Sessions). */
    stop(): Promise<RecordingResult>
    /** Opens a session folder, or the sessions folder, in Explorer. */
    openFolder(path?: string): Promise<void>
    onChange(callback: (state: RecordingState) => void): () => void
    /** The main window was asked to close while recording (main stopped the close). */
    onCloseRequested(callback: () => void): () => void
  }
  /** The Oath Forge account, the same one as on the website (shared/account.ts). Its session never reaches the page. */
  account: {
    /** The account signed in, or null; without asking the website. */
    get(): Promise<Account | null>
    /** Asks the website whether the account is still signed in, and for its details. */
    refresh(): Promise<Account | null>
    login(email: string, password: string): Promise<void>
    /** Makes an account and signs in to it. */
    signup(name: string, email: string, password: string): Promise<void>
    /** Signs out here, or with `everywhere` on every device. */
    logout(everywhere?: boolean): Promise<void>
    onChange(callback: (account: Account | null) => void): () => void
  }
  /** Which tools are used (main/usage.ts): the app frame says what each window shows. */
  usage: {
    /** `tool`: a core plugin's or plugin's id, '' for the app's own pages. */
    opened(tool: string): Promise<void>
  }
  /** Bug reports to the website (main/bugs.ts), from the sidebar's Report a Bug. */
  bugs: {
    /** What goes with every report: the app's version, and Windows' with the game version. */
    about(): Promise<{ version: string; system: string }>
    /** The end of the app's log as a report may hold it, without the user's own folder in it. */
    log(): Promise<string>
    /** Sends a report as the signed-in account, or as nobody. Only for what the user asked to send. */
    send(report: BugReport): Promise<void>
  }
  /** Newer versions of the app (shared/updates.ts). The app looks for one when it starts. */
  updates: {
    /** The newer version, or null when this one is the newest (always null when run from source). */
    check(): Promise<UpdateInfo | null>
    /** Downloads the version check() found, then closes the app, installs it and starts the app again. */
    install(): Promise<void>
    /** Stops the download. */
    cancel(): Promise<void>
    /** How the update before this start went; null when there was none or it was told already. */
    finished(): Promise<UpdateResult | null>
    onProgress(callback: (progress: UpdateProgress) => void): () => void
  }
  /** SQL query sets (see main/database/queries.ts); the one in use is settings.mysql.querySet. */
  queries: {
    list(): Promise<QuerySetInfo[]>
    /** Writes the built-in set to <id>.sql in the queries folder; returns the file's path. */
    openFolder(): Promise<void>
  }
}
