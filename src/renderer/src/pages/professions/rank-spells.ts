import { faArrowUpRightFromSquare, faMedal, faPlus } from '@fortawesome/free-solid-svg-icons'
import { col, type FieldDef } from '@shared/schema'
import type { ProfessionRecord, SkillSpell } from '@shared/profession/tables'
import { callout } from '../../components/callout'
import { createField } from '../../components/fields'
import { openModal } from '../../components/modal'
import type { EditorContext } from '../../components/record/record-editor'
import { spellIconImage } from '../../components/spell-icon'
import { toast } from '../../components/toast'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { indexOf } from '../../data/indexes'
import { invalidateLookups } from '../../lib/lookup-cache'
import { navigate } from '../../lib/navigation'

/** SPELL_EFFECT_SKILL: the effect of the spells that give a character a rank of a skill. */
const EFFECT_SKILL = 118

/** What each rank is called in game (SkillTiers.dbc has the values, not the names). */
const TIER_NAMES = ['', 'Apprentice', 'Journeyman', 'Expert', 'Artisan', 'Master', 'Grand Master']
const tierName = (tier: number): string => TIER_NAMES[tier] ?? `Rank ${tier}`

const copyField: FieldDef = col('copy', 'Copy spell', 'u32', 0, {
  hint: 'An existing rank spell (of any skill). The new spell is a copy of it: its cast time, icon and flags stay; the name, rank and skill are yours.',
  control: { kind: 'ref', lookup: 'spell' }
})

/**
 * The spells that give the skill its ranks (Apprentice, Journeyman…): the ones with the Skill
 * effect for this skill. Listed with a button to open each on the Spells page, and a button that
 * makes a new one as a copy of an existing rank spell. A new rank spell is written to the DBC
 * database when it is confirmed (the dialog says so): it is a spell, not part of the profession's draft.
 */
export function rankSpellsPanel(ctx: EditorContext<ProfessionRecord>): HTMLElement {
  const skill = ctx.entry()
  const list = h('div', { class: 'rank-spells' }, h('span', { class: 'muted' }, 'Loading…'))
  const add = h(
    'button',
    { class: 'btn', title: 'Make a rank spell as a copy of an existing one' },
    fa(faPlus),
    'New Rank Spell'
  )

  const row = (s: SkillSpell): HTMLElement => {
    const open = h(
      'button',
      { class: 'icon-btn small', title: 'Open the spell on the Spells page' },
      fa(faArrowUpRightFromSquare)
    )
    open.addEventListener('click', () => navigate('spells', { entry: s.id }))
    return h(
      'div',
      { class: 'rank-spell' },
      spellIconImage(s.icon, 28),
      h('span', { class: 'rank-tier' }, `Rank ${s.tier}`),
      h('span', { class: 'recipe-title' }, s.name || '(no name)'),
      h('span', { class: 'muted' }, s.rank),
      h('span', { class: 'muted' }, `spell ${s.id}`),
      open
    )
  }

  const draw = async (): Promise<void> => {
    try {
      const spells = await window.api.professions.skillSpells(skill)
      list.replaceChildren(
        ...(spells.length
          ? spells.map(row)
          : [
              h(
                'span',
                { class: 'muted' },
                'No spell gives this skill a rank yet: a character can’t learn it without one (or .setskill).'
              )
            ])
      )
    } catch (err) {
      list.replaceChildren(h('span', { class: 'recipe-missing' }, errorMessage(err)))
    }
  }

  add.addEventListener('click', async () => {
    try {
      const existing = await window.api.professions.skillSpells(skill)
      const id = await window.api.professions.nextSpellId()
      createRankSpell(skill, id, existing[existing.length - 1]?.id ?? 0, () => void draw())
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  })

  void draw()
  return h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-header' }, h('h2', {}, 'Rank Spells'), h('span', { class: 'spacer' }), add),
    h(
      'div',
      { class: 'panel-body' },
      h(
        'p',
        { class: 'tab-intro muted' },
        'Spells with the Skill effect for this skill give a character its ranks. Trainers teach them (the trainer tables are not edited here).'
      ),
      list
    )
  )
}

function createRankSpell(skill: number, nextId: number, defaultCopy: number, done: () => void): void {
  const state = { id: nextId, name: '', rank: tierName(1), tier: 1, copy: defaultCopy }
  const idBox = h('input', { type: 'number', value: String(state.id) })
  const nameBox = h('input', { type: 'text', value: '' })
  const rankBox = h('input', { type: 'text', value: state.rank })
  const tierBox = h(
    'select',
    {},
    ...[1, 2, 3, 4, 5, 6].map((t) => h('option', { value: String(t) }, `${t}: ${tierName(t)}`))
  )
  idBox.addEventListener('input', () => (state.id = Number(idBox.value)))
  nameBox.addEventListener('input', () => (state.name = nameBox.value))
  rankBox.addEventListener('input', () => (state.rank = rankBox.value))
  tierBox.addEventListener('change', () => {
    // The rank text follows the tier until it is typed over.
    const followed = !rankBox.value || TIER_NAMES.includes(rankBox.value)
    state.tier = Number(tierBox.value)
    if (followed) {
      rankBox.value = tierName(state.tier)
      state.rank = rankBox.value
    }
  })
  const copy = createField(copyField, { get: () => state.copy, set: (v) => (state.copy = Number(v)) }, () => {}, {})
  copy.refresh()
  const label = (text: string, control: HTMLElement): HTMLElement =>
    h('label', { class: 'recipe-field' }, h('span', { class: 'field-label' }, text), control)

  openModal({
    title: 'New Rank Spell',
    icon: faMedal,
    width: 560,
    body: h(
      'div',
      { class: 'recipe-dialog' },
      callout(
        'warning',
        'This writes the new spell to the DBC database when you press Create (it is not part of the skill’s draft). Export Spell.dbc to apply it.'
      ),
      label('Spell ID', idBox),
      label('Name', nameBox),
      label('Rank text', rankBox),
      label('Rank it gives', tierBox),
      h('div', { class: 'recipe-field' }, copy.el)
    ),
    buttons: [
      { label: 'Cancel', kind: 'ghost', onClick: () => undefined },
      {
        label: 'Create',
        kind: 'primary',
        onClick: async () => {
          if (!(state.copy > 0)) throw new Error('Pick the rank spell to copy.')
          if (!state.name.trim()) throw new Error('The spell needs a name.')
          const record = await window.api.spells.create(state.id, state.name.trim(), state.copy)
          const row = record.template
          const slot = [1, 2, 3].find((i) => Number(row[`effect_${i}`]) === EFFECT_SKILL)
          if (!slot) {
            await window.api.spells.delete(state.id)
            throw new Error(`Spell ${state.copy} has no Skill effect, so it isn't a rank spell. Nothing was created.`)
          }
          row[`effect_misc_value_a_${slot}`] = skill
          row[`effect_base_points_${slot}`] = state.tier - 1
          row.spell_subtext_enus = state.rank.trim()
          await window.api.spells.save(record)
          invalidateLookups('spell')
          void indexOf('spells')
            .load(true)
            .catch(() => {})
          toast(`Created rank spell ${state.id}. Export Spell.dbc to apply it.`, 'success')
          done()
        }
      }
    ]
  })
}
