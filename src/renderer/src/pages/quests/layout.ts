import {
  faBookOpen,
  faComments,
  faCrosshairs,
  faGift,
  faIdCard,
  faListCheck,
  faUserGroup
} from '@fortawesome/free-solid-svg-icons'
import {
  QUEST_GIVER_TABLES,
  QUEST_PART_TABLES,
  type QuestGiverKey,
  type QuestPartKey,
  type QuestRecord
} from '@shared/quest/tables'
import { optionalRow } from '../../components/record/addon-tab'
import { rowList } from '../../components/record/row-list'
import type { EditorContext, EditorTab, SectionDef } from '../../components/record/record-editor'
import { h } from '../../lib/dom'

const n = (prefix: string, count: number, ...suffixes: string[]): string[] =>
  Array.from({ length: count }, (_, i) => [prefix + (i + 1), ...suffixes.map((s) => s + (i + 1))]).flat()

/** Key prefixes of the one-row tables, for the editor's "changed" markers and issues. */
export const PART_PREFIX: Record<QuestPartKey, string> = {
  addon: 'a',
  details: 'd',
  requestItems: 'r',
  offerReward: 'o',
  mailSender: 'm'
}

/** Key prefixes of the giver lists; rows are `<prefix>:<index>`. */
export const GIVER_PREFIX: Record<QuestGiverKey, string> = {
  creatureStarters: 'cs',
  creatureEnders: 'ce',
  objectStarters: 'os',
  objectEnders: 'oe'
}

const changed =
  (...keys: (keyof QuestRecord)[]) =>
  (draft: QuestRecord, original: QuestRecord): boolean =>
    keys.some((k) => JSON.stringify(draft[k]) !== JSON.stringify(original[k]))

/**
 * Where every column appears. Each quest_template column is listed exactly once (ID is in the
 * editor header); the other tables have tabs of their own.
 */
export const QUEST_TABS: EditorTab<QuestRecord>[] = [
  {
    id: 'general',
    label: 'General',
    icon: faIdCard,
    sections: [
      { title: 'Quest', columns: ['LogTitle', 'QuestType', 'QuestInfoID', 'QuestSortID'] },
      {
        title: 'Who Can Take It',
        columns: ['QuestLevel', 'MinLevel', 'SuggestedGroupNum', 'TimeAllowed', 'AllowableRaces']
      },
      { title: 'Flags', columns: ['Flags'] }
    ]
  },
  {
    id: 'text',
    label: 'Text',
    icon: faBookOpen,
    sections: [
      { title: 'Quest Log', columns: ['LogDescription', 'QuestDescription'] },
      { title: 'Progress', columns: ['AreaDescription', 'QuestCompletionLog'] },
      { title: 'Objective Lines', columns: n('ObjectiveText', 4) }
    ]
  },
  {
    id: 'objectives',
    label: 'Objectives',
    icon: faCrosshairs,
    sections: [
      { title: 'Kill or Cast On', columns: n('RequiredNpcOrGo', 4, 'RequiredNpcOrGoCount'), perRow: 2 },
      { title: 'Collect Items', columns: n('RequiredItemId', 6, 'RequiredItemCount'), perRow: 2 },
      {
        title: 'Reputation',
        columns: ['RequiredFactionId1', 'RequiredFactionValue1', 'RequiredFactionId2', 'RequiredFactionValue2'],
        perRow: 2
      },
      { title: 'Players', columns: ['RequiredPlayerKills'] },
      { title: 'Quest Drops', columns: n('ItemDrop', 4, 'ItemDropQuantity'), perRow: 2 }
    ]
  },
  {
    id: 'rewards',
    label: 'Rewards',
    icon: faGift,
    sections: [
      {
        title: 'Money & Experience',
        columns: [
          'RewardXPDifficulty',
          'RewardMoney',
          'RewardMoneyDifficulty',
          'RewardBonusMoney',
          'RewardHonor',
          'RewardKillHonor'
        ]
      },
      { title: 'Items', columns: n('RewardItem', 4, 'RewardAmount'), perRow: 2 },
      { title: 'Choice of One Item', columns: n('RewardChoiceItemID', 6, 'RewardChoiceItemQuantity'), perRow: 2 },
      {
        title: 'Reputation',
        columns: [...n('RewardFactionID', 5, 'RewardFactionValue', 'RewardFactionOverride'), 'RewardFactionFlags'],
        perRow: 3
      },
      {
        title: 'Spells, Titles & Points',
        columns: ['RewardSpell', 'RewardDisplaySpell', 'RewardTitle', 'RewardTalents', 'RewardArenaPoints']
      },
      { title: 'Chain', columns: ['RewardNextQuest', 'StartItem'] },
      { title: 'Map Point', columns: ['POIContinent', 'POIx', 'POIy', 'POIPriority'] },
      { title: 'Other', columns: ['Unknown0', 'VerifiedBuild'] }
    ]
  },
  {
    id: 'requirements',
    label: 'Addon',
    icon: faListCheck,
    render: (ctx) => [
      h(
        'p',
        { class: 'tab-intro muted' },
        'quest_template_addon: chains, class and skill requirements, the start spell, the reward mail and special flags.'
      ),
      ...optionalRow(ctx, {
        part: 'addon',
        table: QUEST_PART_TABLES.addon,
        prefix: PART_PREFIX.addon,
        rowLabel: 'addon row',
        empty: 'This quest has no quest_template_addon row.',
        sections: ADDON_SECTIONS
      })
    ],
    isDirty: changed('addon')
  },
  {
    id: 'dialog',
    label: 'Quest Giver',
    icon: faComments,
    render: dialogTab,
    isDirty: changed('details', 'requestItems', 'offerReward', 'mailSender')
  },
  {
    id: 'givers',
    label: 'Start & End',
    icon: faUserGroup,
    render: giversTab,
    isDirty: changed('creatureStarters', 'creatureEnders', 'objectStarters', 'objectEnders')
  }
]

const ADDON_SECTIONS: SectionDef[] = [
  { title: 'Chain', columns: ['PrevQuestID', 'NextQuestID', 'ExclusiveGroup', 'BreadcrumbForQuestId'] },
  { title: 'Who Can Take It', columns: ['MaxLevel', 'AllowableClasses'] },
  {
    title: 'Skill & Reputation',
    columns: [
      'RequiredSkillID',
      'RequiredSkillPoints',
      'RequiredMinRepFaction',
      'RequiredMinRepValue',
      'RequiredMaxRepFaction',
      'RequiredMaxRepValue'
    ],
    perRow: 2
  },
  { title: 'On Accept', columns: ['SourceSpellID', 'ProvidedItemCount'] },
  { title: 'Reward Mail', columns: ['RewardMailTemplateID', 'RewardMailDelay'] },
  { title: 'Special Flags', columns: ['SpecialFlags'] }
]

const emoteColumns = (count: number): string[] => n('Emote', count, 'EmoteDelay')

/** The giver's texts and emotes: quest_details, quest_request_items, quest_offer_reward, quest_mail_sender. */
function dialogTab(ctx: EditorContext<QuestRecord>): Node[] {
  const part = (key: QuestPartKey, title: string, intro: string, sections: SectionDef[]): Node[] => [
    h('h3', { class: 'tab-subtitle' }, title),
    h('p', { class: 'tab-intro muted' }, intro),
    ...optionalRow(ctx, {
      part: key,
      table: QUEST_PART_TABLES[key],
      prefix: PART_PREFIX[key],
      rowLabel: `${QUEST_PART_TABLES[key].name} row`,
      empty: `No ${QUEST_PART_TABLES[key].name} row.`,
      sections
    })
  ]
  return [
    ...part('details', 'Offering the quest', 'quest_details: what the giver does while showing the quest.', [
      { title: 'Emotes', columns: emoteColumns(4), perRow: 2 },
      { title: 'Other', columns: ['VerifiedBuild'] }
    ]),
    ...part('requestItems', 'Coming back', 'quest_request_items: the window asking for the items, before the reward.', [
      { title: 'Text', columns: ['CompletionText'] },
      {
        title: 'Emotes',
        columns: ['EmoteOnComplete', 'EmoteOnCompleteDelay', 'EmoteOnIncomplete', 'EmoteOnIncompleteDelay'],
        perRow: 2
      },
      { title: 'Other', columns: ['VerifiedBuild'] }
    ]),
    ...part('offerReward', 'Reward', 'quest_offer_reward: the reward window.', [
      { title: 'Text', columns: ['RewardText'] },
      { title: 'Emotes', columns: emoteColumns(4), perRow: 2 },
      { title: 'Other', columns: ['VerifiedBuild'] }
    ]),
    ...part(
      'mailSender',
      'Reward mail sender',
      'quest_mail_sender: who the reward mail (Addon → Reward mail) comes from. Without a row: the quest giver.',
      [{ title: 'Sender', columns: ['RewardMailSenderEntry'] }]
    )
  ]
}

/** creature_/gameobject_queststarter and _questender: one row per giver. */
function giversTab(ctx: EditorContext<QuestRecord>): Node[] {
  const list = (key: QuestGiverKey, title: string, noun: string, page: string): HTMLElement =>
    rowList(ctx, {
      pick: key.startsWith('creature') ? 'questGiverCreature' : 'questGiverObject',
      title,
      rows: () => ctx.draft()[key],
      table: QUEST_GIVER_TABLES[key],
      column: 'id',
      prefix: GIVER_PREFIX[key],
      addLabel: `Add ${noun}s`,
      newRow: () => ({ quest: ctx.entry() }),
      opens: page
    })
  return [
    h(
      'p',
      { class: 'tab-intro muted' },
      'Who offers the quest and who takes it back. Creatures need the Quest giver NPC flag and game objects the Quest giver type (2), or they do neither; a warning shows next to those that don’t.'
    ),
    list('creatureStarters', 'Started by creatures', 'creature', 'creatures'),
    list('creatureEnders', 'Ended by creatures', 'creature', 'creatures'),
    list('objectStarters', 'Started by game objects', 'game object', 'gameobjects'),
    list('objectEnders', 'Ended by game objects', 'game object', 'gameobjects')
  ]
}
