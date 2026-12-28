import type { Api } from '@shared/ipc'
import type {
  ButtonDef,
  ConfirmOptions,
  DatabaseApi,
  DialogOptions,
  DialogResult,
  Dispose,
  EditorsApi,
  ElementBuilder,
  LogWriter,
  MenuItemDef,
  PageArgs,
  PageDef as PluginPageDef,
  PagesApi,
  PageWindow,
  PluginApi,
  PluginManifest,
  NamedQueryOptions,
  NamedStatement,
  QueryOptions,
  RecordEditorDef,
  SettingField,
  SettingsApi,
  SettingsValue,
  RenderFn,
  SlotName,
  SqlStatement,
  TabDef,
  UiApi,
  WindowOptions
} from '@shared/plugin-api'
import { APP_VERSION } from '../../../app-version'
import type { Row } from '@shared/schema'
import { asNumber, asText, col, defaultRow, optionList, validateRow } from '@shared/schema'
import { applyAppearance, getAppearance, onAppearanceChange } from '../lib/theme'
import {
  allSettings,
  checkSetting,
  declareSettings,
  getSetting,
  notifyAppSettings,
  onAppSettingsChange,
  onSettingChange,
  setSetting
} from './plugin-settings'
import { callout } from '../components/callout'
import { createField, formatMoney } from '../components/fields'
import { folderInput } from '../components/folder-input'
import { infoTip } from '../components/info-tip'
import { confirmModal, openModal, unsavedChangesModal } from '../components/modal'
import { ModelViewer } from '../components/model-view/viewer'
import { currentVersion, onVersionChange, versionList, whenVersion } from './versions'
import { overridableEnums, overridableTables, overrideEnum, overrideTable } from '@shared/schema-overrides'
import { provider, PROVIDER_NAMES, replaceProvider, type ProviderName } from './providers'
import { indexOf, INDEX_NAMES, type IndexName } from '../data/indexes'
import { pageHeader } from '../components/page-header'
import { addTilesDialog, createNewMapForm, newMapDialog } from '../components/map-editor/new-map-dialog'
import { minimapDialog } from '../components/map-editor/minimap-tool'
import { openMultiPicker, openPicker } from '../components/picker'
import { addScrollTop } from '../components/scroll-top'
import { buildCreatureTooltip } from '../components/preview/creature-tooltip'
import { buildItemTooltip } from '../components/preview/item-tooltip'
import { pickSpellIcon, spellIconImage } from '../components/spell-icon'
import { createTabs } from '../components/tabs'
import { toast } from '../components/toast'
import { debounce, errorMessage, h } from '../lib/dom'
import { noteLogged, writeLog } from '../lib/log'
import { LOG_FILE_NAME, logText, type LogLevel } from '@shared/logs'
import { fa } from '../lib/icons'
import { invalidateLookups, resolveLookup } from '../lib/lookup-cache'
import { navigate } from '../lib/navigation'
import { pages, type PageDef, type PageInstance } from '../pages'
import { corePageDefs } from '../core-plugins'
import { slug } from './editor'
import { PLUGIN_ICONS, pluginIcon } from './icons'
import { pluginRecordPage } from './record-page-plugin'
import {
  addExtension,
  addListener,
  addPage,
  addPageOpenHandler,
  addSlotRender,
  addView,
  currentPage,
  emit,
  pluginPageDefs
} from './registry'

/**
 * The `core` object one plugin gets (see shared/plugin-api.ts for what each part does).
 *
 * In 'live' mode it adds to the app and records a cleanup for everything it adds. In 'check'
 * mode (the Plugins page's check) it only validates and records what the plugin would add:
 * nothing is added, and data calls (core.services, core.database, dialogs…) throw CheckStop, which ends the
 * check there. Validation is the same in both modes; live mode throws on the first error so the
 * plugin doesn't start half-way, check mode collects them all.
 */

/** Thrown by data calls during a check: the check stops there, which isn't a failure. */
export class CheckStop extends Error {
  constructor(what: string) {
    super(`${what} isn't run during a check`)
    this.name = 'CheckStop'
  }
}

export interface CheckReport {
  errors: string[]
  warnings: string[]
}

export interface ApiContext {
  manifest: PluginManifest
  /** plugin://<id>.<nonce>/ */
  base: string
  mode: 'live' | 'check'
  /** Live: records a cleanup and hands back one that also forgets it. */
  track(dispose: Dispose): Dispose
  /** What the plugin adds, in words ("Page: Vendors"), for the Plugins page. */
  added: string[]
  /** Problems found while registering (check mode collects them; live mode throws errors). */
  report: CheckReport
  log(line: string): void
  /** Live: runs when the plugin stops. */
  onStop(fn: () => void): void
}

/** The app's record editor pages; plugin record pages are added as they register. */
const APP_RECORD_PAGES = ['items', 'creatures', 'gameobjects', 'quests', 'loot', 'titles', 'other']
const pluginRecordPages = new Set<string>()
const SLOTS: SlotName[] = ['page.header', 'record.footer', 'settings.section', 'map.selection', 'sidebar.bottom']

/** The app's table definitions and value lists, by folder: core.schema.tables.creature, core.schema.enums.item… */
const sharedModules = (modules: Record<string, Record<string, unknown>>): Record<string, Record<string, any>> =>
  Object.fromEntries(
    Object.entries(modules).map(([path, module]) => [
      path
        .split('/')
        .at(-2)!
        .replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase()),
      { ...module }
    ])
  )
const TABLES = sharedModules(import.meta.glob('../../../shared/*/tables.ts', { eager: true }))
const ENUMS = sharedModules(import.meta.glob('../../../shared/*/enums.ts', { eager: true }))

export function createPluginApi(ctx: ApiContext): PluginApi {
  const { manifest, base, mode } = ctx
  const id = manifest.id
  const live = mode === 'live'
  const noop: Dispose = () => {}
  /** Page ids this plugin registers (check mode doesn't add them anywhere else). */
  const ownPages = new Set<string>()
  const ownRecordPages = new Set<string>()

  // ── Validation ───────────────────────────────────────────────────

  /** An error: live mode stops the plugin with it, check mode notes it and carries on. */
  const fail = (message: string): void => {
    if (live) throw new Error(message)
    ctx.report.errors.push(message)
  }
  const warn = (message: string): void => {
    ctx.report.warnings.push(message)
    if (!live) return
    ctx.log(`Warning: ${message}`)
    ownLog.warn(message)
  }
  /** Checks `value` is a function; returns false (after reporting) when it isn't. */
  const isFunction = (value: unknown, what: string): boolean => {
    if (typeof value === 'function') return true
    fail(`${what} must be a function.`)
    return false
  }
  const isText = (value: unknown, what: string): boolean => {
    if (typeof value === 'string' && value.trim()) return true
    fail(`${what} must be a non-empty text.`)
    return false
  }
  const checkIcon = (icon: string | undefined, where: string): void => {
    if (icon === undefined || PLUGIN_ICONS[icon]) return
    const near = closest(icon, Object.keys(PLUGIN_ICONS))
    warn(
      `${where}: there is no icon "${icon}"${near ? ` (did you mean "${near}"?)` : ''}; a puzzle piece is shown. core.ui.iconNames lists them.`
    )
  }
  const checkWindow = (value: unknown, where: string): void => {
    if (value === undefined || typeof value === 'boolean') return
    if (typeof value !== 'object' || value === null)
      return fail(`${where}: window must be true, false or { width, height }.`)
    for (const [key, size] of Object.entries(value))
      if (!['width', 'height'].includes(key))
        warn(`${where}: window has no "${key}" (width and height are what it takes).`)
      else if (typeof size !== 'number' || size <= 0) fail(`${where}: window.${key} must be a number of pixels.`)
  }
  /** For a page with `window`: its sidebar item opens it in a window of its own. */
  const windowAction = (win: PageWindow | undefined, pageId: string, title: string): PageDef['action'] => {
    if (!win) return undefined
    const size = typeof win === 'object' ? win : {}
    return (args) =>
      void window.api.plugins
        .openWindow({ page: pageId, title, width: size.width, height: size.height, args: args ?? {} })
        .catch((err) => toast(`${manifest.name}: ${errorMessage(err)}`, 'error'))
  }
  const checkGroup = (group: string | undefined, where: string): void => {
    if (group !== undefined) warn(`${where}: group is no longer used; every plugin page is listed under Plugins.`)
  }
  /** Every page id there is now (the app's, every running plugin's, and this one's so far). */
  const pageIds = (): string[] => [...pages.map((p) => p.id), ...corePageDefs().map((p) => p.id), ...pluginPageDefs().map((p) => p.id), ...ownPages]
  /** A page id given to a hook: must exist (another plugin's may just not be loaded yet). */
  const checkPage = (pageId: unknown, where: string, records: boolean): boolean => {
    if (!isText(pageId, `${where}: the page id`)) return false
    const known = records ? [...APP_RECORD_PAGES, ...pluginRecordPages, ...ownRecordPages] : ['*', ...pageIds()]
    if (known.includes(pageId as string)) return true
    if ((pageId as string).includes('.') && !(pageId as string).startsWith(`${id}.`)) {
      warn(`${where}: page "${pageId}" isn't there now (is its plugin on?).`)
      return true
    }
    const near = closest(pageId as string, known)
    fail(
      `${where}: there is no ${records ? 'record editor ' : ''}page "${pageId}"${near ? `. Did you mean "${near}"?` : '.'}` +
        (records ? ` Record pages: ${APP_RECORD_PAGES.join(', ')}.` : '')
    )
    return false
  }
  /** A new page's full id; reports a clash. */
  const newPageId = (local: string | undefined, title: string, where: string): string | null => {
    const full = `${id}.${local ?? slug(title)}`
    // While a running plugin is checked its own pages are registered: those aren't clashes.
    const taken = ownPages.has(full) || (live && pageIds().includes(full))
    if (taken) {
      fail(`${where}: the page id "${full}" is used twice. Give one an id of its own.`)
      return null
    }
    ownPages.add(full)
    return full
  }

  // ── Adding, live or recorded ─────────────────────────────────────

  /** Live: runs `add` and tracks its cleanup. Check: only records the description. */
  const register = (description: string, add: () => Dispose): Dispose => {
    ctx.added.push(description)
    return live ? ctx.track(add()) : noop
  }
  /** Data calls: real when live, CheckStop during a check. */
  const data = <A extends unknown[], T>(what: string, fn: (...args: A) => T): ((...args: A) => T) =>
    live
      ? fn
      : () => {
          throw new CheckStop(what)
        }

  /** A plugin page or view: drawn in the content area; errors are shown in place and logged. */
  const asPage =
    (render: RenderFn, title: string | null, icon?: string, bare = false) =>
    async (root: HTMLElement, args?: PageArgs): Promise<PageInstance> => {
      const body = h('div', { class: 'page-body plugin-page' })
      root.replaceChildren(...(bare ? [] : [...(title ? [pageHeader(pluginIcon(icon), title)] : []), body]))
      const target = bare ? root : body
      try {
        const cleanup = await render(target, { ...(args ?? {}) })
        return typeof cleanup === 'function' ? { dispose: cleanup } : {}
      } catch (err) {
        ownLog.error(`${title ?? 'view'}: drawing failed:`, err)
        ctx.log(`${title ?? 'view'}: drawing failed: ${errorMessage(err)}`)
        target.replaceChildren(h('div', { class: 'plugin-error' }, `${manifest.name}: ${errorMessage(err)}`))
        return {}
      }
    }

  // ── core.pages ───────────────────────────────────────────────────

  const registerPage = (def: PluginPageDef): Dispose => {
    const where = `core.pages.register("${def?.title}")`
    if (!def || !isText(def.title, `${where}: title`) || !isFunction(def.render, `${where}: render`)) return noop
    checkIcon(def.icon, where)
    checkGroup((def as { group?: string }).group, where)
    checkWindow(def.window, where)
    const pageId = newPageId(def.id, def.title, where)
    if (!pageId) return noop
    const bare = def.bare === true
    return register(`Page: ${def.title}`, () =>
      addPage({
        id: pageId,
        title: def.title,
        icon: pluginIcon(def.icon),
        group: 'Plugins',
        plugin: manifest.name,
        render: asPage(def.render, def.title, def.icon, bare),
        action: windowAction(def.window, pageId, def.title)
      })
    )
  }

  const registerMenuItem = (def: MenuItemDef): Dispose => {
    const where = `core.pages.registerMenuItem("${def?.title}")`
    if (!def || !isText(def.title, `${where}: title`) || !isFunction(def.onClick, `${where}: onClick`)) return noop
    checkIcon(def.icon, where)
    checkGroup((def as { group?: string }).group, where)
    const pageId = newPageId(def.id, def.title, where)
    if (!pageId) return noop
    return register(`Menu item: ${def.title}`, () =>
      addPage({
        id: pageId,
        title: def.title,
        icon: pluginIcon(def.icon),
        group: 'Plugins',
        plugin: manifest.name,
        render: () => {},
        action: () =>
          void Promise.resolve()
            .then(() => def.onClick())
            .catch((err) => {
              ownLog.error(`${def.title}:`, err)
              ctx.log(`${def.title}: ${errorMessage(err)}`)
              toast(`${manifest.name}: ${errorMessage(err)}`, 'error')
            })
      })
    )
  }

  const registerRecordEditor = <R>(def: RecordEditorDef<R>): Dispose => {
    const where = `core.pages.registerRecordEditor("${def?.title}")`
    if (!def || !isText(def.title, `${where}: title`) || !isText(def.noun, `${where}: noun`)) return noop
    checkRecordEditor(def, where)
    checkIcon(def.icon, where)
    checkGroup((def as { group?: string }).group, where)
    checkWindow(def.window, where)
    const pageId = newPageId(def.id, def.title, where)
    if (!pageId) return noop
    ownRecordPages.add(pageId)
    for (const tab of def.tabs ?? []) checkIcon(tab.icon, `${where}, tab "${tab.label}"`)
    return register(`Record editor: ${def.title}`, () => {
      pluginRecordPages.add(pageId)
      const remove = addPage({
        id: pageId,
        title: def.title,
        icon: pluginIcon(def.icon),
        group: 'Plugins',
        plugin: manifest.name,
        render: pluginRecordPage(def, id, pageId),
        action: windowAction(def.window, pageId, def.title)
      })
      return () => {
        pluginRecordPages.delete(pageId)
        remove()
      }
    })
  }

  /** What a record editor definition must have; columns named in sections must be in its table. */
  const checkRecordEditor = (def: RecordEditorDef, where: string): void => {
    const table = def.table
    if (!table || typeof table.name !== 'string' || !Array.isArray(table.fields) || !table.key?.length)
      fail(`${where}: table must be a table definition (core.schema.table(name, key, fields)).`)
    for (const fn of ['load', 'save', 'create', 'delete'] as const) isFunction(def[fn], `${where}: ${fn}`)
    if ((def as { issues?: unknown }).issues !== undefined)
      warn(`${where}: issues was renamed to validate; it isn't run under its old name.`)
    if (!def.list || !isFunction(def.list.load, `${where}: list.load`)) return
    if (!Array.isArray(def.tabs) || def.tabs.length === 0) {
      fail(`${where}: tabs must list at least one tab.`)
      return
    }
    const ids = new Set<string>()
    for (const tab of def.tabs) {
      if (!tab || !isText(tab.label, `${where}: a tab's label`)) continue
      const tabId = tab.id ?? slug(tab.label)
      if (ids.has(tabId)) fail(`${where}: two tabs have the id "${tabId}".`)
      ids.add(tabId)
      if (!tab.render && !tab.sections) fail(`${where}, tab "${tab.label}": give it sections or a render function.`)
      for (const section of tab.sections ?? [])
        for (const column of section.columns ?? [])
          if (table?.fields && !table.fields.some((f) => f.column === column))
            fail(`${where}, tab "${tab.label}": ${table.name} has no column "${column}".`)
    }
  }

  const pagesApi: PagesApi = {
    register: registerPage,
    registerRecordEditor,
    registerMenuItem,
    registerView(def) {
      const where = `core.pages.registerView("${def?.id}")`
      if (!def || !isText(def.id, `${where}: id`) || !isFunction(def.render, `${where}: render`)) return noop
      return register(`Window view: ${def.title ?? def.id}`, () =>
        addView(`${id}/${def.id}`, def.title, asPage(def.render, null))
      )
    },
    open: data('core.pages.open', (pageId: string, args?: PageArgs) => navigate(pageId, { ...(args ?? {}) })),
    openWindow: data('core.pages.openWindow', (options: WindowOptions) =>
      window.api.plugins.openWindow({
        plugin: options.view ? id : undefined,
        view: options.view,
        page: options.page,
        title: options.title ?? manifest.name,
        width: options.width,
        height: options.height,
        args: options.args
      })
    ),
    current: currentPage,
    list: () =>
      [...pages, ...pluginPageDefs()].map((p) => ({
        id: p.id,
        title: p.title,
        group: p.group,
        plugin: p.plugin,
        recordEditor: APP_RECORD_PAGES.includes(p.id) || pluginRecordPages.has(p.id)
      })),
    onOpen(pageId, handler) {
      const where = `core.pages.onOpen("${pageId}")`
      if (!checkPage(pageId, where, false) || !isFunction(handler, where)) return noop
      return register(pageId === '*' ? 'Changes every page' : `Changes the ${pageId} page`, () =>
        addPageOpenHandler(pageId, handler)
      )
    }
  }

  // ── core.editors ─────────────────────────────────────────────────

  /** Something added to record editor pages. */
  const extension = <K extends 'tabs' | 'buttons' | 'checks' | 'beforeSave' | 'afterSave' | 'listColumns'>(
    kind: K,
    pageId: string,
    value: never,
    description: string
  ): Dispose => register(description, () => addExtension(pageId, kind, id, value))

  const hook =
    (kind: 'checks' | 'beforeSave' | 'afterSave' | 'listColumns', name: string, label: string) =>
    (pageId: string, fn: unknown): Dispose => {
      const where = `core.editors.${name}("${pageId}")`
      if (!checkPage(pageId, where, true) || !isFunction(fn, where)) return noop
      return extension(kind, pageId, fn as never, `${label} on ${pageId}`)
    }

  const editorsApi: EditorsApi = {
    addItemModifier(def) {
      if (!def || !isText(def.label, 'Item modifier label') || !isFunction(def.scale, 'Item modifier function')) return noop
      if (!Array.isArray(def.fields) || !def.fields.length) {
        fail('An item modifier needs fields.')
        return noop
      }
      return register('Items tab: ' + def.label, () => addExtension('items', 'modifiers', id, def))
    },
    addItemSeries(def) {
      if (!def || !isText(def.label, 'Item series label') || !isFunction(def.generate, 'Item series generator')) return noop
      if (!Number.isSafeInteger(def.count) || def.count < 2) {
        fail('An item series needs at least two items.')
        return noop
      }
      return register('Items tab: ' + def.label, () => addExtension('items', 'series', id, def))
    },
    addTab(pageId, def: TabDef) {
      const where = `core.editors.addTab("${pageId}")`
      if (!checkPage(pageId, where, true) || !def || !isText(def.label, `${where}: label`)) return noop
      if (!def.render && !def.sections) {
        fail(`${where}, tab "${def.label}": give it sections or a render function.`)
        return noop
      }
      checkIcon(def.icon, where)
      return extension('tabs', pageId, def as never, `Tab "${def.label}" on ${pageId}`)
    },
    addButton(pageId, def: ButtonDef) {
      const where = `core.editors.addButton("${pageId}")`
      if (!checkPage(pageId, where, true) || !def || !isText(def.label, `${where}: label`)) return noop
      if (!isFunction(def.onClick, `${where}: onClick`)) return noop
      checkIcon(def.icon, where)
      return extension('buttons', pageId, def as never, `Button "${def.label}" on ${pageId}`)
    },
    addValidator: hook('checks', 'addValidator', 'Validator'),
    onBeforeSave: hook('beforeSave', 'onBeforeSave', 'Before-save hook'),
    onAfterSave: hook('afterSave', 'onAfterSave', 'After-save hook'),
    addListColumn: hook('listColumns', 'addListColumn', 'List column')
  }

  // ── core.ui ──────────────────────────────────────────────────────

  const uiApi: UiApi = {
    createElement: pluginH,
    icon: (name) => fa(pluginIcon(name)),
    iconNames: Object.keys(PLUGIN_ICONS),
    showDialog: data('core.ui.showDialog', (options: DialogOptions) => showDialog(options)),
    showConfirm: data('core.ui.showConfirm', (message: string, options?: ConfirmOptions) =>
      confirmModal({
        title: options?.title ?? manifest.name,
        message,
        confirmLabel: options?.confirmLabel ?? 'OK',
        danger: options?.danger
      })
    ),
    showToast: (message, kind) => toast(String(message), kind),
    confirmUnsavedChanges: data('core.ui.confirmUnsavedChanges', (what: string) => unsavedChangesModal(what)),
    addToSlot(slot, render) {
      const where = `core.ui.addToSlot("${slot}")`
      if (!SLOTS.includes(slot)) {
        fail(`${where}: there is no slot "${slot}". Slots: ${SLOTS.join(', ')}.`)
        return noop
      }
      if (!isFunction(render, where)) return noop
      return register(`Fills the ${slot} slot`, () => addSlotRender(slot, render))
    },
    addScrollTop: (scroller, into) => addScrollTop(scroller, into),
    addStylesheet(path) {
      if (!isText(path, 'core.ui.addStylesheet: the path')) return noop
      return register(`Stylesheet ${path}`, () => {
        const link = h('link', { rel: 'stylesheet', href: new URL(path, base).href })
        document.head.append(link)
        return () => link.remove()
      })
    },
    getAppearance: () => getAppearance(),
    onAppearanceChange(handler) {
      if (!isFunction(handler, 'core.ui.onAppearanceChange: the handler')) return noop
      return register('Appearance change handler', () => onAppearanceChange(handler))
    },
    pageHeader: (title, options) => pageHeader(pluginIcon(options?.icon), title, ...(options?.actions ?? [])),
    callout: (kind, ...content) => callout(kind, ...content),
    infoTip: (title, text) => infoTip(title, text),
    folderInput(options) {
      const f = folderInput({
        id: options.id,
        placeholder: options.placeholder ?? '',
        dialogTitle: options.dialogTitle,
        current: options.current ?? (() => ''),
        changed: options.onChange
      })
      return { input: f.input, el: f.row }
    },
    createTabs: (items, onSelect) =>
      createTabs(
        items.map((t) => ({ id: t.id, label: t.label, icon: t.icon ? pluginIcon(t.icon) : undefined })),
        onSelect
      ),
    createField: (field, binding, options) =>
      createField(field, binding, options?.onChange ?? (() => {}), { compact: options?.compact }),
    createModelViewer: () => new ModelViewer(),
    createWorldView: data('core.ui.createWorldView', () => provider('worldView')() as unknown as import('@shared/plugin-api').WorldView),
    createMapEditor: data(
      'core.ui.createMapEditor',
      (options) => provider('mapEditor')(options as never) as unknown as import('@shared/plugin-api').MapEditor
    ),
    createTerrainEditor: data(
      'core.ui.createTerrainEditor',
      (options) =>
        provider('terrainEditor')(options as never) as unknown as import('@shared/plugin-api').TerrainEditor
    ),
    createTerrainPanel: data(
      'core.ui.createTerrainPanel',
      (editor, actions) =>
        provider('terrainPanel')(editor as never, actions) as unknown as import('@shared/plugin-api').TerrainPanel
    ),
    newMapForm: data('core.ui.newMapForm', () => createNewMapForm()),
    newMapDialog: data('core.ui.newMapDialog', () => newMapDialog()),
    addTilesDialog: data('core.ui.addTilesDialog', (map) => addTilesDialog(map)),
    minimapDialog: data('core.ui.minimapDialog', (view, mapId, mapName) =>
      minimapDialog(view as never, mapId, mapName)
    ),
    createMapInfoPanel: data(
      'core.ui.createMapInfoPanel',
      (options) =>
        provider('mapInfoPanel')(options as never) as unknown as import('@shared/plugin-api').MapInfoPanel
    ),
    createSpawnTray: data(
      'core.ui.createSpawnTray',
      (options) =>
        provider('spawnTray')(options?.open ?? true, options?.onToggle ?? (() => {}), options?.onResize) as unknown as import('@shared/plugin-api').SpawnTray
    ),
    readSpawnDrag: (event) => provider('readSpawnDrag')(event),
    itemTooltip: data('core.ui.itemTooltip', async (t: Row) => {
      const spells = [1, 2, 3, 4, 5].map((i) => asNumber(t[`spellid_${i}`])).filter((n) => n > 0)
      const info = await window.api.client
        .itemTooltip({ displayId: asNumber(t.displayid), spells, itemSet: asNumber(t.itemset) })
        .then((r) => ('unavailable' in r ? null : r))
        .catch(() => null)
      return buildItemTooltip(t, info)
    }),
    creatureTooltip: data('core.ui.creatureTooltip', async (t: Row) =>
      buildCreatureTooltip(t, await window.api.client.creatureTooltip(asNumber(t.faction)).catch(() => null))
    ),
    spellIcon: (iconId, size) => spellIconImage(iconId, size),
    pickSpellIcon: data('core.ui.pickSpellIcon', (current: number) => pickSpellIcon(current))
  }

  // ── Data ─────────────────────────────────────────────────────────

  const services: Api = live
    ? window.api
    : (new Proxy(
        {},
        {
          get: (_t, area: string) =>
            new Proxy(
              {},
              {
                get: (_u, method: string) => () => {
                  throw new CheckStop(`core.services.${area}.${method}`)
                }
              }
            )
        }
      ) as Api)

  /** The statement names given to core.database.queries: checked before anything runs. */
  const statementName = (name: unknown, where: string): string => {
    if (typeof name !== 'string' || !/^[\w.-]+$/.test(name))
      throw new Error(`${where}: the statement name must be a text of letters, digits, dots, dashes and underscores.`)
    return name
  }

  const database: DatabaseApi = {
    queries: {
      run: data('core.database.queries.run', (name: string, params?: unknown[], options?: NamedQueryOptions) =>
        window.api.plugins.query({
          statements: [[statementName(name, 'core.database.queries.run'), params, options?.tokens]],
          database: options?.database,
          transaction: false,
          named: true,
          plugin: id
        })
      ),
      transaction: data('core.database.queries.transaction', (statements: NamedStatement[], options?: QueryOptions) =>
        window.api.plugins.query({
          statements: statements.map(([name, params, tokens]) => [
            statementName(name, 'core.database.queries.transaction'),
            params ?? [],
            tokens
          ]),
          database: options?.database,
          transaction: true,
          named: true,
          plugin: id
        }) as Promise<unknown[]>
      )
    },
    query: data('core.database.query', (query: string, params?: unknown[], options?: QueryOptions) =>
      window.api.plugins.query({ statements: [[query, params]], database: options?.database, transaction: false })
    ),
    transaction: data(
      'core.database.transaction',
      (statements: SqlStatement[], options?: QueryOptions) =>
        window.api.plugins.query({
          statements: statements.map((st) => [String(st[0]), (st[1] as unknown[] | undefined) ?? []]),
          database: options?.database,
          transaction: true
        }) as Promise<unknown[]>
    )
  }

  const fetchFile = async (path: string): Promise<Response> => {
    const response = await fetch(new URL(path, base))
    if (!response.ok) throw new Error(`${path}: ${response.status} ${response.statusText}`)
    return response
  }

  const logLine = (prefix: string, values: unknown[]): void => {
    const text = values.map((v) => (typeof v === 'string' ? v : v instanceof Error ? v.message : safeJson(v))).join(' ')
    ctx.log(prefix + text)
  }

  /** One of core.logger's three functions: the plugin's log file, or `file`, or the app's log. */
  const writer = (to: 'plugin' | 'app', file?: string): LogWriter => {
    const write =
      (level: LogLevel) =>
      (...values: unknown[]): void => {
        // The check's dry run leaves no trace in the files.
        if (!live) return
        if (level === 'error') noteLogged(values)
        const text = logText(...values)
        writeLog(to === 'app' ? { level, source: `plugin ${id}`, text } : { level, plugin: id, file, text })
      }
    return { info: write('info'), warn: write('warn'), error: write('error') }
  }
  const ownLog = writer('plugin')

  // ── core.settings ────────────────────────────────────────────────

  const ownSettingKeys = new Set<string>()
  const SETTING_TYPES = ['text', 'password', 'number', 'bool', 'select', 'folder', 'color']

  const defineSettings = (fields: SettingField[], where = 'core.settings.define'): Dispose => {
    if (!Array.isArray(fields)) {
      fail(`${where}: expected a list of settings.`)
      return noop
    }
    const good: SettingField[] = []
    for (const field of fields) {
      if (!field || typeof field !== 'object' || !isText(field.key, `${where}: a setting's key`)) continue
      const named = `${where}("${field.key}")`
      const badDefault =
        'default' in field && field.default !== undefined ? checkSetting(field, field.default as SettingsValue) : null
      if (!/^[\w.-]+$/.test(field.key))
        fail(`${named}: the key may only have letters, digits, dots, dashes and underscores.`)
      else if (ownSettingKeys.has(field.key)) fail(`${named}: the key is declared twice.`)
      else if (!isText(field.label, `${named}: label`)) continue
      else if (!SETTING_TYPES.includes(field.type)) fail(`${named}: type must be ${SETTING_TYPES.join(', ')}.`)
      else if (field.type === 'select' && (!Array.isArray(field.options) || !field.options.length))
        fail(`${named}: a select needs options.`)
      else if (badDefault) fail(`${named}: the default doesn't fit the type (${badDefault}).`)
      else {
        ownSettingKeys.add(field.key)
        good.push(field)
      }
    }
    return register(`Settings: ${good.map((f) => f.label).join(', ') || 'none'}`, () =>
      declareSettings(id, manifest.name, good)
    )
  }

  const settingsApi: SettingsApi = {
    define: (fields) => defineSettings(fields),
    get: <T extends SettingsValue = SettingsValue>(key: string): T => (live ? getSetting(id, key) : null) as T,
    getAll: () => (live ? allSettings(id) : {}),
    set: data('core.settings.set', (key: string, value: SettingsValue) => setSetting(id, key, value)),
    onChange(handler) {
      if (!isFunction(handler, 'core.settings.onChange')) return noop
      return live ? ctx.track(onSettingChange(id, handler)) : noop
    },
    of: (pluginId) => (live ? allSettings(pluginId) : {}),
    app: {
      get: data('core.settings.app.get', () => window.api.settings.get()),
      update: data('core.settings.app.update', async (section, value) => {
        const result = await window.api.settings.update(section, value)
        if (section === 'appearance') applyAppearance(result.appearance)
        notifyAppSettings(result)
        return result
      }),
      onChange(handler) {
        if (!isFunction(handler, 'core.settings.app.onChange')) return noop
        return live ? ctx.track(onAppSettingsChange(handler)) : noop
      }
    }
  }
  if (manifest.settings) defineSettings(manifest.settings, 'plugin.json settings')

  const api: PluginApi = {
    appVersion: APP_VERSION,
    plugin: { id, name: manifest.name, version: manifest.version, baseUrl: base },
    pages: pagesApi,
    editors: editorsApi,
    ui: uiApi,
    services,
    database,
    lookups: {
      getName: data('core.lookups.getName', async (kind, lookupId) => (await resolveLookup(kind, lookupId)).label),
      search: data('core.lookups.search', (kind, query) => window.api.lookups.search(kind, query)),
      pick: data('core.lookups.pick', (kind) => openPicker(kind)),
      pickMany: data('core.lookups.pickMany', (kind, options) => openMultiPicker(kind, options)),
      invalidate: (kind) => invalidateLookups(kind)
    },
    schema: {
      column: col,
      table: (name, key, fields) => ({ name, key, fields }),
      optionList,
      defaultRow,
      validateRow,
      toNumber: asNumber,
      toText: asText,
      override: (table, patch) => register(`Table definition: ${table}`, () => overrideTable(table, patch)),
      overrideEnum: (list, patch) => register(`Value list: ${list}`, () => overrideEnum(list, patch)),
      overridableTables,
      overridableEnums,
      tables: TABLES,
      enums: ENUMS
    },
    loot: { validate: (record, kind, options) => provider('lootIssues')(record, kind, options) },
    providers: {
      names: () => [...PROVIDER_NAMES],
      get: (name) => {
        if (!PROVIDER_NAMES.includes(name)) fail(`core.providers.get: there is no provider "${String(name)}". Names: ${PROVIDER_NAMES.join(', ')}.`)
        return provider(name as ProviderName)
      },
      replace: (name, make) => {
        const where = `core.providers.replace("${String(name)}")`
        if (!PROVIDER_NAMES.includes(name)) fail(`${where}: there is no provider "${String(name)}". Names: ${PROVIDER_NAMES.join(', ')}.`)
        if (typeof make !== 'function') fail(`${where}: the second argument is a function that gets the piece below and returns the new one.`)
        return register(`Provider: ${name}`, () => replaceProvider(name, make, id))
      }
    },
    versions: {
      current: () => currentVersion(),
      list: () => versionList(),
      whenSelected: (run) => {
        const own = manifest.gameVersion?.id
        if (!own) fail('core.versions.whenSelected is for a game version plugin: add "gameVersion": { "id": "…", "name": "…" } to plugin.json.')
        return register(`Game version: ${own}`, () => whenVersion(own ?? '', run))
      },
      onChange: (fn) => register('Game version listener', () => onVersionChange(fn))
    },
    indexes: {
      get: (name) => {
        if (!INDEX_NAMES.includes(name as IndexName)) fail(`core.indexes.get: there is no list "${name}". Names: ${INDEX_NAMES.join(', ')}.`)
        return indexOf(name as IndexName) as never
      }
    },
    settings: settingsApi,
    storage: {
      get: data(
        'core.storage.get',
        async <T>(fallback: T) => ((await window.api.plugins.readData(id)) ?? fallback) as T
      ),
      set: data('core.storage.set', (value: unknown) => window.api.plugins.writeData(id, value))
    },
    files: {
      url: (path) => new URL(path, base).href,
      readText: data('core.files.readText', async (path: string) => (await fetchFile(path)).text()),
      readJson: data('core.files.readJson', async (path: string) => (await fetchFile(path)).json()),
      writeText: data('core.files.writeText', (path: string, text: string) =>
        window.api.plugins.writeFile(id, path, text)
      )
    },
    nodeScript: {
      invoke: data('core.nodeScript.invoke', (name: string, ...args: unknown[]) => {
        if (!manifest.node) throw new Error('This plugin has no node script ("node" in plugin.json).')
        return window.api.plugins.nodeCall(id, name, args) as Promise<never>
      })
    },
    events: {
      on(event, handler) {
        if (!isText(event, 'core.events.on: the event') || !isFunction(handler, `core.events.on("${event}")`))
          return noop
        return live ? ctx.track(addListener(event, handler)) : noop
      },
      emit: data('core.events.emit', (event: string, payload?: unknown) => emit(event, payload))
    },
    logger: {
      // In the developer console all three are console.log: console.warn and console.error write to the app's log.
      info: (...values) => {
        console.log(`[${id}]`, ...values)
        ownLog.info(...values)
        logLine('', values)
      },
      warn: (...values) => {
        console.log(`[${id}] Warning:`, ...values)
        ownLog.warn(...values)
        logLine('Warning: ', values)
      },
      error: (...values) => {
        console.log(`[${id}] Error:`, ...values)
        ownLog.error(...values)
        logLine('Error: ', values)
      },
      file(name) {
        if (typeof name !== 'string' || !LOG_FILE_NAME.test(name))
          fail('core.logger.file: the name must start with a letter and have only letters, digits, dashes and underscores (up to 41).')
        return writer('plugin', name)
      },
      app: writer('app'),
      openFolder: data('core.logger.openFolder', () => window.api.logs.openFolder())
    },
    utils: { debounce, errorMessage, formatMoney },
    onDeactivate(fn) {
      if (isFunction(fn, 'core.onDeactivate') && live) ctx.onStop(fn)
    }
  }
  return api
}

/** h() for plugins: also takes numbers, and functions for on* attributes (onclick: fn). */
const pluginH: ElementBuilder = (tag, attrs = {}, ...children) => {
  const plain: Record<string, string | boolean | undefined> = {}
  const handlers: [string, (event: Event) => void][] = []
  for (const [key, value] of Object.entries(attrs)) {
    if (typeof value === 'function') handlers.push([key.replace(/^on/, '').toLowerCase(), value])
    else if (value !== null) plain[key] = typeof value === 'number' ? String(value) : value
  }
  const el = h(tag, plain, ...children.map((c) => (typeof c === 'number' ? String(c) : c)))
  for (const [event, handler] of handlers) el.addEventListener(event, handler)
  return el
}

/** core.ui.showDialog: a modal with the given buttons; resolves with the button and the form's values. */
function showDialog(o: DialogOptions): Promise<DialogResult> {
  const body = h('div', { class: 'plugin-popup form-col' })
  if (typeof o.body === 'string') body.innerHTML = o.body
  else body.append(o.body)
  const labels = o.buttons?.length ? o.buttons : ['OK']
  const result = (button: string | null): DialogResult => ({ button, values: formValues(body), root: body })
  return new Promise((resolve) => {
    openModal({
      title: o.title,
      body,
      width: o.width,
      onCancel: () => resolve(result(null)),
      buttons: labels.map((label, i) => ({
        label,
        kind: i === labels.length - 1 ? 'primary' : labels.length > 1 && i === 0 ? 'ghost' : undefined,
        onClick: async () => {
          const r = result(label)
          if (o.validate && (labels.length === 1 || i > 0)) {
            const message = await o.validate(r)
            if (message) throw new Error(message)
          }
          resolve(r)
        }
      }))
    })
  })
}

/** Named inputs, selects and textareas: numbers for number inputs, booleans for checkboxes. */
function formValues(root: HTMLElement): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {}
  for (const el of root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    'input[name], select[name], textarea[name]'
  )) {
    if (el instanceof HTMLInputElement) {
      if (el.type === 'checkbox') values[el.name] = el.checked
      else if (el.type === 'radio') {
        if (el.checked) values[el.name] = el.value
      } else if (el.type === 'number' || el.type === 'range') values[el.name] = el.value === '' ? '' : Number(el.value)
      else values[el.name] = el.value
    } else values[el.name] = el.value
  }
  return values
}

/** The closest of `options` to `word` (a likely typo), or null. */
function closest(word: string, options: string[]): string | null {
  let best: string | null = null
  let bestDistance = Math.max(2, Math.floor(word.length / 3)) + 1
  for (const option of options) {
    const d = distance(word.toLowerCase(), option.toLowerCase())
    if (d < bestDistance) {
      best = option
      bestDistance = d
    }
  }
  return best
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = current
    }
  }
  return row[b.length]!
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}
