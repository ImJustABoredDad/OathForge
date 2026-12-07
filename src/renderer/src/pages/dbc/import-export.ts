import {
  faArrowsRotate,
  faCircleCheck,
  faCodeCompare,
  faDatabase,
  faFileExport,
  faFileImport,
  faTable,
  faTrash,
  faTriangleExclamation
} from '@fortawesome/free-solid-svg-icons'
import type { DbcStatus, DbcTableStatus } from '@shared/dbc-database'
import { confirmModal } from '../../components/modal'
import { debounce, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'
import {
  callout,
  clearStatus,
  createJobPanel,
  plural,
  sameFolder,
  saveDbcPageSettings,
  showBusy,
  showError,
  trackJobs,
  type DbcView
} from './shared'

type TableState = 'imported' | 'edited' | 'missing' | 'blocked' | 'nofile'

/** What the table list shows for one DBC. */
function tableState(t: DbcTableStatus): { state: TableState; text: string } {
  if (t.tableRows !== null) {
    if (t.fileRecords === null) return { state: 'edited', text: `Imported; ${t.fileProblem ?? 'no source file'}` }
    if (t.tableRows === t.fileRecords) return { state: 'imported', text: 'Imported' }
    const diff = t.tableRows - t.fileRecords
    return {
      state: 'edited',
      text: `Imported; ${plural(Math.abs(diff), 'row')} ${diff > 0 ? 'more' : 'fewer'} than the file`
    }
  }
  if (t.fileProblem) return { state: t.fileRecords === null ? 'nofile' : 'blocked', text: t.fileProblem }
  return { state: 'missing', text: 'Not imported' }
}

/**
 * DBC page, Import/Export tab: the DBC files imported into a MySQL database and exported back.
 * Opening it reads the status. If the database doesn't exist yet, it is created and the
 * DBC folder imported straight away (the one thing this app writes without a button press).
 */
export async function renderImportExport(view: DbcView): Promise<PageInstance> {
  let status: DbcStatus | null = null
  let onlyChanged = (await window.api.settings.get()).dbcPage.onlyChanged
  let filter = ''
  let autoImportChecked = false

  // ── Header ───────────────────────────────────────────────────────
  const headerStatus = view.status
  const refreshBtn = h('button', { class: 'btn', title: 'Read the status again' }, fa(faArrowsRotate), 'Refresh')

  // ── Summary panel ────────────────────────────────────────────────
  const summaryTitle = h('h2', {}, 'DBC Database')
  const summaryNote = h('span', { class: 'muted' })
  const summaryBody = h('div', { class: 'panel-body dbc-summary' })

  const importBtn = h('button', { class: 'btn primary' }, fa(faFileImport), 'Import')
  const reimportBtn = h(
    'button',
    { class: 'btn', title: 'Drop every DBC table and import it again from the DBC folder' },
    fa(faArrowsRotate),
    'Re-import All'
  )
  const exportBtn = h('button', { class: 'btn' }, fa(faFileExport), 'Export to DBC Files')
  const onlyChangedBox = h('input', { type: 'checkbox' })
  onlyChangedBox.checked = onlyChanged
  const onlyChangedLabel = h(
    'label',
    { class: 'check', title: 'Skip tables whose data hasn’t changed since they were last exported' },
    onlyChangedBox,
    'Only changed tables'
  )
  const compareBtn = h(
    'button',
    {
      class: 'btn',
      title: 'Builds every file from the database in memory and compares it with the DBC folder. Writes nothing.'
    },
    fa(faCodeCompare),
    'Compare with DBC Files'
  )
  const deleteBtn = h(
    'button',
    { class: 'btn danger-text', title: 'Drop the whole DBC database' },
    fa(faTrash),
    'Delete Database'
  )

  const jobPanel = createJobPanel()

  // ── Tables panel ─────────────────────────────────────────────────
  const filterInput = h('input', { type: 'search', placeholder: 'Filter by file or table…', spellcheck: 'false' })
  const tablesNote = h('span', { class: 'muted' })
  const tbody = h('tbody', {})
  const tablesPanel = h(
    'section',
    { class: 'panel dbc-tables' },
    h(
      'header',
      { class: 'panel-header' },
      fa(faTable),
      h('h2', {}, 'Tables'),
      tablesNote,
      h('span', { class: 'spacer' }),
      h('div', { class: 'dbc-filter' }, filterInput)
    ),
    h(
      'div',
      { class: 'dbc-table-wrap' },
      h(
        'table',
        { class: 'data-grid dbc-grid' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { class: 'col-file' }, 'File'),
            h('th', { class: 'col-table' }, 'Table'),
            h('th', { class: 'col-num' }, 'File records'),
            h('th', { class: 'col-num' }, 'Table rows'),
            h('th', {}, 'Status'),
            h('th', { class: 'col-exported' }, 'Exported'),
            h('th', { class: 'col-actions' })
          )
        ),
        tbody
      )
    )
  )

  // ── Behavior ─────────────────────────────────────────────────────
  const jobs = trackJobs({
    status: headerStatus,
    started: render,
    progress: (next) => {
      renderJob()
      if (next.finished || next.done === 0) renderSummary()
    },
    finished: () => void refresh()
  })
  const busy = jobs.busy
  const start = jobs.start

  async function refresh(): Promise<void> {
    refreshBtn.disabled = true
    showBusy(headerStatus, 'Reading status…')
    try {
      status = await window.api.dbcDatabase.status()
      jobs.adopt(status.job)
      clearStatus(headerStatus)
    } catch (err) {
      showError(headerStatus, err)
    } finally {
      refreshBtn.disabled = false
    }
    render()
    await maybeAutoImport()
  }

  /** First visit with no database yet: create it and import the DBC folder. */
  async function maybeAutoImport(): Promise<void> {
    if (autoImportChecked || !status) return
    autoImportChecked = true
    if (status.exists || status.mysqlError || status.sourceProblem || busy()) return
    if (!status.tables.some((t) => t.fileRecords !== null && !t.fileProblem)) return
    await start(() => window.api.dbcDatabase.import({ replace: false }))
  }

  function render(): void {
    renderSummary()
    renderJob()
    renderTables()
  }

  function renderSummary(): void {
    const s = status
    summaryTitle.textContent = s ? `DBC Database ${s.database}` : 'DBC Database'
    const lines: Node[] = []

    let imported = 0
    let missing = 0
    let edited = 0
    let rows = 0
    let importable = 0
    for (const t of s?.tables ?? []) {
      const state = tableState(t).state
      if (t.tableRows !== null) {
        imported++
        rows += t.tableRows
      }
      if (state === 'missing') missing++
      if (state === 'edited') edited++
      if (t.fileRecords !== null && !t.fileProblem) importable++
    }

    if (!s) lines.push(h('p', { class: 'muted' }, 'Reading status…'))
    else if (s.mysqlError) lines.push(callout('error', `Can't reach MySQL: ${s.mysqlError} Check Settings → MySQL.`))
    else if (!s.exists)
      lines.push(
        callout(
          'warning',
          `The ${s.database} database doesn't exist yet. `,
          s.sourceProblem
            ? 'Set the DBC folder in Settings → Data Settings, then come back here to import it.'
            : busy()
              ? 'It is being created and the DBC folder imported.'
              : `Import creates it and imports the ${plural(importable, 'DBC file')} from ${s.sourcePath}.`
        )
      )
    else {
      const parts = [
        `${imported} of ${s.tables.length} DBC tables imported (${plural(rows, 'row')}).`,
        missing ? `${missing} not imported yet.` : '',
        edited ? `${plural(edited, 'table')} no longer match${edited === 1 ? 'es' : ''} the file's record count.` : ''
      ]
      lines.push(callout(missing ? 'warning' : 'ok', parts.filter(Boolean).join(' ')))
    }
    if (s && s.exists && s.sourceProblem) lines.push(callout('warning', s.sourceProblem))
    if (s?.undefinedFiles.length)
      lines.push(
        h(
          'p',
          { class: 'muted' },
          `No definition for ${s.undefinedFiles.join(', ')}, so ${s.undefinedFiles.length === 1 ? 'it is' : 'they are'} not imported.`
        )
      )
    if (s?.otherTables.length)
      lines.push(
        callout(
          'warning',
          `${s.database} also has tables that aren't DBC tables (${s.otherTables.slice(0, 6).join(', ')}${s.otherTables.length > 6 ? '…' : ''}), so it can't be deleted from here.`
        )
      )

    const exportTarget = s?.exportPath
      ? h(
          'span',
          { class: sameFolder(s.exportPath, s.sourcePath) ? 'warn-text' : 'muted' },
          sameFolder(s.exportPath, s.sourcePath)
            ? `Exports to ${s.exportPath}, the DBC folder itself: the original files get overwritten.`
            : `Exports to ${s.exportPath}`
        )
      : h('span', { class: 'muted' }, 'No export folder set (Settings → Other Settings).')

    const canWrite = !!s && !s.mysqlError && !busy()
    importBtn.disabled = !canWrite || !!s.sourceProblem || (s.exists && missing === 0)
    importBtn.lastChild!.textContent = s?.exists
      ? `Import missing${missing ? ` (${missing})` : ''}`
      : 'Create and Import'
    importBtn.title = s?.exists
      ? 'Import the DBC files that have no table yet'
      : 'Create the database and import every DBC file'
    reimportBtn.disabled = !canWrite || !!s.sourceProblem || !s.exists || imported === 0
    exportBtn.disabled = !canWrite || !s.exists || imported === 0 || !s.exportPath
    compareBtn.disabled = !canWrite || !s.exists || imported === 0 || !!s.sourceProblem
    deleteBtn.disabled = !canWrite || !s.exists || s.otherTables.length > 0
    summaryNote.textContent = s?.sourcePath ? `From ${s.sourcePath}` : ''

    summaryBody.replaceChildren(
      ...lines,
      h(
        'div',
        { class: 'dbc-actions' },
        importBtn,
        reimportBtn,
        h('span', { class: 'form-divider' }),
        exportBtn,
        onlyChangedLabel,
        h('span', { class: 'form-divider' }),
        compareBtn,
        h('span', { class: 'spacer' }),
        deleteBtn
      ),
      exportTarget
    )
  }

  function renderJob(): void {
    jobPanel.update(jobs.current())
  }

  function renderTables(): void {
    const s = status
    if (!s) {
      tbody.replaceChildren()
      return
    }
    const q = filter.trim().toLowerCase()
    const shown = s.tables.filter((t) => !q || t.file.toLowerCase().includes(q) || t.table.includes(q))
    tablesNote.textContent = q ? `${shown.length} of ${s.tables.length}` : `${s.tables.length} definitions`
    const canWrite = !s.mysqlError && !busy()
    tbody.replaceChildren(
      ...shown.map((t) => {
        const { state, text } = tableState(t)
        const action = (icon: typeof faTable, title: string, enabled: boolean, run: () => void): HTMLElement => {
          const btn = h('button', { class: 'icon-btn small', title }, fa(icon))
          btn.disabled = !enabled
          btn.addEventListener('click', run)
          return btn
        }
        return h(
          'tr',
          { 'data-state': state },
          h('td', { class: 'col-file' }, t.file),
          h('td', { class: 'col-table' }, h('code', {}, t.table)),
          h('td', { class: 'col-num' }, t.fileRecords === null ? '–' : t.fileRecords.toLocaleString()),
          h('td', { class: 'col-num' }, t.tableRows === null ? '–' : t.tableRows.toLocaleString()),
          h('td', { class: 'col-state', title: text }, h('span', { class: `state-dot ${state}` }), text),
          h('td', { class: 'col-exported' }, t.exported ? fa(faCircleCheck) : ''),
          h(
            'td',
            { class: 'col-actions' },
            h(
              'div',
              { class: 'row-actions' },
              action(
                faFileImport,
                t.tableRows === null ? 'Import this file' : 'Re-import this file (replaces the table)',
                canWrite && !s.sourceProblem && t.fileRecords !== null && !t.fileProblem,
                () => void importOne(t)
              ),
              action(
                faFileExport,
                'Export this table to a DBC file',
                canWrite && t.tableRows !== null && !!s.exportPath,
                () => void exportTables([t.table], false)
              ),
              action(
                faCodeCompare,
                'Compare the table with the DBC file',
                canWrite && t.tableRows !== null && t.fileRecords !== null,
                () => void start(() => window.api.dbcDatabase.compare([t.table]))
              )
            )
          )
        )
      })
    )
  }

  async function importOne(t: DbcTableStatus): Promise<void> {
    if (
      t.tableRows !== null &&
      !(await confirmModal({
        title: `Re-import ${t.file}`,
        icon: faFileImport,
        message: `Drop the ${t.table} table and import ${t.file} again? Changes made to the table in the database are lost.`,
        confirmLabel: 'Re-import',
        danger: true
      }))
    )
      return
    await start(() => window.api.dbcDatabase.import({ tables: [t.table], replace: true }))
  }

  async function exportTables(tables: string[] | undefined, changedOnly: boolean): Promise<void> {
    const s = status
    if (!s) return
    if (sameFolder(s.exportPath, s.sourcePath)) {
      const ok = await confirmModal({
        title: 'Overwrite the original DBC files?',
        icon: faTriangleExclamation,
        message: `The export folder is the DBC folder itself (${s.exportPath}). Exporting overwrites the original files there. To keep them, set a separate DBC export folder in Settings → Other Settings.`,
        confirmLabel: 'Overwrite',
        danger: true
      })
      if (!ok) return
    }
    await start(() => window.api.dbcDatabase.export({ tables, onlyChanged: changedOnly }))
  }

  importBtn.addEventListener('click', () => void start(() => window.api.dbcDatabase.import({ replace: false })))
  reimportBtn.addEventListener('click', async () => {
    const ok = await confirmModal({
      title: 'Re-import Every DBC File',
      icon: faArrowsRotate,
      message: `Drop every DBC table in ${status?.database} and import them again from ${status?.sourcePath}? Changes made in the database are lost.`,
      confirmLabel: 'Re-import all',
      danger: true
    })
    if (ok) await start(() => window.api.dbcDatabase.import({ replace: true }))
  })
  exportBtn.addEventListener('click', () => void exportTables(undefined, onlyChanged))
  onlyChangedBox.addEventListener('change', () => {
    onlyChanged = onlyChangedBox.checked
    void saveDbcPageSettings({ onlyChanged }).catch(() => {})
  })
  compareBtn.addEventListener('click', () => void start(() => window.api.dbcDatabase.compare()))
  deleteBtn.addEventListener('click', async () => {
    const s = status
    if (!s) return
    const tables = s.tables.filter((t) => t.tableRows !== null).length
    const ok = await confirmModal({
      title: `Delete the ${s.database} database`,
      icon: faTrash,
      message: `Drop the ${s.database} database and its ${plural(tables, 'table')}? Changes made in it that weren't exported are lost. The DBC files themselves are not touched. It cannot be undone.`,
      confirmLabel: 'Delete Database',
      danger: true
    })
    if (ok) await start(() => window.api.dbcDatabase.delete())
  })
  refreshBtn.addEventListener('click', () => void refresh())
  filterInput.addEventListener(
    'input',
    debounce(() => {
      filter = filterInput.value
      renderTables()
    }, 120)
  )

  // ── Layout ───────────────────────────────────────────────────────
  view.actions.replaceChildren(refreshBtn)
  view.body.replaceChildren(
    h(
      'section',
      { class: 'panel' },
      h('header', { class: 'panel-header' }, fa(faDatabase), summaryTitle, summaryNote),
      summaryBody
    ),
    jobPanel.el,
    tablesPanel
  )
  render()
  void refresh()

  return { dispose: jobs.dispose }
}
