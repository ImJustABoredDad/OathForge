import type { Dispose } from '@shared/plugin-api'
import { pluginStates } from './loader'

/**
 * The game version the app is set up for (settings.gameVersion.selected: a game version plugin's id, '' for the built-in
 * TrinityCore 3.3.5). A plugin runs what makes up its version (table definitions, value lists, providers) with
 * core.versions.whenSelected: it starts when the version is picked and is undone when another is.
 */

interface Hook {
  version: string
  run: () => void | Dispose
  stop: Dispose | null
}

let selected = ''
const hooks = new Set<Hook>()
const listeners = new Set<(id: string) => void>()

export const currentVersion = (): string => selected

function start(hook: Hook): void {
  try {
    const stop = hook.run()
    hook.stop = typeof stop === 'function' ? stop : null
  } catch (err) {
    console.error('Game version:', err)
  }
}

function stop(hook: Hook): void {
  try {
    hook.stop?.()
  } catch (err) {
    console.error('Game version:', err)
  }
  hook.stop = null
}

/** Picks the version (what Settings saved, or what was saved at start): the old one's hooks stop, the new one's run. */
export function setVersion(id: string): void {
  if (id === selected) return
  for (const hook of hooks) if (hook.version === selected) stop(hook)
  selected = id
  for (const hook of hooks) if (hook.version === selected) start(hook)
  listeners.forEach((fn) => fn(selected))
}

/** Runs \`run\` while \`version\` is the one selected (now, if it is). Returns what removes it (and undoes it). */
export function whenVersion(version: string, run: () => void | Dispose): Dispose {
  const hook: Hook = { version, run, stop: null }
  hooks.add(hook)
  if (version === selected) start(hook)
  return () => {
    stop(hook)
    hooks.delete(hook)
  }
}

export function onVersionChange(fn: (id: string) => void): Dispose {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export interface VersionInfo {
  id: string
  name: string
  /** The plugin that makes it. */
  plugin: string
}

/** The game version plugins that are on. */
export function versionList(): VersionInfo[] {
  return pluginStates().flatMap((s) =>
    s.info.enabled && s.info.manifest?.gameVersion
      ? [{ id: s.info.manifest.gameVersion.id, name: s.info.manifest.gameVersion.name, plugin: s.info.id }]
      : []
  )
}
