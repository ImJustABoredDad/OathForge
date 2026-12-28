import type { SettingsStore } from './settings/store'
import type { PluginHost, VersionPack } from './plugins/host'
import type { QueryCatalog } from './database/queries'
import { installEngineModules, type EngineModuleRef } from './engine-modules'
import { logPlugin } from './logs'
import { applyBuiltInVersion } from '@shared/schema-overrides'

/**
 * The game version the app is set up for. A built-in one (shared/versions.ts: TrinityCore 3.3.5, AzerothCore) is its query
 * set and its table definitions, put in place here for the main process. A game version plugin (plugin.json "gameVersion") is picked in Settings; while
 * it is selected its query sets are listed on every tool, its engine module replaces the file readers (here and in the
 * world workers), and the Settings page runs what it registered with core.versions. Nothing selected: TrinityCore 3.3.5.
 */
export class VersionService {
  private modules: EngineModuleRef[] = []
  private uninstall: (() => void) | null = null
  private undoVersion: (() => void) | null = null
  private key = ''
  private running: Promise<void> = Promise.resolve()

  constructor(
    private readonly settings: SettingsStore,
    private readonly plugins: PluginHost,
    private readonly queries: QueryCatalog,
    /** Called after the modules changed: caches built from the old readers are let go. */
    private readonly changed: () => void
  ) {
    queries.setPacks(() => this.packs())
  }

  /** The game version plugins that are on. */
  packs(): VersionPack[] {
    return this.plugins.versionPacks()
  }

  /** The engine modules the world workers install (as of the last sync). */
  engineModules(): EngineModuleRef[] {
    return this.modules
  }

  /** Makes the main process engine match the plugins that are on and the version selected. Safe to call often. */
  sync(): Promise<void> {
    this.running = this.running.then(() => this.apply()).catch((err) => console.error('Game version:', err))
    return this.running
  }

  private async apply(): Promise<void> {
    const modules = this.plugins.engineModules()
    const key = JSON.stringify([modules, this.settings.section('gameVersion').selected, this.packs().map((p) => p.id)])
    if (key === this.key) return
    this.key = key
    this.undoVersion?.()
    this.undoVersion = applyBuiltInVersion(this.settings.section('gameVersion').selected)
    this.uninstall?.()
    this.uninstall = null
    this.modules = modules
    if (modules.length)
      this.uninstall = await installEngineModules(
        modules,
        (plugin, message) => logPlugin(plugin, 'error', [`Engine module: ${message}`]),
        (plugin, values) => logPlugin(plugin, 'info', values)
      )
    this.queries.reload()
    this.changed()
  }
}
