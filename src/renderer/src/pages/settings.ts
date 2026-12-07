import {
  faCircleCheck,
  faCircleXmark,
  faDatabase,
  faFloppyDisk,
  faFolderOpen,
  faFileExport,
  faGear,
  faHardDrive,
  faPalette,
  faPlug,
  faSliders,
  faRotateLeft,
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
  type MySqlSettings
} from '@shared/settings'
import { unsavedChangesModal } from '../components/modal'
import { debounce, errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { invalidateLookups } from '../lib/lookup-cache'
import type { PageInstance } from './index'
import { fillSlot } from '../plugins/registry'
import { pageHeader } from '../components/page-header'
import { sameFolder } from '@shared/text'
import { folderInput } from '../components/folder-input'
import { applyAppearance } from '../lib/theme'
import { plural } from '@shared/text'
import { infoTip } from '../components/info-tip'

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
}

export async function renderSettings(root: HTMLElement): Promise<PageInstance> {
  const settings = await window.api.settings.get()
  let saved: Editable = {
    mysql: settings.mysql,
    clientData: settings.clientData,
    exports: settings.exports,
    appearance: settings.appearance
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

  function mysqlField(key: keyof MySqlSettings, label: string, hint: string, type = 'text'): HTMLElement {
    const input = h('input', { type, id: `mysql-${key}`, spellcheck: 'false', autocomplete: 'off' })
    if (type === 'number') Object.assign(input, { min: '1', max: '65535' })
    input.addEventListener('input', () => {
      if (key === 'port') draft.mysql.port = Number(input.value)
      else draft.mysql[key] = input.value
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

  // ── Query set (which SQL the app runs; see main/database/queries.ts) ──
  const querySetSelect = h('select', { id: 'mysql-querySet' })
  const querySetStatus = h('span', { class: 'inline-status' })
  querySetSelect.addEventListener('change', () => {
    draft.mysql.querySet = querySetSelect.value
    update()
  })
  const copySetBtn = h(
    'button',
    {
      class: 'btn',
      title: 'Writes the built-in statements to a .sql file in the queries folder, to change for another server'
    },
    fa(faFileExport),
    'Make a Copy to Edit'
  )
  copySetBtn.addEventListener('click', async () => {
    try {
      const file = await window.api.queries.exportBuiltIn('custom')
      await loadQuerySets()
      setStatus(querySetStatus, 'ok', `Written to ${file}. Pick it above and save to use it.`)
      void window.api.queries.openFolder()
    } catch (err) {
      setStatus(querySetStatus, 'error', fa(faTriangleExclamation), errorMessage(err))
    }
  })
  const querySetFolderBtn = h(
    'button',
    { class: 'btn', title: 'Open the queries folder' },
    fa(faFolderOpen),
    'Open Folder'
  )
  querySetFolderBtn.addEventListener('click', () => void window.api.queries.openFolder())

  /** Fills the list from the built-in set and the .sql files; says what's wrong with the one in use. */
  async function loadQuerySets(): Promise<void> {
    try {
      const sets = await window.api.queries.list()
      const wanted = draft.mysql.querySet
      if (!sets.some((s) => s.id === wanted)) {
        sets.push({
          id: wanted,
          name: wanted,
          file: null,
          overrides: 0,
          active: false,
          error: `${wanted}.sql isn't in the queries folder.`
        })
      }
      querySetSelect.replaceChildren(
        ...sets.map((s) =>
          h('option', { value: s.id }, s.file ? `${s.name} (${plural(s.overrides, 'statement')} changed)` : s.name)
        )
      )
      querySetSelect.value = wanted
      const problem = sets.find((s) => s.id === wanted)?.error
      if (problem)
        setStatus(querySetStatus, 'error', fa(faTriangleExclamation), `${problem} The built-in statements are used.`)
      else if (querySetStatus.dataset.kind === 'error') setStatus(querySetStatus, '')
    } catch (err) {
      setStatus(querySetStatus, 'error', fa(faTriangleExclamation), errorMessage(err))
    }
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
    dialogTitle: 'WoW client folder (with Wow.exe)',
    current: () => draft.clientData.clientPath,
    changed: (path) => {
      draft.clientData.clientPath = path
      update()
      checkClient()
    }
  })
  const clientInput = clientFolder.input
  const clientNote = h('span', { class: 'field-note' })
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
  const clearCacheBox = h('input', { type: 'checkbox' })
  clearCacheBox.addEventListener('change', () => {
    draft.clientData.clearCacheOnLaunch = clearCacheBox.checked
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
      clientNote.textContent = 'Not set: no 3D models or item icons. Pick the folder with Wow.exe.'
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
    void loadQuerySets()
    dbcInput.value = draft.clientData.dbcPath
    exportInput.value = draft.clientData.dbcExportPath
    exportsFolder.input.value = draft.exports.path
    void showExportFolders()
    customExportBox.checked = draft.clientData.customDbcExport
    clientInput.value = draft.clientData.clientPath
    customServerBox.checked = draft.clientData.customServerData
    for (const f of serverFolders) f.folder.input.value = draft.clientData[f.key]
    showOptional()
    checkServerData()
    clearCacheBox.checked = draft.clientData.clearCacheOnLaunch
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
    return null
  }

  function setStatus(el: HTMLElement, kind: StatusKind, ...content: (Node | string)[]): void {
    el.dataset.kind = kind
    el.replaceChildren(...content)
    el.title = el.textContent ?? ''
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
      for (const f of serverFolders) draft.clientData[f.key] = draft.clientData[f.key].trim()
      draft.exports.path = draft.exports.path.trim()
      await window.api.settings.update('mysql', draft.mysql)
      await window.api.settings.update('exports', draft.exports)
      await window.api.settings.update('appearance', draft.appearance)
      const result = await window.api.settings.update('clientData', draft.clientData)
      saved = {
        mysql: result.mysql,
        clientData: result.clientData,
        exports: result.exports,
        appearance: result.appearance
      }
      draft = structuredClone(saved)
      invalidateLookups()
      fillInputs()
      update()
      setStatus(pageStatus, 'ok', fa(faCircleCheck), 'Saved')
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
      appearance: structuredClone(defaultSettings.appearance)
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
          ),
          groupTitle(
            'Query Set',
            'The SQL the app runs on the world database.\n\nA .sql file in the queries folder changes any statement for another server’s schema; the rest stay built in. Saved changes to the file are used right away.'
          ),
          h('div', { class: 'setting-actions' }, querySetSelect, copySetBtn, querySetFolderBtn),
          querySetStatus
        )
      ),
      h(
        'section',
        { class: 'panel' },
        panelHeader(
          faHardDrive,
          'Data Settings',
          'DBC files for names, the server’s maps for the Map page, and the WoW client for 3D models and icons.'
        ),
        h(
          'div',
          { class: 'panel-body setting-list' },
          setting(
            'Client Folder',
            'The 3.3.5 client folder, with Wow.exe.\n\nIts Data\\*.MPQ archives (and folder patches) supply 3D models, textures and icons; they are only ever read.',
            [clientFolder.row, clientNote],
            'client-path'
          ),
          setting('Launch WoW', 'What the sidebar’s Launch WoW button does first.', [
            check(
              clearCacheBox,
              'Delete the Cache folder every launch',
              'Deletes the Cache folder in the client folder before Launch WoW starts the game, so the client asks the server again for the creature, item and quest data you changed here.'
            ),
            check(
              closeRunningBox,
              'Close the running WoW before launching',
              'Before Launch WoW starts the game, closes the WoW already running from this client folder (unsaved game settings in it are lost), so only one is ever open.'
            )
          ]),
          setting(
            'DBC Folder',
            'The extracted .dbc files: names of factions, spells, emotes, models…\n\nUsually Data\\dbc, next to worldserver.exe.',
            [dbcFolder.row, dbcStatus],
            'dbc-path'
          ),
          setting(
            'Server Data Folders',
            'The server’s maps, vmaps and mmaps. The Map page uses them for exact ground heights, building collision and navigation paths, and falls back to the client’s files for what is missing.\n\nOff: the maps, vmaps and mmaps folders next to the DBC folder (its parent is the server’s Data folder).\n\nOn: pick each folder yourself, for setups that keep them apart.',
            [check(customServerBox, 'Use custom Maps, VMaps and MMaps folders'), serverNote]
          ),
          ...serverRows
        )
      ),
      h(
        'section',
        { class: 'panel' },
        panelHeader(faSliders, 'Other Settings', 'Where the app’s exports go.'),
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
          exportFolderRow
        )
      )
    )
  )

  // Plugins' 'settings.section' slot, at the end of the page.
  root.querySelector('.page-body')?.append(fillSlot('settings.section', {}))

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
    dispose: () => window.removeEventListener('keydown', onKey)
  }
}
