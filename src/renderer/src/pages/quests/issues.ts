import {
  QUEST_GIVER_TABLES,
  QUEST_PART_TABLES,
  questTemplate,
  type QuestRecord,
  GAMEOBJECT_TYPE_QUESTGIVER,
  NPC_FLAG_QUESTGIVER,
  type QuestGiverKey
} from '@shared/quest/tables'
import { asNumber, asText, validateRow } from '@shared/schema'
import { tabOfColumn, type EditorIssue } from '../../components/record/record-editor'
import { GIVER_PREFIX, PART_PREFIX, QUEST_TABS } from './layout'

const PART_TAB: Record<keyof typeof QUEST_PART_TABLES, string> = {
  addon: 'requirements',
  details: 'dialog',
  requestItems: 'dialog',
  offerReward: 'dialog',
  mailSender: 'dialog'
}

/**
 * Errors block saving; warnings are what ObjectMgr::LoadQuests logs at startup (TrinityCore
 * source), or what makes the quest impossible to do or turn in.
 */
export function findIssues(record: QuestRecord): EditorIssue[] {
  const issues: EditorIssue[] = []
  const t = record.template
  const tabOf = (column: string): string => tabOfColumn(QUEST_TABS, column)
  const warn = (column: string, message: string): void => {
    issues.push({ level: 'warning', message, tab: tabOf(column), key: `t:${column}` })
  }

  for (const [column, message] of Object.entries(validateRow(questTemplate, t)))
    issues.push({ level: 'error', message, tab: tabOf(column), key: `t:${column}` })
  for (const key of Object.keys(QUEST_PART_TABLES) as (keyof typeof QUEST_PART_TABLES)[]) {
    const row = record[key]
    if (!row) continue
    for (const [column, message] of Object.entries(validateRow(QUEST_PART_TABLES[key], row)))
      issues.push({ level: 'error', message, tab: PART_TAB[key], key: `${PART_PREFIX[key]}:${column}` })
  }
  for (const key of Object.keys(QUEST_GIVER_TABLES) as (keyof typeof QUEST_GIVER_TABLES)[]) {
    const seen = new Set<number>()
    record[key].forEach((row, i) => {
      const id = asNumber(row.id)
      const where = `${GIVER_PREFIX[key]}:${i}:id`
      if (id <= 0)
        issues.push({
          level: 'error',
          message: `${QUEST_GIVER_TABLES[key].name}: pick who it is.`,
          tab: 'givers',
          key: where
        })
      else if (seen.has(id))
        issues.push({
          level: 'error',
          message: `${QUEST_GIVER_TABLES[key].name}: ${id} is listed twice.`,
          tab: 'givers',
          key: where
        })
      seen.add(id)
    })
  }

  if (!asText(t.LogTitle).trim())
    issues.push({ level: 'error', message: 'The quest needs a title.', tab: 'general', key: 't:LogTitle' })

  // Pairs of id and count (ObjectMgr::LoadQuests).
  const pair = (id: string, count: string, what: string): void => {
    const hasId = asNumber(t[id]) !== 0
    const n = asNumber(t[count])
    if (hasId && n === 0)
      warn(
        count,
        `${what} is set but its count is 0: the server reports it${what.startsWith('Reward') ? '' : ' and the quest can’t be done'}.`
      )
    if (!hasId && n !== 0) warn(id, `${count} is ${n} but ${id} is empty.`)
  }
  for (let i = 1; i <= 4; i++) pair(`RequiredNpcOrGo${i}`, `RequiredNpcOrGoCount${i}`, `Creature/object ${i}`)
  for (let i = 1; i <= 6; i++) pair(`RequiredItemId${i}`, `RequiredItemCount${i}`, `Collect item ${i}`)
  for (let i = 1; i <= 4; i++) pair(`RewardItem${i}`, `RewardAmount${i}`, `Reward item ${i}`)
  for (let i = 1; i <= 6; i++) pair(`RewardChoiceItemID${i}`, `RewardChoiceItemQuantity${i}`, `Reward choice ${i}`)
  for (let i = 1; i <= 4; i++)
    if (!asNumber(t[`ItemDrop${i}`]) && asNumber(t[`ItemDropQuantity${i}`]))
      warn(`ItemDrop${i}`, `Drop max ${i} is set but Drop item ${i} is empty.`)

  for (const i of [1, 2])
    if (!asNumber(t[`RequiredFactionId${i}`]) && asNumber(t[`RequiredFactionValue${i}`]))
      warn(`RequiredFactionValue${i}`, `Reputation ${i} value has no effect without a faction.`)
  for (let i = 1; i <= 5; i++) {
    const faction = asNumber(t[`RewardFactionID${i}`])
    if (!faction && (asNumber(t[`RewardFactionValue${i}`]) || asNumber(t[`RewardFactionOverride${i}`])))
      warn(`RewardFactionID${i}`, `Reputation reward ${i} has an amount but no faction.`)
  }

  const flags = asNumber(t.Flags)
  if (flags & 0x400)
    for (let i = 1; i <= 6; i++)
      if (asNumber(t[`RewardChoiceItemID${i}`]))
        warn(
          `RewardChoiceItemID${i}`,
          'Choice items can’t be given by a Tracking quest (flag 0x400): nobody sees the choice.'
        )
  if (flags & 0x1000 && flags & 0x8000) warn('Flags', 'Daily and Weekly are both set.')

  const addon = record.addon
  if (addon) {
    const a = (column: string, message: string): void => {
      issues.push({ level: 'warning', message, tab: 'requirements', key: `${PART_PREFIX.addon}:${column}` })
    }
    if (!asNumber(addon.RequiredMinRepFaction) && asNumber(addon.RequiredMinRepValue))
      a('RequiredMinRepValue', 'Min reputation has no effect without its faction.')
    if (!asNumber(addon.RequiredMaxRepFaction) && asNumber(addon.RequiredMaxRepValue))
      a('RequiredMaxRepValue', 'Max reputation has no effect without its faction.')
    if (
      asNumber(addon.RequiredMinRepFaction) &&
      asNumber(addon.RequiredMinRepFaction) === asNumber(addon.RequiredMaxRepFaction) &&
      asNumber(addon.RequiredMaxRepValue) <= asNumber(addon.RequiredMinRepValue)
    )
      a('RequiredMaxRepValue', 'Max reputation is not above min reputation: the quest can’t be taken.')
    if (asNumber(addon.MaxLevel) && asNumber(addon.MaxLevel) < asNumber(t.MinLevel))
      a('MaxLevel', 'Max level is below the min level: nobody can take the quest.')
    if (asNumber(t.StartItem) && !asNumber(addon.ProvidedItemCount))
      a('ProvidedItemCount', 'There is a start item but Provided item count is 0 (the server gives 1 and reports it).')
    if (!asNumber(t.StartItem) && asNumber(addon.ProvidedItemCount))
      a('ProvidedItemCount', 'Provided item count is set but there is no start item.')
    if (asNumber(addon.RequiredSkillPoints) && !asNumber(addon.RequiredSkillID))
      a('RequiredSkillID', 'Skill points are set but no skill.')
    if (asNumber(addon.BreadcrumbForQuestId) && asNumber(addon.NextQuestID))
      a('NextQuestID', 'A breadcrumb quest should not unlock a next quest.')
    if (record.mailSender && !asNumber(addon.RewardMailTemplateID))
      issues.push({
        level: 'warning',
        message: 'There is a mail sender but no reward mail (Addon → Mail template).',
        tab: 'dialog',
        key: `${PART_PREFIX.mailSender}:RewardMailSenderEntry`
      })
  } else if (asNumber(t.StartItem)) {
    warn(
      'StartItem',
      'There is a start item but no addon row with Provided item count: the server gives 1 and reports it.'
    )
  }

  const info = record.giverInfo
  if (info) {
    const giverWarn = (key: QuestGiverKey, role: string, bad: (id: number) => string | null): void =>
      record[key].forEach((row, i) => {
        const problem = bad(asNumber(row.id))
        if (problem)
          issues.push({
            level: 'warning',
            message: `${problem}: it won’t ${role} the quest.`,
            tab: 'givers',
            key: `${GIVER_PREFIX[key]}:${i}:id`
          })
      })
    const creature = (id: number): string | null =>
      id in info.creatures && !(info.creatures[id]! & NPC_FLAG_QUESTGIVER)
        ? `Creature ${id} has no Quest giver NPC flag`
        : null
    const object = (id: number): string | null =>
      id in info.objects && info.objects[id] !== GAMEOBJECT_TYPE_QUESTGIVER
        ? `Game object ${id} isn’t of type Quest giver (2)`
        : null
    giverWarn('creatureStarters', 'offer', creature)
    giverWarn('creatureEnders', 'take back', creature)
    giverWarn('objectStarters', 'offer', object)
    giverWarn('objectEnders', 'take back', object)
  }

  if (!record.creatureStarters.length && !record.objectStarters.length && !asNumber(t.StartItem))
    issues.push({
      level: 'warning',
      message: 'Nobody starts this quest (Start & end tab), and it has no start item.',
      tab: 'givers'
    })
  if (!record.creatureEnders.length && !record.objectEnders.length && !(flags & 0x400))
    issues.push({
      level: 'warning',
      message: 'Nobody ends this quest: it can’t be turned in (Start & end tab).',
      tab: 'givers'
    })
  return issues
}
