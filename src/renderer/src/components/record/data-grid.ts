import { faArrowDown, faArrowUp, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import { defaultRow, fieldOf, type Row, type TableDef } from '@shared/schema'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { EditorContext } from './record-editor'

export interface DataGridOptions<R> {
  title?: string
  table: TableDef
  /** The rows, from a record (the draft). */
  rows(record: R): Row[]
  columns: string[]
  /** Width in px per column; the others share what is left. */
  widths?: Record<string, number>
  /** A new row for Add (merged over the table's defaults); null or undefined adds nothing. No Add button without it. */
  newRow?(): Row | null | undefined | Promise<Row | null | undefined>
  /** Several new rows for the Add button, e.g. from the app's pick-many dialog (core.lookups.pickMany); used instead of newRow. */
  newRows?(): Row[] | null | undefined | Promise<Row[] | null | undefined>
  addLabel?: string
  /** Up and down buttons on each line. */
  reorder?: boolean
  empty?: string
  actions?: Node[]
  /** The field for one cell; `row` picks the cell's row out of a record. */
  field(index: number, column: string, row: (record: R) => Row | undefined): HTMLElement
}

/**
 * A grid with one line per row of a list inside the record (vendor items, loot rows…): a field
 * per column, Add, Remove and optionally Up/Down. Changes go straight into the draft's list.
 */
export function dataGrid<R>(ctx: EditorContext<R>, o: DataGridOptions<R>): HTMLElement {
  const rows = o.rows(ctx.draft())
  const add = o.newRow || o.newRows ? h('button', { class: 'btn' }, fa(faPlus), o.addLabel ?? 'Add') : null
  add?.addEventListener('click', async () => {
    const added = o.newRows ? await o.newRows() : [await o.newRow!()]
    const values = (added ?? []).filter((r): r is Row => !!r)
    if (!values.length) return
    o.rows(ctx.draft()).push(...values.map((v) => ({ ...defaultRow(o.table), ...v })))
    ctx.rebuild()
  })

  const header = h(
    'tr',
    {},
    h('th', { class: 'cell-index' }, '#'),
    ...o.columns.map((column) => {
      const field = fieldOf(o.table, column)
      const th = h('th', { title: field.hint }, field.label, h('span', { class: 'field-column' }, column))
      // Through the style object: the page's Content Security Policy blocks style attributes.
      if (o.widths?.[column] !== undefined) th.style.width = `${o.widths[column]}px`
      return th
    }),
    h('th', { class: o.reorder ? 'cell-actions wide' : 'cell-actions' })
  )

  const move = (from: number, to: number): void => {
    const list = o.rows(ctx.draft())
    if (to < 0 || to >= list.length) return
    list.splice(to, 0, ...list.splice(from, 1))
    ctx.rebuild()
  }
  const body = rows.map((_row, index) => {
    const cells = o.columns.map((column) =>
      h(
        'td',
        {},
        o.field(index, column, (record) => o.rows(record)[index])
      )
    )
    const buttons: HTMLElement[] = []
    if (o.reorder) {
      const up = h('button', { class: 'icon-btn small', title: 'Move up' }, fa(faArrowUp))
      const down = h('button', { class: 'icon-btn small', title: 'Move down' }, fa(faArrowDown))
      up.disabled = index === 0
      down.disabled = index === rows.length - 1
      up.addEventListener('click', () => move(index, index - 1))
      down.addEventListener('click', () => move(index, index + 1))
      buttons.push(up, down)
    }
    const remove = h('button', { class: 'icon-btn small', title: 'Remove this row' }, fa(faTrash))
    remove.addEventListener('click', () => {
      o.rows(ctx.draft()).splice(index, 1)
      ctx.rebuild()
    })
    buttons.push(remove)
    return h(
      'tr',
      {},
      h('td', { class: 'cell-index' }, String(index + 1)),
      ...cells,
      h('td', { class: 'cell-actions' }, h('div', { class: 'row-buttons' }, ...buttons))
    )
  })

  return h(
    'section',
    { class: 'panel' },
    h(
      'header',
      { class: 'panel-header' },
      h('h2', {}, o.title ?? 'Rows'),
      h('span', { class: 'muted' }, `${rows.length} row${rows.length === 1 ? '' : 's'}`),
      h('span', { class: 'spacer' }),
      ...(o.actions ?? []),
      add
    ),
    rows.length
      ? h(
          'div',
          { class: 'grid-scroll' },
          h('table', { class: 'data-grid plain' }, h('thead', {}, header), h('tbody', {}, ...body))
        )
      : h('div', { class: 'empty-state' }, h('p', {}, o.empty ?? 'No rows yet.'))
  )
}
