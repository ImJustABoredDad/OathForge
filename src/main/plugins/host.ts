import { BrowserWindow, net, protocol, shell } from 'electron'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher
} from 'node:fs'
import { cp, rename, rm } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { basename, dirname, extname, join, normalize, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PluginManifest } from '@shared/plugin-api'
import { checkAppVersion, isHeld } from '../../app-version'
import { CORE_PLUGIN_META } from '@shared/core-plugins'
import { sql } from '../database/queries'
import { BUILT_IN_QUERIES, type QueryName } from '../database/queries/trinitycore-335'
import { IpcChannel } from '@shared/ipc'
import type {
  PluginFileCheck,
  PluginInfo,
  PluginQueryRequest,
  PluginTemplate,
  PluginWindowRequest
} from '@shared/plugins'
import type { PluginQuerySetGroup } from '@shared/queries'
import { errorText } from '@shared/text'
import { openFolder, openPath } from '../open-path'
import { DatabasePool, type WorldDatabase } from '../database/pool'
import { dataFolder, pluginsFolder } from '../folders'
import type { SettingsStore } from '../settings/store'
import { createAppWindow } from '../window'
import { NodeScripts } from './node-scripts'
import { PluginQuerySets, type PluginRef } from './query-sets'
import type { EngineModuleRef } from '../engine-modules'
import { createFromTemplate, writePluginTypes } from './templates'

/**
 * Plugins: folders in the Plugins folder next to Oath Forge (folders.ts; %APPDATA%\Oath Forge\plugins
 * when that can't be written to), each with a plugin.json and a script
 * (JavaScript or TypeScript). The renderer imports the scripts from plugin://<id>.<nonce>/,
 * served here: every script gets the global-looking `core` (one line put in front, which
 * asks the renderer for this plugin's API by the module's URL), and TypeScript is turned into
 * JavaScript on the way (Node's type stripping), so a plugin needs no build step. The nonce
 * changes on every start, so a reload gets every module afresh.
 *
 * Also here: the checks the Plugins page shows (plugin.json, files, syntax), raw SQL for
 * core.database, the optional node script (node-scripts.ts) and the folder watcher that reloads a
 * plugin when one of its files changes.
 */

export const PLUGIN_SCHEME = 'plugin'

/** Before the app is ready: plugin:// behaves like https (modules, fetch, CORS). */
export function registerPluginScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PLUGIN_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
    }
  ])
}

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/
/** Tried in order when plugin.json has no "main". */
const DEFAULT_MAINS = ['plugin.js', 'plugin.ts', 'index.js', 'index.ts']
const SCRIPT = /\.(m?js|m?ts)$/i
/** Folders never served as scripts, checked or watched: the types "New Plugin" writes, packages. */
const SKIP_FOLDERS = new Set(['node_modules', 'types'])
/** Put in front of every script: the plugin's API, looked up by the module's URL (see renderer plugins/loader.ts). */
const PROLOGUE = 'const core = globalThis.__createPluginApi(import.meta.url);'

const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.ts': 'text/javascript',
  '.mts': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.txt': 'text/plain'
}

export class PluginHost {
  readonly folder: string
  private readonly dataFolder: string
  private readonly dbc: DatabasePool
  private readonly nodeScripts: NodeScripts
  private watcher: FSWatcher | null = null
  private readonly changeTimers = new Map<string, NodeJS.Timeout>()
  /** What each plugin's folder looked like last (folderState): tells a change from a file that was only read. */
  private readonly states = new Map<string, string>()
  /** Called (main process) when a plugin's files change on disk. */
  private readonly changeListeners = new Set<(id: string) => void>()
  /** The query sets plugins ship (their queries folders). */
  private readonly querySets: PluginQuerySets

  constructor(
    private readonly settings: SettingsStore,
    private readonly world: WorldDatabase
  ) {
    this.folder = pluginsFolder().path
    this.dataFolder = join(dataFolder(), 'plugin-data')
    this.dbc = new DatabasePool(settings, (cfg) => cfg.dbcDatabase)
    this.querySets = new PluginQuerySets(settings, (id) => this.versionPacks().find((p) => p.id === id)?.querySet)
    this.nodeScripts = new NodeScripts(
      (request) => this.query(request),
      settings,
      (id) => {
        try {
          return readManifest(this.pluginDir(id), id).settings ?? []
        } catch {
          return []
        }
      }
    )
  }

  onFilesChanged(fn: (id: string) => void): void {
    this.changeListeners.add(fn)
  }

  /** Serves plugin:// and starts watching the plugins folder (call once the app is ready). */
  serve(): void {
    protocol.handle(PLUGIN_SCHEME, (request) => this.respond(request))
    this.watch()
  }

  dispose(): void {
    this.watcher?.close()
    void this.nodeScripts.stopAll()
  }

  /** Every plugin folder, with its manifest (or why it can't be read) and whether it's on. */
  list(): PluginInfo[] {
    mkdirSync(this.folder, { recursive: true })
    const enabled = new Set(this.settings.section('plugins').enabled)
    const out: PluginInfo[] = []
    for (const name of readdirSync(this.folder)) {
      const dir = join(this.folder, name)
      if (name.startsWith('.') || Object.hasOwn(CORE_PLUGIN_META, name) || !statSync(dir).isDirectory()) continue
      const info: PluginInfo = { id: name, folder: dir, enabled: enabled.has(name), manifest: null, error: null }
      try {
        info.manifest = readManifest(dir, name)
      } catch (err) {
        info.error = errorText(err)
      }
      out.push(info)
    }
    return out.sort((a, b) => a.id.localeCompare(b.id))
  }

  async setEnabled(id: string, on: boolean): Promise<void> {
    const plugins = this.settings.section('plugins')
    const enabled = new Set(plugins.enabled)
    if (on) enabled.add(id)
    else enabled.delete(id)
    await this.settings.update('plugins', { ...plugins, enabled: [...enabled].sort() })
    if (!on) await this.nodeScripts.stop(id)
  }

  openFolder(id?: string): Promise<void> {
    return id && ID.test(id) ? openPath(join(this.folder, id)) : openFolder(this.folder)
  }

  /** A new plugin from the template (plugin.json, plugin.js, types). Returns its id. */
  create(name: string, template: PluginTemplate): string {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'my-plugin'
    let id = base
    for (let n = 2; existsSync(join(this.folder, id)); n++) id = `${base}-${n}`
    createFromTemplate(join(this.folder, id), id, name.trim() || id, template)
    return id
  }

  /** Moves a downloaded plugin into the plugins folder. A folder that is there already is never touched. */
  async install(id: string, from: string, version: string): Promise<void> {
    checkDownload(from, id, version)
    const dir = join(this.folder, id)
    if (existsSync(dir)) throw new Error(`There is already a folder "${id}" in the plugins folder.`)
    await moveFolder(from, dir)
  }

  /**
   * Puts the files in `from` (a new version) in place of an installed plugin's. Files the user or the plugin added to
   * the folder (query sets, saved texts) come along; scripts the new version no longer has don't. The watcher then
   * reloads the plugin if it's on.
   */
  async replace(id: string, from: string, version: string): Promise<void> {
    const dir = this.pluginDir(id)
    checkDownload(from, id, version)
    await cp(dir, from, {
      recursive: true,
      force: false,
      filter: (path) => !SCRIPT.test(path) && !/\.cjs$/i.test(path) && !SKIP_FOLDERS.has(basename(path))
    })
    await this.nodeScripts.stop(id)
    const old = join(this.folder, `.old-${id}`)
    await rm(old, { recursive: true, force: true })
    await moveFolder(dir, old)
    try {
      await moveFolder(from, dir)
    } catch (err) {
      await moveFolder(old, dir)
      throw err
    }
    await rm(old, { recursive: true, force: true }).catch(() => {}) // A file still open: gone at the next update.
  }

  /**
   * Turns a plugin off and moves its folder to the Recycle Bin. Its settings, query set choice and stored data stay, so
   * installing it again carries on with them.
   */
  async uninstall(id: string): Promise<void> {
    const info = this.list().find((plugin) => plugin.id === id)
    if (!info) throw new Error(`No plugin "${id}".`)
    await this.setEnabled(id, false)
    try {
      await whenFree(() => shell.trashItem(info.folder))
    } catch (err) {
      throw new Error(
        `"${id}" was turned off, but its folder could not be moved to the Recycle Bin. Close what has it open and try again. (${errorText(err)})`
      )
    }
  }

  /** Rewrites core.d.ts and the types folder in the plugin's folder. */
  writeTypes(id: string): void {
    writePluginTypes(this.pluginDir(id))
  }

  /**
   * What the main process can check before a plugin runs: plugin.json, the minimum app version, the
   * entry and node scripts, and the syntax of every script in the folder (with line and column).
   */
  check(id: string): PluginFileCheck {
    const result: PluginFileCheck = { errors: [], warnings: [] }
    let dir: string
    let manifest: PluginManifest
    try {
      dir = this.pluginDir(id)
      manifest = readManifest(dir, id)
    } catch (err) {
      result.errors.push(errorText(err))
      return result
    }
    if (manifest.node) {
      if (!existsSync(join(dir, manifest.node)))
        result.errors.push(`The node script "${manifest.node}" isn't in the folder.`)
      else if (!/\.mjs$/i.test(manifest.node))
        result.warnings.push(`The node script should end in .mjs, so Node reads it as an ES module.`)
    }
    if (manifest.engine) {
      if (!existsSync(join(dir, manifest.engine)))
        result.errors.push(`The engine module "${manifest.engine}" isn't in the folder.`)
      else if (!/\.mjs$/i.test(manifest.engine))
        result.errors.push('The engine module must end in .mjs: it is an ES module the main process and the world workers import.')
    }
    for (const file of scriptFiles(dir)) {
      const error = syntaxError(file, relative(dir, file).replaceAll(sep, '/'))
      if (error) result.errors.push(error)
    }
    return result
  }

  /** The plugin's stored data (null when it has none). */
  readData(id: string): unknown {
    const file = this.dataFile(id)
    if (!existsSync(file)) return null
    const text = readFileSync(file, 'utf8')
    try {
      return JSON.parse(text)
    } catch (err) {
      // Kept under another name: the plugin starts empty, and what it saves next must not take the old data's place.
      const kept = file.replace(/\.json$/, `.invalid-${Date.now()}.json`)
      renameSync(file, kept)
      console.error(`The stored data of the plugin ${id} could not be read and was moved to ${kept}:`, err)
      return null
    }
  }

  writeData(id: string, value: unknown): void {
    mkdirSync(this.dataFolder, { recursive: true })
    const file = this.dataFile(id)
    // A temp file, then renamed: a crash can never leave half of it.
    writeFileSync(file + '.tmp', JSON.stringify(value ?? null, null, 2) + '\n')
    renameSync(file + '.tmp', file)
  }

  /** core.files.writeText: a text file inside the plugin's folder. */
  writeFile(id: string, path: string, text: string): void {
    const root = this.pluginDir(id)
    const file = normalize(join(root, path))
    if (!file.startsWith(root + sep)) throw new Error(`"${path}" is outside the plugin's folder.`)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
    // Its own file doesn't reload it. (A change by someone else that is waiting still does.)
    if (!this.changeTimers.has(id)) this.states.set(id, folderState(root))
  }

  /**
   * Raw SQL (core.database): one statement, or several in one transaction. A named request holds
   * the names of statements in the plugin's query set (core.database.queries) instead of SQL.
   */
  async query(request: PluginQueryRequest): Promise<unknown> {
    const pool = request.database === 'dbc' ? this.dbc : this.world
    let statements = request.statements
    if (request.named) {
      const core = request.plugin ? CORE_PLUGIN_META[request.plugin] : undefined
      if (core) {
        // A core plugin written with the plugin API (Smart AI) runs its own statements from the query catalog,
        // through the query set picked for it on the Settings page.
        const id = request.plugin!
        if (this.settings.section('plugins').coreDisabled.includes(id)) throw new Error(core.name + ' is turned off.')
        statements = statements.map(([name, params, tokens]) => {
          if (!core.prefixes.some((prefix) => name.startsWith(prefix)) || !Object.hasOwn(BUILT_IN_QUERIES, name))
            throw new Error(`${core.name} has no statement named ${name}.`)
          return [sql(name as QueryName, tokens, id), params]
        })
      } else {
        const plugin = this.pluginRef(request.plugin ?? '')
        statements = statements.map(([name, params, tokens]) => [this.querySets.sql(plugin, name, tokens), params])
      }
    }
    if (!request.transaction) {
      const [query, params] = statements[0] ?? ['']
      const [result] = await pool.pool().query(query, params ?? [])
      return result
    }
    return pool.transaction(async (conn) => {
      const results: unknown[] = []
      for (const [query, params] of statements) results.push((await conn.query(query, params ?? []))[0])
      return results
    })
  }

  /** The query sets of every plugin that ships some (Settings → Plugin Query Sets). */
  listQuerySets(): PluginQuerySetGroup[] {
    const groups: PluginQuerySetGroup[] = []
    for (const info of this.list()) {
      const group = this.querySets.group({
        id: info.id,
        name: info.manifest?.name ?? info.id,
        dir: join(this.folder, info.id),
        defaultSet: info.manifest?.defaultQuerySet
      })
      if (group) groups.push(group)
    }
    return groups
  }

  /** A copy of the plugin's default query set to change for another server; returns its file. */
  copyQuerySet(id: string): string {
    return this.querySets.copyDefault(this.pluginRef(id))
  }

  /** The game version plugins that are on. */
  versionPacks(): VersionPack[] {
    return this.list().flatMap((info) =>
      info.enabled && info.manifest?.gameVersion
        ? [
            {
              id: info.manifest.gameVersion.id,
              name: info.manifest.gameVersion.name,
              plugin: info.id,
              queriesDir: join(info.folder, 'queries'),
              querySet: info.manifest.gameVersion.querySet
            }
          ]
        : []
    )
  }

  /**
   * The engine modules to install, in plugin order: those of the plugins that are on (a game version plugin's only while
   * its version is the one selected).
   */
  engineModules(): EngineModuleRef[] {
    const selected = this.settings.section('gameVersion').selected
    const settings = {
      plugins: this.settings.section('plugins'),
      pluginUpdates: this.settings.section('pluginUpdates')
    }
    return this.list().flatMap((info) => {
      const manifest = info.manifest
      if (!info.enabled || !manifest?.engine || isHeld(info.id, manifest, settings)) return []
      if (manifest.gameVersion && manifest.gameVersion.id !== selected) return []
      return [{ plugin: info.id, folder: info.folder, file: join(info.folder, manifest.engine) }]
    })
  }

  /** Opens the plugin's queries folder in Explorer. */
  async openQueryFolder(id: string): Promise<void> {
    await openPath(this.querySets.ensureFolder(this.pluginRef(id)))
  }

  async nodeStart(id: string, restart: boolean): Promise<void> {
    const manifest = readManifest(this.pluginDir(id), id)
    if (manifest.node) await this.nodeScripts.start(id, join(this.pluginDir(id), manifest.node), restart)
  }

  nodeStop(id: string): Promise<void> {
    return this.nodeScripts.stop(id)
  }

  nodeCall(id: string, name: string, args: unknown[]): Promise<unknown> {
    return this.nodeScripts.call(id, name, args)
  }

  /** Opens a plugin view or an app page in a window of its own. */
  openWindow(request: PluginWindowRequest): void {
    const target = request.view ? `view:${request.plugin}/${request.view}` : `page:${request.page ?? ''}`
    const hash = new URLSearchParams({ window: target, args: JSON.stringify(request.args ?? {}) }).toString()
    createAppWindow({
      title: request.title || 'Oath Forge',
      width: Math.max(320, Math.round(request.width ?? 900)),
      height: Math.max(240, Math.round(request.height ?? 700)),
      hash
    })
  }

  // ── Internals ────────────────────────────────────────────────────

  private pluginRef(id: string): PluginRef {
    const dir = this.pluginDir(id)
    let manifest: PluginManifest | null = null
    try {
      manifest = readManifest(dir, id)
    } catch {
      // A broken plugin.json: the plugin has no default set named.
    }
    return { id, name: manifest?.name ?? id, dir, defaultSet: manifest?.defaultQuerySet }
  }

  private pluginDir(id: string): string {
    if (!ID.test(id) || !existsSync(join(this.folder, id))) throw new Error(`No plugin "${id}".`)
    return join(this.folder, id)
  }

  private dataFile(id: string): string {
    if (!ID.test(id)) throw new Error(`"${id}" is not a plugin id.`)
    return join(this.dataFolder, `${id}.json`)
  }

  /** Tells every window when a plugin's files change (a quarter second after the last change). */
  private watch(): void {
    mkdirSync(this.folder, { recursive: true })
    for (const id of readdirSync(this.folder)) if (ID.test(id)) this.states.set(id, folderState(join(this.folder, id)))
    try {
      this.watcher = watch(this.folder, { recursive: true }, (_event, name) => {
        if (!name) return
        const parts = name.split(/[\\/]/)
        const id = parts[0]!
        if (!ID.test(id) || parts.slice(1).some((p) => SKIP_FOLDERS.has(p) || p.startsWith('.'))) return
        clearTimeout(this.changeTimers.get(id))
        this.changeTimers.set(
          id,
          setTimeout(() => {
            this.changeTimers.delete(id)
            // Windows also reports a file that was only read: about once an hour it writes down when that was.
            const state = folderState(join(this.folder, id))
            if (state === (this.states.get(id) ?? '')) return
            this.states.set(id, state)
            for (const win of BrowserWindow.getAllWindows()) win.webContents.send(IpcChannel.pluginChanged, id)
            this.changeListeners.forEach((fn) => fn(id))
          }, 250)
        )
      })
      this.watcher.on('error', (err) => console.warn('Plugins folder:', err))
    } catch (err) {
      console.error('Could not watch the plugins folder:', err)
    }
  }

  private async respond(request: Request): Promise<Response> {
    const url = new URL(request.url)
    // <id>.<nonce>: the nonce only makes reloads fetch afresh. It must start with a letter
    // ("n42"): a host name ending in a number is read as an IP address and refused.
    const id = url.hostname.split('.')[0] ?? ''
    if (!ID.test(id)) return new Response('Unknown plugin', { status: 404 })
    const root = join(this.folder, id)
    let file = normalize(join(root, decodeURIComponent(url.pathname)))
    if (relative(root, file).startsWith('..') || !file.startsWith(root + sep)) {
      return new Response('Outside the plugin', { status: 403 })
    }
    // TypeScript imports name the .js the file will become (TypeScript's own convention).
    if (!existsSync(file) && /\.m?js$/.test(file)) {
      const ts = file.replace(/\.(m?)js$/, '.$1ts')
      if (existsSync(ts)) file = ts
    }
    if (!existsSync(file) || !statSync(file).isFile()) return new Response('Not found', { status: 404 })
    const ext = extname(file).toLowerCase()
    const headers = {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    }
    if (SCRIPT.test(ext)) {
      // The prologue goes on the first line, so line numbers in errors stay right.
      const source = PROLOGUE + readFileSync(file, 'utf8')
      if (ext === '.js' || ext === '.mjs') return new Response(source, { headers })
      try {
        const code = stripTypeScriptTypes(source, { mode: 'transform', sourceMap: true, sourceUrl: url.href })
        return new Response(code, { headers })
      } catch (err) {
        // Thrown where the module is imported, so it shows on the Plugins page.
        const message = syntaxErrorText(err, relative(root, file)) ?? errorText(err)
        return new Response(`throw new SyntaxError(${JSON.stringify(message)})`, { headers })
      }
    }
    const response = await net.fetch(pathToFileURL(file).toString())
    return new Response(response.body, { headers })
  }
}

/** The files of a plugin with their size and time of change, as one text; '' when the folder isn't there. */
function folderState(dir: string): string {
  const files: string[] = []
  const add = (folder: string, depth: number): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIP_FOLDERS.has(entry.name)) continue
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (depth < 8) add(path, depth + 1)
      } else {
        const { size, mtimeMs } = statSync(path)
        files.push(`${path}|${size}|${mtimeMs}`)
      }
    }
  }
  if (!existsSync(dir)) return ''
  try {
    add(dir, 0)
  } catch {
    // A file that went away while it was looked at: never the same as a state read in full.
    files.push(`changing ${Date.now()}`)
  }
  return ['folder', ...files].join('\n')
}

const moveFolder = (from: string, to: string): Promise<void> => whenFree(() => rename(from, to))

/** Moves a folder. Windows refuses while something (a virus scanner, Explorer) looks into it: tried for a while. */
async function whenFree(move: () => Promise<void>): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      return await move()
    } catch (err) {
      if (tries >= 10) throw err
      await new Promise((next) => setTimeout(next, 200))
    }
  }
}

/** Whether an unpacked download is the plugin and version the website said. */
function checkDownload(dir: string, id: string, version: string): void {
  const manifest = readManifest(dir, id)
  if (manifest.version !== version)
    throw new Error(`The download says it is version ${manifest.version}, but it should be ${version}.`)
}

/** Reads and checks plugin.json; "main" comes back resolved (the default file when it's left out). */
export function readManifest(dir: string, folderName: string): PluginManifest {
  const file = join(dir, 'plugin.json')
  if (!existsSync(file)) throw new Error('No plugin.json in the folder.')
  let raw: Partial<PluginManifest>
  try {
    raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<PluginManifest>
  } catch (err) {
    throw new Error(`plugin.json isn't valid JSON: ${errorText(err)}`)
  }
  if (typeof raw !== 'object' || raw === null) throw new Error('plugin.json must be an object ({ … }).')
  if (raw.id !== undefined && raw.id !== folderName)
    throw new Error(`plugin.json says id "${raw.id}"; it must be the folder's name, "${folderName}".`)
  if (!ID.test(folderName))
    throw new Error('The folder name (the id) may only have lower case letters, digits and dashes.')
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw new Error('plugin.json needs a "name".')
  let main: string
  if (raw.main !== undefined) {
    if (typeof raw.main !== 'string' || !raw.main.trim()) throw new Error('"main" in plugin.json must be a file name.')
    main = raw.main.trim()
    if (!existsSync(join(dir, main))) throw new Error(`The script "${main}" (plugin.json "main") isn't in the folder.`)
  } else {
    const found = DEFAULT_MAINS.find((name) => existsSync(join(dir, name)))
    if (!found) throw new Error(`No script: add plugin.js (or name the file in plugin.json "main").`)
    main = found
  }
  if (raw.node !== undefined && (typeof raw.node !== 'string' || !raw.node.trim()))
    throw new Error('"node" in plugin.json must be a file name.')
  return {
    id: folderName,
    name: raw.name.trim(),
    version: typeof raw.version === 'string' ? raw.version : '0.0.0',
    description: typeof raw.description === 'string' ? raw.description : '',
    author: typeof raw.author === 'string' ? raw.author : '',
    main,
    node: typeof raw.node === 'string' ? raw.node.trim() : undefined,
    minAppVersion: checkAppVersion(raw.minAppVersion),
    defaultQuerySet:
      typeof raw.defaultQuerySet === 'string' && raw.defaultQuerySet.trim() ? raw.defaultQuerySet.trim() : undefined,
    // Checked field by field when the plugin starts (core.settings.define reports what's wrong).
    settings: Array.isArray(raw.settings) ? raw.settings : undefined,
    engine: typeof raw.engine === 'string' && raw.engine.trim() ? raw.engine.trim() : undefined,
    gameVersion: readGameVersion(raw.gameVersion, folderName)
  }
}

/** plugin.json "gameVersion": {id, name, querySet?}. Anything else in it is an error the user sees. */
function readGameVersion(raw: unknown, folder: string): PluginManifest['gameVersion'] {
  if (raw === undefined) return undefined
  const r = raw as Record<string, unknown>
  if (typeof raw !== 'object' || raw === null || typeof r.id !== 'string' || !ID.test(r.id))
    throw new Error('"gameVersion" in plugin.json needs an "id" of lower case letters, digits and dashes.')
  return {
    id: r.id,
    name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : folder,
    querySet: typeof r.querySet === 'string' && r.querySet.trim() ? r.querySet.trim() : undefined
  }
}

/** Every script in a plugin's folder (not in types/, node_modules/ or hidden folders). */
function scriptFiles(dir: string, depth = 0, out: string[] = []): string[] {
  if (depth > 6 || out.length > 500) return out
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) {
      if (!SKIP_FOLDERS.has(name)) scriptFiles(path, depth + 1, out)
    } else if (SCRIPT.test(name) && !/\.d\.m?ts$/i.test(name)) out.push(path)
  }
  return out
}

/** The first syntax error in a script, as "file:line:column message" and the line with a caret; null when it parses. */
function syntaxError(file: string, name: string): string | null {
  try {
    stripTypeScriptTypes(readFileSync(file, 'utf8'), { mode: 'transform' })
    return null
  } catch (err) {
    return syntaxErrorText(err, name) ?? `${name}: ${errorText(err)}`
  }
}

/**
 * Node's type stripping reports where an error is only in the stack: ":<line>", the source
 * lines and a caret under the column. This turns that into "file:line:column message".
 */
function syntaxErrorText(err: unknown, name: string): string | null {
  if (!(err instanceof Error) || typeof err.stack !== 'string') return null
  const lines = err.stack.split('\n')
  const line = /^:(\d+)$/.exec(lines[0] ?? '')?.[1]
  if (!line) return null
  const caret = lines.findIndex((l, i) => i > 0 && /^\s*\^+\s*$/.test(l))
  const column = caret > 0 ? lines[caret]!.indexOf('^') + 1 : 0
  const code = caret > 1 ? lines[caret - 1]!.trim() : ''
  const where = `${name}:${line}${column ? `:${column}` : ''}`
  return `${where} ${err.message}${code ? `\n    ${code}` : ''}`
}

/** A game version plugin that is on (see PluginManifest.gameVersion). */
export interface VersionPack {
  /** The version's id (what settings.gameVersion.selected holds). */
  id: string
  name: string
  /** The plugin's id. */
  plugin: string
  /** <plugin>/queries: a folder per core plugin (and the app) with that version's sets. */
  queriesDir: string
  /** The set each tool uses while this version is selected, unless it picked another. */
  querySet?: string
}
