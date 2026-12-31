import type { Dispose, PluginApi } from '@shared/plugin-api'
import { APP_VERSION, isHeld } from '../../../app-version'
import type { PluginInfo } from '@shared/plugins'
import { debounce, errorMessage } from '../lib/dom'
import { writeLog } from '../lib/log'
import { CheckStop, createPluginApi, type CheckReport } from './api'
import { CORE_PLUGINS, type CorePlugin } from '../core-plugins'
import { addPage } from './registry'
import { loadPluginSettings } from './plugin-settings'

/**
 * Runs the plugins that are turned on. Starting one: the main process checks its files
 * (plugin.json, syntax), its node script starts, then its script is imported from plugin://
 * (see main/plugins/host.ts) with a `core` of its own; everything that adds is recorded,
 * so stopping it (turned off, reloaded, a file saved) removes it all.
 *
 * Every script gets its `core` from globalThis.__createPluginApi(import.meta.url): the host puts
 * that call in front of each script, and the module URL's host (<id>.<nonce>) says whose it is.
 *
 * checkPlugin runs the same script with a recording `core` (api.ts, check mode) to find
 * problems without adding anything; the Plugins page shows the result.
 */

/** held: it is on, but made for an older Oath Forge, and the user is asked first (components/old-plugins.ts). */
export type PluginStatus = 'off' | 'held' | 'loading' | 'active' | 'error'

export interface PluginCheck extends CheckReport {
  /** What the plugin adds, in words. */
  added: string[]
  /** The check stopped at a data call made at the top level (not a failure). */
  stoppedAt: string | null
}

export interface PluginState {
  info: PluginInfo
  status: PluginStatus
  error: string | null
  /** Its core.logger lines, warnings and errors, newest last. */
  log: string[]
  /** What it added while running. */
  added: string[]
  /** The last check (null until checked). */
  check: PluginCheck | null
  checking: boolean
  /** Counts successful starts, so the app can tell a reload happened. */
  runs: number
}

interface Running {
  host: string
  disposers: Dispose[]
  stops: (() => void)[]
}

const states = new Map<string, PluginState>()
const running = new Map<string, Running>()
const watchers = new Set<() => void>()
/** Each loaded script's `core`, by its URL's host (<id>.<nonce>). */
const apis = new Map<string, PluginApi>()

;(globalThis as { __createPluginApi?: (url: string) => PluginApi }).__createPluginApi = (url) => {
  const api = apis.get(new URL(url).host)
  if (!api) throw new Error(`${url} wasn't loaded as a plugin (or its plugin has stopped).`)
  return api
}

/** Every plugin folder found, with how it's doing. */
export function pluginStates(): PluginState[] {
  // The core plugins in their own order (the sidebar's), then the others by id.
  const order = (id: string): number => CORE_PLUGINS.findIndex((p) => p.id === id)
  return [...states.values()].sort((a, b) =>
    a.info.core && b.info.core ? order(a.info.id) - order(b.info.id) : a.info.core ? -1 : b.info.core ? 1 : a.info.id.localeCompare(b.info.id)
  )
}

/** The ids of the plugins that are running. */
export function runningPlugins(): string[] {
  return pluginStates()
    .filter((s) => s.status === 'active')
    .map((s) => s.info.id)
}

/** Called whenever a plugin starts, stops, fails, logs or is checked (the Plugins page draws itself again). */
export function watchPlugins(fn: () => void): Dispose {
  watchers.add(fn)
  return () => void watchers.delete(fn)
}

let held: (() => void) | null = null
/** Calls back whenever a plugin that is on waits for the user, also when one does already. */
export function watchHeld(fn: () => void): void {
  held = debounce(fn, 100)
  held()
}

/** Whether the user has to say first that this plugin may run. */
export async function waitsForUser(info: PluginInfo): Promise<boolean> {
  return !info.core && !!info.manifest && isHeld(info.id, info.manifest, await window.api.settings.get())
}

const changed = debounce(() => watchers.forEach((fn) => fn()), 50)

/** Reads the plugins folder and starts every plugin that's on. Errors stay with each plugin. */
export async function loadPlugins(): Promise<void> {
  await loadPluginSettings()
  let infos: PluginInfo[]
  try {
    infos = [...(await coreInfos()), ...(await window.api.plugins.list())]
  } catch (err) {
    console.error('Could not list the plugins:', err)
    return
  }
  for (const info of infos) {
    const state = states.get(info.id)
    if (state) state.info = info
    else
      states.set(info.id, {
        info,
        status: 'off',
        error: null,
        log: [],
        added: [],
        check: null,
        checking: false,
        runs: 0
      })
  }
  for (const id of [...states.keys()]) if (!infos.some((i) => i.id === id)) await stopPlugin(id, true)
  // The core plugins first and one after the other: the sidebar lists their pages in the order they start.
  for (const i of infos.filter((i) => i.core && i.enabled && !running.has(i.id))) await startPlugin(i.id, false)
  await Promise.all(
    infos.filter((i) => !i.core && i.enabled && !running.has(i.id)).map((i) => startPlugin(i.id, false))
  )
  changed()
}

/** Starts the core plugins that are on, nothing else: the app's own tools, ready before the first page opens. */
export async function startCorePlugins(): Promise<void> {
  await loadPluginSettings()
  for (const info of await coreInfos()) {
    if (!states.has(info.id))
      states.set(info.id, { info, status: 'off', error: null, log: [], added: [], check: null, checking: false, runs: 0 })
    else states.get(info.id)!.info = info
    if (info.enabled && !running.has(info.id)) await startPlugin(info.id, false)
  }
  changed()
}

const corePlugin = (id: string): CorePlugin | undefined => CORE_PLUGINS.find((p) => p.id === id)

/** The core plugins as the Plugins page lists them: on unless settings say otherwise. */
async function coreInfos(): Promise<PluginInfo[]> {
  const off = new Set((await window.api.settings.get()).plugins.coreDisabled)
  return CORE_PLUGINS.map((p) => ({
    id: p.id,
    folder: '',
    enabled: !off.has(p.id),
    core: true,
    error: null,
    manifest: {
      id: p.id,
      name: p.name,
      version: 'built in',
      description: p.description,
      author: 'Oath Forge',
      main: '',
      minAppVersion: APP_VERSION
    }
  }))
}

/** A subscription plugin without a subscription: the Plugins page shows this one as a dialog of its own. */
export class SubscribersOnly extends Error {}

/** Turns a plugin on (after checking it: errors stop it from being turned on) or off. */
export async function setPluginEnabled(id: string, on: boolean): Promise<void> {
  if (states.get(id)?.info.core) {
    const plugins = (await window.api.settings.get()).plugins
    const off = new Set(plugins.coreDisabled)
    if (on) off.delete(id)
    else off.add(id)
    await window.api.settings.update('plugins', { ...plugins, coreDisabled: [...off].sort() })
    const state = states.get(id)!
    state.info = { ...state.info, enabled: on }
    if (on) await startPlugin(id, true)
    else await stopPlugin(id)
    // The sidebar lists pages in start order; the others start again behind this one, so it keeps its place.
    if (on) await restartCoreAfter(id)
    return
  }
  if (on) {
    const refused = await window.api.plugins.refusal(id)
    if (refused) throw new SubscribersOnly(refused)
    const check = await checkPlugin(id)
    if (check.errors.length) throw new Error(`It can't be turned on:\n${check.errors.join('\n')}`)
  }
  await window.api.plugins.setEnabled(id, on)
  const state = states.get(id)
  if (state) state.info = { ...state.info, enabled: on }
  if (on) await startPlugin(id, true)
  else await stopPlugin(id)
}

/** Stops a plugin and moves its folder to the Recycle Bin. */
export async function uninstallPlugin(id: string): Promise<void> {
  // Stopped first, while its files and its node script are still there for what it does on stop.
  if (states.get(id)?.info.enabled) await setPluginEnabled(id, false)
  await window.api.plugins.uninstall(id)
  await loadPlugins()
}

/** Turns off the subscription plugins that are on but no longer may be. Returns why, for each. */
export async function stopLapsed(): Promise<string[]> {
  const lapsed = await window.api.plugins.lapsed()
  for (const { id } of lapsed) await setPluginEnabled(id, false)
  return lapsed.map(({ reason }) => reason)
}

/** After a core plugin was turned on: the ones listed after it restart so the sidebar keeps the list's order. */
async function restartCoreAfter(id: string): Promise<void> {
  const later = CORE_PLUGINS.slice(CORE_PLUGINS.findIndex((p) => p.id === id) + 1).map((p) => p.id)
  const again = later.filter((l) => running.has(l))
  for (const l of again) await stopPlugin(l)
  for (const l of again) await startPlugin(l, false)
}

/** Stops the plugin and starts it again with its files (and plugin.json) read afresh. */
export async function reloadPlugin(id: string): Promise<void> {
  await stopPlugin(id)
  await loadPlugins() // reads plugin.json again
  if (!running.has(id) && states.get(id)?.info.enabled) await startPlugin(id, true)
}

/**
 * Checks a plugin without running it for real: its files (main process), then its script with
 * a recording `core`. Nothing is added to the app and the database isn't touched.
 */
export async function checkPlugin(id: string): Promise<PluginCheck> {
  const state = states.get(id)
  const result: PluginCheck = { errors: [], warnings: [], added: [], stoppedAt: null }
  const core = corePlugin(id)
  if (core) {
    result.added.push(...core.pages.map((p) => "Page: " + p.title))
    if (state) state.check = result
    changed()
    return result
  }
  if (state) {
    state.checking = true
    changed()
  }
  try {
    const files = await window.api.plugins.check(id)
    result.errors.push(...files.errors)
    result.warnings.push(...files.warnings)
    const manifest = state?.info.manifest
    if (!result.errors.length && manifest) {
      const host = `${id}.c${nonce()}`
      apis.set(
        host,
        createPluginApi({
          manifest,
          base: `plugin://${host}/`,
          mode: 'check',
          track: (dispose) => dispose,
          added: result.added,
          report: result,
          log: () => {},
          onStop: () => {}
        })
      )
      try {
        await import(/* @vite-ignore */ `plugin://${host}/${manifest.main}`)
      } catch (err) {
        if (err instanceof CheckStop) result.stoppedAt = err.message
        else result.errors.push(`${manifest.main}: ${errorMessage(err)}`)
      } finally {
        apis.delete(host)
      }
    }
  } catch (err) {
    result.errors.push(errorMessage(err))
  }
  if (state) {
    state.check = result
    state.checking = false
    changed()
  }
  return result
}

/** `restart`: also restarts the node script (a reload, or turned on); other windows leave it running. */
async function startPlugin(id: string, restart: boolean): Promise<void> {
  const state = states.get(id)
  if (!state || running.has(id)) return
  const { info } = state
  if (!info.manifest) {
    fail(state, info.error ?? 'plugin.json could not be read.')
    return
  }
  const manifest = info.manifest
  const core = corePlugin(id)
  if (core) return startCore(state, core)
  if (await waitsForUser(info)) {
    state.status = 'held'
    state.error = null
    changed()
    held?.()
    return
  }
  if (running.has(id) || states.get(id) !== state || !state.info.enabled) return // started or turned off meanwhile
  state.status = 'loading'
  state.error = null
  state.added = []
  changed()
  const host = `${id}.n${nonce()}`
  const run: Running = { host, disposers: [], stops: [] }
  running.set(id, run)
  try {
    const files = await window.api.plugins.check(id)
    if (files.errors.length) throw new Error(files.errors.join('\n'))
    files.warnings.forEach((w) => log(state, `Warning: ${w}`))
    if (manifest.node) await window.api.plugins.nodeStart(id, restart)
    // Stopped (or restarted) while the checks ran, as happens when the bundled plugins are copied in
    // at the first start and the folder watcher reloads them: this start is over, the newer one counts.
    if (running.get(id) !== run) return
    apis.set(
      host,
      createPluginApi({
        manifest,
        base: `plugin://${host}/`,
        mode: 'live',
        track: (dispose) => {
          run.disposers.push(dispose)
          return () => {
            const i = run.disposers.indexOf(dispose)
            if (i >= 0) run.disposers.splice(i, 1)
            dispose()
          }
        },
        added: state.added,
        report: { errors: [], warnings: [] },
        log: (line) => log(state, line),
        onStop: (fn) => run.stops.push(fn)
      })
    )
    // A new host name on every start, so the browser imports every module of the plugin afresh.
    await import(/* @vite-ignore */ `plugin://${host}/${manifest.main}`)
    if (running.get(id) !== run) return discard(run)
    state.status = 'active'
    state.runs++
  } catch (err) {
    // Stopped while it started: that is why it failed, and a newer start may be running by now.
    if (running.get(id) !== run) return discard(run)
    await stopPlugin(id)
    fail(state, errorMessage(err))
  }
  changed()
}

/** Removes what a start that was stopped halfway added after the stop. */
function discard(run: Running): void {
  for (const dispose of run.disposers.reverse()) dispose()
  apis.delete(run.host)
}

/** A core plugin starts in this window: its pages are added as any plugin's are, and go with it. */
function startCore(state: PluginState, core: CorePlugin): void {
  const run: Running = { host: '', disposers: [], stops: [] }
  running.set(core.id, run)
  state.error = null
  state.added = []
  try {
    for (const page of core.pages) {
      run.disposers.push(addPage({ ...page, plugin: core.name, core: true }))
      state.added.push("Page: " + page.title)
    }
    const stop = core.activate?.()
    if (typeof stop === 'function') run.disposers.push(stop)
    state.status = 'active'
    state.runs++
  } catch (err) {
    for (const dispose of run.disposers.reverse()) dispose()
    running.delete(core.id)
    fail(state, errorMessage(err))
  }
  changed()
}

async function stopPlugin(id: string, forget = false): Promise<void> {
  const run = running.get(id)
  running.delete(id)
  const state = states.get(id)
  if (run) {
    for (const fn of run.stops) {
      try {
        fn()
      } catch (err) {
        if (state) log(state, `onStop failed: ${errorMessage(err)}`)
      }
    }
    for (const dispose of run.disposers.reverse()) {
      try {
        dispose()
      } catch (err) {
        console.error(`Plugin ${id}: cleanup failed`, err)
      }
    }
    apis.delete(run.host)
  }
  if (forget) states.delete(id)
  else if (state && state.status !== 'error') state.status = 'off'
  if (state && !state.info.enabled && !state.info.core) void window.api.plugins.nodeStop(id).catch(() => {})
  changed()
}

function fail(state: PluginState, message: string): void {
  if (state.info.core) writeLog({ level: 'error', source: state.info.id, text: message })
  else writeLog({ level: 'error', plugin: state.info.id, text: message })
  state.status = 'error'
  state.error = message
  log(state, `Error: ${message}`)
}

function log(state: PluginState, line: string): void {
  state.log.push(`${new Date().toLocaleTimeString()}  ${line}`)
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200)
  changed()
}

const nonce = (): string => (Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).replace(/[^a-z0-9]/g, '')

// A file in a plugin's folder was saved: a running plugin reloads; the Plugins page (when open)
// shows a fresh check.
window.api.plugins.onChanged((id) => {
  if (corePlugin(id)) return
  void (async () => {
    if (running.has(id) || states.get(id)?.status === 'error') await reloadPlugin(id)
    else await loadPlugins()
    if (watchers.size && states.has(id)) await checkPlugin(id)
  })()
})
