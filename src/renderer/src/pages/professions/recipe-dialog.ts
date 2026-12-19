import { faFlask, faImage, faPlus, faTrash } from '@fortawesome/free-solid-svg-icons'
import { openMultiPicker } from '../../components/picker'
import type { FieldDef } from '@shared/schema'
import { col } from '@shared/schema'
import { MAX_REAGENTS, type RecipeReagent, type RecipeSpell } from '@shared/profession/tables'
import { spell as spellTable } from '@shared/spell/tables'
import { callout } from '../../components/callout'
import { createField } from '../../components/fields'
import { openModal } from '../../components/modal'
import { pickSpellIcon, spellIconImage } from '../../components/spell-icon'
import { loadSpellLists } from '../../components/spell-lists'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'

const itemField = (label: string, hint: string): FieldDef =>
  col('item', label, 'u32', 0, { hint, control: { kind: 'ref', lookup: 'item' } })

const spellField = col('template', 'Copy spell', 'u32', 0, {
  hint: 'An existing ability spell of this skill. The new spell is a copy of it (tools, focus object such as an anvil or forge, cast time, icon…), with the name, item and reagents below.',
  control: { kind: 'ref', lookup: 'spell' }
})

export interface RecipeDialogOptions {
  /** The spell as it is now (a new recipe: id, empty name, the spell to copy). */
  spell: RecipeSpell
  /** True for a new spell (it is copied from `spell.template`); false to change an existing one. */
  isNew: boolean
  /** An existing spell whose first effect isn't Create Item: only its name and reagents can be changed. */
  noItem: boolean
  /** The tools, focus object, cast time and icon of a spell, for a new recipe's copy (undefined when not known). */
  templateExtra?: (spell: number) => Record<string, number> | undefined
}

/** The spell columns the dialog edits besides name, item and reagents (SPELL_EXTRA_COLUMNS, minus the icon). */
const EXTRA_FIELDS = [
  'totem_1',
  'totem_2',
  'totem_category_1',
  'totem_category_2',
  'spell_focus_object',
  'cast_time_index'
]
const extraDef = (column: string): FieldDef => spellTable.fields.find((f) => f.column === column)!

/**
 * The crafting side of a recipe spell: its name, the item it makes and the reagents it uses.
 * Nothing is written here: the result goes into the profession's draft and is saved with it.
 * Resolves the edited spell, or null when cancelled.
 */
export async function editRecipe(options: RecipeDialogOptions): Promise<RecipeSpell | null> {
  // The cast time and focus object lists come from the DBC database.
  await loadSpellLists()
  return new Promise((resolve) => {
    const draft: RecipeSpell = {
      ...options.spell,
      reagents: options.spell.reagents.map((r) => ({ ...r })),
      extra: { ...options.spell.extra }
    }
    const field = (def: FieldDef, get: () => number, set: (n: number) => void): HTMLElement => {
      const view = createField(def, { get, set: (v) => set(Number(v)) }, () => {}, {})
      view.refresh()
      return view.el
    }

    const name = h('input', { type: 'text', value: draft.name, placeholder: 'Ability name' })
    name.addEventListener('input', () => (draft.name = name.value))

    const count = h('input', { type: 'number', min: '1', value: String(draft.count || 1) })
    count.addEventListener('input', () => (draft.count = Number(count.value)))

    const reagents = h('div', { class: 'recipe-reagents' })
    const drawReagents = (): void => {
      reagents.replaceChildren(
        ...draft.reagents.map((r: RecipeReagent, i) => {
          const remove = h(
            'button',
            { class: 'icon-btn small', type: 'button', title: 'Remove this reagent' },
            fa(faTrash)
          )
          remove.addEventListener('click', () => {
            draft.reagents.splice(i, 1)
            drawReagents()
          })
          const amount = h('input', { type: 'number', min: '1', value: String(r.count), title: 'How many' })
          amount.addEventListener('input', () => (r.count = Number(amount.value)))
          return h(
            'div',
            { class: 'recipe-reagent' },
            field(
              itemField('Reagent', 'The item the ability uses up.'),
              () => r.item,
              (n) => (r.item = n)
            ),
            h('label', { class: 'recipe-count' }, h('span', { class: 'field-label' }, 'Count'), amount),
            remove
          )
        })
      )
      add.disabled = draft.reagents.length >= MAX_REAGENTS
    }
    const add = h('button', { class: 'btn', type: 'button' }, fa(faPlus), 'Add Reagents')
    add.addEventListener('click', async () => {
      const have = new Set(draft.reagents.map((r) => r.item))
      const picked = await openMultiPicker('item', { have: (id) => have.has(Number(id)), noun: 'reagents' })
      for (const item of (picked ?? []).slice(0, MAX_REAGENTS - draft.reagents.length))
        draft.reagents.push({ item: Number(item.id), count: 1 })
      drawReagents()
    })

    // The tools, focus object, cast time and icon: fields of the spell table itself.
    const extras = h('div', { class: 'recipe-extras' })
    const drawExtras = (): void => {
      const icon = h('button', { class: 'btn', type: 'button', title: 'Pick the spell’s icon' }, fa(faImage), 'Icon')
      icon.addEventListener('click', async () => {
        const id = await pickSpellIcon(draft.extra.spell_icon_id ?? 0)
        if (id === null) return
        draft.extra.spell_icon_id = id
        drawExtras()
      })
      extras.replaceChildren(
        ...EXTRA_FIELDS.map((c) =>
          field(
            extraDef(c),
            () => draft.extra[c] ?? 0,
            (n) => (draft.extra[c] = n)
          )
        ),
        h(
          'div',
          { class: 'recipe-icon' },
          spellIconImage(draft.extra.spell_icon_id ?? 0, 40),
          icon,
          h('span', { class: 'muted' }, `icon ${draft.extra.spell_icon_id ?? 0}`)
        )
      )
    }
    drawExtras()

    const body: Node[] = [
      options.isNew
        ? h(
            'p',
            { class: 'muted' },
            'The new spell is a copy of an existing ability spell, so it keeps that spell’s tools, focus object (anvil, forge…), cast time and icon. It is written to the DBC database when the skill is saved, and needs Spell.dbc exported to take effect.'
          )
        : null,
      options.noItem
        ? callout(
            'warning',
            'This spell doesn’t create an item (its first effect isn’t Create Item), so only its name and reagents can be changed here.'
          )
        : null,
      options.isNew
        ? h(
            'div',
            { class: 'recipe-field' },
            field(
              spellField,
              () => draft.template,
              (n) => {
                draft.template = n
                // The copy starts with the template's tools, focus object, cast time and icon.
                const extra = options.templateExtra?.(n)
                if (extra) {
                  draft.extra = { ...extra }
                  drawExtras()
                }
              }
            )
          )
        : null,
      h('label', { class: 'recipe-field' }, h('span', { class: 'field-label' }, 'Ability name'), name),
      options.noItem
        ? null
        : h(
            'div',
            { class: 'recipe-make' },
            field(
              itemField('Creates', 'The item the spell makes (Spell effect 1: Create Item).'),
              () => draft.item,
              (n) => (draft.item = n)
            ),
            h('label', { class: 'recipe-count' }, h('span', { class: 'field-label' }, 'Count'), count)
          ),
      h(
        'div',
        { class: 'recipe-reagents-head' },
        h('b', {}, 'Reagents'),
        h('span', { class: 'muted' }, `up to ${MAX_REAGENTS}`),
        add
      ),
      reagents,
      h(
        'div',
        { class: 'recipe-reagents-head' },
        h('b', {}, 'Crafting needs and look'),
        h('span', { class: 'muted' }, 'tools, focus object, cast time, icon')
      ),
      extras
    ].filter((n): n is HTMLElement => n !== null)
    drawReagents()

    openModal({
      title: options.isNew ? 'New Ability Spell' : `Ability spell ${draft.id}`,
      icon: faFlask,
      width: 640,
      body: h('div', { class: 'recipe-dialog' }, ...body),
      onCancel: () => resolve(null),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve(null) },
        {
          label: options.isNew ? 'Add Ability' : 'Apply',
          kind: 'primary',
          onClick: () => {
            const problems: string[] = []
            if (options.isNew && !(draft.template > 0)) problems.push('Pick the spell to copy.')
            if (options.isNew && !draft.name.trim()) problems.push('The ability needs a name.')
            if (!options.noItem && !(draft.item > 0)) problems.push('Pick the item it creates.')
            if (!options.noItem && !(Number.isInteger(draft.count) && draft.count >= 1))
              problems.push('The count must be a whole number, 1 or more.')
            if (draft.reagents.some((r) => !(r.item > 0) || !(Number.isInteger(r.count) && r.count >= 1)))
              problems.push('Every reagent needs an item and a count of 1 or more.')
            if (problems.length) throw new Error(problems.join(' '))
            resolve({ ...draft, name: draft.name.trim() })
          }
        }
      ]
    })
  })
}
