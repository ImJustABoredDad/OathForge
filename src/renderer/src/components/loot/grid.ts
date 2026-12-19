import { faLink, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import { lootTemplate } from '@shared/loot/tables'
import { asNumber, defaultRow, fieldOf, type Row } from '@shared/schema'
import { openMultiPicker, openPicker } from '../picker'
import type { EditorContext } from '../record/record-editor'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { groupsOf, round } from './issues'
import { plural } from '@shared/text'

const COLUMNS = [
  'Item',
  'Reference',
  'Chance',
  'QuestRequired',
  'LootMode',
  'GroupId',
  'MinCount',
  'MaxCount',
  'Comment'
]

/**
 * The Rows tab: one grid line per loot row, with the real drop chance and a summary per group.
 * Works for any record holding loot rows (loot entries, loot boxes); field keys are `r:<index>:<column>`.
 */
export function lootGrid<R extends { rows: Row[] }>(ctx: EditorContext<R>, title = 'Loot rows'): Node[] {
  const rows = ctx.draft().rows

  const addRow = (values: Row): void => {
    ctx.draft().rows.push({ ...defaultRow(lootTemplate), Entry: ctx.entry(), ...values })
    ctx.rebuild()
  }
  // Both buttons pick what to add first; cancelling the search adds nothing.
  const addItem = h('button', { class: 'btn' }, fa(faPlus), 'Add Item')
  addItem.addEventListener('click', async () => {
    const have = new Set(ctx.draft().rows.map((r) => Number(r.Item)))
    const items = await openMultiPicker('lootItem', { have: (id) => have.has(Number(id)), noun: 'items' })
    for (const item of items ?? [])
      ctx.draft().rows.push({ ...defaultRow(lootTemplate), Entry: ctx.entry(), Item: Number(item.id) })
    if (items?.length) ctx.rebuild()
  })
  const addReference = h(
    'button',
    { class: 'btn ghost', title: 'Include a reference_loot_template entry' },
    fa(faLink),
    'Add Reference'
  )
  addReference.addEventListener('click', async () => {
    const reference = await openPicker('referenceLoot')
    // By convention Item repeats the reference id; it must be unique but isn't used.
    if (reference) addRow({ Reference: Number(reference.id), Item: Number(reference.id) })
  })

  const header = h(
    'tr',
    {},
    h('th', { class: 'cell-index' }, '#'),
    ...COLUMNS.map((column) => {
      const field = fieldOf(lootTemplate, column)
      return h(
        'th',
        { class: `cell-${column}`, title: field.hint },
        field.label,
        h('span', { class: 'field-column' }, column)
      )
    }),
    h('th', { class: 'cell-drop', title: 'The real chance this row drops, worked out from its group' }, 'Drops'),
    h('th', {})
  )

  const dropCells: HTMLElement[] = []
  const body = rows.map((_row, index) => {
    const row = (): Row => ctx.draft().rows[index]!
    const cells = COLUMNS.map((column) =>
      h('td', { class: `cell-${column}` }, ctx.field(lootTemplate, `r:${index}`, column, row, { compact: true }).el)
    )
    const drop = h('td', { class: 'cell-drop' })
    dropCells.push(drop)
    const remove = h('button', { class: 'icon-btn small', title: 'Remove this row' }, fa(faTrash))
    remove.addEventListener('click', () => {
      ctx.draft().rows.splice(index, 1)
      ctx.rebuild()
    })
    return h('tr', {}, h('td', { class: 'cell-index' }, String(index + 1)), ...cells, drop, h('td', {}, remove))
  })

  const summary = h('div', { class: 'group-summary' })

  /** Fills the Drops column and the group summary from the current values. */
  function compute(): void {
    const current = ctx.draft().rows
    const groups = new Map(groupsOf(current).map((g) => [g.id, g]))
    current.forEach((row, i) => {
      const cell = dropCells[i]
      if (!cell) return
      const chance = Math.min(100, Math.abs(asNumber(row.Chance)))
      const group = groups.get(asNumber(row.GroupId))
      let text: string
      if (asNumber(row.Reference) !== 0) text = `${round(chance)}% ×${asNumber(row.MaxCount)}`
      else if (group && asNumber(row.Chance) === 0)
        text = `${round(group.explicit >= 100 ? 0 : (100 - group.explicit) / group.equal)}%`
      else text = `${round(chance)}%`
      if (asNumber(row.QuestRequired)) text += ' (quest)'
      cell.textContent = text
    })
    summary.replaceChildren(
      ...[...groups.values()].map((g) => {
        const rest = Math.max(0, 100 - g.explicit)
        const shared = g.equal ? ` ${g.equal} chance-0 item${g.equal === 1 ? '' : 's'} share ${round(rest)}%.` : ''
        const outcome =
          g.explicit >= 100 || g.equal > 0 ? 'Always drops one item.' : `Drops nothing ${round(rest)}% of the time.`
        return h(
          'div',
          { class: `group-line${g.explicit > 100 ? ' warn' : ''}` },
          h('b', {}, `Group ${g.id}`),
          ` ${plural(g.items, 'item')}, explicit chances ${round(g.explicit)}%.${shared} ${outcome}`
        )
      })
    )
  }
  ctx.onUpdate(compute)
  compute()

  const grid = rows.length
    ? h(
        'div',
        { class: 'grid-scroll' },
        h('table', { class: 'data-grid' }, h('thead', {}, header), h('tbody', {}, ...body))
      )
    : h('div', { class: 'empty-state' }, h('p', {}, 'No rows yet. Add items or references, then Save.'))

  return [
    h(
      'section',
      { class: 'panel' },
      h(
        'header',
        { class: 'panel-header' },
        h('h2', {}, title),
        h('span', { class: 'muted' }, 'Hover a column header for what it means'),
        h('span', { class: 'spacer' }),
        addReference,
        addItem
      ),
      grid
    ),
    summary
  ]
}
