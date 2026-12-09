import { app } from 'electron'
import { cpSync, existsSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Folders next to Oath Forge. The app's own files (Exports, Plugins) go in the folder Oath Forge
 * runs from when it can write there, and in the system's per-user location when it can't
 * (Program Files, a macOS app bundle, a read-only install).
 */

/** The folder Oath Forge runs from: the exe's folder when installed, the project folder in dev. */
export function appFolder(): string {
  return app.isPackaged ? dirname(app.getPath('exe')) : app.getAppPath()
}

const writableCache = new Map<string, boolean>()

/**
 * Whether files can be created in `dir` (or, if it isn't there yet, where it would be created).
 * Tried for real: on Windows the permission flags say nothing about Program Files. Remembered per path.
 */
export function canWrite(dir: string): boolean {
  const cached = writableCache.get(dir)
  if (cached !== undefined) return cached
  let parent = dir
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent)
  let ok = false
  try {
    const probe = join(parent, `.write-test-${process.pid}`)
    writeFileSync(probe, '')
    unlinkSync(probe)
    ok = true
  } catch {
    // Not writable.
  }
  writableCache.set(dir, ok)
  return ok
}

/**
 * Where this copy of Oath Forge keeps its own data: settings.json, query sets and plugin data, next to the exe
 * (the project folder in dev). Every copy of the app has its own, so two copies set up for two servers
 * never share a file. When that folder can't be written to (Program Files…) it is the system's per-user
 * folder instead, and copies installed there do share it.
 */
export function dataFolder(): string {
  const next = appFolder()
  return canWrite(next) ? next : app.getPath('userData')
}

/**
 * Called before the app is ready: Chromium's own files (cache, local storage) go in a Data folder next to the
 * exe too, so two copies running at once don't fight over one profile. Not when the folder can't be written to.
 */
/** The per-user folder the app used before (shared by every copy): %APPDATA%\Oath Forge. */
let sharedFolder = ''

export function useLocalProfile(): void {
  sharedFolder = app.getPath('userData')
  const profile = join(appFolder(), 'Data')
  if (canWrite(profile)) app.setPath('userData', profile)
}

/**
 * The app kept settings.json, the query sets and the plugin data in %APPDATA%Oath Forge (shared by every
 * copy). A copy that has no settings.json of its own yet takes one copy of them, once; after that it is on its own.
 */
export function migrateSharedSettings(): void {
  const target = dataFolder()
  if (existsSync(join(target, 'settings.json'))) return
  const shared = sharedFolder
  if (shared.toLowerCase() === target.toLowerCase() || !existsSync(join(shared, 'settings.json'))) return
  try {
    for (const name of ['settings.json', 'queries', 'plugin-data']) {
      const from = join(shared, name)
      if (existsSync(from)) cpSync(from, join(target, name), { recursive: true })
    }
  } catch (err) {
    console.error('Could not copy the settings from the shared data folder:', err)
  }
}

/** Where plugins live: a Plugins folder next to Oath Forge, else the app's data folder (the system default). */
export function pluginsFolder(): { path: string; fallback: boolean } {
  const next = join(appFolder(), 'Plugins')
  if (canWrite(next)) return { path: next, fallback: false }
  return { path: join(app.getPath('userData'), 'plugins'), fallback: true }
}

/** The data folder the app used under its earlier name (%APPDATA%\BuildBuddy). */
const LEGACY_DATA_FOLDER_NAME = 'BuildBuddy'

/**
 * The app was called BuildBuddy before it was Oath Forge, and kept its settings, query sets and
 * plugin data in %APPDATA%\BuildBuddy. The first start under the new name copies them over (the
 * old folder is left alone). Only for the default data folder: not when --user-data-dir is used.
 */
export function migrateLegacyDataFolder(): void {
  const current = dataFolder()
  const legacy = join(app.getPath('appData'), LEGACY_DATA_FOLDER_NAME)
  if (current.toLowerCase() === legacy.toLowerCase()) return
  if (existsSync(join(current, 'settings.json')) || !existsSync(join(legacy, 'settings.json'))) return
  try {
    // Settings, query sets and plugin data; the old caches aren't worth copying, and plugins live in the Plugins folder.
    for (const name of ['settings.json', 'queries', 'plugin-data']) {
      const from = join(legacy, name)
      if (existsSync(from)) cpSync(from, join(current, name), { recursive: true })
    }
  } catch (err) {
    console.error('Could not copy the settings from the old data folder:', err)
  }
}
