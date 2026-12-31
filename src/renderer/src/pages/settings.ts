import {
  faCircleCheck,
  faCircleXmark,
  faDatabase,
  faDownload,
  faFloppyDisk,
  faFolderOpen,
  faFileExport,
  faFileLines,
  faStar,
  faGear,
  faHardDrive,
  faPalette,
  faPlug,
  faSliders,
  faRotateLeft,
  faRotateRight,
  faSpinner,
  faTriangleExclamation,
  faWandMagicSparkles
} from '@fortawesome/free-solid-svg-icons'
import {
  dbcExportFolder,
  defaultSettings,
  DEFAULT_ACCENT_COLOR,
  type AppearanceSettings,
  type ClientDataSettings,
  type ExportSettings,
  type MySqlSettings,
  type GameVersionSettings,
  type PluginQuerySettings,
  type PluginSettingValues,
  type PluginUpdateSettings,
  type UsageSettings
} from '@shared/settings'
import type { PluginOffer } from '@shared/plugin-store'
import type { PluginQuerySetGroup } from '@shared/queries'
import { CORE_PLUGIN_META } from '@shared/core-plugins'
import { CORE_PLUGINS } from '../core-plugins'
import { versionList } from '../plugins/versions'
import { BUILT_IN_VERSIONS, builtInVersion, type VersionDatabases } from '@shared/versions'
import type { SettingField, SettingsValue } from '@shared/plugin-api'
import { unsavedChangesModal } from '../components/modal'
import { askToUpdatePlugin } from '../components/plugin-store'
import { debounce, errorMessage, h } from '../lib/dom'
import { noteShown } from '../lib/log'
import { fa } from '../lib/icons'
import { invalidateLookups } from '../lib/lookup-cache'
import type { PageInstance } from './index'
import { fillSlot } from '../plugins/registry'
import { pageHeader } from '../components/page-header'
import { toast } from '../components/toast'
import { sameFolder } from '@shared/text'
import { folderInput } from '../components/folder-input'
import { applyAppearance } from '../lib/theme'
import { resetMenuOrder } from '../layout/menu-order'
import { plural } from '@shared/text'
import { infoTip } from '../components/info-tip'
import {
  checkSetting,
  defaultOf,
  onDeclaredChange,
  onSettingChange,
  pluginsWithSettings,
  saveAll
} from '../plugins/plugin-settings'
import { loadPlugins } from '../plugins/loader'
import { updatePluginsByThemselves } from '../components/old-plugins'

type StatusKind = '' | 'ok' | 'error' | 'busy'

/** Ready-made accent colours (the first is the default). */
const ACCENT_PRESETS: [string, string][] = [
  ['Orange', DEFAULT_ACCENT_COLOR],
  ['Blue', '#3b7cf0'],
  ['Teal', '#14b8a6'],
  ['Green', '#3fb950'],
  ['Purple', '#8b5cf6'],
  ['Pink', '#ec4899'],
  ['Red', '#e5484d'],
  ['Gold', '#e0b050']
]

/** The parts of the settings this page edits. */
interface Editable {
  mysql: MySqlSettings
  clientData: ClientDataSettings
  exports: ExportSettings
  appearance: AppearanceSettings
  /** What plugins keep here: each plugin's own settings (shown as panels, one per plugin). */
  pluginSettings: PluginSettingValues
  /** The query set each core plugin (and the app, and any plugin that ships sets) runs its SQL from. */
  pluginQueries: PluginQuerySettings
  /** The game version the app is set up for. */
  gameVersion: GameVersionSettings
  /** Whether used tools are counted. */
  usage: UsageSettings
  /** Whether plugins update by themselves, and whether old ones ask before they run. */
  pluginUpdates: PluginUpdateSettings
}

export async function renderSettings(root: HTMLElement): Promise<PageInstance> {
  const settings = await window.api.settings.get()
  let saved: Editable = {
    mysql: settings.mysql,
    clientData: settings.clientData,
    exports: settings.exports,
    appearance: settings.appearance,
    pluginSettings: settings.pluginSettings,
    pluginQueries: settings.pluginQueries,
    gameVersion: settings.gameVersion,
    usage: settings.usage,
    pluginUpdates: settings.pluginUpdates
  }
  let draft: Editable = structuredClone(saved)

  // ── Header actions ───────────────────────────────────────────────
  const saveBtn = h('button', { class: 'btn primary', title: 'Save (Ctrl+S)' }, fa(faFloppyDisk), 'Save')
  const revertBtn = h('button', { class: 'btn', title: 'Undo unsaved changes' }, fa(faRotateLeft), 'Revert')
  const defaultsBtn = h(
    'button',
    { class: 'btn ghost', title: 'Fill in the default values (not saved until you click Save)' },
    fa(faWandMagicSparkles),
    'Defaults'
  )
  const dirtyNote = h('span', { class: 'dirty-note' }, 'Unsaved changes')
  const pageStatus = h('span', { class: 'inline-status' })

  // ── MySQL panel ──────────────────────────────────────────────────
  const testBtn = h('button', { class: 'btn small', title: 'Connect with the values below' }, fa(faPlug), 'Test')
  const mysqlStatus = h('span', { class: 'inline-status' })
  const mysqlInputs = new Map<keyof MySqlSettings, HTMLInputElement>()

  function mysqlField(
    key: Exclude<keyof MySqlSettings, 'saveToSql'>,
    label: string,
    hint: string,
    type = 'text'
  ): HTMLElement {
    const input = h('input', { type, id: `mysql-${key}`, spellcheck: 'false', autocomplete: 'off' })
    if (type === 'number') Object.assign(input, { min: '1', max: '65535' })
    input.addEventListener('input', () => {
      if (key === 'port') draft.mysql.port = Number(input.value)
      else draft.mysql[key] = input.value as never
      update()
    })
    mysqlInputs.set(key, input)
    return h(
      'label',
      { class: 'field', for: `mysql-${key}` },
      h('span', { class: 'field-label label-with-tip' }, label, infoTip(label, hint)),
      input
    )
  }

  // ── Exports ──────────────────────────────────────────────────────
  const exportsFolder = folderInput({
    id: 'exports-path',
    placeholder: 'Empty: an Exports folder next to Oath Forge',
    dialogTitle: 'Main folder for exports (Sessions and DBC go inside)',
    current: () => draft.exports.path,
    changed: (path) => {
      draft.exports.path = path
      update()
      void showExportFolders()
    }
  })
  const exportsNote = h('span', { class: 'field-note' })
  /** Where exports actually go now (the saved settings, and where the fallback was used). */
  async function showExportFolders(): Promise<void> {
    const f = await window.api.exportFolders()
    const where =
      f.source === 'settings'
        ? 'the folder set here'
        : f.source === 'app'
          ? 'the Exports folder next to Oath Forge'
          : 'Documents, because the folders above can’t be written to'
    exportsNote.textContent = `In use: ${f.root} (${where}). Sessions go in ${f.sessions}, DBC files in ${f.dbc}.`
  }

  const openLog = h('button', { class: 'btn' }, fa(faFileLines), 'Open Log')
  openLog.addEventListener('click', () => void window.api.logs.open().catch((err) => toast(errorMessage(err), 'error')))
  const openLogs = h('button', { class: 'btn' }, fa(faFolderOpen), 'Open Folder')
  openLogs.addEventListener(
    'click',
    () => void window.api.logs.openFolder().catch((err) => toast(errorMessage(err), 'error'))
  )

  const resetMenu = h('button', { class: 'btn' }, fa(faRotateLeft), 'Reset Menu Order')
  resetMenu.addEventListener('click', () => void resetMenuOrder())

  // ── Client data panel ────────────────────────────────────────────
  const dbcFolder = folderInput({
    id: 'dbc-path',
    placeholder: 'e.g. D:\\TrinityCore\\Bin\\Data\\dbc',
    dialogTitle: 'Folder with the extracted DBC files',
    current: () => draft.clientData.dbcPath,
    changed: (path) => {
      draft.clientData.dbcPath = path
      update()
      checkDbc()
      checkExportFolder()
    }
  })
  const dbcInput = dbcFolder.input
  const dbcStatus = h('span', { class: 'inline-status' })
  const exportFolder = folderInput({
    id: 'dbc-export-path',
    placeholder: 'e.g. D:\\TrinityCore\\DBC Export',
    dialogTitle: 'Folder to export DBC files to',
    current: () => draft.clientData.dbcExportPath,
    changed: (path) => {
      draft.clientData.dbcExportPath = path
      update()
      checkExportFolder()
    }
  })
  const exportInput = exportFolder.input
  const exportNote = h('span', { class: 'field-note' })
  const customExportBox = h('input', { type: 'checkbox' })
  customExportBox.addEventListener('change', () => {
    draft.clientData.customDbcExport = customExportBox.checked
    update()
    showOptional()
    checkExportFolder()
  })
  const clientFolder = folderInput({
    id: 'client-path',
    placeholder: 'e.g. D:\\TrinityCore\\Client',
    dialogTitle: 'Client folder (with its program and Data folder)',
    current: () => draft.clientData.clientPath,
    changed: (path) => {
      draft.clientData.clientPath = path
      update()
      checkClient()
    }
  })
  const clientInput = clientFolder.input
  const clientNote = h('span', { class: 'field-note' })
  const launchExe = folderInput({
    id: 'launch-exe',
    placeholder: 'Empty: the client’s own program',
    dialogTitle: 'Program Launch Client starts',
    current: () => draft.clientData.launchExe,
    changed: (path) => {
      draft.clientData.launchExe = path
      update()
    },
    // Opens at the program picked now, or in the client folder.
    pick: () =>
      window.api.dialog.pickExe(
        'Program Launch Client starts',
        draft.clientData.launchExe.trim() || draft.clientData.clientPath.trim()
      )
  })
  const customServerBox = h('input', { type: 'checkbox' })
  customServerBox.addEventListener('change', () => {
    draft.clientData.customServerData = customServerBox.checked
    update()
    showOptional()
    checkServerData()
  })
  const serverKinds = [
    { kind: 'maps', key: 'mapsPath', name: 'Maps Folder', what: 'terrain heights (.map files)' },
    { kind: 'vmaps', key: 'vmapsPath', name: 'VMaps Folder', what: 'building collision (.vmtree and .vmtile files)' },
    { kind: 'mmaps', key: 'mmapsPath', name: 'MMaps Folder', what: 'navigation meshes (.mmap and .mmtile files)' }
  ] as const
  const serverFolders = serverKinds.map((k) => {
    const folder = folderInput({
      id: `server-${k.kind}-path`,
      placeholder: `Empty: the ${k.kind} folder next to the DBC folder`,
      dialogTitle: `The server’s ${k.kind} folder`,
      current: () => draft.clientData[k.key],
      changed: (path) => {
        draft.clientData[k.key] = path
        update()
        checkServerData()
      }
    })
    return { ...k, folder }
  })
  const serverNote = h('span', { class: 'field-note' })
  const saveToSqlBox = h('input', { type: 'checkbox' })
  saveToSqlBox.addEventListener('change', () => {
    draft.mysql.saveToSql = saveToSqlBox.checked
    update()
  })
  const clearCacheBox = h('input', { type: 'checkbox' })
  clearCacheBox.addEventListener('change', () => {
    draft.clientData.clearCacheOnLaunch = clearCacheBox.checked
    update()
  })
  const usageBox = h('input', { type: 'checkbox' })
  usageBox.addEventListener('change', () => {
    draft.usage.share = usageBox.checked
    update()
  })
  const autoUpdateBox = h('input', { type: 'checkbox' })
  autoUpdateBox.addEventListener('change', () => {
    draft.pluginUpdates.auto = autoUpdateBox.checked
    update()
  })
  const askOldBox = h('input', { type: 'checkbox' })
  askOldBox.addEventListener('change', () => {
    draft.pluginUpdates.askOld = askOldBox.checked
    update()
  })
  const closeRunningBox = h('input', { type: 'checkbox' })
  closeRunningBox.addEventListener('change', () => {
    draft.clientData.closeRunningOnLaunch = closeRunningBox.checked
    update()
  })

  const checkClient = debounce(async () => {
    const path = draft.clientData.clientPath.trim()
    if (!path) {
      clientNote.dataset.kind = ''
      clientNote.textContent = 'Not set: no 3D models or item icons. Pick the client folder.'
      return
    }
    const result = await window.api.client.check(path)
    clientNote.dataset.kind = result.ok && !result.error ? '' : 'warning'
    clientNote.textContent = result.ok
      ? `${result.archives} archives found. Models, textures and icons are read from them, never written.` +
        (result.error ? ` Could not open: ${result.error}` : '')
      : (result.error ?? 'No archives found.')
  }, 300)

  /** The server data settings as typed, to compare with the saved ones. */
  const serverDataKey = (c: ClientDataSettings): string =>
    JSON.stringify([c.dbcPath.trim(), c.customServerData, c.mapsPath.trim(), c.vmapsPath.trim(), c.mmapsPath.trim()])

  /** Checks the folders as typed (not yet saved): the status call reads the saved settings, so it is only shown when they match. */
  const checkServerData = debounce(async () => {
    const saved = (await window.api.settings.get()).clientData
    if (serverDataKey(draft.clientData) !== serverDataKey(saved)) {
      serverNote.dataset.kind = ''
      serverNote.textContent = 'Save to apply and check these folders.'
      return
    }
    const status = await window.api.serverData.status(null)
    const found = serverKinds.filter((k) => status.folders[k.kind])
    const lines: string[] = []
    if (status.problem) lines.push(status.problem)
    if (found.length)
      lines.push(
        'In use: ' + found.map((k) => `${k.kind} ${status.folders[k.kind]}`).join(', ') + '.',
        ...(found.length < 3
          ? [
              `Not found: ${serverKinds
                .filter((k) => !status.folders[k.kind])
                .map((k) => k.kind)
                .join(', ')}.`
            ]
          : [])
      )
    else
      lines.push(
        'None found: the Map page uses the heights it reads from the client, and has no collision or navigation.'
      )
    serverNote.dataset.kind = status.problem ? 'warning' : ''
    serverNote.textContent = lines.join(' ')
  }, 300)

  function checkExportFolder(): void {
    const target = dbcExportFolder(draft.clientData)
    const same = target && sameFolder(target, draft.clientData.dbcPath)
    exportNote.dataset.kind = same ? 'warning' : ''
    exportNote.textContent = same ? 'Same as the DBC folder: exporting will overwrite your original DBC files.' : ''
  }

  const checkDbc = debounce(async () => {
    const path = draft.clientData.dbcPath.trim()
    if (!path) return setStatus(dbcStatus, '', 'Not set: faction, spell, emote and model names won’t be shown.')
    const result = await window.api.dbc.check(path)
    if (result.ok) setStatus(dbcStatus, 'ok', fa(faCircleCheck), 'All needed DBC files found')
    else
      setStatus(dbcStatus, 'error', fa(faTriangleExclamation), result.error ?? `Missing: ${result.missing.join(', ')}`)
  }, 300)

  // ── Appearance ───────────────────────────────────────────────────
  // Changes show at once (a preview); Save keeps them, Revert and leaving without saving undo them.
  const themeSelect = h(
    'select',
    { id: 'theme' },
    h('option', { value: 'dark' }, 'Dark'),
    h('option', { value: 'light' }, 'Light')
  )
  themeSelect.addEventListener('change', () => {
    draft.appearance.theme = themeSelect.value === 'light' ? 'light' : 'dark'
    applyAppearance(draft.appearance)
    update()
  })
  const accentInput = h('input', { type: 'color', id: 'accent-color', class: 'color-input' })
  const accentValue = h('code', { class: 'color-value' })
  const accentSwatches = ACCENT_PRESETS.map(([name, color]) => {
    const swatch = h('button', { class: 'swatch', type: 'button', title: name, 'aria-label': name })
    swatch.style.background = color
    swatch.addEventListener('click', () => setAccent(color))
    return swatch
  })
  const accentReset = h('button', { class: 'btn small', title: 'Back to the default orange' }, 'Reset')
  accentReset.addEventListener('click', () => setAccent(DEFAULT_ACCENT_COLOR))
  accentInput.addEventListener('input', () => setAccent(accentInput.value))

  function setAccent(color: string): void {
    draft.appearance.accentColor = color.toLowerCase()
    applyAppearance(draft.appearance)
    showAppearance()
    update()
  }

  function showAppearance(): void {
    themeSelect.value = draft.appearance.theme
    accentInput.value = draft.appearance.accentColor
    accentValue.textContent = draft.appearance.accentColor
    accentSwatches.forEach((swatch, i) =>
      swatch.classList.toggle('selected', ACCENT_PRESETS[i]![1] === draft.appearance.accentColor)
    )
  }

  // ── Behavior ─────────────────────────────────────────────────────
  function fillInputs(): void {
    for (const [key, input] of mysqlInputs) input.value = String(draft.mysql[key])
    showAppearance()
    void loadQuerySets().then(drawPluginPanels)
    void loadOffers().catch(() => {}) // Without internet there is no version row.
    dbcInput.value = draft.clientData.dbcPath
    exportInput.value = draft.clientData.dbcExportPath
    exportsFolder.input.value = draft.exports.path
    void showExportFolders()
    customExportBox.checked = draft.clientData.customDbcExport
    clientInput.value = draft.clientData.clientPath
    launchExe.input.value = draft.clientData.launchExe
    customServerBox.checked = draft.clientData.customServerData
    for (const f of serverFolders) f.folder.input.value = draft.clientData[f.key]
    showOptional()
    checkServerData()
    saveToSqlBox.checked = draft.mysql.saveToSql
    clearCacheBox.checked = draft.clientData.clearCacheOnLaunch
    usageBox.checked = draft.usage.share
    autoUpdateBox.checked = draft.pluginUpdates.auto
    askOldBox.checked = draft.pluginUpdates.askOld
    closeRunningBox.checked = draft.clientData.closeRunningOnLaunch
    checkDbc()
    checkClient()
    checkExportFolder()
  }

  /** Shows the optional folders only while their checkbox is on. */
  function showOptional(): void {
    exportFolderRow.hidden = !draft.clientData.customDbcExport
    for (const row of serverRows) row.hidden = !draft.clientData.customServerData
  }

  function validate(): string | null {
    const m = draft.mysql
    if (!m.host.trim()) return 'Host is required.'
    if (!Number.isInteger(m.port) || m.port < 1 || m.port > 65535) return 'Port must be a whole number from 1 to 65535.'
    if (!m.user.trim()) return 'User is required.'
    if (![m.authDatabase, m.worldDatabase, m.charactersDatabase, m.dbcDatabase].every((d) => d.trim()))
      return 'Every database name is required.'
    if ([m.authDatabase, m.worldDatabase, m.charactersDatabase].includes(m.dbcDatabase))
      return 'The DBC database must be a database of its own.'
    for (const plugin of pluginsWithSettings())
      for (const f of plugin.fields) {
        const value = draft.pluginSettings[plugin.id]?.[f.key]
        const problem = value === undefined ? null : checkSetting(f, value)
        if (problem) return `${plugin.name}: ${problem}`
      }
    return null
  }

  function setStatus(el: HTMLElement, kind: StatusKind, ...content: (Node | string)[]): void {
    el.dataset.kind = kind
    el.replaceChildren(...content)
    el.title = el.textContent ?? ''
    // Not the page's own status: it follows what is being typed (a failed save is logged by errorMessage).
    if (kind === 'error' && el !== pageStatus) noteShown(el.title)
  }

  const isDirty = (): boolean => JSON.stringify(draft) !== JSON.stringify(saved)

  function update(): void {
    const error = validate()
    dirtyNote.hidden = !isDirty()
    saveBtn.disabled = !isDirty() || error !== null
    revertBtn.disabled = !isDirty()
    testBtn.disabled = error !== null
    if (error) setStatus(pageStatus, 'error', fa(faTriangleExclamation), error)
    else if (pageStatus.dataset.kind === 'error') setStatus(pageStatus, '')
  }

  async function save(): Promise<boolean> {
    if (saveBtn.disabled) return !isDirty()
    try {
      draft.clientData.dbcPath = draft.clientData.dbcPath.trim()
      draft.clientData.dbcExportPath = draft.clientData.dbcExportPath.trim()
      draft.clientData.clientPath = draft.clientData.clientPath.trim()
      draft.clientData.launchExe = draft.clientData.launchExe.trim()
      for (const f of serverFolders) draft.clientData[f.key] = draft.clientData[f.key].trim()
      draft.exports.path = draft.exports.path.trim()
      await window.api.settings.update('mysql', draft.mysql)
      await window.api.settings.update('exports', draft.exports)
      await window.api.settings.update('appearance', draft.appearance)
      const result = await window.api.settings.update('clientData', draft.clientData)
      const versionChanged = draft.gameVersion.selected !== saved.gameVersion.selected
      await window.api.settings.update('gameVersion', draft.gameVersion)
      await window.api.settings.update('usage', draft.usage)
      // Only when changed here: "Don't ask again" may have been ticked while this page was open.
      const updatesChanged = JSON.stringify(draft.pluginUpdates) !== JSON.stringify(saved.pluginUpdates)
      if (updatesChanged) await window.api.settings.update('pluginUpdates', draft.pluginUpdates)
      await window.api.settings.update('pluginQueries', draft.pluginQueries)
      await saveAll(draft.pluginSettings)
      saved = {
        mysql: result.mysql,
        clientData: result.clientData,
        exports: result.exports,
        appearance: result.appearance,
        pluginSettings: (await window.api.settings.get()).pluginSettings,
        pluginQueries: (await window.api.settings.get()).pluginQueries,
        gameVersion: (await window.api.settings.get()).gameVersion,
        usage: (await window.api.settings.get()).usage,
        pluginUpdates: (await window.api.settings.get()).pluginUpdates
      }
      draft = structuredClone(saved)
      invalidateLookups()
      fillInputs()
      update()
      setStatus(pageStatus, 'ok', fa(faCircleCheck), 'Saved')
      // Every list, index and plugin was made for the other version's tables: the app starts over with the new one.
      if (versionChanged) window.location.reload()
      else if (updatesChanged) void updatePluginsByThemselves().then(loadPlugins)
      return true
    } catch (err) {
      setStatus(pageStatus, 'error', fa(faCircleXmark), `Could not save: ${errorMessage(err)}`)
      return false
    }
  }

  async function test(): Promise<void> {
    testBtn.disabled = true
    setStatus(mysqlStatus, 'busy', fa(faSpinner, 'fa-spin'), 'Connecting…')
    const result = await window.api.mysql.test(draft.mysql)
    testBtn.disabled = validate() !== null
    if (!result.ok) {
      setStatus(mysqlStatus, 'error', fa(faCircleXmark), result.error)
      return
    }
    const allFound = result.databases.every((d) => d.found)
    setStatus(
      mysqlStatus,
      allFound ? 'ok' : 'error',
      fa(allFound ? faCircleCheck : faTriangleExclamation),
      `MySQL ${result.serverVersion}`,
      ...result.databases.map((d) =>
        h(
          'span',
          { class: `chip ${d.found ? 'found' : 'missing'}`, title: `${d.name} ${d.found ? 'found' : 'not found'}` },
          fa(d.found ? faCircleCheck : faCircleXmark),
          d.name
        )
      )
    )
  }

  saveBtn.addEventListener('click', () => void save())
  testBtn.addEventListener('click', () => void test())
  revertBtn.addEventListener('click', () => {
    draft = structuredClone(saved)
    applyAppearance(draft.appearance)
    fillInputs()
    update()
    setStatus(pageStatus, '')
  })
  defaultsBtn.addEventListener('click', () => {
    draft = {
      mysql: structuredClone(defaultSettings.mysql),
      clientData: structuredClone(defaultSettings.clientData),
      exports: structuredClone(defaultSettings.exports),
      pluginQueries: structuredClone(defaultSettings.pluginQueries),
      gameVersion: structuredClone(defaultSettings.gameVersion),
      appearance: structuredClone(defaultSettings.appearance),
      pluginSettings: {},
      usage: structuredClone(draft.usage), // turned off stays off
      pluginUpdates: structuredClone(defaultSettings.pluginUpdates)
    }
    applyAppearance(draft.appearance)
    fillInputs()
    update()
  })

  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void save()
    }
  }
  window.addEventListener('keydown', onKey)

  // ── Plugins' settings ───────────────────────────────────────────
  // Every plugin that declares settings (core.settings.define, plugin.json "settings") gets a panel here.
  // Values are part of the draft, so they save, revert and reset with the rest.
  const corePanels = h('div', { class: 'plugin-setting-panels core-setting-panels' })
  const pluginPanels = h('div', { class: 'plugin-setting-panels' })

  // ── Query sets (which SQL each plugin runs; the game version decides it for the app and its core plugins) ──
  let queryGroups: PluginQuerySetGroup[] = []
  let coreQueryProblem: string | null = null
  async function loadQuerySets(): Promise<void> {
    queryGroups = await window.api.plugins.querySets().catch(() => [])
    coreQueryProblem = await window.api.plugins.coreQueryProblem().catch(() => null)
  }

  // ── Plugin updates: the installed plugins the website has too. Only the Update button installs one. ──
  let offers: PluginOffer[] = []
  async function loadOffers(fresh = false): Promise<void> {
    offers = await window.api.plugins.offers(fresh)
    drawPluginPanels()
  }
  const checkUpdates = h('button', { class: 'btn' }, fa(faRotateRight), 'Check for Updates')
  checkUpdates.addEventListener('click', async () => {
    checkUpdates.disabled = true
    try {
      await loadOffers(true)
      const count = offers.filter((o) => o.newer).length
      toast(count ? `${plural(count, 'plugin update')} found.` : 'Every plugin from the website is up to date.')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      checkUpdates.disabled = false
    }
  })

  function versionRow(offer: PluginOffer): HTMLElement {
    const update = h('button', { class: 'btn primary' }, fa(faDownload), `Update to ${offer.version}`)
    update.addEventListener('click', () => askToUpdatePlugin(offer, () => void loadOffers().catch(() => {})))
    const text = !offer.newer
      ? `${offer.installed}, up to date`
      : offer.needsApp
        ? `${offer.installed}. Version ${offer.version} needs Oath Forge ${offer.needsApp}: update the app first.`
        : offer.installed
    return setting(
      'Version',
      'The version in your plugins folder. When the Oath Forge website has a newer one, a button here installs it. Nothing updates by itself.',
      [
        h(
          'div',
          { class: 'plugin-version' },
          h('span', { class: 'muted' }, text),
          offer.newer && !offer.needsApp ? update : null
        )
      ]
    )
  }

  /** The set a plugin runs without a choice of its own: the game version's when it ships one, else its default set. */
  const defaultSetOf = (g: PluginQuerySetGroup): string => {
    const version = builtInVersion(draft.gameVersion.selected)?.querySet
    return (g.sets.find((x) => x.id === version && !x.error) ?? g.sets.find((x) => x.isDefault) ?? g.sets[0])?.id ?? ''
  }
  /** The set in use in the draft: the choice, or the default set. */
  const chosenSet = (g: PluginQuerySetGroup): string => {
    const own = draft.pluginQueries.selected[g.pluginId]
    return own && g.sets.some((x) => x.id === own) ? own : defaultSetOf(g)
  }

  /** The Query set row: pick the set (kept with Save), copy the default to edit, open the folder. */
  function querySetRow(g: PluginQuerySetGroup): HTMLElement {
    const select = h(
      'select',
      { 'aria-label': 'Query set' },
      ...g.sets.map((x) =>
        h(
          'option',
          { value: x.id },
          x.name +
            (x.id === defaultSetOf(g) ? ' (default)' : '') +
            (x.error ? ' (can’t be used)' : ` · ${plural(x.statements, 'statement')}`)
        )
      )
    )
    select.value = chosenSet(g)
    const note = h('span', { class: 'muted' })
    const showProblem = (): void => {
      const problem = g.sets.find((x) => x.id === select.value)?.error
      note.textContent = problem ? `${problem} The default statements are used.` : ''
    }
    showProblem()
    select.addEventListener('change', () => {
      const selected = { ...draft.pluginQueries.selected }
      // The default set is the absence of a choice, so the file stays free of it.
      if (select.value === defaultSetOf(g)) delete selected[g.pluginId]
      else selected[g.pluginId] = select.value
      draft.pluginQueries = { selected }
      showProblem()
      update()
    })
    const copy = h(
      'button',
      { class: 'btn', title: 'Writes a copy to a .sql file in the queries folder, to change for another server' },
      fa(faFileExport),
      'Make a Copy to Edit'
    )
    copy.addEventListener('click', async () => {
      try {
        const file = await window.api.plugins.copyQuerySet(g.pluginId)
        setStatus(pageStatus, 'ok', `Written to ${file}. Pick it in the list to use it.`)
        void window.api.plugins.openQueryFolder(g.pluginId)
        await loadQuerySets()
        drawPluginPanels()
      } catch (err) {
        setStatus(pageStatus, 'error', fa(faTriangleExclamation), errorMessage(err))
      }
    })
    const folder = h('button', { class: 'btn', title: 'Open the queries folder' }, fa(faFolderOpen), 'Open Folder')
    folder.addEventListener('click', () => void window.api.plugins.openQueryFolder(g.pluginId))
    return setting(
      'Query Set',
      'The SQL it runs, one file per server. Without a choice the plugin runs the set of the game version (Game Version above) when it has one, else the set it was written for.\n\nFor another server, make a copy, change the statements that differ and pick the copy: a statement it leaves out is taken from the default set. Saved changes to a set file are used right away.',
      [h('div', { class: 'setting-actions' }, select, copy, folder), note]
    )
  }

  /** The rows of one plugin: the query set row (when it has sets), then its declared settings. */
  function pluginRows(id: string): Node[] {
    const group = queryGroups.find((g) => g.pluginId === id)
    const fields = pluginsWithSettings().find((p) => p.id === id)?.fields ?? []
    const rows: Node[] = []
    const offer = offers.find((o) => o.id === id)
    if (offer) rows.push(versionRow(offer))
    if (group?.sets.length) rows.push(querySetRow(group))
    let section: string | undefined
    for (const f of fields) {
      if (f.group && f.group !== section) rows.push(groupTitle(f.group))
      section = f.group
      rows.push(setting(f.label, f.description ?? f.label, pluginControl(id, f), `plugin-${id}-${f.key}`))
    }
    return rows
  }

  /** Picks a game version, with the database names that go with it (the last ones used, or the server's usual ones). */
  function pickVersion(id: string): void {
    const { authDatabase, worldDatabase, charactersDatabase } = draft.mysql
    const databases: Record<string, VersionDatabases> = {
      ...draft.gameVersion.databases,
      [draft.gameVersion.selected]: { authDatabase, worldDatabase, charactersDatabase }
    }
    Object.assign(draft.mysql, databases[id] ?? builtInVersion(id)?.databases)
    draft.gameVersion = { selected: id, databases }
    // A plugin set to a server's own query set follows the new version; one with a set of the user's keeps it.
    const shipped = new Set(BUILT_IN_VERSIONS.map((v) => v.querySet))
    draft.pluginQueries = {
      selected: Object.fromEntries(Object.entries(draft.pluginQueries.selected).filter(([, set]) => !shipped.has(set)))
    }
    fillInputs()
  }

  /** The game version: which one the whole app is set up for. */
  function gameVersionRows(): Node[] {
    const packs = versionList()
    const select = h(
      'select',
      { 'aria-label': 'Game version' },
      ...packs.map((p) => h('option', { value: p.id }, p.name))
    )
    // A version whose plugin is off or gone can't be run: shown as the built-in one until it is back.
    select.value = packs.some((p) => p.id === draft.gameVersion.selected) ? draft.gameVersion.selected : ''
    select.addEventListener('change', () => {
      pickVersion(select.value)
      update()
    })
    return [
      groupTitle('Game Version', 'The game and server version the app is set up for.'),
      setting(
        'Game Version',
        'Which game version the whole app follows: TrinityCore 3.3.5, AzerothCore 3.3.5, or the version a game version plugin brings (turn it on on the Plugins page; plugin.json "gameVersion").\n\nWhile a version is selected the app and every default plugin run its SQL, and every tool shows the columns and values its tables have. A plugin’s version can also bring its own file readers (DBC, client files, maps).\n\nPicking a version also fills in its database names above: the ones you last used with it, or the server’s usual ones. Save to apply; the app’s window starts over.',
        [
          select,
          ...(coreQueryProblem
            ? [
                h(
                  'span',
                  { class: 'field-note', 'data-kind': 'warning' },
                  `${coreQueryProblem} The shipped statements are used there.`
                )
              ]
            : [])
        ]
      )
    ]
  }

  /** One panel for a plugin; null when it has nothing to set. */
  function pluginPanel(id: string, name: string, icon: typeof faGear, hint: string): HTMLElement | null {
    const rows = pluginRows(id)
    if (!rows.length) return null
    return h(
      'section',
      { class: 'panel', 'data-plugin': id },
      panelHeader(icon, name, hint),
      h('div', { class: 'panel-body setting-list' }, ...rows)
    )
  }

  function pluginControl(pluginId: string, f: SettingField): HTMLElement[] {
    const current = (): SettingsValue => draft.pluginSettings[pluginId]?.[f.key] ?? defaultOf(f)
    const put = (value: SettingsValue): void => {
      draft.pluginSettings[pluginId] = { ...(draft.pluginSettings[pluginId] ?? {}), [f.key]: value }
      update()
    }
    const id = `plugin-${pluginId}-${f.key}`
    switch (f.type) {
      case 'bool': {
        const box = h('input', { type: 'checkbox', id })
        box.checked = current() === true
        box.addEventListener('change', () => put(box.checked))
        return [h('label', { class: 'check' }, box, h('span', {}, 'On'))]
      }
      case 'select': {
        const select = h('select', { id }, ...f.options.map((o) => h('option', { value: String(o.value) }, o.label)))
        select.value = String(current())
        select.addEventListener('change', () => put(f.options.find((o) => String(o.value) === select.value)!.value))
        return [select]
      }
      case 'number': {
        const input = h('input', { type: 'number', id })
        if (f.min !== undefined) input.min = String(f.min)
        if (f.max !== undefined) input.max = String(f.max)
        if (f.step !== undefined) input.step = String(f.step)
        input.value = String(current())
        input.addEventListener('input', () => put(input.value === '' ? Number.NaN : Number(input.value)))
        return [input]
      }
      case 'color': {
        const input = h('input', { type: 'color', id })
        input.value = String(current())
        input.addEventListener('input', () => put(input.value))
        return [input]
      }
      case 'folder': {
        const folder = folderInput({
          placeholder: f.label,
          dialogTitle: f.label,
          current: () => String(current() ?? ''),
          changed: (path) => put(path.trim()),
          id
        })
        folder.input.value = String(current() ?? '')
        return [folder.row]
      }
      case 'text': {
        if (f.multiline) {
          const area = h('textarea', { id, rows: '4', spellcheck: 'false' })
          area.value = String(current() ?? '')
          area.addEventListener('input', () => put(area.value))
          return [area]
        }
        const input = h('input', { type: 'text', id, spellcheck: 'false', placeholder: f.placeholder ?? '' })
        input.value = String(current() ?? '')
        input.addEventListener('input', () => put(input.value))
        return [input]
      }
      default: {
        const input = h('input', { type: 'password', id, autocomplete: 'off' })
        input.value = String(current() ?? '')
        input.addEventListener('input', () => put(input.value))
        return [input]
      }
    }
  }

  function drawPluginPanels(): void {
    const coreList: [string, string][] = [
      ...CORE_PLUGINS.filter((p) => CORE_PLUGIN_META[p.id]!.prefixes.length).map((p): [string, string] => [
        p.id,
        p.name
      ])
    ]
    const coreRows = [
      ...gameVersionRows(),
      ...coreList.flatMap(([id, name]) => {
        const rows = [...pluginRows(id), ...(id === 'editor' ? editorRows : [])]
        return rows.length ? [groupTitle(name, `The settings of the default plugin "${name}".`), ...rows] : []
      })
    ]
    corePanels.replaceChildren(
      ...(coreRows.length
        ? [
            h(
              'div',
              { class: 'settings-heading' },
              fa(faStar, 'core-star'),
              h('h2', {}, 'Default Plugins'),
              h(
                'span',
                { class: 'muted' },
                'The app and its built-in tools. The game version decides the SQL they all run.'
              )
            ),
            h(
              'section',
              { class: 'panel', 'data-plugin': 'core' },
              h('div', { class: 'panel-body setting-list' }, ...coreRows)
            )
          ]
        : [])
    )
    const coreIds = new Set(coreList.map(([id]) => id))
    const others = new Map<string, string>()
    for (const p of pluginsWithSettings()) if (!coreIds.has(p.id)) others.set(p.id, p.name)
    for (const g of queryGroups)
      if (!coreIds.has(g.pluginId) && !others.has(g.pluginId)) others.set(g.pluginId, g.pluginName)
    for (const o of offers) if (!others.has(o.id)) others.set(o.id, o.name)
    const panels = [...others]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, name]) =>
        pluginPanel(
          id,
          name,
          faPlug,
          `Version, settings and query sets of the plugin "${name}". Settings are saved in settings.json under pluginSettings.${id}.`
        )
      )
      .filter((p): p is HTMLElement => p !== null)
    pluginPanels.replaceChildren(
      ...(panels.length
        ? [
            h(
              'div',
              { class: 'settings-heading' },
              fa(faPlug),
              h('h2', {}, 'Plugins'),
              h('span', { class: 'muted' }, 'Updates, settings and query sets of your plugins.'),
              h('span', { class: 'spacer' }),
              checkUpdates
            ),
            ...panels
          ]
        : [])
    )
  }
  // A plugin starting, stopping or reloading adds or drops its panel; a value saved by a plugin shows here.
  const stopDeclared = onDeclaredChange(() => drawPluginPanels())
  const stopValues = new Set<() => void>()
  const watchPlugin = new Set<string>()
  const followValues = (): void => {
    for (const plugin of pluginsWithSettings()) {
      if (watchPlugin.has(plugin.id)) continue
      watchPlugin.add(plugin.id)
      stopValues.add(
        onSettingChange(plugin.id, (key, value) => {
          // Saved elsewhere (core.settings.set): keep the page's copies in step, unless it is being edited.
          const touched = draft.pluginSettings[plugin.id]?.[key] !== saved.pluginSettings[plugin.id]?.[key]
          saved.pluginSettings[plugin.id] = { ...(saved.pluginSettings[plugin.id] ?? {}), [key]: value }
          if (!touched) draft.pluginSettings[plugin.id] = { ...(draft.pluginSettings[plugin.id] ?? {}), [key]: value }
          drawPluginPanels()
          update()
        })
      )
    }
  }
  const stopFollow = onDeclaredChange(followValues)
  followValues()

  // ── Layout ───────────────────────────────────────────────────────
  /** One row of a settings list: its name and (i) icon on the left, the controls on the right. */
  function setting(name: string, hint: string, controls: Node[], inputId?: string): HTMLElement {
    return h(
      'div',
      { class: 'setting' },
      h(
        'div',
        { class: 'setting-info' },
        h('label', { class: 'setting-name', ...(inputId ? { for: inputId } : {}) }, name),
        infoTip(name, hint)
      ),
      h('div', { class: 'setting-control' }, ...controls)
    )
  }

  /** A group title with its (i) icon. */
  const groupTitle = (name: string, hint?: string): HTMLElement =>
    h('div', { class: 'setting-group-title label-with-tip' }, name, hint ? infoTip(name, hint) : null)

  /** A panel header: icon, title, (i) icon, then anything on the right. */
  const panelHeader = (icon: typeof faGear, title: string, hint: string, ...right: Node[]): HTMLElement =>
    h(
      'header',
      { class: 'panel-header' },
      fa(icon),
      h('h2', {}, title),
      infoTip(title, hint),
      h('span', { class: 'spacer' }),
      ...right
    )

  /** A checkbox with its label, and an (i) icon when it has a description of its own. */
  const check = (box: HTMLInputElement, label: string, hint?: string): HTMLElement =>
    h(
      'label',
      { class: 'check' },
      box,
      h('span', { class: 'label-with-tip' }, label, hint ? infoTip(label, hint) : null)
    )

  const exportFolderRow = setting(
    'DBC Export Folder',
    'Where the DBC page writes exported DBC files, instead of the DBC folder inside the Exports folder.\n\nKeep it apart from the DBC folder (Data Settings), or exporting overwrites your original files (Oath Forge asks before every export when they’re the same).',
    [exportFolder.row, exportNote],
    'dbc-export-path'
  )
  const serverRows = serverFolders.map((f) =>
    setting(
      f.name,
      `The server’s ${f.kind} folder: ${f.what}. Made by the extractors that come with TrinityCore.\n\nEmpty: the ${f.kind} folder next to the DBC folder, when there is one.`,
      [f.folder.row],
      `server-${f.kind}-path`
    )
  )

  /** What only the Editor core plugin uses: shown in its section under Core Plugins. */
  const editorRows: Node[] = [
    setting(
      'Server Data Folders',
      'The server’s maps, vmaps and mmaps. The Editor uses them for exact ground heights, building collision and navigation paths, and falls back to the client’s files for what is missing.\n\nOff: the maps, vmaps and mmaps folders next to the DBC folder (its parent is the server’s Data folder).\n\nOn: pick each folder yourself, for setups that keep them apart.',
      [check(customServerBox, 'Use custom Maps, VMaps and MMaps folders'), serverNote]
    ),
    ...serverRows
  ]

  root.replaceChildren(
    pageHeader(
      faGear,
      'Settings',
      pageStatus,
      h('span', { class: 'spacer' }),
      dirtyNote,
      defaultsBtn,
      revertBtn,
      saveBtn
    ),
    h(
      'div',
      { class: 'page-body settings-grid' },
      h(
        'section',
        { class: 'panel' },
        panelHeader(faPalette, 'Appearance', 'The theme and the accent colour. Changes show at once; Save keeps them.'),
        h(
          'div',
          { class: 'panel-body setting-list' },
          setting('Theme', 'Dark or light. The accent colour stays the same in both.', [themeSelect], 'theme'),
          setting(
            'Accent Color',
            'The colour of primary buttons, links, selections and highlights. Pick one of the presets or any colour of your own; the default is orange.\n\nIt is kept when you switch between dark and light.',
            [h('div', { class: 'accent-picker' }, accentInput, accentValue, ...accentSwatches, accentReset)],
            'accent-color'
          ),
          setting(
            'Menu Order',
            'Drag the group icons and the tools in the menu on the left to put them in the order you like. Or select one with the keyboard and move it with Alt and the arrow keys.\n\nThe order is kept when you update. Reset puts back the original one, at once.',
            [h('div', { class: 'setting-actions' }, resetMenu)]
          )
        )
      ),
      h(
        'section',
        { class: 'panel' },
        panelHeader(
          faDatabase,
          'MySQL',
          'The MySQL server worldserver and authserver use. Test connects with the values below and checks that every database exists.',
          mysqlStatus,
          testBtn
        ),
        h(
          'div',
          { class: 'panel-body setting-list' },
          groupTitle('Connection'),
          h(
            'div',
            { class: 'setting-fields' },
            mysqlField('host', 'Host', 'The MySQL server’s address. Usually 127.0.0.1 when it runs on this PC.'),
            mysqlField('port', 'Port', 'The MySQL server’s port. The default is 3306.', 'number'),
            mysqlField('user', 'User', 'The MySQL user name Oath Forge signs in with.'),
            mysqlField(
              'password',
              'Password',
              'Leave empty if the user has none.\n\nStored encrypted with your Windows account, so the settings file never holds it as plain text.',
              'password'
            )
          ),
          setting('Saving', 'Where the changes you save go.', [
            check(
              saveToSqlBox,
              'Save to SQL files instead of the database',
              'Every save, create and delete in the app and its plugins is written to Exports\\SQL (one file per database per day) and the databases are left unchanged. Run the files on your server yourself.\n\nUntil you do, lists and the map show the database as it is, and two new records can be given the same ID.\n\nImporting and deleting DBC tables on the DBC page still work on the database.'
            )
          ]),
          groupTitle('Databases'),
          h(
            'div',
            { class: 'setting-fields' },
            mysqlField('authDatabase', 'Auth', 'The auth database: accounts and realms.'),
            mysqlField('worldDatabase', 'World', 'The world database: creatures, quests, items, spawns.'),
            mysqlField('charactersDatabase', 'Characters', 'The characters database: player characters.'),
            mysqlField(
              'dbcDatabase',
              'DBC',
              'Where the DBC page imports the DBC files (one table per file).\n\nThe DBC page creates it the first time it’s opened. It must be a database of its own.'
            )
          )
        )
      ),
      h(
        'section',
        { class: 'panel' },
        panelHeader(
          faHardDrive,
          'Data Settings',
          'DBC files for names, and the game client for 3D models and icons. The server’s maps are under Default Plugins → Editor.'
        ),
        h(
          'div',
          { class: 'panel-body setting-list' },
          setting(
            'Client Folder',
            'The 3.3.5 client folder, with its program and Data folder.\n\nIts Data\\*.MPQ archives (and folder patches) supply 3D models, textures and icons; they are only ever read.',
            [clientFolder.row, clientNote],
            'client-path'
          ),
          setting(
            'Launch Program',
            'The program the sidebar’s Launch Client button starts.\n\nLeave it empty for the client’s own program (Wow.exe). Pick another .exe for a renamed or patched client, or a launcher. A file name alone (like Client-patched.exe) is looked for in the client folder.',
            [launchExe.row],
            'launch-exe'
          ),
          setting('Launch Client', 'What the sidebar’s Launch Client button does first.', [
            check(
              clearCacheBox,
              'Delete the Cache folder every launch',
              'Deletes the Cache folder in the client folder before Launch Client starts it, so the client asks the server again for the creature, item and quest data you changed here.'
            ),
            check(
              closeRunningBox,
              'Close the running client before launching',
              'Before Launch Client starts it, closes the client already running from this folder, and the Launch Program if it is running (unsaved game settings in it are lost), so only one is ever open.'
            )
          ]),
          setting(
            'DBC Folder',
            'The extracted .dbc files: names of factions, spells, emotes, models…\n\nUsually Data\\dbc, next to worldserver.exe.',
            [dbcFolder.row, dbcStatus],
            'dbc-path'
          )
          // The server's maps, vmaps and mmaps are the Editor's: Default Plugins → Editor.
        )
      ),
      h(
        'section',
        { class: 'panel' },
        panelHeader(
          faSliders,
          'Other Settings',
          'Where the app’s exports go, plugin updates, its log files, and the count of used tools.'
        ),
        h(
          'div',
          { class: 'panel-body setting-list' },
          setting(
            'Exports Folder',
            'The main folder for everything the app exports: Sessions (the Record button) and DBC (exported DBC files) go inside it.\n\nEmpty: an Exports folder next to Oath Forge, or in Documents when that can’t be written to.',
            [exportsFolder.row, exportsNote],
            'exports-path'
          ),
          setting(
            'Separate DBC Exports',
            'Only needed if you want exported DBC files kept in a folder of their own, outside the Exports folder.\n\nOff: they go to the DBC folder inside the Exports folder above.\n\nOn: pick their folder below.',
            [check(customExportBox, 'Export DBC files to their own folder, outside the Exports folder')]
          ),
          exportFolderRow,
          setting('Plugin Updates', 'For the plugins you installed, on or off.', [
            check(
              autoUpdateBox,
              'Update plugins automatically',
              'When Oath Forge starts, newer versions on our website are installed without asking. Your settings, saved data and files you added are kept, but changes you made to a plugin’s own files are replaced.\n\nOff: an Update button shows when there is a newer version.'
            ),
            check(
              askOldBox,
              'Ask before running plugins made for an older Oath Forge',
              'They may have issues in this version. You are asked once for each version of a plugin: update it, run it anyway, or leave it off.\n\nOff: they run without asking.'
            )
          ]),
          setting(
            'Logs',
            'Every warning and error of the app and its plugins is written to OathForge.log, with the time and where it came from. Send that file along when you report a problem.\n\nPlugins have log files of their own in the plugins folder inside it. A file that reaches 5 MB is kept as .1.log and a new one is started.',
            [
              h('div', { class: 'setting-actions' }, openLog, openLogs),
              h('span', { class: 'field-note' }, 'In the logs folder next to settings.json.')
            ]
          ),
          setting('Usage Reporting', 'Shows us how many people use Oath Forge and which tools to work on next.', [
            check(usageBox, 'Share which tools I use'),
            h(
              'span',
              { class: 'field-note' },
              'This is optional. You can opt out at any time: untick the box and save, and this copy stops reporting. Everything in the app keeps working.'
            ),
            h(
              'div',
              { class: 'field-note' },
              h('strong', {}, 'What we get, every five minutes while the app is open:'),
              h(
                'ul',
                { class: 'note-list' },
                h('li', {}, 'That a copy of Oath Forge is open. It is known only by a random number.'),
                h(
                  'li',
                  {},
                  'Which tool is open, and how many minutes you worked in each one, such as Items or Quests.'
                ),
                h('li', {}, 'For a plugin that isn’t from our website, only “custom plugin”, not its name.')
              )
            ),
            h(
              'div',
              { class: 'field-note' },
              h('strong', {}, 'What is never in a report:'),
              ' your name, email or account, your files, your database, or anything you make or type. Our website sees your internet address, as every website does, but doesn’t save it with the report. To count several copies on one connection as one user, it keeps a scrambled form of it for the day.'
            )
          ])
        )
      )
    )
  )

  // Plugins' settings panels, then their 'settings.section' slot, at the end of the page.
  root.querySelector('.page-body')?.append(corePanels, pluginPanels, fillSlot('settings.section', {}))

  fillInputs()
  update()

  return {
    isDirty,
    async canLeave() {
      if (!isDirty()) return true
      const choice = await unsavedChangesModal('Settings')
      if (choice === 'save') return save()
      if (choice === 'discard') {
        applyAppearance(saved.appearance)
        return true
      }
      return false
    },
    dispose: () => {
      window.removeEventListener('keydown', onKey)
      stopDeclared()
      stopFollow()
      stopValues.forEach((stop) => stop())
    }
  }
}
