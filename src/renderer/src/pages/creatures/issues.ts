import {
  creatureEquipTemplate,
  creatureTemplate,
  creatureTemplateAddon,
  type CreatureRecord
} from '@shared/creature/tables'
import { asNumber, validateRow, type Value } from '@shared/schema'
import { tabOfColumn, type EditorIssue } from '../../components/record/record-editor'
import { CREATURE_TABS, EXTRA_PREFIX } from './layout'
import { NPC_FLAG_QUESTGIVER } from '@shared/quest/tables'
import { CREATURE_NOT_GIVER } from './layout'
import {
  creatureOnkillReputation,
  creatureResistances,
  creatureSpells,
  creatureTemplateMovement
} from '@shared/creature/tables'
import type { Row, TableDef } from '@shared/schema'

const DUNGEON_BOSS = 0x10000000
const TAMEABLE = 0x1

/** Errors block saving; warnings are things the server will complain about or that look wrong. */
export function findIssues(record: CreatureRecord): EditorIssue[] {
  const questIssues: EditorIssue[] =
    (record.questStarts.length || record.questEnds.length) && !(asNumber(record.template.npcflag) & NPC_FLAG_QUESTGIVER)
      ? [{ level: 'warning', message: CREATURE_NOT_GIVER, tab: 'general', key: 't:npcflag' }]
      : []
  return [...findTemplateIssues(record), ...questIssues, ...findExtraIssues(record)]
}

/** The creature's other tables (Spells, Movement & rep tabs); warnings follow ObjectMgr's loaders. */
function findExtraIssues(record: CreatureRecord): EditorIssue[] {
  const issues: EditorIssue[] = []
  const check = (table: TableDef, row: Row | null, prefix: string, tab: string): void => {
    if (!row) return
    for (const [column, message] of Object.entries(validateRow(table, row)))
      issues.push({ level: 'error', message, tab, key: `${prefix}:${column}` })
  }
  check(creatureSpells, record.spells, EXTRA_PREFIX.spells, 'spells')
  check(creatureResistances, record.resistances, EXTRA_PREFIX.resistances, 'spells')
  check(creatureTemplateMovement, record.movement, EXTRA_PREFIX.movement, 'extra')
  check(creatureOnkillReputation, record.onkillReputation, EXTRA_PREFIX.onkillReputation, 'extra')

  const rep = record.onkillReputation
  if (rep) {
    for (const i of [1, 2]) {
      const faction = asNumber(rep[`RewOnKillRepFaction${i}`])
      if (!faction && asNumber(rep[`RewOnKillRepValue${i}`]))
        issues.push({
          level: 'warning',
          message: `Reputation ${i} has an amount but no faction: nothing is given.`,
          tab: 'extra',
          key: `${EXTRA_PREFIX.onkillReputation}:RewOnKillRepFaction${i}`
        })
      if (faction && !asNumber(rep[`RewOnKillRepValue${i}`]))
        issues.push({
          level: 'warning',
          message: `Faction ${i} is set but its reputation is 0.`,
          tab: 'extra',
          key: `${EXTRA_PREFIX.onkillReputation}:RewOnKillRepValue${i}`
        })
    }
    if (asNumber(rep.TeamDependent) && !(asNumber(rep.RewOnKillRepFaction1) && asNumber(rep.RewOnKillRepFaction2)))
      issues.push({
        level: 'warning',
        message: 'By team is on but only one faction is set: players of the other team get nothing.',
        tab: 'extra',
        key: `${EXTRA_PREFIX.onkillReputation}:TeamDependent`
      })
  }
  const move = record.movement
  if (move && asNumber(move.Rooted) === 1 && asNumber(record.template.MovementType) !== 0)
    issues.push({
      level: 'warning',
      message: 'Rooted, but its movement type (Stats → Movement) makes it wander or follow a path.',
      tab: 'extra',
      key: `${EXTRA_PREFIX.movement}:Rooted`
    })
  return issues
}

function findTemplateIssues(record: CreatureRecord): EditorIssue[] {
  const issues: EditorIssue[] = []
  const t = record.template

  for (const [column, message] of Object.entries(validateRow(creatureTemplate, t)))
    issues.push({ level: 'error', message, tab: tabOfColumn(CREATURE_TABS, column), key: `t:${column}` })
  if (typeof t.name === 'string' && !t.name.trim())
    issues.push({ level: 'error', message: 'Name is required.', tab: 'general', key: 't:name' })
  if (asNumber(t.minlevel) > asNumber(t.maxlevel))
    issues.push({ level: 'error', message: 'Min level is higher than max level.', tab: 'general', key: 't:minlevel' })
  if (asNumber(t.mingold) > asNumber(t.maxgold))
    issues.push({ level: 'error', message: 'Min money is higher than max money.', tab: 'loot', key: 't:mingold' })

  if (![t.modelid1, t.modelid2, t.modelid3, t.modelid4].some((m) => asNumber(m) > 0))
    issues.push({
      level: 'warning',
      message: 'No model set: the server will not load this creature.',
      tab: 'general',
      key: 't:modelid1'
    })
  // AzerothCore has a scale for each model.
  for (const i of [1, 2, 3, 4])
    if (asNumber(t[`modelid${i}`]) > 0 && t[`modelscale${i}`] !== undefined && asNumber(t[`modelscale${i}`]) <= 0)
      issues.push({
        level: 'warning',
        message: `Model ${i} has a scale of ${asNumber(t[`modelscale${i}`])}: the server uses 1.`,
        tab: 'general',
        key: `t:modelscale${i}`
      })
  if (asNumber(t.faction) === 0)
    issues.push({ level: 'warning', message: 'Faction 0 does not exist.', tab: 'general', key: 't:faction' })
  if (asNumber(t.unit_class) === 0)
    issues.push({
      level: 'warning',
      message: 'No class set; the server logs a warning.',
      tab: 'general',
      key: 't:unit_class'
    })
  if ((asNumber(t.flags_extra) & DUNGEON_BOSS) !== 0)
    issues.push({
      level: 'warning',
      message: 'The Dungeon boss extra flag is set by the core; in the database it causes a startup error.',
      tab: 'flags',
      key: 't:flags_extra'
    })
  if ((asNumber(t.type_flags) & TAMEABLE) !== 0 && asNumber(t.family) === 0)
    issues.push({ level: 'warning', message: 'Tameable creatures need a family.', tab: 'general', key: 't:family' })
  if (t.AIName && t.ScriptName)
    issues.push({
      level: 'warning',
      message: 'Both AI and script name are set; the script name wins.',
      tab: 'loot',
      key: 't:ScriptName'
    })

  if (record.addon) {
    for (const [column, message] of Object.entries(validateRow(creatureTemplateAddon, record.addon)))
      issues.push({ level: 'error', message: `Addon: ${message}`, tab: 'addon', key: `a:${column}` })
  }

  const seen = new Set<Value>()
  record.equipment.forEach((row, index) => {
    for (const [column, message] of Object.entries(validateRow(creatureEquipTemplate, row)))
      issues.push({ level: 'error', message: `Equipment: ${message}`, tab: 'equipment', key: `e:${index}:${column}` })
    if (row.ID === 0)
      issues.push({
        level: 'error',
        message: 'Equipment set numbers start at 1.',
        tab: 'equipment',
        key: `e:${index}:ID`
      })
    else if (seen.has(row.ID))
      issues.push({
        level: 'error',
        message: `Two equipment sets are number ${row.ID}.`,
        tab: 'equipment',
        key: `e:${index}:ID`
      })
    seen.add(row.ID)
  })

  return issues
}
