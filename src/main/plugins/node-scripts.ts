import { pathToFileURL } from 'node:url'
import type { NodeContext, SettingField, SettingsValue } from '@shared/plugin-api'
import type { SettingsStore } from '../settings/store'
import type { PluginQueryRequest } from '@shared/plugins'
import { errorText } from '@shared/text'
import { appLog, logPlugin, pluginLog } from '../logs'

type Handler = (...args: unknown[]) => unknown

interface Running {
  handlers: Map<string, Handler>
  stop: (() => unknown) | null
}

/**
 * Plugins' node scripts (plugin.json "node"): ES modules run in the main process with full
 * Node.js access. Each exports start(ctx) (or a default function) and registers functions with
 * ctx.handle(name, fn); the page calls them with core.nodeScript.invoke(name, ...args). start() may return
 * a cleanup, or the module may export stop(). One instance per plugin, shared by every window.
 */
export class NodeScripts {
  private readonly running = new Map<string, Running>()

  constructor(
    private readonly runQuery: (request: PluginQueryRequest) => Promise<unknown>,
    private readonly settings: SettingsStore,
    /** The settings a plugin's plugin.json declares (their defaults). */
    private readonly declared: (id: string) => SettingField[]
  ) {}

  /** Starts the script unless it's running (or `restart`: stops it and loads the file afresh). */
  async start(id: string, file: string, restart: boolean): Promise<void> {
    if (this.running.has(id) && !restart) return
    await this.stop(id)
    // A new URL each time, so the file is read again rather than taken from the module cache.
    const module = (await import(/* @vite-ignore */ `${pathToFileURL(file).href}?v=${Date.now()}`)) as {
      start?: (ctx: NodeContext) => unknown
      default?: (ctx: NodeContext) => unknown
      stop?: () => unknown
    }
    const start = module.start ?? module.default
    if (typeof start !== 'function') throw new Error('The node script must export start(ctx).')
    const entry: Running = { handlers: new Map(), stop: typeof module.stop === 'function' ? module.stop : null }
    const ctx: NodeContext = {
      id,
      folder: file.replace(/[\\/][^\\/]*$/, ''),
      handle: (name, fn) => void entry.handlers.set(name, fn as Handler),
      query: (query, params, options) =>
        this.runQuery({ statements: [[query, params]], database: options?.database, transaction: false }),
      queries: {
        run: (name, params, options) =>
          this.runQuery({
            statements: [[name, params, options?.tokens]],
            database: options?.database,
            transaction: false,
            named: true,
            plugin: id
          }),
        transaction: (statements, options) =>
          this.runQuery({ statements, database: options?.database, transaction: true, named: true, plugin: id }) as Promise<
            unknown[]
          >
      },
      settings: {
        get: <T extends SettingsValue = SettingsValue>(key: string, fallback?: T): T => {
          const saved = this.settings.section('pluginSettings')[id]?.[key]
          if (saved !== undefined) return saved as T
          const field = this.declared(id).find((f) => f.key === key)
          const def = field && 'default' in field ? field.default : undefined
          return (def ?? fallback ?? null) as T
        },
        of: (pluginId) => ({ ...(this.settings.section('pluginSettings')[pluginId] ?? {}) }),
        app: () => this.settings.get()
      },
      logger: { ...pluginLog(id), file: (name) => pluginLog(id, name), app: appLog(id) },
      log: (...values) => pluginLog(id).info(...values)
    }
    this.running.set(id, entry)
    try {
      const cleanup = await start(ctx)
      if (typeof cleanup === 'function') entry.stop = cleanup as () => unknown
    } catch (err) {
      this.running.delete(id)
      throw new Error(`The node script failed to start: ${errorText(err)}`)
    }
  }

  async stop(id: string): Promise<void> {
    const entry = this.running.get(id)
    if (!entry) return
    this.running.delete(id)
    try {
      await entry.stop?.()
    } catch (err) {
      logPlugin(id, 'error', ["The node script's stop failed:", err])
    }
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map((id) => this.stop(id)))
  }

  async call(id: string, name: string, args: unknown[]): Promise<unknown> {
    const entry = this.running.get(id)
    if (!entry) throw new Error(`Plugin ${id} has no node script running.`)
    const fn = entry.handlers.get(name)
    if (!fn) throw new Error(`Plugin ${id}'s node script has no function "${name}" (ctx.handle).`)
    return fn(...args)
  }
}
