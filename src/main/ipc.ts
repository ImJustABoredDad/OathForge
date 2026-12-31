import { BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { decodeGrayPng, encodeGrayPng } from './client/png'
import { exportFolders } from './exports'
import { openFolder } from './open-path'
import { recorder } from './database/recorder'
import type { GameObjectRepository } from './database/gameobjects'
import { IpcChannel, RECORD_APIS, recordChannel, type ListApiName, type RecordApiName } from '@shared/ipc'
import type { LookupKind } from '@shared/lookups'
import type { MySqlSettings, Settings, SettingsSection } from '@shared/settings'
import { testConnection } from './database/connection-test'
import type { CreatureRepository } from './database/creatures'
import type { ItemRepository } from './database/items'
import type { LootRepository } from './database/loot'
import type { QuestRepository } from './database/quests'
import type { NpcTextRepository } from './database/npc-text'
import type { NpcVendorRepository } from './database/npc-vendor'
import type { ItemSetRepository } from './dbc/item-sets'
import type { ExtendedCostRepository } from './dbc/extended-costs'
import type { CharTitleRepository } from './dbc/titles'
import type { ProfessionRepository } from './dbc/professions'
import type { SpellRepository } from './dbc/spells'
import type { DbcDatabase } from './dbc/database'
import type { DbcExportOptions, DbcImportOptions, ItemSyncOptions } from '@shared/dbc-database'
import type { DisplayKind, OutfitPiece, ItemSceneOptions, ItemTooltipRequest } from '@shared/model'
import type { DisplayCatalog } from './client/displays'
import type { DisplayRepository } from './database/displays'
import { ClientData } from './dbc/client-data'
import { ClientFiles, ClientFilesUnavailable, createClientFiles } from './client/client-files'
import { launchClient } from './client/launch'
import type { ModelService } from './client/models'
import type { Tooltips } from './client/tooltips'
import type { Lookups } from './lookups'
import type { WorldService } from './world/service'
import type { WorldWorkers } from './world/workers'
import type { ServerDataThread } from './server-data/thread'
import type { NavMode } from '@shared/server-data'
import type { MapObjectRepository } from './world/objects'
import { serveWorldData } from './world/data-port'
import type { ModelRef, WorldTextureRequest } from '@shared/world'
import type { GrayImage, MapLightsEdit, MinimapTile, NewMapOptions, TerrainEdit, WorldEdits } from '@shared/world-edit'
import type { SettingsStore } from './settings/store'
import type { CoreBackends } from './core-backends'
import type { VersionService } from './versions'
import type { PluginHost } from './plugins/host'
import type { PluginStore } from './plugins/store'
import type { AppLinks } from './app-links'
import type { QueryCatalog } from './database/queries'
import type { UpdateService } from './updates/service'
import type { AccountService } from './account/service'
import type { BugReport } from '@shared/bugs'
import type { BugReports } from './bugs'
import type { UsageService } from './usage'
import type { PluginQueryRequest, PluginTemplate, PluginWindowRequest } from '@shared/plugins'
import { errorText } from '@shared/text'
import type { LogEntry } from '@shared/logs'
import { logFromWindow, openLogs } from './logs'
import { CORE_QUERY_PREFIXES } from '@shared/core-plugins'

export interface Services {
  settings: SettingsStore
  backends: CoreBackends
  versions: VersionService
  creatures: CreatureRepository
  gameobjects: GameObjectRepository
  items: ItemRepository
  loot: LootRepository
  quests: QuestRepository
  npcText: NpcTextRepository
  npcVendor: NpcVendorRepository
  itemSets: ItemSetRepository
  extendedCosts: ExtendedCostRepository
  titles: CharTitleRepository
  professions: ProfessionRepository
  spells: SpellRepository
  lookups: Lookups
  dbcDatabase: DbcDatabase
  models: ModelService
  tooltips: Tooltips
  displays: DisplayCatalog
  displayUsers: DisplayRepository
  world: WorldService
  worldWorkers: WorldWorkers
  serverData: ServerDataThread
  mapObjects: MapObjectRepository
  plugins: PluginHost
  pluginStore: PluginStore
  links: AppLinks
  updates: UpdateService
  account: AccountService
  usage: UsageService
  bugs: BugReports
  queries: QueryCatalog
}

/** Every IPC handler lives here, one per channel in IpcChannel. */
export function registerIpc({
  settings,
  backends,
  versions,
  creatures,
  gameobjects,
  items,
  loot,
  quests,
  npcText,
  npcVendor,
  itemSets,
  extendedCosts,
  titles,
  professions,
  spells,
  lookups,
  dbcDatabase,
  models,
  tooltips,
  displays,
  displayUsers,
  mapObjects,
  world,
  worldWorkers,
  serverData,
  plugins,
  pluginStore,
  links,
  updates,
  account,
  usage,
  bugs,
  queries
}: Services): void {
  ipcMain.handle(IpcChannel.settingsGet, () => settings.get())
  ipcMain.handle(IpcChannel.settingsUpdate, async (_e, section: SettingsSection, value: Settings[SettingsSection]) => {
    const result = await settings.update(section, value)
    // The window frame and the native controls follow the theme.
    if (section === 'appearance') nativeTheme.themeSource = result.appearance.theme
    // A core plugin turned off lets go of what its services hold.
    if (section === 'plugins') backends.sync()
    // A plugin turned on or off, or another game version picked: the file readers follow.
    if (section === 'plugins' || section === 'pluginUpdates' || section === 'gameVersion') await versions.sync()
    return result
  })

  ipcMain.handle(IpcChannel.mysqlTest, (_e, config: MySqlSettings) => testConnection(config))
  ipcMain.handle(IpcChannel.dbcCheck, (_e, path: string) => ClientData.check(path))
  ipcMain.handle(IpcChannel.pickFolder, async (e, title: string, defaultPath?: string) => {
    const window = BrowserWindow.fromWebContents(e.sender)
    const options = { title, defaultPath: defaultPath || undefined, properties: ['openDirectory' as const] }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(IpcChannel.pickExe, async (e, title: string, defaultPath?: string) => {
    const window = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: String(title),
      defaultPath: defaultPath || undefined,
      properties: ['openFile' as const],
      filters: [{ name: 'Programs', extensions: ['exe'] }]
    }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(IpcChannel.saveImage, async (e, title: string, defaultName: string, image: GrayImage) => {
    const window = BrowserWindow.fromWebContents(e.sender)
    const png = encodeGrayPng({ ...image, data: Uint16Array.from(image.data) })
    const options = {
      title: String(title),
      defaultPath: basename(String(defaultName || 'picture.png')),
      filters: [{ name: 'PNG picture', extensions: ['png'] }]
    }
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    await writeFile(result.filePath, png)
    return result.filePath
  })
  ipcMain.handle(IpcChannel.openImage, async (e, title: string) => {
    const window = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: String(title),
      properties: ['openFile' as const],
      filters: [{ name: 'PNG picture', extensions: ['png'] }]
    }
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : result.filePaths[0]
    if (!path) return null
    return { ...decodeGrayPng(await readFile(path)), name: basename(path) }
  })

  // Every record editor's channels: list, load, save, create, delete, nextEntry…
  const records = {
    creatures,
    gameobjects,
    items,
    loot,
    quests,
    itemSets,
    extendedCosts,
    titles,
    professions,
    spells,
    npcText,
    npcVendor
  }
  for (const [api, { prefix, methods }] of Object.entries(RECORD_APIS)) {
    const repo = records[api as RecordApiName] as unknown as Record<string, (...args: unknown[]) => unknown>
    for (const method of methods) ipcMain.handle(recordChannel(prefix, method), (_e, ...args) => repo[method]!(...args))
  }

  ipcMain.handle(IpcChannel.listText, async (_e, name: ListApiName | 'displays', kind?: string) => {
    if (name === 'displays') return JSON.stringify(await displayList(kind as DisplayKind))
    if (!Object.hasOwn(records, name)) throw new Error(`There is no list called ${String(name)}.`)
    const repo = records[name] as unknown as { list(kind?: string): Promise<unknown[]> }
    return JSON.stringify(await repo.list(kind))
  })

  ipcMain.handle(IpcChannel.lookupResolve, (_e, kind: LookupKind, ids: (number | string)[]) =>
    lookups.resolve(kind, ids)
  )
  ipcMain.handle(IpcChannel.lookupSearch, (_e, kind: LookupKind, query: string) => lookups.search(kind, query))
  ipcMain.handle(IpcChannel.lookupItems, (_e, ids: number[]) => lookups.items(ids))

  ipcMain.handle(IpcChannel.clientCheck, (_e, path: string) => {
    const data = ClientFiles.dataFolder(path)
    if (!data)
      return { ok: false, archives: 0, error: path ? 'No Data folder with .MPQ archives here.' : 'No folder set.' }
    const files = createClientFiles(() => path)
    try {
      files.has('(listfile)')
      return { ok: true, archives: files.count(), error: files.problems().join('; ') || undefined }
    } catch (err) {
      console.warn('Client folder:', err)
      return { ok: false, archives: 0, error: errorText(err) }
    } finally {
      files.close()
    }
  })
  ipcMain.handle(IpcChannel.clientLaunch, () => launchClient(settings.section('clientData')))
  ipcMain.handle(IpcChannel.modelCreature, (_e, displayId: number, equipment: number[]) =>
    models.creatureScene(displayId, equipment)
  )
  ipcMain.handle(IpcChannel.modelFile, (_e, path: string) => models.fileScene(String(path)))
  ipcMain.handle(IpcChannel.modelItem, (_e, displayId: number, inventoryType: number, options: ItemSceneOptions) =>
    models.itemScene(displayId, inventoryType, options)
  )
  ipcMain.handle(IpcChannel.modelAnimation, (_e, path: string, sequence: number) => models.animation(path, sequence))
  ipcMain.handle(IpcChannel.modelTexture, (_e, path: string) => models.texture(path))
  ipcMain.handle(IpcChannel.tooltipItem, (_e, request: ItemTooltipRequest) => {
    try {
      return tooltips.item(request)
    } catch (err) {
      if (err instanceof ClientFilesUnavailable) return { unavailable: err.message }
      throw err
    }
  })
  ipcMain.handle(IpcChannel.tooltipCreature, (_e, factionTemplate: number) => {
    try {
      return tooltips.creature(factionTemplate)
    } catch {
      return null
    }
  })

  const loadSets = () => displays.sets((ids) => displayUsers.setItems(ids))
  ipcMain.handle(IpcChannel.displaySets, loadSets)
  ipcMain.handle(IpcChannel.displayGetSet, async (_e, id: number) => {
    if (!Number.isSafeInteger(id) || id < 1) return null
    return (await loadSets()).sets.find((set) => set.entry === id) ?? null
  })
  ipcMain.handle(IpcChannel.displayOutfit, (_e, pieces: OutfitPiece[], options: ItemSceneOptions) =>
    models.outfitScene(pieces, options)
  )
  const displayList = async (kind: DisplayKind): Promise<unknown[]> => {
    const list = displays.list(kind)
    if (kind !== 'item') return list
    // Item displays also say what kind of items use them (when the world database can tell).
    const types = await displayUsers.itemTypes().catch(() => null)
    return types ? list.map((item) => ({ ...item, facets: types.get(item.entry) })) : list
  }
  ipcMain.handle(IpcChannel.displayList, (_e, kind: DisplayKind) => displayList(kind))
  ipcMain.handle(IpcChannel.displayDetails, (_e, kind: DisplayKind, id: number) => displays.details(kind, id))
  ipcMain.handle(IpcChannel.displayScene, (_e, kind: DisplayKind, id: number, options: ItemSceneOptions) =>
    displays.scene(kind, id, options)
  )
  ipcMain.handle(IpcChannel.displayUsers, (_e, kind: DisplayKind, id: number) =>
    kind === 'spell' ? displays.spellUsers(id) : displayUsers.users(kind, id)
  )

  serveWorldData(world, worldWorkers, mapObjects)
  ipcMain.handle(IpcChannel.worldMaps, () => world.maps())
  ipcMain.handle(IpcChannel.worldMap, (_e, id: number) => world.map(id))
  ipcMain.handle(IpcChannel.worldTile, (_e, mapId: number, x: number, y: number) => world.tile(mapId, x, y))
  ipcMain.handle(IpcChannel.worldModel, (_e, ref: ModelRef) => world.model(ref))
  ipcMain.handle(IpcChannel.worldObjects, (_e, mapId: number) => mapObjects.load(mapId))
  ipcMain.handle(IpcChannel.worldObjectDetails, (_e, kind: 'creature' | 'gameobject', guid: number) =>
    mapObjects.details(kind, guid)
  )
  ipcMain.handle(IpcChannel.worldAreas, (_e, mapId: number, background?: boolean) => world.areas(mapId, background))
  ipcMain.handle(IpcChannel.worldSpawnTemplate, (_e, kind: 'creature' | 'gameobject', entry: number) =>
    mapObjects.template(kind, entry)
  )
  ipcMain.handle(
    IpcChannel.worldTemplateList,
    (_e, kind: 'creature' | 'gameobject', query: string, descending: boolean, offset: number, limit: number) =>
      mapObjects.templateList(kind, query, descending, offset, limit)
  )
  ipcMain.handle(IpcChannel.worldWaypointActions, () => mapObjects.waypointActions())
  ipcMain.handle(IpcChannel.worldSaveEdits, async (_e, edits: WorldEdits) => {
    const exported = !!recorder.sqlFolder()
    return { ...(await mapObjects.save(edits)), exported }
  })
  ipcMain.handle(IpcChannel.worldSaveTerrain, (_e, mapId: number, tiles: TerrainEdit[]) =>
    world.saveTerrain(mapId, tiles)
  )
  ipcMain.handle(IpcChannel.worldMapLights, (_e, mapId: number) => world.mapLights(Number(mapId)))
  ipcMain.handle(IpcChannel.worldSaveLights, (_e, mapId: number, edit: MapLightsEdit) =>
    world.saveLights(Number(mapId), edit)
  )
  ipcMain.handle(IpcChannel.worldDeleteImpact, (_e, deleted: WorldEdits['deleted']) => mapObjects.deleteImpact(deleted))
  ipcMain.handle(IpcChannel.worldWmo, (_e, path: string) => world.wmo(path))
  ipcMain.handle(IpcChannel.worldTexture, (_e, request: WorldTextureRequest) => world.texture(request))
  ipcMain.handle(IpcChannel.worldTerrainTextures, () => world.terrainTextures())
  ipcMain.handle(IpcChannel.worldModelFiles, () => world.modelFiles())
  ipcMain.handle(IpcChannel.worldGroundEffects, () => world.groundEffects())
  ipcMain.handle(IpcChannel.worldSkyModels, () => world.skyModels())
  ipcMain.handle(IpcChannel.worldLightPresets, () => world.lightPresets())
  ipcMain.handle(IpcChannel.worldNewMapInfo, () => world.newMapInfo())
  ipcMain.handle(IpcChannel.worldCreateMap, (_e, options: NewMapOptions) => world.createMap(options))
  ipcMain.handle(IpcChannel.worldAddTiles, (_e, mapId: number, tiles: number[], height: number, texture: string) =>
    world.addTiles(Number(mapId), tiles, Number(height), String(texture))
  )
  ipcMain.handle(IpcChannel.worldDeletedMaps, () => world.deletedMaps())
  ipcMain.handle(IpcChannel.worldRenameMap, (_e, id: number, name: string, writeDbcFolder?: boolean) =>
    world.renameMap(Number(id), String(name), writeDbcFolder === true)
  )
  ipcMain.handle(IpcChannel.worldDeleteMap, (_e, id: number, writeDbcFolder?: boolean) =>
    world.deleteMap(Number(id), writeDbcFolder === true)
  )
  ipcMain.handle(IpcChannel.worldRestoreMap, (_e, id: number, writeDbcFolder?: boolean) =>
    world.restoreMap(Number(id), writeDbcFolder === true)
  )
  ipcMain.handle(IpcChannel.worldMinimapInfo, (_e, mapId: number) => world.minimapInfo(Number(mapId)))
  ipcMain.handle(IpcChannel.worldSaveMinimap, (_e, mapId: number, tiles: MinimapTile[]) =>
    world.saveMinimap(Number(mapId), tiles)
  )
  ipcMain.handle(IpcChannel.worldNewUniqueIds, (_e, mapId: number, count: number) =>
    world.newUniqueIds(Number(mapId), Number(count))
  )
  ipcMain.handle(IpcChannel.worldLiquid, (_e, pattern: string) => world.liquidFrames(pattern))

  ipcMain.handle(IpcChannel.serverDataStatus, (_e, mapId: number | null) => serverData.ask('status', mapId))
  ipcMain.handle(
    IpcChannel.serverDataHeights,
    (_e, mapId: number, points: [number, number, number][], depth?: number) =>
      serverData.ask('heights', mapId, points, depth)
  )
  ipcMain.handle(
    IpcChannel.serverDataPath,
    (_e, mapId: number, from: [number, number, number], to: [number, number, number], mode: NavMode, step?: number) =>
      serverData.ask('path', mapId, from, to, mode, step)
  )
  ipcMain.handle(
    IpcChannel.serverDataRaycast,
    (_e, mapId: number, a: [number, number, number], b: [number, number, number]) =>
      serverData.ask('raycast', mapId, a, b)
  )
  ipcMain.handle(IpcChannel.serverDataNavmesh, (_e, mapId: number, gx: number, gy: number) =>
    serverData.ask('navmesh', mapId, gx, gy)
  )
  ipcMain.handle(
    IpcChannel.serverDataLineOfSight,
    (_e, mapId: number, a: [number, number, number], b: [number, number, number]) =>
      serverData.ask('lineOfSight', mapId, a, b)
  )

  ipcMain.handle(IpcChannel.dbcDbStatus, () => dbcDatabase.status())
  ipcMain.handle(IpcChannel.dbcDbImport, (_e, options: DbcImportOptions) => dbcDatabase.import(options))
  ipcMain.handle(IpcChannel.dbcDbExport, (_e, options: DbcExportOptions) => dbcDatabase.export(options))
  ipcMain.handle(IpcChannel.dbcDbCompare, (_e, tables?: string[]) => dbcDatabase.compare(tables))
  ipcMain.handle(IpcChannel.dbcDbDelete, () => dbcDatabase.delete())
  ipcMain.handle(IpcChannel.dbcItemStatus, () => dbcDatabase.itemSyncStatus())
  ipcMain.handle(IpcChannel.dbcItemSync, (_e, options: ItemSyncOptions) => dbcDatabase.syncItems(options))

  ipcMain.handle(IpcChannel.pluginList, () => plugins.list())
  ipcMain.handle(IpcChannel.pluginSetEnabled, async (_e, id: string, on: boolean) => {
    const refused = on ? await pluginStore.refusal(id) : null
    if (refused) throw new Error(refused)
    await plugins.setEnabled(id, on)
    await versions.sync() // its engine module comes or goes with it
  })
  ipcMain.handle(IpcChannel.pluginOpenFolder, (_e, id?: string) => plugins.openFolder(id))
  ipcMain.handle(IpcChannel.pluginCreate, (_e, name: string, template: PluginTemplate) =>
    plugins.create(name, template)
  )
  ipcMain.handle(IpcChannel.pluginWriteTypes, (_e, id: string) => plugins.writeTypes(id))
  ipcMain.handle(IpcChannel.pluginReadData, (_e, id: string) => plugins.readData(id))
  ipcMain.handle(IpcChannel.pluginWriteData, (_e, id: string, value: unknown) => plugins.writeData(id, value))
  ipcMain.handle(IpcChannel.pluginOpenWindow, (_e, request: PluginWindowRequest) => plugins.openWindow(request))
  ipcMain.handle(IpcChannel.pluginEmit, (_e, event: string, data: unknown) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IpcChannel.pluginEvent, event, data)
  })
  ipcMain.handle(IpcChannel.pluginCheck, (_e, id: string) => plugins.check(id))
  ipcMain.handle(IpcChannel.pluginQuery, (_e, request: PluginQueryRequest) => plugins.query(request))
  ipcMain.handle(IpcChannel.pluginQuerySets, () => plugins.listQuerySets())
  ipcMain.handle(IpcChannel.pluginCoreQueryProblem, () => queries.coreProblem())
  ipcMain.handle(IpcChannel.pluginCopyQuerySet, (_e, id: string) => plugins.copyQuerySet(id))
  ipcMain.handle(IpcChannel.pluginQueryFolder, (_e, id: string) =>
    id in CORE_QUERY_PREFIXES || id === 'app' ? openFolder(queries.folder) : plugins.openQueryFolder(id)
  )
  ipcMain.handle(IpcChannel.pluginWriteFile, (_e, id: string, path: string, text: string) =>
    plugins.writeFile(id, path, text)
  )
  ipcMain.handle(IpcChannel.pluginNodeStart, (_e, id: string, restart: boolean) => plugins.nodeStart(id, restart))
  ipcMain.handle(IpcChannel.pluginNodeStop, (_e, id: string) => plugins.nodeStop(id))
  ipcMain.handle(IpcChannel.pluginNodeCall, (_e, id: string, name: string, args: unknown[]) =>
    plugins.nodeCall(id, name, args)
  )
  ipcMain.handle(IpcChannel.pluginLibrary, (_e, fresh?: boolean) => pluginStore.library(fresh === true))
  ipcMain.handle(IpcChannel.pluginInstall, (_e, id: string) => pluginStore.install(id))
  ipcMain.handle(IpcChannel.pluginOffers, (_e, fresh?: boolean) => pluginStore.offers(fresh === true))
  ipcMain.handle(IpcChannel.pluginUpdate, (_e, id: string) => pluginStore.update(id))
  ipcMain.handle(IpcChannel.pluginUninstall, (_e, id: string) => plugins.uninstall(id))
  ipcMain.handle(IpcChannel.pluginRefusal, (_e, id: string) => pluginStore.refusal(id))
  ipcMain.handle(IpcChannel.pluginLapsed, () => pluginStore.lapsed())
  ipcMain.handle(IpcChannel.pluginTakeLinked, () => links.take())
  ipcMain.handle(IpcChannel.pluginDevTools, (e) => e.sender.openDevTools({ mode: 'detach' }))

  // The Record button: writes go to every window as they're recorded.
  // Sessions go to <Exports>\Sessions (see exports.ts).
  const sessionsFolder = (): string => exportFolders(settings).sessions
  ipcMain.handle(IpcChannel.logWrite, (_e, entry: LogEntry) => logFromWindow(entry))
  ipcMain.handle(IpcChannel.logOpen, () => openLogs('file'))
  ipcMain.handle(IpcChannel.logOpenFolder, () => openLogs('folder'))
  ipcMain.handle(IpcChannel.exportFolders, () => exportFolders(settings))
  recorder.onChange((state) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IpcChannel.recordingChanged, state)
  })
  ipcMain.handle(IpcChannel.recordingState, () => recorder.state)
  ipcMain.handle(IpcChannel.recordingStart, () => recorder.start())
  ipcMain.handle(IpcChannel.recordingStop, () => recorder.stop(sessionsFolder()))
  ipcMain.handle(IpcChannel.recordingOpenFolder, (_e, path?: string) => openFolder(path || sessionsFolder()))

  ipcMain.handle(IpcChannel.accountGet, () => account.get())
  ipcMain.handle(IpcChannel.accountRefresh, () => account.refresh())
  ipcMain.handle(IpcChannel.accountLogin, (_e, email: string, password: string) => account.login(email, password))
  ipcMain.handle(IpcChannel.accountSignup, (_e, name: string, email: string, password: string) =>
    account.signup(name, email, password)
  )
  ipcMain.handle(IpcChannel.accountLogout, (_e, everywhere?: boolean) => account.logout(everywhere === true))

  ipcMain.handle(IpcChannel.bugAbout, () => bugs.about())
  ipcMain.handle(IpcChannel.bugLog, () => bugs.log())
  ipcMain.handle(IpcChannel.bugSend, (_e, report: BugReport) => bugs.send(report))
  ipcMain.handle(IpcChannel.usageOpened, (e, tool: string) => usage.opened(e.sender, String(tool)))

  ipcMain.handle(IpcChannel.updateCheck, () => updates.check())
  ipcMain.handle(IpcChannel.updateInstall, (e) => {
    let sent = 0
    return updates.install((progress) => {
      // A download reports thousands of times; the bar needs a few a second.
      if (e.sender.isDestroyed() || (progress.phase === 'download' && Date.now() - sent < 100)) return
      sent = Date.now()
      e.sender.send(IpcChannel.updateProgress, progress)
    })
  })
  ipcMain.handle(IpcChannel.updateCancel, () => updates.cancel())
  ipcMain.handle(IpcChannel.updateFinished, () => updates.finished())

  ipcMain.handle(IpcChannel.queryList, () => queries.list())
  ipcMain.handle(IpcChannel.queryOpenFolder, () => openFolder(queries.folder))
}
