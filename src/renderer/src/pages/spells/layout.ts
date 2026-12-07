import {
  faBolt,
  faFlag,
  faGear,
  faImage as faImageIcon,
  faLanguage,
  faLock,
  faPenToSquare
} from '@fortawesome/free-solid-svg-icons'
import { asNumber, type Row, type Value } from '@shared/schema'
import {
  ATTRIBUTE_LISTS,
  effectColumns,
  EFFECT_COUNT,
  spell,
  translationColumns,
  type SpellIconItem,
  type SpellLists,
  type SpellRecord
} from '@shared/spell/tables'
import { drawSpellIcon, spellIconPicker } from '../../components/spell-icon'
import { openModal } from '../../components/modal'
import type { EditorContext, EditorTab } from '../../components/record/record-editor'
import { h } from '../../lib/dom'
import { describe, spellText, tooltipLines } from '../../components/spell-text'

/** The tabs. The old names stay as aliases so issues.ts can still say where a column lives. */
export const TAB = {
  spell: 'spell',
  base: 'details',
  effects: 'effects',
  items: 'requirements',
  requirements: 'requirements',
  procs: 'details',
  attributes: 'attributes',
  icon: 'spell',
  translations: 'translations'
}

const main = (ctx: EditorContext<SpellRecord>) => (): Row => ctx.draft().template

/** What the spellbook shows for the spell, built from the draft as it is edited. */
function previewPanel(
  ctx: EditorContext<SpellRecord>,
  lists: SpellLists,
  icons: () => Map<number, SpellIconItem>
): HTMLElement {
  const iconBox = h('canvas', { class: 'spell-icon-img', width: '56', height: '56' })
  const iconButton = h('button', { class: 'spell-icon-button', title: 'Change the icon' }, iconBox)
  iconButton.addEventListener('click', () => pickIcon(ctx, icons))
  const name = h('div', { class: 'spell-tt-name' })
  const rank = h('div', { class: 'spell-tt-rank' })
  const lines = h('div', { class: 'spell-tt-lines' })
  const desc = h('div', { class: 'spell-tt-desc' })
  const aura = h('div', { class: 'spell-tt-aura' })
  let shownIcon = -1

  const draw = (): void => {
    const row = ctx.draft().template
    name.textContent = spellText(row, 'spell_name_enus') || '(no name)'
    rank.textContent = spellText(row, 'spell_subtext_enus')
    lines.replaceChildren(
      ...tooltipLines(row, lists).map((l) =>
        h('div', { class: 'spell-tt-line' }, h('span', {}, l.left), h('span', {}, l.right))
      )
    )
    desc.textContent = describe(spellText(row, 'spell_desc_enus'), row, lists)
    const tip = describe(spellText(row, 'spell_tooltip_enus'), row, lists)
    aura.textContent = tip
    aura.hidden = !tip
    const icon = asNumber(row.spell_icon_id)
    if (icon !== shownIcon) {
      shownIcon = icon
      void drawSpellIcon(iconBox, icons().get(icon))
    }
  }
  ctx.onUpdate(draw)
  draw()
  return h(
    'div',
    { class: 'panel spell-preview' },
    h('div', { class: 'panel-header' }, h('span', { class: 'panel-title' }, 'Preview')),
    h(
      'div',
      { class: 'panel-body' },
      h('div', { class: 'spell-tt-head' }, iconButton, h('div', {}, name, rank)),
      lines,
      desc,
      aura,
      h(
        'div',
        { class: 'muted spell-tt-note' },
        'As the spellbook shows it for a level 1 caster; the client works out tags it can’t be told here.'
      )
    )
  )
}
/** The icon dialog: every SpellIcon.dbc row as a picture; one click picks it. */
function pickIcon(ctx: EditorContext<SpellRecord>, icons: () => Map<number, SpellIconItem>): void {
  const row = (): Row => ctx.draft().template
  let modal: { close(): void } | null = null
  const picker = spellIconPicker(
    [...icons().values()],
    () => asNumber(row().spell_icon_id),
    (id) => {
      row().spell_icon_id = id
      ctx.rebuild()
      modal?.close()
    }
  )
  modal = openModal({
    title: 'Pick an Icon',
    icon: faImageIcon,
    width: 760,
    body: picker.el,
    buttons: [{ label: 'Cancel', kind: 'ghost', onClick: () => undefined }]
  })
}

/** The attribute lists, each a checklist; the filter box hides the bits that don't match. */
function attributesTab(ctx: EditorContext<SpellRecord>): Node[] {
  const row = main(ctx)
  const filter = h('input', { type: 'search', placeholder: 'Filter attributes by name…', spellcheck: 'false' })
  const wrap = h(
    'div',
    { class: 'spell-attributes' },
    ...ATTRIBUTE_LISTS.map((a) => ctx.section({ title: a.label, columns: [a.column] }, spell, 't', row))
  )
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase()
    for (const label of Array.from(wrap.querySelectorAll<HTMLElement>('.field-flags label')))
      label.hidden = !!q && !(label.textContent ?? '').toLowerCase().includes(q)
  })
  return [h('div', { class: 'spell-attr-filter' }, filter), wrap]
}

/** The editor's tabs. */
export function spellTabs(
  lists: SpellLists,
  iconItems: () => SpellIconItem[]
): { tabs: EditorTab<SpellRecord>[]; keyValue: (record: SpellRecord, key: string) => Value | undefined } {
  const byId = (): Map<number, SpellIconItem> => new Map(iconItems().map((i) => [i.id, i]))
  const section = (title: string, columns: string[]) => ({ title, columns })

  const tabs: EditorTab<SpellRecord>[] = [
    {
      id: TAB.spell,
      label: 'Spell',
      icon: faPenToSquare,
      render: (ctx) => {
        const row = main(ctx)
        return [
          h(
            'div',
            { class: 'spell-text-layout' },
            h(
              'div',
              { class: 'spell-text-fields' },
              ctx.section(section('Name', ['spell_name_enus', 'spell_subtext_enus']), spell, 't', row),
              ctx.section(section('Description', ['spell_desc_enus']), spell, 't', row),
              ctx.section(section('Aura tooltip', ['spell_tooltip_enus']), spell, 't', row)
            ),
            previewPanel(ctx, lists, byId)
          )
        ]
      },
      isDirty: (d, o) =>
        ['spell_name_enus', 'spell_subtext_enus', 'spell_desc_enus', 'spell_tooltip_enus', 'spell_icon_id'].some(
          (c) => d.template[c] !== o.template[c]
        )
    },
    {
      id: TAB.base,
      label: 'Details',
      icon: faGear,
      sections: [
        section('General', [
          'school_mask',
          'spell_class_set',
          'damage_class',
          'dispel',
          'mechanic',
          'prevention_type',
          'category'
        ]),
        section('Casting', [
          'cast_time_index',
          'range_index',
          'duration_index',
          'speed',
          'max_affected_targets',
          'stack_amount'
        ]),
        section('Cooldowns', [
          'recovery_time',
          'category_recovery_time',
          'start_recovery_category',
          'start_recovery_time'
        ]),
        section('Levels', ['base_level', 'max_level', 'spell_level', 'maximum_target_level']),
        section('Cost', [
          'power_type',
          'power_cost',
          'power_cost_per_level',
          'power_cost_percentage',
          'power_per_second',
          'power_per_second_per_level',
          'rune_cost_id',
          'power_display_id'
        ]),
        section('Family flags', ['spell_class_mask_1', 'spell_class_mask_2', 'spell_class_mask_3']),
        section('Other', [
          'spell_priority',
          'modal_next_spell',
          'spell_focus_object',
          'facing_caster_flags',
          'area_group_id',
          'spell_difficulty_id',
          'spell_desc_variable_id',
          'unk_1',
          'unk_2'
        ]),
        section('Visuals', ['spell_icon_id', 'active_icon_id', 'spell_visual_1', 'spell_visual_2', 'spell_missile_id']),
        section('Interrupts', ['interrupt_flags', 'aura_interrupt_flags', 'channel_interrupt_flags']),
        section('Procs', ['proc_flags', 'proc_chance', 'proc_charges'])
      ]
    },
    {
      id: TAB.effects,
      label: 'Effects',
      icon: faBolt,
      render: (ctx) => {
        const row = main(ctx)
        const panels = Array.from({ length: EFFECT_COUNT }, (_, k) =>
          ctx.section(section(`Effect ${k + 1}`, effectColumns(k + 1)), spell, 't', row)
        )
        return [h('div', { class: 'spell-effects' }, ...panels)]
      }
    },
    {
      id: TAB.requirements,
      label: 'Requirements',
      icon: faLock,
      sections: [
        section('Tools', ['totem_1', 'totem_2', 'totem_category_1', 'totem_category_2']),
        section(
          'Reagents',
          Array.from({ length: 8 }, (_, k) => `reagent_${k + 1}`)
        ),
        section(
          'Reagent counts',
          Array.from({ length: 8 }, (_, k) => `reagent_count_${k + 1}`)
        ),
        section('Needs equipped', [
          'equipped_item_class',
          'equipped_item_subclass_mask',
          'equipped_item_inventorytype_mask'
        ]),
        section('Target', ['targets', 'target_creature_type']),
        section('Aura states', [
          'caster_aura_state',
          'target_aura_state',
          'excluded_caster_aura_state',
          'excluded_target_aura_state'
        ]),
        section('Auras', [
          'caster_aura_spell',
          'target_aura_spell',
          'excluded_caster_aura_spell',
          'excluded_target_aura_spell'
        ]),
        section('Stances', ['stances', 'excluded_stances', 'stance_bar_order']),
        section('Standing', ['min_faction_id', 'min_reputation', 'req_aura_vision'])
      ]
    },
    { id: TAB.attributes, label: 'Attributes', icon: faFlag, render: attributesTab },
    {
      id: TAB.translations,
      label: 'Translations',
      icon: faLanguage,
      sections: [
        section('Name', translationColumns('spell_name')),
        section('Rank', translationColumns('spell_subtext')),
        section('Description', translationColumns('spell_desc')),
        section('Aura tooltip', translationColumns('spell_tooltip')),
        section('Locale flags', ['spell_name_flags', 'spell_subtext_flags', 'spell_desc_flags', 'spell_tooltip_flags'])
      ]
    }
  ]
  return { tabs, keyValue: () => undefined }
}
