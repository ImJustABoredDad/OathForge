import { faArrowUpRightFromSquare, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import { defaultRow, type Row, type TableDef } from '@shared/schema'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { navigate } from '../../lib/navigation'
import type { LookupKind } from '@shared/lookups'
import { openMultiPicker } from '../picker'
import type { EditorContext } from './record-editor'

/**
 * A panel listing rows of a two-column link table (quest starters and enders): one reference
 * field per row, with an Open button (to the record it points to) and a Remove button.
 * Fields have the keys `<prefix>:<index>:<column>`.
 */
export function rowList<R>(
  ctx: EditorContext<R>,
  o: {
    title: string
    rows: () => Row[]
    table: TableDef
    /** The column edited in each row. */
    column: string
    prefix: string
    /** "Add quest", "Add creature". */
    addLabel: string
    /** Values of a new row (the fixed column), on top of the defaults. */
    newRow: () => Row
    /** The page Open goes to, at the id in `column`. */
    opens?: string
    /** What Add searches for: it opens the pick-many dialog and adds a row for each one ticked (no kind: one blank row). */
    pick?: LookupKind
  }
): HTMLElement {
  const add = h('button', { class: 'btn small' }, fa(faPlus), o.addLabel)
  add.addEventListener('click', async () => {
    if (!o.pick) {
      o.rows().push({ ...defaultRow(o.table), ...o.newRow() })
      ctx.rebuild()
      return
    }
    const have = new Set(o.rows().map((r) => Number(r[o.column])))
    const picked = await openMultiPicker(o.pick, { have: (id) => have.has(Number(id)), noun: 'selected' })
    if (!picked?.length) return
    for (const p of picked) o.rows().push({ ...defaultRow(o.table), ...o.newRow(), [o.column]: Number(p.id) })
    ctx.rebuild()
  })
  const items = o.rows().map((_, index) => {
    const buttons: HTMLElement[] = []
    if (o.opens) {
      const open = h('button', { class: 'icon-btn', title: 'Open' }, fa(faArrowUpRightFromSquare))
      open.addEventListener('click', () => {
        const id = Number(o.rows()[index]?.[o.column])
        if (id > 0) navigate(o.opens!, { entry: id })
      })
      buttons.push(open)
    }
    const remove = h('button', { class: 'icon-btn', title: 'Remove' }, fa(faTrash))
    remove.addEventListener('click', () => {
      o.rows().splice(index, 1)
      ctx.rebuild()
    })
    buttons.push(remove)
    const field = ctx.field(o.table, `${o.prefix}:${index}`, o.column, () => o.rows()[index]!)
    return h('div', { class: 'link-row' }, field.el, ...buttons)
  })
  return h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-header' }, h('h2', {}, o.title), h('span', { class: 'spacer' }), add),
    h(
      'div',
      { class: 'panel-body link-list' },
      ...(items.length ? items : [h('p', { class: 'muted' }, `None (${o.table.name}).`)])
    )
  )
}
