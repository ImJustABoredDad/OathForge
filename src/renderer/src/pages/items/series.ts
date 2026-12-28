import { faCopy, faPlus, faShieldHalved, faArrowTrendUp } from '@fortawesome/free-solid-svg-icons'
import type { ItemSeriesDef } from '@shared/plugin-api'
import { defaultRow, type Row } from '@shared/schema'
import { itemTemplate, NEW_ITEM_OVERRIDES, itemListItem, type ItemRecord } from '@shared/item/tables'
import { QUALITY, qualityName, STAT_TYPE } from '@shared/item/enums'
import { RecordEditor } from '../../components/record/record-editor'
import { pageHeader } from '../../components/page-header'
import { openPicker } from '../../components/picker'
import { confirmModal } from '../../components/modal'
import { fa } from '../../lib/icons'
import { h, errorMessage } from '../../lib/dom'
import { noteShown } from '../../lib/log'
import { invalidateLookups } from '../../lib/lookup-cache'
import { indexOf } from '../../data/indexes'
import type { PageInstance } from '../index'
import { gearIcon } from './gear-preview'
import { ITEM_TABS } from './layout'
import { findItemIssues } from './issues'

function blank(): ItemRecord {
  const template = { ...defaultRow(itemTemplate), ...NEW_ITEM_OVERRIDES }
  // Not every game version has it (AzerothCore counts the used stats itself).
  if ('StatsCount' in template) template.StatsCount = 10
  return { template }
}

export function renderSeries(root: HTMLElement, bar: HTMLElement, def: ItemSeriesDef): PageInstance {
  const first = h('input', {
    type: 'number',
    min: '1',
    step: '1',
    class: 'num',
    placeholder: 'Entry',
    'aria-label': 'First entry'
  })
  const increase =
    def.defaultIncrease === undefined
      ? null
      : h('input', {
          type: 'number',
          min: '0',
          step: 'any',
          class: 'num',
          value: String(def.defaultIncrease),
          'aria-label': 'Increase per tier (%)'
        })
  const usePrefix = h('input', { type: 'checkbox', checked: !!def.defaultPrefix })
  const prefix = h('input', {
    type: 'text',
    value: def.defaultPrefix,
    disabled: !usePrefix.checked,
    'aria-label': 'Tier prefix',
    placeholder: 'No prefix',
    spellcheck: 'false'
  })
  const range = h('span', { class: 'muted' })
  const copy = h('button', { class: 'btn' }, fa(faCopy), 'Use existing item')
  const reset = h('button', { class: 'btn ghost' }, 'Reset')
  const create = h('button', { class: 'btn primary' }, fa(faPlus), 'Create ' + def.count + ' items')
  const message = h('div', { class: 'series-message', role: 'status' })
  const grid = h('table', {})
  const source = h('span', { class: 'chip' }, 'New item')
  const panel = h(
    'aside',
    { class: 'panel series-panel' },
    h(
      'div',
      { class: 'series-heading' },
      fa(faArrowTrendUp),
      h('strong', {}, 'Upgrade preview'),
      h('span', { class: 'spacer' }),
      source
    ),
    h('p', { class: 'muted' }, def.description),
    h(
      'div',
      { class: 'series-range' },
      h('label', {}, 'First entry', first, range),
      increase ? h('label', {}, 'Per tier', increase, '%') : null
    ),
    def.defaultPrefix !== undefined
      ? h(
          'div',
          { class: 'series-prefix' },
          h('label', { class: 'check' }, usePrefix, 'Prefix'),
          prefix,
          h('span', { class: 'muted' }, 'Use # for the tier number.')
        )
      : null,
    h('div', { class: 'series-grid' }, grid),
    message,
    h('p', { class: 'muted' }, 'Base follows the original quality. Hover an icon for the full item tooltip.')
  )
  // Keep overrides by tier so renaming or renumbering the series preserves them.
  const qualities = new Map<number, number>()
  let rows: Row[] = []
  let busy = false,
    disposed = false,
    dirty = false,
    completed = false,
    ready = false
  const icons = Array.from({ length: def.count }, (_, i) => gearIcon('Item ' + (i + 1), () => rows[i]!))
  const editor: RecordEditor<ItemRecord> = new RecordEditor<ItemRecord>(
    {
      table: itemTemplate,
      main: (r) => r.template,
      tabs: ITEM_TABS,
      issues: findItemIssues,
      titleClass: (r) => 'quality-' + r.template.Quality,
      chips: () => ['Base item']
    },
    () => {
      if (!ready) return
      dirty = true
      completed = false
      refresh()
    }
  )
  const form = h('div', { class: 'page-body split series-body' }, h('div', { class: 'editor-pane' }, editor.el), panel)
  root.replaceChildren(
    pageHeader(faShieldHalved, 'Items', copy, reset, h('span', { class: 'spacer' }), create),
    bar,
    form
  )

  function status(text: string, kind = '') {
    if (kind === 'error') noteShown(text)
    message.textContent = text
    message.dataset.kind = kind
  }
  function qualitySelect(i: number, original: number, row: Row) {
    const select = h(
      'select',
      {
        class: 'series-quality quality-' + row.Quality,
        'aria-label': 'Quality for tier ' + (i + 1) + ', entry ' + row.entry,
        title: 'Use Base to follow the original quality'
      },
      h('option', { value: '', class: 'quality-' + original }, 'Base (' + (qualityName(original) || original) + ')'),
      ...QUALITY.map(({ value }) =>
        h('option', { value: String(value), class: 'quality-' + value }, qualityName(value))
      )
    )
    select.value = String(qualities.get(i) ?? '')
    select.onchange = () => {
      if (select.value === '') qualities.delete(i)
      else qualities.set(i, Number(select.value))
      optionsChanged()
      grid.querySelectorAll<HTMLSelectElement>('.series-quality')[i]?.focus({ preventScroll: true })
    }
    return select
  }
  function preview(base: Row, originals: number[]) {
    const fields = itemTemplate.fields.filter(
      (f) => !['name', 'entry', 'Quality'].includes(f.column) && rows.some((r) => r[f.column] !== rows[0]![f.column])
    )
    const labels = fields.map((f) => {
      if (f.column === 'ItemLevel') return 'iLvl'
      const slot = /^stat_value(\d+)$/.exec(f.column)
      return slot ? (STAT_TYPE.find((o) => o.value === Number(base['stat_type' + slot[1]]))?.label ?? f.label) : f.label
    })
    grid.replaceChildren(
      h('thead', {}, h('tr', {}, ...['Item', 'Quality', ...labels].map((label) => h('th', {}, label)))),
      h(
        'tbody',
        {},
        ...rows.map((row, i) => {
          const icon = icons[i]!
          icon.update(Number(row.displayid))
          const name = String(row.name)
          return h(
            'tr',
            {},
            h(
              'td',
              {},
              h(
                'div',
                { class: 'series-name' },
                icon.el,
                h(
                  'div',
                  { class: 'series-identity' },
                  h('span', { class: 'quality-' + row.Quality, title: name }, name),
                  h('small', { class: 'muted' }, '#' + row.entry)
                )
              )
            ),
            h('td', {}, qualitySelect(i, originals[i]!, row)),
            ...fields.map((f) => h('td', {}, String(row[f.column])))
          )
        })
      )
    )
  }
  function refresh() {
    create.disabled = true
    const base = editor.record().template
    const start = first.valueAsNumber
    const end = start + def.count - 1
    const valid = Number.isSafeInteger(start) && start > 0 && end <= 4294967295
    range.textContent = valid ? 'through ' + end : ''
    if (!valid) {
      grid.replaceChildren()
      status('Choose a positive first entry with room for all items.', 'error')
      return
    }
    try {
      base.entry = start
      if (increase && (!Number.isFinite(increase.valueAsNumber) || increase.valueAsNumber < 0))
        throw new Error('Enter an increase of 0% or more.')
      const pattern = def.defaultPrefix === undefined ? undefined : usePrefix.checked ? prefix.value : ''
      rows = def.generate({ ...base }, increase?.valueAsNumber, pattern)
      if (rows.length !== def.count || rows.some((r, i) => r.entry !== start + i))
        throw new Error('Unexpected entry range from the item plugin.')
      const originals = rows.map((row) => Number(row.Quality))
      rows = rows.map((row, i) => ({ ...row, Quality: qualities.get(i) ?? originals[i]! }))
      preview(base, originals)
      if (!rows.every((r) => Number(r.StatsCount ?? 0) <= 10)) {
        status('Stats used cannot exceed 10.', 'error')
        return
      }
      const issue = editor.issues().find((i) => i.level === 'error')
      if (issue) {
        status(issue.message, 'error')
        return
      }
      for (const row of rows) {
        const problem = findItemIssues({ template: row }).find((i) => i.level === 'error')
        if (problem) {
          status('Entry ' + row.entry + ' - ' + problem.message, 'error')
          return
        }
      }
      if (!completed) {
        const changed = Object.keys(base).some(
          (k) => !['entry', 'name', 'Quality', 'ItemLevel'].includes(k) && rows.some((row) => row[k] !== rows[0]![k])
        )
        status(
          increase?.valueAsNumber === 0
            ? 'At 0%, all tiers have the same stats.'
            : changed
              ? ''
              : 'Add stats or damage to the base item to see percentage increases.',
          'warn'
        )
      }
      create.disabled = busy || completed
    } catch (err) {
      grid.replaceChildren()
      status(errorMessage(err), 'error')
    }
  }
  function load(record: ItemRecord, from?: number) {
    ready = false
    qualities.clear()
    completed = false
    dirty = from !== undefined
    source.textContent = from === undefined ? 'New item' : 'From #' + from
    record.template.entry = first.valueAsNumber || 0
    editor.load(record)
    ready = true
    refresh()
  }
  function setBusy(value: boolean) {
    busy = value
    form.inert = copy.disabled = reset.disabled = value
    if (value) create.disabled = true
  }
  async function discard() {
    return (
      !busy &&
      (!dirty ||
        (await confirmModal({
          title: 'Discard item series?',
          message: 'Your unsaved base item and upgrades will be lost.',
          confirmLabel: 'Discard',
          danger: true
        })))
    )
  }
  function optionsChanged() {
    dirty = true
    completed = false
    refresh()
  }
  if (increase) increase.oninput = optionsChanged
  prefix.oninput = optionsChanged
  usePrefix.onchange = () => {
    prefix.disabled = !usePrefix.checked
    optionsChanged()
  }
  first.oninput = () => {
    editor.draftRecord().template.entry = first.valueAsNumber || 0
    editor.changed()
  }
  async function suggest() {
    try {
      const entry = await window.api.items.nextEntry()
      if (disposed || first.value) return
      first.value = String(entry)
      const wasDirty = dirty
      editor.draftRecord().template.entry = entry
      editor.changed()
      dirty = wasDirty
    } catch (err) {
      if (!first.value) status(errorMessage(err), 'error')
    }
  }
  reset.onclick = async () => {
    if (!(await discard()) || disposed) return
    first.value = ''
    load(blank())
    void suggest()
  }
  copy.onclick = async () => {
    if (busy) return
    const picked = await openPicker('item')
    if (!picked || !(await discard()) || disposed) return
    const previousDisabled = create.disabled
    setBusy(true)
    try {
      const id = Number(picked.id)
      const item = await window.api.items.load(id)
      if (!item) throw new Error('Item ' + id + ' no longer exists.')
      setBusy(false)
      if (disposed) return
      const next = completed
      if (next) first.value = ''
      load(item, id)
      if (next) void suggest()
    } catch (err) {
      setBusy(false)
      create.disabled = previousDisabled
      status(errorMessage(err), 'error')
    }
  }
  async function save() {
    if (busy || completed || create.disabled) return
    const records = rows.map((template) => ({ template }))
    const start = Number(records[0]!.template.entry)
    const end = start + records.length - 1
    setBusy(true)
    try {
      if (
        !(await confirmModal({
          title: 'Create ' + def.count + ' items?',
          message:
            'Create ' +
            (records.every((r) => r.template.name === records[0]!.template.name)
              ? def.count + ' items named "' + records[0]!.template.name + '"'
              : records[0]!.template.name + ' through ' + records.at(-1)!.template.name) +
            ' at entries ' +
            start +
            ' to ' +
            end +
            (increase ? ' with a ' + increase.valueAsNumber + '% increase per tier' : '') +
            '? If any entry is taken, nothing will be created.',
          confirmLabel: 'Create ' + def.count + ' items'
        })) ||
        disposed
      )
        return
      status('Creating items...')
      const saved = await window.api.items.createSeries(records)
      completed = true
      dirty = false
      status('Created entries ' + start + ' through ' + end + '. Restart worldserver to apply.', 'ok')
      const index = indexOf('items')
      for (const item of saved) index.upsert(itemListItem(item))
      invalidateLookups('item')
    } catch (err) {
      status((completed ? 'Items created. Reload the list. ' : '') + errorMessage(err), 'error')
    } finally {
      setBusy(false)
      create.disabled = completed
    }
  }
  create.onclick = () => void save()
  function onKey(e: KeyboardEvent) {
    if (e.ctrlKey && e.key.toLowerCase() === 's' && !document.querySelector('.modal-overlay')) {
      e.preventDefault()
      void save()
    }
  }
  window.addEventListener('keydown', onKey)
  load(blank())
  void suggest()
  return {
    isDirty: () => dirty || busy,
    canLeave: discard,
    dispose() {
      disposed = true
      window.removeEventListener('keydown', onKey)
      for (const icon of icons) icon.dispose()
    }
  }
}
