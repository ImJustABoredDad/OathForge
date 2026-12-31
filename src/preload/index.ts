import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { DbcJob } from '@shared/dbc-database'
import type { RecordingState } from '@shared/recording'
import type { UpdateProgress } from '@shared/updates'
import type { Account } from '@shared/account'
import { WORLD_DATA_PORT, WORLD_DATA_WANTED } from '@shared/world-data'
import { IpcChannel, RECORD_APIS, recordChannel, type Api, type RecordApiName } from '@shared/ipc'

// The only bridge between the page and the main process. The page has no Node access;
// everything it can do is listed in Api (src/shared/ipc.ts).
// The record editors: one channel per repository method (RECORD_APIS).
const records = Object.fromEntries(
  Object.entries(RECORD_APIS).map(([name, { prefix, methods }]) => [
    name,
    Object.fromEntries(
      methods.map((method) => [
        method,
        (...args: unknown[]) => ipcRenderer.invoke(recordChannel(prefix, method), ...args)
      ])
    )
  ])
) as Pick<Api, RecordApiName>

const api: Api = {
  listText: (name, kind) => ipcRenderer.invoke(IpcChannel.listText, name, kind),
  settings: {
    get: () => ipcRenderer.invoke(IpcChannel.settingsGet),
    update: (section, value) => ipcRenderer.invoke(IpcChannel.settingsUpdate, section, value)
  },
  mysql: {
    test: (config) => ipcRenderer.invoke(IpcChannel.mysqlTest, config)
  },
  dbc: {
    check: (path) => ipcRenderer.invoke(IpcChannel.dbcCheck, path)
  },
  client: {
    check: (path) => ipcRenderer.invoke(IpcChannel.clientCheck, path),
    launch: () => ipcRenderer.invoke(IpcChannel.clientLaunch),
    creatureScene: (displayId, equipment) => ipcRenderer.invoke(IpcChannel.modelCreature, displayId, equipment),
    fileScene: (path) => ipcRenderer.invoke(IpcChannel.modelFile, path),
    itemScene: (displayId, inventoryType, options) =>
      ipcRenderer.invoke(IpcChannel.modelItem, displayId, inventoryType, options),
    animation: (modelPath, sequence) => ipcRenderer.invoke(IpcChannel.modelAnimation, modelPath, sequence),
    texture: (path) => ipcRenderer.invoke(IpcChannel.modelTexture, path),
    itemTooltip: (request) => ipcRenderer.invoke(IpcChannel.tooltipItem, request),
    creatureTooltip: (factionTemplate) => ipcRenderer.invoke(IpcChannel.tooltipCreature, factionTemplate)
  },
  displays: {
    sets: () => ipcRenderer.invoke(IpcChannel.displaySets),
    getSet: (id) => ipcRenderer.invoke(IpcChannel.displayGetSet, id),
    outfit: (pieces, options) => ipcRenderer.invoke(IpcChannel.displayOutfit, pieces, options),
    list: (kind) => ipcRenderer.invoke(IpcChannel.displayList, kind),
    details: (kind, id) => ipcRenderer.invoke(IpcChannel.displayDetails, kind, id),
    scene: (kind, id, options) => ipcRenderer.invoke(IpcChannel.displayScene, kind, id, options),
    users: (kind, id) => ipcRenderer.invoke(IpcChannel.displayUsers, kind, id)
  },
  world: {
    maps: () => ipcRenderer.invoke(IpcChannel.worldMaps),
    map: (id) => ipcRenderer.invoke(IpcChannel.worldMap, id),
    tile: (mapId, x, y) => ipcRenderer.invoke(IpcChannel.worldTile, mapId, x, y),
    model: (ref) => ipcRenderer.invoke(IpcChannel.worldModel, ref),
    wmo: (path) => ipcRenderer.invoke(IpcChannel.worldWmo, path),
    texture: (request) => ipcRenderer.invoke(IpcChannel.worldTexture, request),
    terrainTextures: () => ipcRenderer.invoke(IpcChannel.worldTerrainTextures),
    modelFiles: () => ipcRenderer.invoke(IpcChannel.worldModelFiles),
    groundEffects: () => ipcRenderer.invoke(IpcChannel.worldGroundEffects),
    skyModels: () => ipcRenderer.invoke(IpcChannel.worldSkyModels),
    lightPresets: () => ipcRenderer.invoke(IpcChannel.worldLightPresets),
    newUniqueIds: (mapId: number, count: number) => ipcRenderer.invoke(IpcChannel.worldNewUniqueIds, mapId, count),
    newMapInfo: () => ipcRenderer.invoke(IpcChannel.worldNewMapInfo),
    minimapInfo: (mapId) => ipcRenderer.invoke(IpcChannel.worldMinimapInfo, mapId),
    saveMinimap: (mapId, tiles) => ipcRenderer.invoke(IpcChannel.worldSaveMinimap, mapId, tiles),
    createMap: (options) => ipcRenderer.invoke(IpcChannel.worldCreateMap, options),
    addTiles: (mapId, tiles, height, texture) =>
      ipcRenderer.invoke(IpcChannel.worldAddTiles, mapId, tiles, height, texture),
    deletedMaps: () => ipcRenderer.invoke(IpcChannel.worldDeletedMaps),
    renameMap: (id, name, writeDbcFolder) => ipcRenderer.invoke(IpcChannel.worldRenameMap, id, name, writeDbcFolder),
    deleteMap: (id, writeDbcFolder) => ipcRenderer.invoke(IpcChannel.worldDeleteMap, id, writeDbcFolder),
    restoreMap: (id, writeDbcFolder) => ipcRenderer.invoke(IpcChannel.worldRestoreMap, id, writeDbcFolder),
    liquid: (pattern) => ipcRenderer.invoke(IpcChannel.worldLiquid, pattern),
    objects: (mapId) => ipcRenderer.invoke(IpcChannel.worldObjects, mapId),
    objectDetails: (kind, guid) => ipcRenderer.invoke(IpcChannel.worldObjectDetails, kind, guid),
    areas: (mapId, background) => ipcRenderer.invoke(IpcChannel.worldAreas, mapId, background),
    spawnTemplate: (kind, entry) => ipcRenderer.invoke(IpcChannel.worldSpawnTemplate, kind, entry),
    templateList: (kind, query, descending, offset, limit) =>
      ipcRenderer.invoke(IpcChannel.worldTemplateList, kind, query, descending, offset, limit),
    waypointActions: () => ipcRenderer.invoke(IpcChannel.worldWaypointActions),
    saveEdits: (edits) => ipcRenderer.invoke(IpcChannel.worldSaveEdits, edits),
    saveTerrain: (mapId, tiles) => ipcRenderer.invoke(IpcChannel.worldSaveTerrain, mapId, tiles),
    mapLights: (mapId) => ipcRenderer.invoke(IpcChannel.worldMapLights, mapId),
    saveLights: (mapId, edit) => ipcRenderer.invoke(IpcChannel.worldSaveLights, mapId, edit),
    deleteImpact: (deleted) => ipcRenderer.invoke(IpcChannel.worldDeleteImpact, deleted)
  },
  serverData: {
    status: (mapId) => ipcRenderer.invoke(IpcChannel.serverDataStatus, mapId),
    heights: (mapId, points, depth) => ipcRenderer.invoke(IpcChannel.serverDataHeights, mapId, points, depth),
    path: (mapId, from, to, mode, step) => ipcRenderer.invoke(IpcChannel.serverDataPath, mapId, from, to, mode, step),
    raycast: (mapId, a, b) => ipcRenderer.invoke(IpcChannel.serverDataRaycast, mapId, a, b),
    navmesh: (mapId, gx, gy) => ipcRenderer.invoke(IpcChannel.serverDataNavmesh, mapId, gx, gy),
    lineOfSight: (mapId, a, b) => ipcRenderer.invoke(IpcChannel.serverDataLineOfSight, mapId, a, b)
  },
  logs: {
    write: (entry) => ipcRenderer.invoke(IpcChannel.logWrite, entry),
    open: () => ipcRenderer.invoke(IpcChannel.logOpen),
    openFolder: () => ipcRenderer.invoke(IpcChannel.logOpenFolder)
  },
  exportFolders: () => ipcRenderer.invoke(IpcChannel.exportFolders),
  dialog: {
    pickFolder: (title, defaultPath) => ipcRenderer.invoke(IpcChannel.pickFolder, title, defaultPath),
    pickExe: (title, defaultPath) => ipcRenderer.invoke(IpcChannel.pickExe, title, defaultPath),
    saveImage: (title, defaultName, image) => ipcRenderer.invoke(IpcChannel.saveImage, title, defaultName, image),
    openImage: (title) => ipcRenderer.invoke(IpcChannel.openImage, title)
  },
  ...records,
  lookups: {
    resolve: (kind, ids) => ipcRenderer.invoke(IpcChannel.lookupResolve, kind, ids),
    search: (kind, query) => ipcRenderer.invoke(IpcChannel.lookupSearch, kind, query),
    items: (ids) => ipcRenderer.invoke(IpcChannel.lookupItems, ids)
  },
  dbcDatabase: {
    status: () => ipcRenderer.invoke(IpcChannel.dbcDbStatus),
    import: (options) => ipcRenderer.invoke(IpcChannel.dbcDbImport, options),
    export: (options) => ipcRenderer.invoke(IpcChannel.dbcDbExport, options),
    compare: (tables) => ipcRenderer.invoke(IpcChannel.dbcDbCompare, tables),
    delete: () => ipcRenderer.invoke(IpcChannel.dbcDbDelete),
    itemStatus: () => ipcRenderer.invoke(IpcChannel.dbcItemStatus),
    syncItems: (options) => ipcRenderer.invoke(IpcChannel.dbcItemSync, options),
    onJob: (callback) => {
      const listener = (_e: IpcRendererEvent, job: DbcJob): void => callback(job)
      ipcRenderer.on(IpcChannel.dbcJobChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.dbcJobChanged, listener)
    }
  },
  plugins: {
    list: () => ipcRenderer.invoke(IpcChannel.pluginList),
    setEnabled: (id, on) => ipcRenderer.invoke(IpcChannel.pluginSetEnabled, id, on),
    openFolder: (id) => ipcRenderer.invoke(IpcChannel.pluginOpenFolder, id),
    create: (name, template) => ipcRenderer.invoke(IpcChannel.pluginCreate, name, template),
    writeTypes: (id) => ipcRenderer.invoke(IpcChannel.pluginWriteTypes, id),
    readData: (id) => ipcRenderer.invoke(IpcChannel.pluginReadData, id),
    writeData: (id, value) => ipcRenderer.invoke(IpcChannel.pluginWriteData, id, value),
    openWindow: (request) => ipcRenderer.invoke(IpcChannel.pluginOpenWindow, request),
    emit: (event, data) => ipcRenderer.invoke(IpcChannel.pluginEmit, event, data),
    onEvent: (callback) => {
      const listener = (_e: IpcRendererEvent, event: string, data: unknown): void => callback(event, data)
      ipcRenderer.on(IpcChannel.pluginEvent, listener)
      return () => ipcRenderer.removeListener(IpcChannel.pluginEvent, listener)
    },
    check: (id) => ipcRenderer.invoke(IpcChannel.pluginCheck, id),
    query: (request) => ipcRenderer.invoke(IpcChannel.pluginQuery, request),
    querySets: () => ipcRenderer.invoke(IpcChannel.pluginQuerySets),
    coreQueryProblem: () => ipcRenderer.invoke(IpcChannel.pluginCoreQueryProblem),
    copyQuerySet: (id) => ipcRenderer.invoke(IpcChannel.pluginCopyQuerySet, id),
    openQueryFolder: (id) => ipcRenderer.invoke(IpcChannel.pluginQueryFolder, id),
    writeFile: (id, path, text) => ipcRenderer.invoke(IpcChannel.pluginWriteFile, id, path, text),
    nodeStart: (id, restart) => ipcRenderer.invoke(IpcChannel.pluginNodeStart, id, restart),
    nodeStop: (id) => ipcRenderer.invoke(IpcChannel.pluginNodeStop, id),
    nodeCall: (id, name, args) => ipcRenderer.invoke(IpcChannel.pluginNodeCall, id, name, args),
    library: (fresh) => ipcRenderer.invoke(IpcChannel.pluginLibrary, fresh),
    install: (id) => ipcRenderer.invoke(IpcChannel.pluginInstall, id),
    offers: (fresh) => ipcRenderer.invoke(IpcChannel.pluginOffers, fresh),
    update: (id) => ipcRenderer.invoke(IpcChannel.pluginUpdate, id),
    uninstall: (id) => ipcRenderer.invoke(IpcChannel.pluginUninstall, id),
    refusal: (id) => ipcRenderer.invoke(IpcChannel.pluginRefusal, id),
    lapsed: () => ipcRenderer.invoke(IpcChannel.pluginLapsed),
    linked: () => ipcRenderer.invoke(IpcChannel.pluginTakeLinked),
    onLinked: (callback) => {
      const listener = (): void => callback()
      ipcRenderer.on(IpcChannel.pluginLinked, listener)
      return () => ipcRenderer.removeListener(IpcChannel.pluginLinked, listener)
    },
    devTools: () => ipcRenderer.invoke(IpcChannel.pluginDevTools),
    onChanged: (callback) => {
      const listener = (_e: IpcRendererEvent, id: string): void => callback(id)
      ipcRenderer.on(IpcChannel.pluginChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.pluginChanged, listener)
    }
  },
  recording: {
    state: () => ipcRenderer.invoke(IpcChannel.recordingState),
    start: () => ipcRenderer.invoke(IpcChannel.recordingStart),
    stop: () => ipcRenderer.invoke(IpcChannel.recordingStop),
    openFolder: (path) => ipcRenderer.invoke(IpcChannel.recordingOpenFolder, path),
    onChange: (callback) => {
      const listener = (_e: IpcRendererEvent, state: RecordingState): void => callback(state)
      ipcRenderer.on(IpcChannel.recordingChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.recordingChanged, listener)
    },
    onCloseRequested: (callback) => {
      const listener = (): void => callback()
      ipcRenderer.on(IpcChannel.recordingCloseRequested, listener)
      return () => ipcRenderer.removeListener(IpcChannel.recordingCloseRequested, listener)
    }
  },
  account: {
    get: () => ipcRenderer.invoke(IpcChannel.accountGet),
    refresh: () => ipcRenderer.invoke(IpcChannel.accountRefresh),
    login: (email, password) => ipcRenderer.invoke(IpcChannel.accountLogin, email, password),
    signup: (name, email, password) => ipcRenderer.invoke(IpcChannel.accountSignup, name, email, password),
    logout: (everywhere) => ipcRenderer.invoke(IpcChannel.accountLogout, everywhere),
    onChange: (callback) => {
      const listener = (_e: IpcRendererEvent, account: Account | null): void => callback(account)
      ipcRenderer.on(IpcChannel.accountChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannel.accountChanged, listener)
    }
  },
  usage: {
    opened: (tool) => ipcRenderer.invoke(IpcChannel.usageOpened, tool)
  },
  bugs: {
    about: () => ipcRenderer.invoke(IpcChannel.bugAbout),
    log: () => ipcRenderer.invoke(IpcChannel.bugLog),
    send: (report) => ipcRenderer.invoke(IpcChannel.bugSend, report)
  },
  updates: {
    check: () => ipcRenderer.invoke(IpcChannel.updateCheck),
    install: () => ipcRenderer.invoke(IpcChannel.updateInstall),
    cancel: () => ipcRenderer.invoke(IpcChannel.updateCancel),
    finished: () => ipcRenderer.invoke(IpcChannel.updateFinished),
    onProgress: (callback) => {
      const listener = (_e: IpcRendererEvent, progress: UpdateProgress): void => callback(progress)
      ipcRenderer.on(IpcChannel.updateProgress, listener)
      return () => ipcRenderer.removeListener(IpcChannel.updateProgress, listener)
    }
  },
  queries: {
    list: () => ipcRenderer.invoke(IpcChannel.queryList),
    openFolder: () => ipcRenderer.invoke(IpcChannel.queryOpenFolder)
  }
}

contextBridge.exposeInMainWorld('api', api)

// The 3D view's port to the world's files goes to the page itself: what comes through window.api is copied once more.
window.addEventListener('message', (e) => {
  if (e.source === window && e.data === WORLD_DATA_WANTED) ipcRenderer.send(IpcChannel.worldDataPort)
})
ipcRenderer.on(IpcChannel.worldDataPort, (e) => window.postMessage(WORLD_DATA_PORT, '*', e.ports))
