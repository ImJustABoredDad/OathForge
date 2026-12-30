import { app, BrowserWindow, nativeTheme, shell } from 'electron'
import { dataFolder, migrateLegacyDataFolder, migrateSharedSettings, useLocalProfile } from './folders'
import { createClientFiles } from './client/client-files'
import { VersionService } from './versions'
import { DisplayCatalog } from './client/displays'
import { ModelService } from './client/models'
import { Tooltips } from './client/tooltips'
import { CreatureRepository } from './database/creatures'
import { DisplayRepository } from './database/displays'
import { GameObjectRepository } from './database/gameobjects'
import { ItemRepository } from './database/items'
import { LootRepository } from './database/loot'
import { QuestRepository } from './database/quests'
import { NpcTextRepository } from './database/npc-text'
import { ItemSetRepository } from './dbc/item-sets'
import { ExtendedCostRepository } from './dbc/extended-costs'
import { NpcVendorRepository } from './database/npc-vendor'
import { CharTitleRepository } from './dbc/titles'
import { ProfessionRepository } from './dbc/professions'
import { SpellRepository } from './dbc/spells'
import { WorldDatabase } from './database/pool'
import { ClientData } from './dbc/client-data'
import { DbcDatabase } from './dbc/database'
import { registerIpc } from './ipc'
import { Lookups } from './lookups'
import { SettingsStore } from './settings/store'
import { createMainWindow } from './window'
import { MapObjectRepository } from './world/objects'
import { exportFolders } from './exports'
import { recorder } from './database/recorder'
import { join } from 'node:path'
import { startLogging } from './logs'
import { WorldService } from './world/service'
import { ServerData } from './server-data'
import { WorldWorkers } from './world/workers'
import { PluginHost, registerPluginScheme } from './plugins/host'
import { PluginStore } from './plugins/store'
import { QueryCatalog } from './database/queries'
import { CoreBackends, lazy } from './core-backends'
import { UpdateService } from './updates/service'
import { AccountService } from './account/service'
import { BugReports } from './bugs'
import { UsageService } from './usage'
import { IpcChannel } from '@shared/ipc'

useLocalProfile() // before the app is ready
startLogging() // before anything else can go wrong
registerPluginScheme() // must happen before the app is ready

app.whenReady().then(async () => {
  // The shared Oath Forge settings first; the BuildBuddy ones only when there are none of those either.
  migrateSharedSettings()
  migrateLegacyDataFolder()
  const settings = await SettingsStore.open(dataFolder())
  recorder.sqlFolder = () => (settings.section('mysql').saveToSql ? join(exportFolders(settings).root, 'SQL') : null)
  nativeTheme.themeSource = settings.section('appearance').theme
  const world = new WorldDatabase(settings)
  const clientData = new ClientData(() => settings.section('clientData').dbcPath)
  // The archives are opened the first time a model, texture or tooltip is asked for, not at startup.
  const clientFiles = createClientFiles(() => settings.section('clientData').clientPath)
  const models = new ModelService(clientFiles, () => settings.section('clientData').dbcPath)
  // Map page: tiles, models and textures are read by worker threads, started when a map is first opened.
  let versions!: VersionService
  const worldWorkers = new WorldWorkers(
    () => settings.section('clientData').clientPath,
    () => versions.engineModules()
  )
  const plugins = new PluginHost(settings, world)
  plugins.serve()
  const queries = new QueryCatalog(settings, dataFolder())
  // The game version selected, and the engine modules of the plugins that are on (the readers a plugin replaces).
  versions = new VersionService(settings, plugins, queries, () => {
    clientFiles.close()
    worldWorkers.close()
  })
  plugins.onFilesChanged(() => void versions.sync())
  await versions.sync()
  app.on('will-quit', () => {
    worldWorkers.close()
    queries.dispose()
    plugins.dispose()
  })

  // Each tool's services are built when something first calls them and let go when its core plugin is turned off.
  const backends = new CoreBackends(settings)
  const creatures = lazy(() => new CreatureRepository(world))
  const gameobjects = lazy(() => new GameObjectRepository(world))
  const items = lazy(() => new ItemRepository(world))
  const loot = lazy(() => new LootRepository(world, clientData))
  const quests = lazy(() => new QuestRepository(world))
  const npcText = lazy(() => new NpcTextRepository(world))
  const npcVendor = lazy(() => new NpcVendorRepository(world))
  const itemSets = lazy(() => new ItemSetRepository(settings, world))
  const extendedCosts = lazy(() => new ExtendedCostRepository(settings, world))
  const titles = lazy(() => new CharTitleRepository(settings))
  const professions = lazy(() => new ProfessionRepository(settings))
  const spells = lazy(() => new SpellRepository(settings))
  const displays = lazy(() => new DisplayCatalog(models, () => settings.section('clientData').dbcPath))
  const displayUsers = lazy(() => new DisplayRepository(world))
  const worldService = lazy(
    () =>
      new WorldService(
        clientFiles,
        models,
        worldWorkers,
        () => exportFolders(settings).maps,
        () => exportFolders(settings).dbc,
        (path) => shell.trashItem(path)
      )
  )
  const serverData = lazy(() => new ServerData(() => settings.section('clientData')))
  const mapObjects = lazy(() => new MapObjectRepository(world, models, {
      database: () => settings.section('mysql').dbcDatabase,
      dbc: () => clientData.emotes()
    }))
  backends.onStop('creatures', creatures)
  backends.onStop('gameobjects', gameobjects)
  backends.onStop('items', items)
  backends.onStop('client-noteworthy', itemSets, extendedCosts)
  backends.onStop('loot', loot)
  backends.onStop('quests', quests)
  backends.onStop('noteworthy', npcText, npcVendor)
  backends.onStop('titles', titles)
  backends.onStop('skills', professions)
  backends.onStop('spells', spells)
  backends.onStop('display-ids', displays, displayUsers)
  // The Editor holds the world service, the server's maps and the worker threads that read the client's files.
  backends.onStop('editor', worldService, serverData, mapObjects, () => worldWorkers.close())

  const updates = new UpdateService()
  updates.start()
  const account = new AccountService((now) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IpcChannel.accountChanged, now)
  })
  await account.start()
  const pluginStore = new PluginStore(account, plugins)
  const usage = new UsageService(settings, () => pluginStore.offered())
  usage.start()

  registerIpc({
    settings,
    updates,
    account,
    usage,
    bugs: new BugReports(account, settings, versions),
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
    lookups: new Lookups(world, clientData, () => extendedCosts.listCosts(), () => itemSets.listSets()),
    dbcDatabase: lazy(() => new DbcDatabase(settings)),
    models,
    tooltips: new Tooltips(models),
    displays,
    displayUsers,
    world: worldService,
    serverData,
    mapObjects,
    plugins,
    pluginStore,
    queries
  })
  createMainWindow(settings)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow(settings)
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
