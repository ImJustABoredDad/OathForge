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
