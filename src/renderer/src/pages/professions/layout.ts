import { translationColumns } from '@shared/dbc-fields'
import {
  faArrowDown19,
  faEllipsis,
  faFlask,
  faHammer,
  faLanguage,
  faPen,
  faPlus,
  faArrowUpRightFromSquare,
  faTrash,
  faUserGroup,
  faWandMagicSparkles
} from '@fortawesome/free-solid-svg-icons'
import { defaultRow, type Option, type Row, type TableDef } from '@shared/schema'
import {
  greenLevel,
  skillLineAbility,
  skillLine,
  skillRaceClassInfo,
  tierLabel,
  type ProfessionRecord,
  type RecipeInfo
} from '@shared/profession/tables'
import { plural } from '@shared/text'
import { openMultiPicker } from '../../components/picker'
import { spellIconImage } from '../../components/spell-icon'
import { toast } from '../../components/toast'
import type { EditorContext, EditorTab } from '../../components/record/record-editor'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { navigate } from '../../lib/navigation'
import { resolveLookup } from '../../lib/lookup-cache'
import { rankSpellsPanel } from './rank-spells'
import { editRecipe } from './recipe-dialog'
import { shownSpell, type ProfessionState } from './state'

/** The editor's tab ids (issues point at them). */
export const TAB = {
  profession: 'profession',
  recipes: 'recipes',
  availability: 'availability',
  translations: 'translations'
}

const num = (v: unknown): number => (typeof v === 'number' ? v : 0)
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** A mask or flag field as small toggle buttons under its label (the grid's compact form, with the label back). */
function labelled(
  ctx: EditorContext<ProfessionRecord>,
  table: TableDef,
  prefix: string,
  column: string,
  row: () => Row
): HTMLElement {
  const view = ctx.field(table, prefix, column, row, { compact: true })
  return h(
    'div',
    { class: 'rule-field' },
    h('div', { class: 'field-label', title: view.field.hint }, view.field.label),
    view.el
  )
}

// ── Recipes ────────────────────────────────────────────────────────

/** Orange, yellow and grey of a new recipe, as far apart as the client's own are. */
const NEW_LEVELS = { orange: 1, yellow: 25, grey: 50 }

/** The part of a recipe's row that tells what it is, filled in as names arrive. */
const fillTokens = new WeakMap<HTMLElement, number>()

/** The spell's description as written in Spell.dbc, for the hover text ($s1 and the like are filled in by the client). */
const spellTooltip = (spell: RecipeInfo): string => spell.description

function fillRecipe(
  cell: HTMLElement,
  state: ProfessionState,
  record: ProfessionRecord,
  spellId: number
): RecipeInfo | undefined {
  const token = (fillTokens.get(cell) ?? 0) + 1
  fillTokens.set(cell, token)
  if (!(spellId > 0)) {
    cell.replaceChildren(h('span', { class: 'muted' }, 'Pick a spell'))
    return undefined
  }
  const shown = shownSpell(state, record, spellId)
  if (!shown) {
    const asked = state.loaded.has(spellId)
    cell.replaceChildren(
      h('span', { class: asked ? 'recipe-missing' : 'muted' }, asked ? 'Not in the spell table' : 'Loading…')
    )
    return undefined
  }
  const pending = record.spells.find((s) => s.id === spellId)
  const title = h(
    'span',
    { class: 'recipe-title', title: spellTooltip(shown) },
    shown.name || '(no name)',
    pending ? h('span', { class: 'recipe-badge' }, pending.template > 0 ? 'new spell' : 'edited') : null
  )
  const sub = h('span', { class: 'recipe-sub muted' })
  cell.replaceChildren(
    h(
      'div',
      { class: 'recipe-cell' },
      spellIconImage(shown.icon, 32, shown.crafting ? shown.item : 0),
      h('span', { class: 'recipe-text' }, title, sub)
    )
  )

  const ids = [shown.item, ...shown.reagents.map((r) => r.item)].filter((id) => id > 0)
  const write = (names: Map<number, string>): void => {
    const name = (id: number): string => names.get(id) ?? `item ${id}`
    const parts: string[] = []
    if (shown.creates) parts.push(`Makes ${shown.count > 1 ? `${shown.count}× ` : ''}${name(shown.item)}`)
    else if (shown.effects.length) parts.push(`Effects ${shown.effects.join(', ')}`)
    if (shown.reagents.length)
      parts.push(`Needs ${shown.reagents.map((r) => `${r.count}× ${name(r.item)}`).join(', ')}`)
    sub.textContent = parts.join(' · ') || 'Needs nothing'
  }
  write(new Map())
  void Promise.all(ids.map((id) => resolveLookup('item', id).then((r) => [id, r.label] as const))).then((pairs) => {
    if (fillTokens.get(cell) !== token) return
    write(new Map(pairs.flatMap(([id, label]) => (label ? [[id, label] as [number, string]] : []))))
  })
  return shown
}

function recipesTab(state: ProfessionState, ctx: EditorContext<ProfessionRecord>): Node[] {
  const record = (): ProfessionRecord => ctx.draft()
  const abilities = (): Row[] => record().abilities

  // ── Toolbar ──
  const filter = h('input', { type: 'text', class: 'recipe-filter', placeholder: 'Filter by name or spell id…' })
  const addSpell = h(
    'button',
    { class: 'btn', title: 'Add spells that already exist to this skill (tick as many as you like)' },
    fa(faPlus),
    'Add Spell'
  )
  const newSpell = h(
    'button',
    { class: 'btn', title: 'Make a new ability: a copy of an existing ability spell with your item and reagents' },
    fa(faWandMagicSparkles),
    'New Ability'
  )
  const sort = h(
    'button',
    { class: 'btn ghost', title: 'Order the abilities by Orange, then Yellow' },
    fa(faArrowDown19),
    'Sort by Skill'
  )

  const addAbility = (spell: number): void => {
    abilities().push({
      ...defaultRow(skillLineAbility),
      skill_line: ctx.entry(),
      spell_id: spell,
      min_skill_value: NEW_LEVELS.orange,
      skill_yellow_level: NEW_LEVELS.yellow,
      skill_grey_level: NEW_LEVELS.grey,
      acquire_method: 1
    })
    void state.load([spell]).catch(() => {})
    ctx.rebuild()
  }

  addSpell.addEventListener('click', async () => {
    const have = new Set(abilities().map((a) => num(a.spell_id)))
    const spells = await openMultiPicker('spell', { have: (id) => have.has(Number(id)), noun: 'spells' })
    for (const spell of spells ?? []) addAbility(Number(spell.id))
  })
  sort.addEventListener('click', () => {
    abilities().sort(
      (a, b) =>
        num(a.min_skill_value) - num(b.min_skill_value) ||
        num(a.skill_yellow_level) - num(b.skill_yellow_level) ||
        num(a.spell_id) - num(b.spell_id)
    )
    ctx.rebuild()
  })
  newSpell.addEventListener('click', async () => {
    try {
      await state.load(abilities().map((a) => num(a.spell_id)))
      const donor = abilities().find((a) => shownSpell(state, record(), num(a.spell_id))?.creates)
      const id = Math.max(await window.api.professions.nextSpellId(), ...record().spells.map((s) => s.id + 1))
      const spell = await editRecipe({
        spell: {
          id,
          name: '',
          item: 0,
          count: 1,
          reagents: [],
          template: donor ? num(donor.spell_id) : 0,
          extra: { ...state.info.get(num(donor?.spell_id))?.extra }
        },
        isNew: true,
        noItem: false,
        templateExtra: (spellId) => state.info.get(spellId)?.extra
      })
      if (!spell) return
      record().spells.push(spell)
      addAbility(spell.id)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  })

  // ── Rows ──
  const head = h(
    'tr',
    {},
    h('th', { class: 'cell-index' }, '#'),
    h('th', { class: 'cell-spell', title: skillLineAbility.fields[2]!.hint }, 'Spell'),
    h('th', {}, 'Ability'),
    h('th', { class: 'level orange', title: 'Orange: needs at least this skill, always a skill-up' }, 'Orange'),
    h('th', { class: 'level yellow', title: 'Yellow from this value' }, 'Yellow'),
    h('th', { class: 'level green', title: 'Halfway between Yellow and Grey (worked out)' }, 'Green'),
    h('th', { class: 'level grey', title: 'Grey from this value: never a skill-up' }, 'Grey'),
    h('th', { class: 'cell-learned', title: skillLineAbility.fields[9]!.hint }, 'Learned'),
    h('th', { class: 'cell-actions wide' })
  )

  const cellField = (index: number, column: string): HTMLElement =>
    ctx.field(skillLineAbility, `a:${index}`, column, () => abilities()[index]!, { compact: true }).el

  const entries = abilities().map((_row, index) => {
    const info = h('td', { class: 'recipe-info' })
    const green = h('td', { class: 'level green' })
    const edit = h(
      'button',
      { class: 'icon-btn small', title: 'Change the spell’s name, item and reagents' },
      fa(faPen)
    )
    const open = h(
      'button',
      { class: 'icon-btn small', title: 'Open the whole spell on the Spells page' },
      fa(faArrowUpRightFromSquare)
    )
    open.addEventListener('click', () => navigate('spells', { entry: num(abilities()[index]!.spell_id) }))
    const more = h('button', { class: 'icon-btn small', title: 'Races, classes and replacement spell' }, fa(faEllipsis))
    const remove = h('button', { class: 'icon-btn small', title: 'Remove this ability from the skill' }, fa(faTrash))

    const detail = h(
      'tr',
      { class: 'recipe-detail' },
      h('td', {}),
      h(
        'td',
        { colspan: '8' },
        h(
          'div',
          { class: 'recipe-detail-fields' },
          labelled(ctx, skillLineAbility, `a:${index}`, 'required_races', () => abilities()[index]!),
          labelled(ctx, skillLineAbility, `a:${index}`, 'required_classes', () => abilities()[index]!),
          ctx.field(skillLineAbility, `a:${index}`, 'spell_parent_id', () => abilities()[index]!).el
        )
      )
    )
    detail.hidden = true
    more.addEventListener('click', () => (detail.hidden = !detail.hidden))

    remove.addEventListener('click', () => {
      const [gone] = abilities().splice(index, 1)
      const spell = num(gone?.spell_id)
      // A new spell nothing uses any more isn't written.
      if (!abilities().some((a) => num(a.spell_id) === spell))
        record().spells = record().spells.filter((s) => s.id !== spell || s.template === 0)
      ctx.rebuild()
    })

    edit.addEventListener('click', async () => {
      const spellId = num(abilities()[index]!.spell_id)
      const shown = shownSpell(state, record(), spellId)
      if (!shown) return
      const pending = record().spells.find((s) => s.id === spellId)
      const result = await editRecipe({
        spell: {
          id: spellId,
          name: shown.name,
          item: shown.item,
          count: shown.count || 1,
          reagents: shown.reagents.map((r) => ({ ...r })),
          template: pending?.template ?? 0,
          extra: { ...shown.extra }
        },
        isNew: (pending?.template ?? 0) > 0,
        noItem: !shown.creates
      })
      if (!result) return
      record().spells = [...record().spells.filter((s) => s.id !== spellId), result]
      ctx.rebuild()
    })

    const main = h(
      'tr',
      {},
      h('td', { class: 'cell-index' }, String(index + 1)),
      h('td', { class: 'cell-spell' }, cellField(index, 'spell_id')),
      info,
      h('td', { class: 'level orange' }, cellField(index, 'min_skill_value')),
      h('td', { class: 'level yellow' }, cellField(index, 'skill_yellow_level')),
      green,
      h('td', { class: 'level grey' }, cellField(index, 'skill_grey_level')),
      h('td', { class: 'cell-learned' }, cellField(index, 'acquire_method')),
      h('td', { class: 'cell-actions' }, h('div', { class: 'row-buttons' }, edit, open, more, remove))
    )
    return { main, detail, info, green, edit, open }
  })

  const count = h('span', { class: 'muted' })

  /** Fills the computed cells and applies the filter from what the draft holds now. */
  function refresh(): void {
    const q = filter.value.trim().toLowerCase()
    let shownRows = 0
    entries.forEach((entry, index) => {
      const row = abilities()[index]
      if (!row) return
      const spellId = num(row.spell_id)
      const spell = fillRecipe(entry.info, state, record(), spellId)
      entry.green.textContent = String(greenLevel(num(row.skill_yellow_level), num(row.skill_grey_level)))
      entry.edit.disabled = !spell
      // A spell waiting to be saved isn't in the table the Spells page reads.
      entry.open.disabled = !spell || (record().spells.find((s) => s.id === spellId)?.template ?? 0) > 0
      const visible = !q || String(spellId).includes(q) || (spell?.name ?? '').toLowerCase().includes(q)
      entry.main.hidden = !visible
      if (!visible) entry.detail.hidden = true
      if (visible) shownRows++
    })
    count.textContent = q
      ? `${shownRows} of ${plural(entries.length, 'ability', 'abilities')}`
      : plural(entries.length, 'ability', 'abilities')
  }
  ctx.onUpdate(refresh)
  filter.addEventListener('input', refresh)

  // The spells' names and reagents come from the database; fill them in when they arrive.
  void state
    .load(abilities().map((a) => num(a.spell_id)))
    .then(refresh)
    .catch((err) => {
      for (const entry of entries) entry.info.replaceChildren(h('span', { class: 'recipe-missing' }, errorMessage(err)))
    })
  refresh()

  const table = entries.length
    ? h(
        'div',
        { class: 'grid-scroll' },
        h(
          'table',
          { class: 'data-grid plain recipe-grid' },
          h('thead', {}, head),
          h('tbody', {}, ...entries.flatMap((e) => [e.main, e.detail]))
        )
      )
    : h(
        'div',
        { class: 'empty-state' },
        h('p', {}, 'No abilities yet. Add a spell that exists, or make a new ability.')
      )

  return [
    h(
      'p',
      { class: 'tab-intro muted' },
      'An ability is a spell that belongs to the skill (skilllineability). Orange, Yellow, Green and Grey are the skill values at which crafting it stops being a sure skill-up; Learned says how a character gets it. ',
      'The spell’s name, the item it makes and its reagents are edited with the pencil and saved with the skill; the tools, focus object, cast time and icon are in the same dialog. The button next to the pencil opens the whole spell on the Spells page.'
    ),
    h(
      'section',
      { class: 'panel' },
      h(
        'header',
        { class: 'panel-header' },
        h('h2', {}, 'Abilities'),
        count,
        h('span', { class: 'spacer' }),
        filter,
        sort,
        addSpell,
        newSpell
      ),
      table
    )
  ]
}

// ── Who can learn it ───────────────────────────────────────────────

function availabilityTab(state: ProfessionState, ctx: EditorContext<ProfessionRecord>): Node[] {
  const races = (): Row[] => ctx.draft().races

  // The tier is chosen from SkillTiers.dbc once it is read; a value that isn't in it stays selectable.
  const tierOptions = (current: number): Option[] => {
    const options: Option[] = [{ value: 0, label: '0: no tier (the skill grows with level)' }]
    for (const tier of state.tiers) options.push({ value: tier.id, label: `${tier.id}: ${tierLabel(tier)}` })
    if (!options.some((o) => o.value === current))
      options.push({ value: current, label: `${current}: not in SkillTiers.dbc` })
    return options
  }
  const table = (current: number): TableDef =>
    state.tiers.length
      ? {
          ...skillRaceClassInfo,
          fields: skillRaceClassInfo.fields.map((f) =>
            f.column === 'skill_tier_id' ? { ...f, control: { kind: 'select', options: tierOptions(current) } } : f
          )
        }
      : skillRaceClassInfo

  const add = h('button', { class: 'btn' }, fa(faPlus), 'Add Rule')
  add.addEventListener('click', () => {
    const last = races()[races().length - 1]
    races().push({
      ...defaultRow(skillRaceClassInfo),
      skill_id: ctx.entry(),
      flags: last ? num(last.flags) : 0x20,
      skill_tier_id: last ? num(last.skill_tier_id) : (state.tiers[0]?.id ?? 0)
    })
    ctx.rebuild()
  })

  const sections = races().map((_row, index) => {
    const remove = h('button', { class: 'icon-btn small', title: 'Remove this rule' }, fa(faTrash))
    remove.addEventListener('click', () => {
      races().splice(index, 1)
      ctx.rebuild()
    })
    const row = (): Row => races()[index]!
    const prefix = `r:${index}`
    const tiered = table(num(row().skill_tier_id))
    return h(
      'section',
      { class: 'panel' },
      h('header', { class: 'panel-header' }, h('h2', {}, `Rule ${index + 1}`), h('span', { class: 'spacer' }), remove),
      h(
        'div',
        { class: 'rule-fields' },
        labelled(ctx, skillRaceClassInfo, prefix, 'race_mask', row),
        labelled(ctx, skillRaceClassInfo, prefix, 'class_mask', row),
        labelled(ctx, skillRaceClassInfo, prefix, 'flags', row),
        h(
          'div',
          { class: 'rule-numbers' },
          ctx.field(tiered, prefix, 'skill_tier_id', row).el,
          ctx.field(tiered, prefix, 'min_level', row).el,
          ctx.field(tiered, prefix, 'skill_cost_id', row).el
        )
      )
    )
  })

  return [
    h(
      'p',
      { class: 'tab-intro muted' },
      'A character gets the skill from the first rule whose races and classes fit it (GetSkillRaceClassInfo; nothing ticked means everyone). The tier gives the skill its ranks (Apprentice, Journeyman…) and how high each goes; without one it grows with the character’s level like a weapon skill.'
    ),
    h(
      'p',
      { class: 'tab-intro muted' },
      'Learning a skill in game takes spells: the rank spells (Apprentice, Journeyman…) have the Skill effect; they are listed on the Skill tab, and a trainer teaches them (trainers are not edited here; use .learn or .setskill to try a skill out).'
    ),
    h('div', { class: 'panel-actions' }, add),
    ...(sections.length
      ? sections
      : [h('div', { class: 'empty-state' }, h('p', {}, 'No rules: nobody can have this skill.'))])
  ]
}

// ── Tabs ───────────────────────────────────────────────────────────

export function professionTabs(state: ProfessionState): EditorTab<ProfessionRecord>[] {
  return [
    {
      id: TAB.profession,
      label: 'Skill',
      icon: faHammer,
      render: (ctx) => [
        ctx.section(
          { title: 'Skill', columns: ['name_enus', 'desc_enus', 'verb_enus'] },
          skillLine,
          't',
          () => ctx.draft().skill
        ),
        ctx.section(
          { title: 'Settings', columns: ['category', 'icon_id', 'can_link', 'cost'] },
          skillLine,
          't',
          () => ctx.draft().skill
        ),
        rankSpellsPanel(ctx)
      ],
      isDirty: (draft, original) => !same(draft.skill, original.skill)
    },
    {
      id: TAB.recipes,
      label: 'Abilities',
      icon: faFlask,
      render: (ctx) => recipesTab(state, ctx),
      isDirty: (draft, original) => !same(draft.abilities, original.abilities) || !same(draft.spells, original.spells)
    },
    {
      id: TAB.availability,
      label: 'Who Can Learn It',
      icon: faUserGroup,
      render: (ctx) => availabilityTab(state, ctx),
      isDirty: (draft, original) => !same(draft.races, original.races)
    },
    {
      id: TAB.translations,
      label: 'Translations',
      icon: faLanguage,
      sections: [
        { title: 'Name', columns: translationColumns('name') },
        { title: 'Description', columns: translationColumns('desc') },
        { title: 'Verb', columns: translationColumns('verb') },
        { title: 'Locale Flags', columns: ['name_flags', 'desc_flags', 'verb_flags'] }
      ]
    }
  ]
}

/** The values of keys other than `t:<column>`: `a:<recipe>:<column>` and `r:<rule>:<column>`. */
export function professionKeyValue(record: ProfessionRecord, key: string): number | string | null | undefined {
  const [prefix, index, column] = key.split(':')
  const rows = prefix === 'a' ? record.abilities : prefix === 'r' ? record.races : undefined
  return rows?.[Number(index)]?.[column!]
}
