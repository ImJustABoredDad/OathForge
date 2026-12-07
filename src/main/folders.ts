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

/** Where plugins live: a Plugins folder next to Oath Forge, else the app's data folder (the system default). */
export function pluginsFolder(): { path: string; fallback: boolean } {
  const next = join(appFolder(), 'Plugins')
  if (canWrite(next)) return { path: next, fallback: false }
  return { path: join(app.getPath('userData'), 'plugins'), fallback: true }
}

/** The system's default plugins folder (what was used before the Plugins folder next to Oath Forge). */
export function legacyPluginsFolder(): string {
  return join(app.getPath('userData'), 'plugins')
}

/** The data folder the app used under its earlier name (%APPDATA%\BuildBuddy). */
const LEGACY_DATA_FOLDER_NAME = 'BuildBuddy'

/**
 * The app was called BuildBuddy before it was Oath Forge, and kept its settings, query sets and
 * plugin data in %APPDATA%\BuildBuddy. The first start under the new name copies them over (the
 * old folder is left alone). Only for the default data folder: not when --user-data-dir is used.
 */
export function migrateLegacyDataFolder(): void {
  const current = app.getPath('userData')
  const legacy = join(app.getPath('appData'), LEGACY_DATA_FOLDER_NAME)
  if (current.toLowerCase() === legacy.toLowerCase()) return
  if (dirname(current).toLowerCase() !== app.getPath('appData').toLowerCase()) return
  if (existsSync(join(current, 'settings.json')) || !existsSync(join(legacy, 'settings.json'))) return
  try {
    // Settings, query sets and plugin data; the old caches aren't worth copying.
    for (const name of ['settings.json', 'queries', 'plugin-data', 'plugins']) {
      const from = join(legacy, name)
      if (existsSync(from)) cpSync(from, join(current, name), { recursive: true })
    }
  } catch (err) {
    console.error('Could not copy the settings from the old data folder:', err)
  }
}
