import { version } from '../package.json'

/** The packaged app and all plugin contexts use the same release number. */
export const APP_VERSION = version

/** "0.5" of "0.5.7": the plugin API only changes between these, so a plugin made for one 0.5 release runs in all of them. */
export const seriesOf = (release: string): string => release.split('.').slice(0, 2).join('.')

/** What a new plugin asks for: the first release of this series. */
export const SERIES_START = `${seriesOf(APP_VERSION)}.0`

/** The series ("0.6") a plugin with this minAppVersion needs when the app is too old for it, or null. The last number doesn't count. */
export function neededSeries(minimum: string, current = APP_VERSION): string | null {
  const [major, minor] = minimum.split('.').map(Number) as [number, number]
  const [ownMajor, ownMinor] = current.split('.').map(Number) as [number, number]
  return major > ownMajor || (major === ownMajor && minor > ownMinor) ? seriesOf(minimum) : null
}

/** The series ("0.5") a plugin was made for when that is older than the app's, or null. */
export function olderSeries(minimum: string, current = APP_VERSION): string | null {
  return neededSeries(current, minimum) ? seriesOf(minimum) : null
}

/** What stands in `plugins.runOld` for a version of an old plugin the user lets run in this release series of the app. */
export const oldPluginKey = (id: string, version: string): string => `${id}@${version}@${seriesOf(APP_VERSION)}`

/** Whether a plugin that is on doesn't run yet: it is made for an older app, and the user hasn't said it may. */
export function isHeld(
  id: string,
  manifest: { version: string; minAppVersion: string },
  settings: { plugins: { runOld: string[] }; pluginUpdates: { askOld: boolean } }
): boolean {
  return (
    settings.pluginUpdates.askOld &&
    olderSeries(manifest.minAppVersion) !== null &&
    !settings.plugins.runOld.includes(oldPluginKey(id, manifest.version))
  )
}

export function checkAppVersion(minimum: unknown, current = APP_VERSION): string {
  const release = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
  if (typeof minimum !== 'string' || !release.test(minimum)) {
    throw new Error(
      `plugin.json needs "minAppVersion" in major.minor.patch format. Set it to the Oath Forge release it is made for, for example "${seriesOf(current)}.0".`
    )
  }
  const needed = neededSeries(minimum, current)
  if (needed)
    throw new Error(
      `This plugin requires Oath Forge ${needed} or later. You have ${current}. Update Oath Forge to load it.`
    )
  return minimum
}
