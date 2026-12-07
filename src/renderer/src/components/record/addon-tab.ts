import { faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import { defaultRow, type Row, type TableDef } from '@shared/schema'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { EditorContext, SectionDef } from './record-editor'

/**
 * An optional row of another table, kept on the record under `part` (null when there is none):
 * its fields (key prefix `prefix`), or a button that adds the row. The first section has the
 * button that removes it.
 */
export function optionalRow<R>(
  ctx: EditorContext<R>,
  o: {
    part: keyof R & string
    table: TableDef
    sections: SectionDef[]
    prefix: string
    /** "addon row", "quest_details row"… for the buttons and the empty state. */
    rowLabel: string
    /** The empty state: "This creature has no addon row." */
    empty: string
    /** Values a new row starts with, on top of the column defaults. */
    newRow?: () => Row
  }
): Node[] {
  const draft = (): Record<string, Row | null> => ctx.draft() as Record<string, Row | null>
  if (!draft()[o.part]) {
    const add = h('button', { class: 'btn' }, fa(faPlus), `Add ${o.rowLabel}`)
    add.addEventListener('click', () => {
      draft()[o.part] = { ...defaultRow(o.table), ...o.newRow?.() }
      ctx.rebuild()
    })
    return [h('div', { class: 'empty-state' }, h('p', {}, o.empty), add)]
  }
  const remove = h('button', { class: 'btn small ghost' }, fa(faTrash), `Remove ${o.rowLabel}`)
  remove.addEventListener('click', () => {
    draft()[o.part] = null
    ctx.rebuild()
  })
  return o.sections.map((s, i) => ctx.section(s, o.table, o.prefix, () => draft()[o.part]!, i === 0 ? [remove] : []))
}

/**
 * A tab for a template's optional addon row (creature_template_addon, gameobject_template_addon):
 * its fields (key prefix `a`), or a button that adds the row.
 */
export function addonTab<R extends { addon: Row | null }>(
  ctx: EditorContext<R>,
  o: { table: TableDef; sections: SectionDef[]; intro: string; noun: string }
): Node[] {
  return [
    h('p', { class: 'tab-intro muted' }, o.intro),
    ...optionalRow(ctx, {
      part: 'addon',
      table: o.table,
      sections: o.sections,
      prefix: 'a',
      rowLabel: 'addon row',
      empty: `This ${o.noun} has no addon row.`,
      newRow: () => ({ entry: ctx.entry() })
    })
  ]
}
