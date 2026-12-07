import { faArrowsRotate, faFileExport, faShieldHalved, faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons'
import { ITEM_DBC_COLUMNS, type ItemSyncDiff, type ItemSyncStatus } from '@shared/dbc-database'
import { confirmModal } from '../../components/modal'
import { debounce, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'
import {
  callout,
  clearStatus,
  createJobPanel,
  plural,
  saveDbcPageSettings,
  showBusy,
  showError,
  trackJobs,
  type DbcView
} from './shared'

/** Rows drawn at once in the list; filter to find the rest. */
const SHOWN_ROWS = 500

/**
 * DBC page, Items tab: puts every item_template item into Item.dbc (the item table of the DBC
 * database) and exports just Item.dbc. Items missing from the client's Item.dbc show a red "?".
 */
export async function renderItemSync(view: DbcView): Promise<PageInstance> {
  let status: ItemSyncStatus | null = null
  let updateDifferent = (await window.api.settings.get()).dbcPage.updateDifferentItems
  let filter = ''

  const refreshBtn = h('button', { class: 'btn', title: 'Compare again' }, fa(faArrowsRotate), 'Refresh')

  // ── Summary ──────────────────────────────────────────────────────
  const summaryBody = h('div', { class: 'panel-body dbc-summary' })
  const syncBtn = h('button', { class: 'btn primary' }, fa(faWandMagicSparkles), 'Add to Item.dbc')
  const updateBox = h('input', { type: 'checkbox' })
  updateBox.checked = updateDifferent
  const updateText = h('span', {}, 'Also update items with different values')
  const updateLabel = h(
    'label',
    { class: 'check', title: 'Overwrite their Item.dbc values with the ones from item_template' },
    updateBox,
    updateText
  )
  const exportBtn = h(
    'button',
    { class: 'btn', title: 'Write only Item.dbc to the export folder' },
    fa(faFileExport),
    'Export Item.dbc'
  )
  const jobPanel = createJobPanel()

  // ── List ─────────────────────────────────────────────────────────
  const filterInput = h('input', { type: 'search', placeholder: 'Filter by name or entry…', spellcheck: 'false' })
  const listNote = h('span', { class: 'muted' })
  const tbody = h('tbody', {})
  const listPanel = h(
    'section',
    { class: 'panel dbc-tables' },
    h(
      'header',
      { class: 'panel-header' },
      fa(faShieldHalved),
      h('h2', {}, 'Items to Add or Update'),
      listNote,
      h('span', { class: 'spacer' }),
      h('div', { class: 'dbc-filter' }, filterInput)
    ),
    h(
      'div',
      { class: 'dbc-table-wrap' },
      h(
        'table',
        { class: 'data-grid dbc-grid item-sync-grid' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { class: 'col-entry' }, 'Entry'),
            h('th', {}, 'Name'),
            h('th', { class: 'col-change' }, 'Item.dbc'),
            ...ITEM_DBC_COLUMNS.map((c) =>
              h('th', { class: 'col-value', title: `item_template.${c.template}` }, c.label)
            )
          )
        ),
        tbody
      )
    )
  )

  // ── Behavior ─────────────────────────────────────────────────────
  const jobs = trackJobs({
    status: view.status,
    started: render,
    progress: (next) => {
      jobPanel.update(next)
      if (next.done === 0) renderSummary()
    },
    finished: () => void refresh()
  })
  const busy = jobs.busy
  const start = jobs.start

  async function refresh(): Promise<void> {
    refreshBtn.disabled = true
    showBusy(view.status, 'Comparing item_template with Item.dbc…')
    try {
      status = await window.api.dbcDatabase.itemStatus()
      jobs.adopt(status.job)
      clearStatus(view.status)
    } catch (err) {
      showError(view.status, err)
    } finally {
      refreshBtn.disabled = false
    }
    render()
  }

  function render(): void {
    renderSummary()
    jobPanel.update(jobs.current())
    renderList()
  }

  function renderSummary(): void {
    const s = status
    const lines: Node[] = []
    if (!s) lines.push(h('p', { class: 'muted' }, 'Comparing…'))
    else if (s.problem) lines.push(callout('warning', s.problem))
    else {
      lines.push(
        h(
          'p',
          { class: 'muted' },
          `${plural(s.templateItems, 'item')} in item_template, ${plural(s.dbcItems, 'item')} in Item.dbc (${s.database}.item).` +
            (s.extra ? ` ${plural(s.extra, 'item')} only in Item.dbc are left as they are.` : '')
        )
      )
      if (!s.missing && !s.different)
        lines.push(callout('ok', 'Item.dbc has every item_template item, with the same values.'))
      else
        lines.push(
          callout(
            s.missing ? 'warning' : 'ok',
            [
              s.missing
                ? `${plural(s.missing, 'item')} missing from Item.dbc: the client shows ${s.missing === 1 ? 'it' : 'them'} with a red "?" icon.`
                : '',
              s.different
                ? `${plural(s.different, 'item')} in Item.dbc with values that differ from item_template.`
                : ''
            ]
              .filter(Boolean)
              .join(' ')
          )
        )
    }

    const toWrite = s && !s.problem ? s.missing + (updateDifferent ? s.different : 0) : 0
    syncBtn.disabled = busy() || toWrite === 0
    syncBtn.lastChild!.textContent = toWrite ? `Add to Item.dbc (${toWrite.toLocaleString()})` : 'Add to Item.dbc'
    syncBtn.title = 'Write the items from item_template into the item table. Nothing is exported yet.'
    updateText.textContent = s?.different
      ? `Also update the ${plural(s.different, 'item')} with different values`
      : 'Also update items with different values'
    exportBtn.disabled = busy() || !s || !!s.problem || !s.exportPath

    summaryBody.replaceChildren(
      ...lines,
      h('div', { class: 'dbc-actions' }, syncBtn, updateLabel, h('span', { class: 'form-divider' }), exportBtn),
      s?.exportPath
        ? h(
            'span',
            { class: 'muted' },
            `Exports to ${s.exportPath}\\Item.dbc${s.exported ? ' (there is one already; it gets replaced)' : ''}. ` +
              'For the client, put it in a patch MPQ as DBFilesClient\\Item.dbc.'
          )
        : h('span', { class: 'muted' }, 'No export folder set (Settings → Other Settings).')
    )
  }

  function cell(diff: ItemSyncDiff, i: number): HTMLElement {
    const value = diff.template[i]!
    const old = diff.dbc?.[i]
    if (diff.dbc && old !== value)
      return h(
        'td',
        { class: 'col-value changed', title: `Item.dbc has ${old}` },
        String(value),
        h('span', { class: 'was' }, String(old))
      )
    return h('td', { class: 'col-value' }, String(value))
  }

  function renderList(): void {
    const s = status
    const diffs = s && !s.problem ? s.diffs : []
    const q = filter.trim().toLowerCase()
    const matching = q ? diffs.filter((d) => String(d.id) === q || d.name.toLowerCase().includes(q)) : diffs
    const shown = matching.slice(0, SHOWN_ROWS)
    const total = s ? s.missing + s.different : 0
    listNote.textContent = !s
      ? ''
      : q
        ? `${matching.length.toLocaleString()} match`
        : shown.length < total
          ? `${shown.length.toLocaleString()} of ${total.toLocaleString()} shown; filter to find others`
          : plural(total, 'item')
    listPanel.hidden = !s || !!s.problem || total === 0
    tbody.replaceChildren(
      ...shown.map((d) =>
        h(
          'tr',
          {},
          h('td', { class: 'col-entry' }, String(d.id)),
          h('td', { class: `quality-${d.quality}`, title: d.name }, d.name),
          h(
            'td',
            { class: 'col-change' },
            h('span', { class: `state-dot ${d.dbc ? 'edited' : 'missing'}` }),
            d.dbc ? 'Different' : 'Missing'
          ),
          ...ITEM_DBC_COLUMNS.map((_, i) => cell(d, i))
        )
      )
    )
  }

  syncBtn.addEventListener('click', () => void start(() => window.api.dbcDatabase.syncItems({ updateDifferent })))
  updateBox.addEventListener('change', () => {
    updateDifferent = updateBox.checked
    void saveDbcPageSettings({ updateDifferentItems: updateDifferent }).catch(() => {})
    renderSummary()
  })
  exportBtn.addEventListener('click', async () => {
    const s = status
    if (!s) return
    if (s.missing || (updateDifferent && s.different)) {
      const ok = await confirmModal({
        title: 'Export Item.dbc',
        icon: faFileExport,
        message: `${plural(s.missing + (updateDifferent ? s.different : 0), 'item')} haven't been added to Item.dbc yet, so the exported file won't have them. Export anyway?`,
        confirmLabel: 'Export Anyway'
      })
      if (!ok) return
    }
    await start(() => window.api.dbcDatabase.export({ tables: ['item'], onlyChanged: false }))
  })
  refreshBtn.addEventListener('click', () => void refresh())
  filterInput.addEventListener(
    'input',
    debounce(() => {
      filter = filterInput.value
      renderList()
    }, 120)
  )

  view.actions.replaceChildren(refreshBtn)
  view.body.replaceChildren(
    h(
      'section',
      { class: 'panel' },
      h('header', { class: 'panel-header' }, fa(faShieldHalved), h('h2', {}, 'Item.dbc from item_template')),
      summaryBody
    ),
    jobPanel.el,
    listPanel
  )
  render()
  void refresh()

  return { dispose: jobs.dispose }
}
