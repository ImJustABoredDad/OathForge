import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { parseCatalog, type CatalogPlugin, type LibraryPlugin, type PluginOffer, type PluginRefusal } from '@shared/plugin-store'
import { CORE_PLUGIN_META } from '@shared/core-plugins'
import { errorText } from '@shared/text'
import { isNewerVersion } from '@shared/updates'
import { neededSeries } from '../../app-version'
import { Refused, type AccountService } from '../account/service'
import type { PluginHost } from './host'

const run = promisify(execFile)
const PATH = '/api/plugins'
/** How long the website's list is used before it is asked again. */
const LIST_AGE = 10 * 60_000
/** How long a yes counts, so the check before a plugin is turned on and the turning on ask once. */
const YES_AGE = 60_000

/**
 * The website's plugins (functions/plugins.js of the site): the library to install from, newer versions of the installed ones, and whether a
 * subscription plugin may be turned on. The website decides that; it answers for the account the app is signed in to.
 */
export class PluginStore {
  private list: { at: number; plugins: CatalogPlugin[] } | null = null
  private readonly yes = new Map<string, number>()
  private readonly downloading = new Set<string>()
  /** The ids known to be subscription plugins, kept on disk: checked at each start, and when the website can't be reached. */
  private readonly file = join(app.getPath('userData'), 'subscription-plugins.json')
  private known: Set<string>

  constructor(
    private readonly account: AccountService,
    private readonly host: PluginHost
  ) {
    try {
      const ids = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      this.known = new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [])
    } catch {
      this.known = new Set() // None met yet.
    }
  }

  /** Every plugin the website offers, next to the installed version. `fresh`: ask the website now. */
  async library(fresh: boolean): Promise<LibraryPlugin[]> {
    const plugins = await this.catalog(fresh)
    const here = new Map(this.host.list().map((info) => [info.id, info.manifest?.version ?? 'unknown']))
    return plugins.map((plugin) => {
      const { id, name, category, description, author, version, notes, size, minAppVersion } = plugin
      const installed = here.get(id) ?? null
      return {
        id,
        name,
        category,
        description,
        author,
        installed,
        version,
        notes,
        size,
        newer: installed !== null && (!isVersion(installed) || isNewerVersion(version, installed)),
        needsApp: neededSeries(minAppVersion)
      }
    })
  }

  /** The installed plugins the website offers. */
  async offers(fresh: boolean): Promise<PluginOffer[]> {
    return (await this.library(fresh)).filter((plugin): plugin is PluginOffer => plugin.installed !== null)
  }

  /** The ids of the plugins the website offers. */
  async offered(): Promise<Set<string>> {
    return new Set((await this.catalog(false)).map((plugin) => plugin.id))
  }

  /** Why the plugin may not be turned on, or null. A plugin the website doesn't know is the user's own business. */
  async refusal(id: string): Promise<string | null> {
    if (Date.now() - (this.yes.get(id) ?? 0) < YES_AGE) return null
    try {
      const { category } = await this.account.ask(PATH, { action: 'use', id })
      this.remember(id, category === 'subscription')
    } catch (err) {
      const status = err instanceof Refused ? err.status : 0
      if (status === 401 || status === 403) {
        this.remember(id, true)
        return errorText(err)
      }
      // No answer: a subscriber keeps working without internet.
      if (status !== 404 && this.known.has(id) && !this.account.get()?.subscribed)
        return 'This is a subscriber-only plugin, and the Oath Forge website could not be reached to check your subscription.'
      if (status !== 404) return null
    }
    this.yes.set(id, Date.now())
    return null
  }

  /** The subscription plugins that are on but no longer may be. Asked when the app starts. */
  async lapsed(): Promise<PluginRefusal[]> {
    const enabled = this.host.list().filter((info) => info.enabled)
    if (!enabled.length) return []
    await this.catalog(false).catch(() => {}) // One may have become a subscription plugin since.
    const on = enabled.filter((info) => this.known.has(info.id))
    const answers = await Promise.all(on.map(async ({ id }) => ({ id, reason: await this.refusal(id) })))
    return answers.filter((answer): answer is PluginRefusal => answer.reason !== null)
  }

  /** Downloads a plugin of the website into the plugins folder. It is off until the user turns it on. */
  install(id: string): Promise<void> {
    return this.download(id, (folder, version) => this.host.install(id, folder, version))
  }

  /** Downloads the website's version of an installed plugin and puts it in place of the one that is there. */
  update(id: string): Promise<void> {
    return this.download(id, (folder, version) => this.host.replace(id, folder, version))
  }

  /** Fetches the website's version, checks and unpacks it, then has `place` move it from its folder to where it belongs. */
  private async download(id: string, place: (folder: string, version: string) => Promise<void>): Promise<void> {
    if (this.downloading.has(id)) throw new Error('This plugin is already being downloaded.')
    this.downloading.add(id)
    const folder = join(this.host.folder, `.update-${id}`) // a leading dot: not a plugin, and not watched
    try {
      const plugin = (await this.catalog(true)).find((p) => p.id === id)
      if (!plugin) throw new Error('The website no longer offers this plugin.')
      const needed = neededSeries(plugin.minAppVersion)
      if (needed) throw new Error(`${plugin.name} ${plugin.version} needs Oath Forge ${needed}. Update the app first.`)
      const parts: Buffer[] = []
      for (let n = 0; n < plugin.pieces; n++) {
        const { data } = await this.account.ask(PATH, { action: 'piece', id, release: plugin.release, n })
        if (typeof data !== 'string') throw new Error('The website’s answer could not be read.')
        parts.push(Buffer.from(data, 'base64'))
      }
      const zip = Buffer.concat(parts)
      if (zip.length !== plugin.size || createHash('sha256').update(zip).digest('hex') !== plugin.sha256)
        throw new Error('The download arrived damaged. Try again.')
      await rm(folder, { recursive: true, force: true })
      await mkdir(folder, { recursive: true })
      const file = join(folder, 'plugin.zip')
      await writeFile(file, zip)
      // Windows' own tar, which also reads ZIP files (and refuses paths that lead out of the folder).
      const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      await run(tar, ['-xf', file, '-C', folder], { windowsHide: true })
      await place(join(folder, id), plugin.version)
    } finally {
      this.downloading.delete(id)
      await rm(folder, { recursive: true, force: true }).catch(() => {})
    }
  }

  private async catalog(fresh: boolean): Promise<CatalogPlugin[]> {
    if (!fresh && this.list && Date.now() - this.list.at < LIST_AGE) return this.list.plugins
    // Never one with the name of a built-in tool: the app leaves such a folder out.
    const plugins = parseCatalog(await this.account.ask(PATH)).filter((p) => !Object.hasOwn(CORE_PLUGIN_META, p.id))
    this.list = { at: Date.now(), plugins }
    for (const { id, category } of plugins) this.remember(id, category === 'subscription')
    return plugins
  }

  private remember(id: string, subscription: boolean): void {
    if (this.known.has(id) === subscription) return
    if (subscription) this.known.add(id)
    else this.known.delete(id)
    try {
      writeFileSync(this.file, JSON.stringify([...this.known]))
    } catch (err) {
      console.error('Could not remember the subscription plugins:', errorText(err))
    }
  }
}

const isVersion = (version: string): boolean => /^\d+\.\d+\.\d+$/.test(version)
