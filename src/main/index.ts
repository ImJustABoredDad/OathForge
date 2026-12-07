import { app, BrowserWindow, nativeTheme } from 'electron'
import { migrateLegacyDataFolder } from './folders'
import { ClientFiles } from './client/client-files'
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
import { WorldService } from './world/service'
import { ServerData } from './server-data'
import { WorldWorkers } from './world/workers'
import { PluginHost, registerPluginScheme } from './plugins/host'
import { QueryCatalog } from './database/queries'

registerPluginScheme() // must happen before the app is ready

app.whenReady().then(async () => {
  migrateLegacyDataFolder()
  const settings = await SettingsStore.open(app.getPath('userData'))
  nativeTheme.themeSource = settings.section('appearance').theme
  const world = new WorldDatabase(settings)
  const clientData = new ClientData(() => settings.section('clientData').dbcPath)
  // The archives are opened the first time a model, texture or tooltip is asked for, not at startup.
  const clientFiles = new ClientFiles(() => settings.section('clientData').clientPath)
  const models = new ModelService(clientFiles, () => settings.section('clientData').dbcPath)
  // Map page: tiles, models and textures are read by worker threads, started when a map is first opened.
  const worldWorkers = new WorldWorkers(() => settings.section('clientData').clientPath)
  const plugins = new PluginHost(settings, world)
  plugins.serve()
  const queries = new QueryCatalog(settings, app.getPath('userData'))
  app.on('will-quit', () => {
    worldWorkers.close()
    queries.dispose()
    plugins.dispose()
  })

  registerIpc({
    settings,
    creatures: new CreatureRepository(world),
    gameobjects: new GameObjectRepository(world),
    items: new ItemRepository(world),
    loot: new LootRepository(world, clientData),
    quests: new QuestRepository(world),
    npcText: new NpcTextRepository(world),
    npcVendor: new NpcVendorRepository(world),
    titles: new CharTitleRepository(settings),
    professions: new ProfessionRepository(settings),
    spells: new SpellRepository(settings),
    lookups: new Lookups(world, clientData),
    dbcDatabase: new DbcDatabase(settings),
    models,
    tooltips: new Tooltips(models),
    displays: new DisplayCatalog(models, () => settings.section('clientData').dbcPath),
    displayUsers: new DisplayRepository(world),
    world: new WorldService(clientFiles, models, worldWorkers),
    serverData: new ServerData(() => settings.section('clientData')),
    mapObjects: new MapObjectRepository(world, models),
    plugins,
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
