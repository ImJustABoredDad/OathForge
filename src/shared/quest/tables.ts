/**
 * The quest tables, column by column, matching the TrinityCore 3.3.5 world database
 * (sql/base/dev/world_database.sql), with the meanings from trinitycore.info.
 */
import { CLASS_MASK, RACE_MASK } from '../item/enums'
import { col, type FieldDef, type Row, type TableDef } from '../schema'
import * as E from './enums'

const verifiedBuild = (nullable: boolean): FieldDef =>
  col('VerifiedBuild', 'Verified build', 'i32', nullable ? null : 0, {
    nullable,
    hint: 'TrinityDB marker: 0 = not parsed, >0 = parsed from that client build, -1 = placeholder, negative build = parsed then edited by hand'
  })

const TEXT = { maxLength: 16777215, nullable: true, control: { kind: 'text', multiline: true } } as const
const PLACEHOLDERS =
  ' Placeholders: $N name, $R race, $C class, $B new line, $Gmale:female; by gender (lower-case r/c write it in lower case).'

const repeat = <T>(n: number, make: (i: number) => T[]): T[] => Array.from({ length: n }, (_, i) => make(i + 1)).flat()

export const questTemplate: TableDef = {
  name: 'quest_template',
  key: ['ID'],
  fields: [
    col('ID', 'ID', 'u32', 0, { readonly: true }),
    col('QuestType', 'Type', 'u8', 2, { control: { kind: 'select', options: E.QUEST_TYPE } }),
    col('QuestLevel', 'Quest level', 'i16', 1, {
      hint: 'Full XP up to 5 levels above it. -1: the player’s own level is used for the XP.'
    }),
    col('MinLevel', 'Min level', 'u8', 0, { hint: 'Lowest level that can take the quest' }),
    col('QuestSortID', 'Zone or sort', 'i16', 0, {
      control: { kind: 'ref', lookup: 'area', negative: 'questSort' },
      hint: 'Where the quest log lists it. Above 0: a zone (AreaTable). Below 0: a QuestSort (profession, class, holiday), as a negative id.'
    }),
    col('QuestInfoID', 'Kind', 'u16', 0, {
      control: { kind: 'select', options: E.QUEST_INFO },
      hint: 'QuestInfo.dbc: the tag shown next to the title (Group, Dungeon, Raid…)'
    }),
    col('SuggestedGroupNum', 'Suggested players', 'u8', 0, { hint: 'Recommended group size; 0 = solo' }),
    col('RequiredFactionId1', 'Reputation 1 faction', 'u16', 0, {
      control: { kind: 'ref', lookup: 'factionId' },
      hint: 'Objective: reach this reputation with the faction'
    }),
    col('RequiredFactionValue1', 'Reputation 1 value', 'i32', 0, {
      hint: 'Reputation to reach: 3000 Friendly, 9000 Honored, 21000 Revered, 42000 Exalted'
    }),
    col('RequiredFactionId2', 'Reputation 2 faction', 'u16', 0, { control: { kind: 'ref', lookup: 'factionId' } }),
    col('RequiredFactionValue2', 'Reputation 2 value', 'i32', 0),
    col('RewardNextQuest', 'Next quest', 'u32', 0, {
      control: { kind: 'ref', lookup: 'quest' },
      hint: 'Offered by the quest giver right after this one is turned in (a chain)'
    }),
    col('RewardXPDifficulty', 'XP difficulty', 'u8', 0, {
      hint: 'Column of QuestXP.dbc (0–9); with the quest level it gives the XP. 0 = no XP.'
    }),
    col('RewardMoney', 'Money', 'i32', 0, {
      control: { kind: 'money' },
      hint: 'Copper given on completion. Below 0: copper the player must pay to complete it.'
    }),
    col('RewardBonusMoney', 'Money at level 80', 'u32', 0, {
      control: { kind: 'money' },
      hint: 'Copper given instead of XP to a level 80 character'
    }),
    col('RewardDisplaySpell', 'Shown spell', 'u32', 0, {
      control: { kind: 'ref', lookup: 'spell' },
      hint: 'Shown as the reward in the quest log; not cast when Reward spell is set'
    }),
    col('RewardSpell', 'Reward spell', 'i32', 0, {
      control: { kind: 'ref', lookup: 'spell' },
      hint: 'Cast on the player on completion (a learn spell or a buff)'
    }),
    col('RewardHonor', 'Honor', 'i32', 0),
    col('RewardKillHonor', 'Kill honor', 'float', 0, { hint: 'Honor as a number of honorable kills' }),
    col('StartItem', 'Start item', 'u32', 0, {
      control: { kind: 'ref', lookup: 'item' },
      hint: 'Given when the quest is accepted, taken away if it is abandoned (how many: Provided item count)'
    }),
    col('Flags', 'Flags', 'u32', 0, { control: { kind: 'flags', options: E.QUEST_FLAGS } }),
    col('RequiredPlayerKills', 'Player kills', 'u8', 0, { hint: 'Players to kill' }),
    ...repeat(4, (i) => [
      col(`RewardItem${i}`, `Item ${i}`, 'u32', 0, { control: { kind: 'ref', lookup: 'item' } }),
      col(`RewardAmount${i}`, `Count ${i}`, 'u16', 0)
    ]),
    ...repeat(4, (i) => [
      col(`ItemDrop${i}`, `Drop item ${i}`, 'u32', 0, {
        control: { kind: 'ref', lookup: 'item' },
        hint: 'Needed for the quest but not an objective of its own: the server lets it drop while the quest is active'
      }),
      col(`ItemDropQuantity${i}`, `Drop max ${i}`, 'u16', 0, { hint: 'How many can be picked up' })
    ]),
    ...repeat(6, (i) => [
      col(`RewardChoiceItemID${i}`, `Choice ${i}`, 'u32', 0, { control: { kind: 'ref', lookup: 'item' } }),
      col(`RewardChoiceItemQuantity${i}`, `Count ${i}`, 'u16', 0)
    ]),
    col('POIContinent', 'Map', 'u16', 0, {
      control: { kind: 'ref', lookup: 'map' },
      hint: 'Map of the point shown on the world map while the quest is active'
    }),
    col('POIx', 'Point X', 'float', 0),
    col('POIy', 'Point Y', 'float', 0),
    col('POIPriority', 'Point priority', 'u32', 0, { hint: 'Only sent to the client' }),
    col('RewardTitle', 'Title', 'u8', 0, { control: { kind: 'ref', lookup: 'charTitle' }, hint: 'CharTitles id' }),
    col('RewardTalents', 'Talent points', 'u8', 0),
    col('RewardArenaPoints', 'Arena points', 'u16', 0),
    ...repeat(5, (i) => [
      col(`RewardFactionID${i}`, `Faction ${i}`, 'u16', 0, { control: { kind: 'ref', lookup: 'factionId' } }),
      col(`RewardFactionValue${i}`, `Amount ${i}`, 'i32', 0, {
        control: { kind: 'select', options: E.REWARD_FACTION_VALUE },
        hint: 'A column of QuestFactionReward.dbc (positive gain, negative loss); used when Exact is 0'
      }),
      col(`RewardFactionOverride${i}`, `Exact ${i}`, 'i32', 0, {
        hint: 'Exact reputation times 100 (40000 = 400 reputation); 0 = use Amount'
      })
    ]),
    col('RewardFactionFlags', 'Reputation mask', 'u32', 0, { hint: 'Only sent to the client' }),
    col('TimeAllowed', 'Time limit', 'u32', 0, { hint: 'Seconds to complete it; 0 = no limit' }),
    col('AllowableRaces', 'Races', 'u32', 0, {
      control: { kind: 'flags', options: RACE_MASK },
      hint: 'None ticked = every race'
    }),
    col('LogTitle', 'Title', 'text', null, { ...TEXT, control: { kind: 'text' } }),
    col('LogDescription', 'Objectives', 'text', null, {
      ...TEXT,
      hint: 'The short objective summary in the quest log.' + PLACEHOLDERS
    }),
    col('QuestDescription', 'Description', 'text', null, {
      ...TEXT,
      hint: 'The story text the quest giver says.' + PLACEHOLDERS
    }),
    col('AreaDescription', 'Area objective', 'text', null, {
      ...TEXT,
      hint: 'Objective line for something completed elsewhere (explore an area, an event)'
    }),
    col('QuestCompletionLog', 'Completion log', 'text', null, {
      ...TEXT,
      hint: 'Shown in the log once the objectives are done, e.g. “Return to <NPC> at <Location> in <Zone>.”'
    }),
    ...repeat(4, (i) => [
      col(`RequiredNpcOrGo${i}`, `Creature/object ${i}`, 'i32', 0, {
        control: { kind: 'ref', lookup: 'creature', negative: 'gameobject' },
        hint: 'Above 0: creature to kill (or cast on, with the Cast objective special flag). Below 0: game object to cast on, as a negative entry.'
      }),
      col(`RequiredNpcOrGoCount${i}`, `Count ${i}`, 'u16', 0)
    ]),
    ...repeat(6, (i) => [
      col(`RequiredItemId${i}`, `Item ${i}`, 'u32', 0, { control: { kind: 'ref', lookup: 'item' } }),
      col(`RequiredItemCount${i}`, `Count ${i}`, 'u16', 0)
    ]),
    ...repeat(4, (i) => [
      col(`ObjectiveText${i}`, `Objective text ${i}`, 'text', null, {
        ...TEXT,
        control: { kind: 'text' },
        hint: 'Replaces the quest log line of creature/object objective ' + i
      })
    ]),
    verifiedBuild(true)
  ]
}

export const questTemplateAddon: TableDef = {
  name: 'quest_template_addon',
  key: ['ID'],
  fields: [
    col('ID', 'ID', 'u32', 0, { readonly: true }),
    col('MaxLevel', 'Max level', 'u8', 0, { hint: 'Highest level that can take the quest; 0 = no limit' }),
    col('AllowableClasses', 'Classes', 'u32', 0, {
      control: { kind: 'flags', options: CLASS_MASK },
      hint: 'None ticked = every class'
    }),
    col('SourceSpellID', 'Spell on accept', 'u32', 0, {
      control: { kind: 'ref', lookup: 'spell' },
      hint: 'Cast on the player when the quest starts (a buff or a learn spell)'
    }),
    col('PrevQuestID', 'Previous quest', 'i32', 0, {
      control: { kind: 'ref', lookup: 'quest', negative: 'quest' },
      hint: 'Above 0: must be completed first. Below 0 (negative id): must be in the quest log (active) to take this one.'
    }),
    col('NextQuestID', 'Next quest', 'u32', 0, {
      control: { kind: 'ref', lookup: 'quest' },
      hint: 'Only needed when the next quest’s Previous quest isn’t enough to tell the order'
    }),
    col('ExclusiveGroup', 'Exclusive group', 'i32', 0, {
      hint: 'Same number on several quests. Above 0: only one of them can be done. Below 0: all must be done before a quest that follows them.'
    }),
    col('BreadcrumbForQuestId', 'Breadcrumb for', 'i32', 0, {
      control: { kind: 'ref', lookup: 'quest' },
      hint: 'This quest only leads the player to that quest (in a new zone)'
    }),
    col('RewardMailTemplateID', 'Mail template', 'u32', 0, {
      control: { kind: 'ref', lookup: 'mailTemplate' },
      hint: 'MailTemplate.dbc id; the items of its mail_loot_template entry are mailed on completion'
    }),
    col('RewardMailDelay', 'Mail delay', 'u32', 0, { hint: 'Seconds before the mail is sent' }),
    col('RequiredSkillID', 'Skill', 'u16', 0, { control: { kind: 'ref', lookup: 'skill' } }),
    col('RequiredSkillPoints', 'Skill points', 'u16', 0),
    col('RequiredMinRepFaction', 'Min reputation faction', 'u16', 0, { control: { kind: 'ref', lookup: 'factionId' } }),
    col('RequiredMinRepValue', 'Min reputation', 'i32', 0, {
      hint: 'At least this reputation: 3000 Friendly, 9000 Honored, 21000 Revered, 42000 Exalted'
    }),
    col('RequiredMaxRepFaction', 'Max reputation faction', 'u16', 0, { control: { kind: 'ref', lookup: 'factionId' } }),
    col('RequiredMaxRepValue', 'Max reputation', 'i32', 0, { hint: 'Below this reputation' }),
    col('ProvidedItemCount', 'Provided item count', 'u8', 0, { hint: 'How many of the Start item are given' }),
    col('SpecialFlags', 'Special flags', 'u8', 0, { control: { kind: 'flags', options: E.QUEST_SPECIAL_FLAGS } })
  ]
}

const emotes = (count: number): FieldDef[] =>
  repeat(count, (i) => [
    col(`Emote${i}`, `Emote ${i}`, 'u16', 0, { control: { kind: 'ref', lookup: 'emote' } }),
    col(`EmoteDelay${i}`, `Delay ${i}`, 'u32', 0, { hint: 'Milliseconds before this emote' })
  ])

/** The quest giver's emotes when showing the quest. */
export const questDetails: TableDef = {
  name: 'quest_details',
  key: ['ID'],
  fields: [col('ID', 'ID', 'u32', 0, { readonly: true }), ...emotes(4), verifiedBuild(false)]
}

/** The window asking for the items, at the quest ender. */
export const questRequestItems: TableDef = {
  name: 'quest_request_items',
  key: ['ID'],
  fields: [
    col('ID', 'ID', 'u32', 0, { readonly: true }),
    col('CompletionText', 'Text', 'text', null, {
      ...TEXT,
      hint: 'What the quest ender says when the player comes back (item delivery quests).' + PLACEHOLDERS
    }),
    col('EmoteOnComplete', 'Emote when done', 'u16', 0, { control: { kind: 'ref', lookup: 'emote' } }),
    col('EmoteOnCompleteDelay', 'Delay when done', 'u32', 0, { hint: 'Milliseconds' }),
    col('EmoteOnIncomplete', 'Emote when not done', 'u16', 0, { control: { kind: 'ref', lookup: 'emote' } }),
    col('EmoteOnIncompleteDelay', 'Delay when not done', 'u32', 0, { hint: 'Milliseconds' }),
    verifiedBuild(false)
  ]
}

/** The reward window, at the quest ender. */
export const questOfferReward: TableDef = {
  name: 'quest_offer_reward',
  key: ['ID'],
  fields: [
    col('ID', 'ID', 'u32', 0, { readonly: true }),
    col('RewardText', 'Text', 'text', null, {
      ...TEXT,
      hint: 'What the quest ender says when handing out the reward.' + PLACEHOLDERS
    }),
    ...emotes(4),
    verifiedBuild(false)
  ]
}

export const questMailSender: TableDef = {
  name: 'quest_mail_sender',
  key: ['QuestId'],
  fields: [
    col('QuestId', 'Quest', 'u32', 0, { readonly: true }),
    col('RewardMailSenderEntry', 'Mail sender', 'u32', 0, {
      control: { kind: 'ref', lookup: 'creature' },
      hint: 'The creature named as the sender of the reward mail (without a row: the quest giver)'
    })
  ]
}

/** Seen from the quest: the giver is picked, the quest is fixed. The lookup warns when the giver can't give quests. */
const giverTable = (name: string, lookup: 'creature' | 'gameobject'): TableDef => ({
  name,
  key: ['id', 'quest'],
  fields: [
    col('id', lookup === 'creature' ? 'Creature' : 'Game object', 'u32', 0, {
      control: { kind: 'ref', lookup: lookup === 'creature' ? 'questGiverCreature' : 'questGiverObject' }
    }),
    col('quest', 'Quest', 'u32', 0, { readonly: true })
  ]
})

/** Seen from the creature or game object: the quest is picked, the giver is fixed. */
const questOfGiverTable = (name: string): TableDef => ({
  name,
  key: ['id', 'quest'],
  fields: [
    col('id', 'Giver', 'u32', 0, { readonly: true }),
    col('quest', 'Quest', 'u32', 0, { control: { kind: 'ref', lookup: 'quest' } })
  ]
})

/** The quests a creature starts and ends (Creatures page, Quests tab). */
export const CREATURE_QUEST_TABLES = {
  questStarts: questOfGiverTable('creature_queststarter'),
  questEnds: questOfGiverTable('creature_questender')
} as const satisfies Record<string, TableDef>

/** The quests a game object starts and ends (Game Objects page, Quests tab). */
export const GAMEOBJECT_QUEST_TABLES = {
  questStarts: questOfGiverTable('gameobject_queststarter'),
  questEnds: questOfGiverTable('gameobject_questender')
} as const satisfies Record<string, TableDef>

export type GiverQuestKey = keyof typeof CREATURE_QUEST_TABLES

/** UNIT_NPC_FLAG_QUESTGIVER: a creature without it neither offers nor takes quests. */
export const NPC_FLAG_QUESTGIVER = 0x2
/** GAMEOBJECT_TYPE_QUESTGIVER. */
export const GAMEOBJECT_TYPE_QUESTGIVER = 2

/** The tables of one row per quest (or none), keyed by the quest id. */
export const QUEST_PART_TABLES = {
  addon: questTemplateAddon,
  details: questDetails,
  requestItems: questRequestItems,
  offerReward: questOfferReward,
  mailSender: questMailSender
} as const satisfies Record<string, TableDef>

/** Who starts and who ends the quest: rows of (id, quest). */
export const QUEST_GIVER_TABLES = {
  creatureStarters: giverTable('creature_queststarter', 'creature'),
  creatureEnders: giverTable('creature_questender', 'creature'),
  objectStarters: giverTable('gameobject_queststarter', 'gameobject'),
  objectEnders: giverTable('gameobject_questender', 'gameobject')
} as const satisfies Record<string, TableDef>

export type QuestPartKey = keyof typeof QUEST_PART_TABLES
export type QuestGiverKey = keyof typeof QUEST_GIVER_TABLES

/** A quest with every table this editor covers. A null part means the quest has no row there. */
export type QuestRecord = { template: Row } & Record<QuestPartKey, Row | null> &
  Record<QuestGiverKey, Row[]> & {
    /**
     * Read with the quest, never written: npcflag of each starting/ending creature and type of
     * each game object, for the "can't give quests" checks.
     */
    giverInfo?: { creatures: Record<number, number>; objects: Record<number, number> }
  }

export interface QuestListItem {
  entry: number
  name: string
  level: number
  minLevel: number
  /** QuestSortID: zone (above 0) or negative QuestSort id. */
  sort: number
}

export interface QuestUsage {
  /** Other quests that point at this one. */
  linked: { id: number; title: string; how: string }[]
}

/** Values for a new quest: a normal, sharable level 1 quest. */
export const NEW_QUEST_OVERRIDES: Row = {
  QuestType: 2,
  QuestLevel: 1,
  MinLevel: 1,
  Flags: 0x8,
  LogDescription: '',
  QuestDescription: '',
  AreaDescription: '',
  QuestCompletionLog: '',
  ObjectiveText1: '',
  ObjectiveText2: '',
  ObjectiveText3: '',
  ObjectiveText4: ''
}
