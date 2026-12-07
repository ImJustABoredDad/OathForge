import { asNumber, asText, validateRow } from '@shared/schema'
import { spell, translationColumns, type SpellIconItem, type SpellRecord } from '@shared/spell/tables'
import type { EditorIssue } from '../../components/record/record-editor'
import { TAB } from './layout'

const TRANSLATED = new Set([
  ...['spell_name', 'spell_subtext', 'spell_desc', 'spell_tooltip'].flatMap((c) => [
    ...translationColumns(c),
    `${c}_flags`
  ])
])
const TEXT = new Set(['spell_name_enus', 'spell_subtext_enus', 'spell_desc_enus', 'spell_tooltip_enus'])

/** Effects that apply an aura: Apply Aura, Persistent Area Aura, the area aura effects (SharedDefines.h). */
const AURA_EFFECTS = new Set([6, 27, 35, 65, 119, 128, 129, 143])

/** The tab a column is on, for issues. */
function tabOf(column: string): string {
  if (TRANSLATED.has(column)) return TAB.translations
  if (TEXT.has(column)) return TAB.spell
  if (/^effect_/.test(column)) return TAB.effects
  if (/^(totem|reagent|equipped)/.test(column)) return TAB.items
  if (/^attributes/.test(column)) return TAB.attributes
  if (/interrupt_flags|^proc_/.test(column)) return TAB.procs
  if (/_icon_id$/.test(column)) return TAB.base
  if (/aura|stance|targets|target_creature|faction|reputation/.test(column)) return TAB.requirements
  return TAB.base
}

/** What the client and server would trip over: bad values, and effects that do nothing. */
export function findSpellIssues(record: SpellRecord, icons: SpellIconItem[]): EditorIssue[] {
  const row = record.template
  const issues: EditorIssue[] = []
  const add = (level: EditorIssue['level'], tab: string, column: string, message: string): void => {
    issues.push({ level, tab, key: `t:${column}`, message })
  }
  for (const [column, message] of Object.entries(validateRow(spell, row))) add('error', tabOf(column), column, message)

  if (!asText(row.spell_name_enus).trim()) add('warning', TAB.spell, 'spell_name_enus', 'The spell has no name.')

  for (let i = 1; i <= 3; i++) {
    const effect = asNumber(row[`effect_${i}`])
    const aura = asNumber(row[`effect_apply_aura_name_${i}`])
    if (AURA_EFFECTS.has(effect) && !aura)
      add('warning', TAB.effects, `effect_apply_aura_name_${i}`, `Effect ${i} applies an aura but none is picked.`)
    else if (!AURA_EFFECTS.has(effect) && aura)
      add(
        'warning',
        TAB.effects,
        `effect_apply_aura_name_${i}`,
        `Effect ${i} has an aura but its effect doesn’t apply one: the aura is ignored.`
      )
    if (effect && !asNumber(row[`effect_implicit_target_a_${i}`]) && !asNumber(row[`effect_implicit_target_b_${i}`]))
      add('warning', TAB.effects, `effect_implicit_target_a_${i}`, `Effect ${i} has no target.`)
  }

  for (let i = 1; i <= 8; i++) {
    const reagent = asNumber(row[`reagent_${i}`])
    const count = asNumber(row[`reagent_count_${i}`])
    if (reagent > 0 && count < 1)
      add('warning', TAB.items, `reagent_count_${i}`, `Reagent ${i} has no count: nothing is used up.`)
    if (reagent <= 0 && count > 0) add('warning', TAB.items, `reagent_${i}`, `Reagent ${i} has a count but no item.`)
  }

  const icon = asNumber(row.spell_icon_id)
  if (icons.length && !icons.some((i) => i.id === icon))
    add('warning', TAB.base, 'spell_icon_id', `Icon ${icon} isn’t in SpellIcon.dbc: the client shows a blank icon.`)
  if (asNumber(row.proc_chance) > 101)
    add('warning', TAB.procs, 'proc_chance', 'Proc chance is above 100% (101 means always).')
  return issues
}
