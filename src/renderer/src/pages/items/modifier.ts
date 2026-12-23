import { faCheck, faRotate, faShieldHalved, faSliders } from '@fortawesome/free-solid-svg-icons'
import { STAT_TYPE } from '@shared/item/enums'
import type { ItemListItem } from '@shared/item/tables'
import { validatePatch, type ItemPatch } from '@shared/item/modifier'
import type { ItemModifierDef } from '@shared/plugin-api'
import type { Row } from '@shared/schema'
import { plural } from '@shared/text'
import { h, errorMessage, debounce } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { pageHeader } from '../../components/page-header'
import { confirmModal } from '../../components/modal'
import { createRecordList, type RecordListConfig } from '../../components/record/record-list'
import type { PageInstance } from '../index'

const percent = (label: string) =>
  h('input', {
    type: 'number',
    class: 'num',
    min: '-100',
    step: 'any',
    value: '10',
    'aria-label': label + ' percent change'
  })
const statNames = new Map(STAT_TYPE.map((o) => [Number(o.value), o.label]))
const pageSize = 25
export function renderModifier(
  root: HTMLElement,
  bar: HTMLElement,
  def: ItemModifierDef,
  config: RecordListConfig<ItemListItem>
): PageInstance {
  let disposed = false,
    busy = false,
    revision = 0,
    page = 0
  let selected: ItemListItem[] = []
  let patches: ItemPatch[] = []
  const cache = new Map<number, Row>()
  const save = h('button', { class: 'btn primary' }, fa(faCheck), 'Apply changes')
  const reset = h('button', { class: 'btn ghost' }, 'Reset changes')
  const reload = h(
    'button',
    { class: 'btn small', title: 'Refresh selected values from the database' },
    fa(faRotate),
    'Refresh'
  )
  const status = h('span', { class: 'inline-status', role: 'status' })
  const common = percent('Shared')
  const fill = h('button', { class: 'btn small' }, 'Set checked')
  const controls = h('div', { class: 'modifier-controls' })
  const results = h('div', { class: 'modifier-results' })
  const summary = h('strong', {})
  const previous = h('button', { class: 'btn small' }, 'Previous')
  const next = h('button', { class: 'btn small' }, 'Next')
  const pageText = h('span', { class: 'muted' })
  const pager = h('div', { class: 'modifier-pager' }, previous, pageText, next)
  const count = h('span', { class: 'chip' })
  const fields = def.fields.map((field) => {
    const check = h('input', { type: 'checkbox', 'aria-label': field.label })
    const input = percent(field.label)
    const hint = h('span', { class: 'muted' })
    const el = h(
      'div',
      { class: 'modifier-field' },
      h('label', { class: 'check' }, check, field.label),
      hint,
      input,
      '%'
    )
    input.oninput = () => {
      check.checked = true
      changed()
    }
    check.onchange = changed
    return { ...field, check, input, el, hint }
  })
  const groups = [...new Set(fields.map((f) => f.group))].map((group) => {
    const rows = fields.filter((f) => f.group === group)
    const all = h('input', { type: 'checkbox' })
    all.onchange = () => {
      for (const f of rows) f.check.checked = all.checked
      changed()
    }
    controls.append(
      h(
        'section',
        { class: 'panel' },
        h(
          'header',
          { class: 'panel-header' },
          h('label', { class: 'check' }, all, h('strong', {}, group)),
          h('span', { class: 'spacer' }),
          h('span', { class: 'muted' }, 'Change')
        ),
        ...rows.map((f) => f.el)
      )
    )
    return { rows, all }
  })
  function changed() {
    status.textContent = status.title = ''
    status.dataset.kind = ''
    page = 0
    render()
  }
  function clear() {
    for (const f of fields) {
      f.check.checked = false
      f.input.value = common.value
    }
    changed()
  }
  reset.onclick = () => {
    common.value = '10'
    clear()
  }
  fill.onclick = () => {
    if (!common.reportValidity() || !common.value) return
    for (const f of fields) if (f.check.checked) f.input.value = common.value
    changed()
  }
  common.required = true
  common.oninput = () => {
    reset.disabled = false
  }
  previous.onclick = () => {
    page--
    draw()
  }
  next.onclick = () => {
    page++
    draw()
  }
  const form = h(
    'section',
    { class: 'modifier-form' },
    h(
      'div',
      { class: 'panel modifier-intro' },
      h('strong', {}, fa(faSliders), ' Percentage change'),
      h('p', { class: 'muted' }, 'Enter 10 to add 10% or -10 to subtract 10%. Each slot keeps its stat type.'),
      h('div', { class: 'modifier-common' }, h('label', {}, 'Shared change', common, '%'), fill)
    ),
    controls
  )
  const review = h(
    'aside',
    { class: 'panel modifier-review' },
    h('header', { class: 'panel-header' }, summary, h('span', { class: 'spacer' }), reload),
    results,
    pager
  )
  const fetchMissing = debounce(async () => {
    const mine = revision
    const missing = selected.filter((item) => !cache.has(item.entry)).map((item) => item.entry)
    if (!missing.length || disposed || config.index.isLoading()) return
    try {
      const rows = await window.api.items.modifierRows(missing)
      if (disposed || mine !== revision) return
      for (const row of rows) cache.set(Number(row.entry), row)
      if (missing.some((id) => !cache.has(id))) throw new Error('Some items are missing. Reload the list.')
      render()
    } catch (err) {
      if (!disposed && mine === revision) notice(errorMessage(err), true)
    }
  }, 100)
  function select(rows: ItemListItem[] | null) {
    revision++
    selected = rows ?? []
    if (config.index.isLoading()) cache.clear()
    const ids = new Set(selected.map((r) => r.entry))
    for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id)
    count.textContent = selected.length.toLocaleString() + ' selected'
    changed()
    fetchMissing()
  }
  reload.onclick = () => {
    cache.clear()
    select(selected)
  }
  function notice(text: string, error = false) {
    summary.textContent = 'Change preview'
    pager.hidden = true
    results.replaceChildren(h('p', { class: error ? 'modifier-error' : 'muted' }, text))
    save.disabled = true
  }
  function typeName(row: Row, col: string) {
    const type = Number(row[col])
    return statNames.get(type) ?? 'Stat ' + type
  }
  function render() {
    save.disabled = true
    patches = []
    const active = fields.filter((f) => f.check.checked)
    fill.disabled = !active.length
    reset.disabled = !active.length && common.value === '10' && fields.every((f) => f.input.value === '10')
    reload.disabled = !selected.length
    for (const { rows, all } of groups) {
      all.checked = rows.every((f) => f.check.checked)
      all.indeterminate = !all.checked && rows.some((f) => f.check.checked)
    }
    for (const f of fields) {
      f.el.classList.toggle('enabled', f.check.checked)
      const names = new Set<string>()
      if (f.typeColumn)
        for (const row of cache.values()) if (Number(row[f.column])) names.add(typeName(row, f.typeColumn))
      f.hint.textContent = !f.typeColumn
        ? 'Primary'
        : names.size > 1
          ? names.size + ' types'
          : names.size
            ? [...names][0]!
            : ''
      f.hint.title = [...names].join(', ')
    }
    if (!selected.length) return notice('Select items on the left. Your selection stays checked across searches.')
    if (cache.size !== selected.length) return notice('Loading selected items...')
    if (!active.length) return notice('Check a field or enter its percentage to preview the changes.')
    for (const f of active)
      if (!Number.isFinite(f.input.valueAsNumber) || f.input.valueAsNumber < -100)
        return notice('Enter a change of -100% or more for ' + f.label + '.', true)
    for (const item of selected) {
      const before = cache.get(item.entry)!
      const changes: Record<string, number> = {}
      try {
        for (const f of active) {
          const value = Number(before[f.column])
          if (!value) continue
          const after = def.scale(f.column, value, f.input.valueAsNumber)
          if (after !== value) changes[f.column] = after
        }
        if (!Object.keys(changes).length) continue
        const patch = { before, changes }
        validatePatch(patch)
        patches.push(patch)
      } catch (err) {
        return notice('#' + item.entry + ' ' + item.name + ' - ' + errorMessage(err), true)
      }
    }
    if (!patches.length)
      return notice('No values would change. Empty slots and values that round to the same number are skipped.')
    save.disabled = busy
    draw()
  }
  function draw() {
    summary.textContent =
      patches.length.toLocaleString() + ' of ' + selected.length.toLocaleString() + ' items will change'
    const pages = Math.ceil(patches.length / pageSize)
    page = Math.min(Math.max(page, 0), pages - 1)
    pager.hidden = pages <= 1
    previous.disabled = page === 0
    next.disabled = page === pages - 1
    pageText.textContent = page + 1 + ' / ' + pages
    results.replaceChildren(
      ...patches.slice(page * pageSize, (page + 1) * pageSize).map(({ before, changes }) => {
        const card = h(
          'section',
          {},
          h(
            'header',
            {},
            h('strong', { class: 'quality-' + before.Quality }, String(before.name)),
            h('span', { class: 'muted' }, '#' + before.entry)
          )
        )
        for (const f of fields) {
          if (!(f.column in changes)) continue
          const label = f.typeColumn
            ? 'Slot ' + f.typeColumn.slice('stat_type'.length) + ' \u00b7 ' + typeName(before, f.typeColumn)
            : f.label
          card.append(
            h(
              'div',
              { class: 'modifier-delta' },
              h('span', {}, label),
              h('span', { class: 'muted' }, String(before[f.column])),
              '\u2192',
              h('b', {}, String(changes[f.column]))
            )
          )
        }
        return card
      })
    )
    results.scrollTop = 0
  }
  const list = createRecordList({ ...config, multiSelect: true }, () => {}, select)
  const body = h('div', { class: 'page-body split modifier-body' }, list.el, form, review)
  root.replaceChildren(
    pageHeader(faShieldHalved, 'Items', count, status, h('span', { class: 'spacer' }), reset, save),
    bar,
    body
  )
  save.onclick = async () => {
    if (busy || save.disabled || !patches.length) return
    const batch = patches
    const mine = revision
    busy = true
    save.disabled = reset.disabled = body.inert = true
    try {
      const details = fields
        .filter((f) => f.check.checked)
        .map((f) => h('li', {}, f.label + '  ' + (f.input.valueAsNumber > 0 ? '+' : '') + f.input.valueAsNumber + '%'))
      if (
        !(await confirmModal({
          title: 'Update ' + plural(batch.length, 'item') + '?',
          message: h(
            'div',
            { class: 'form-stack' },
            h(
              'p',
              {},
              'This updates existing items, including selected items hidden by filters. Only values shown in the preview will change.'
            ),
            h('ul', { class: 'plain-list' }, ...details),
            h('p', {}, 'These changes cannot be undone.')
          ),
          confirmLabel: 'Update items',
          danger: true
        })) ||
        disposed
      )
        return
      if (revision !== mine) throw new Error('Selection changed. Review the preview again.')
      status.textContent = 'Updating items...'
      const updated = await window.api.items.applyModifiers(batch)
      cache.clear()
      list.endSelection()
      clear()
      status.dataset.kind = 'ok'
      status.textContent = 'Updated ' + plural(updated, 'item') + '. Restart worldserver to apply.'
    } catch (err) {
      status.dataset.kind = 'error'
      status.title = status.textContent = errorMessage(err)
    } finally {
      busy = body.inert = false
      render()
    }
  }
  const dirty = () => selected.length > 0 && fields.some((f) => f.check.checked)
  return {
    isDirty: () => busy || dirty(),
    canLeave: async () =>
      !busy &&
      (!dirty() ||
        (await confirmModal({
          title: 'Discard bulk edits?',
          message: 'Leave without applying these changes?',
          confirmLabel: 'Discard',
          danger: true
        }))),
    dispose() {
      disposed = true
      list.dispose()
    }
  }
}
