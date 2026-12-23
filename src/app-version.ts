import { version } from '../package.json'

/** The packaged app and all plugin contexts use the same release number. */
export const APP_VERSION = version

export function checkAppVersion(minimum: unknown, current = APP_VERSION): string {
  const release = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
  if (typeof minimum !== 'string' || !release.test(minimum)) {
    throw new Error(
      `plugin.json needs "minAppVersion" in major.minor.patch format. Set it to the earliest supported Oath Forge release, for example "${current}".`
    )
  }
  const installed = current.split('.').map(BigInt)
  for (const [i, required] of minimum.split('.').map(BigInt).entries()) {
    if (required < installed[i]) break
    if (required > installed[i]) {
      throw new Error(`This plugin requires Oath Forge ${minimum} or later. You have ${current}. Update Oath Forge to load it.`)
    }
  }
  return minimum
}
