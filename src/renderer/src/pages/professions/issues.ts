import { translationColumns } from '@shared/dbc-fields'
import { asNumber, asText, validateRow } from '@shared/schema'
import {
  CATEGORY_PROFESSION,
  CATEGORY_SECONDARY,
  skillLine,
  skillLineAbility,
  skillRaceClassInfo,
  type ProfessionRecord
} from '@shared/profession/tables'
import type { EditorIssue } from '../../components/record/record-editor'
import { shownSpell, type ProfessionState } from './state'

const TRANSLATED = new Set([
  ...translationColumns('name'),
  ...translationColumns('desc'),
  ...translationColumns('verb'),
  'name_flags',
  'desc_flags',
  'verb_flags'
])

/** The checks the server's loaders and Player code make, plus the ones that would leave a skill unusable. */
export function findProfessionIssues(state: ProfessionState, record: ProfessionRecord): EditorIssue[] {
  const issues: EditorIssue[] = []
  const skill = record.skill
  const add = (level: EditorIssue['level'], tab: string, key: string | undefined, message: string): void => {
    issues.push({ level, tab, key, message })
  }

  for (const [column, message] of Object.entries(validateRow(skillLine, skill)))
    add('error', TRANSLATED.has(column) ? 'translations' : 'profession', `t:${column}`, message)
  if (!asText(skill.name_enus).trim())
    add('warning', 'profession', 't:name_enus', 'The skill has no name: the skills window would show it blank.')

  const category = asNumber(skill.category)
  const crafts = category === CATEGORY_PROFESSION || category === CATEGORY_SECONDARY

  // ── Recipes ──────────────────────────────────────────────────────
  record.abilities.forEach((row, i) => {
    const key = (column: string): string => `a:${i}:${column}`
    for (const [column, message] of Object.entries(validateRow(skillLineAbility, row)))
      add('error', 'recipes', key(column), `Ability ${i + 1}: ${message}`)
    const spell = asNumber(row.spell_id)
    if (!(spell > 0)) {
      add('error', 'recipes', key('spell_id'), `Ability ${i + 1}: pick a spell.`)
      return
    }
    const known = shownSpell(state, record, spell)
    if (state.loaded.has(spell) && !known)
      add(
        'warning',
        'recipes',
        key('spell_id'),
        `Ability ${i + 1}: spell ${spell} isn’t in the DBC database’s spell table (import Spell.dbc on the DBC page).`
      )
  })

  record.spells.forEach((spell) => {
    const row = record.abilities.findIndex((a) => asNumber(a.spell_id) === spell.id)
    if (row < 0) return
    const key = `a:${row}:spell_id`
    if (spell.template > 0) {
      if (!spell.name.trim()) add('error', 'recipes', key, `Ability ${row + 1}: the new spell needs a name.`)
      if (!(spell.item > 0)) add('error', 'recipes', key, `Ability ${row + 1}: the new spell creates no item.`)
    }
    if (spell.reagents.some((r) => !(r.item > 0) || !(r.count >= 1)))
      add('error', 'recipes', key, `Ability ${row + 1}: a reagent has no item or no count.`)
  })

  // ── Who can learn it ─────────────────────────────────────────────
  record.races.forEach((row, i) => {
    for (const [column, message] of Object.entries(validateRow(skillRaceClassInfo, row)))
      add('error', 'availability', `r:${i}:${column}`, `Rule ${i + 1}: ${message}`)
    const tier = asNumber(row.skill_tier_id)
    if (crafts && tier > 0 && state.tiers.length && !state.tiers.some((t) => t.id === tier))
      add('warning', 'availability', `r:${i}:skill_tier_id`, `Rule ${i + 1}: tier ${tier} isn’t in SkillTiers.dbc.`)
  })

  return issues
}
