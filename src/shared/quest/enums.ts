/**
 * Value lists for the quest tables. Sources: trinitycore.info (database/335/world/quest_template,
 * quest_template_addon) and, where the wiki page is cut off, the TrinityCore source
 * (QuestDef.h: QuestFlags, QuestSpecialFlags).
 */
import { optionList, type Option } from '../schema'

export const QUEST_TYPE = optionList([
  [0, 'Auto-complete', 'Completed as soon as it is accepted: skips objectives and details'],
  [1, 'Disabled', 'Not yet implemented in the core'],
  [2, 'Normal', 'Enabled; does not auto-complete']
])

/** QuestInfo.dbc. */
export const QUEST_INFO = optionList([
  [0, 'None'],
  [1, 'Group'],
  [21, 'Life'],
  [41, 'PvP'],
  [62, 'Raid'],
  [81, 'Dungeon'],
  [82, 'World event'],
  [83, 'Legendary'],
  [84, 'Escort'],
  [85, 'Heroic'],
  [88, 'Raid (10)'],
  [89, 'Raid (25)']
])

export const QUEST_FLAGS = optionList([
  [0x1, 'Stay alive', 'QUEST_FLAGS_STAY_ALIVE: not used currently (meant to fail the quest on death)'],
  [0x2, 'Party accept', 'QUEST_FLAGS_PARTY_ACCEPT: not used currently'],
  [0x4, 'Exploration', 'QUEST_FLAGS_EXPLORATION: not used currently'],
  [0x8, 'Sharable', 'QUEST_FLAGS_SHARABLE: players can share it'],
  [0x10, 'Has condition', 'QUEST_FLAGS_HAS_CONDITION: not used currently'],
  [0x20, 'Hide reward POI', 'QUEST_FLAGS_HIDE_REWARD_POI: not used currently'],
  [0x40, 'Raid', 'QUEST_FLAGS_RAID: can be completed in a raid group'],
  [0x80, 'TBC', 'QUEST_FLAGS_TBC: not used currently'],
  [0x100, 'No money from XP', 'QUEST_FLAGS_NO_MONEY_FROM_XP: not used currently'],
  [0x200, 'Hidden rewards', 'QUEST_FLAGS_HIDDEN_REWARDS: items and money only shown when turning in'],
  [0x400, 'Tracking', 'QUEST_FLAGS_TRACKING: rewarded automatically on completion, never shown in the quest log'],
  [0x800, 'Deprecate reputation', 'QUEST_FLAGS_DEPRECATE_REPUTATION: not used currently'],
  [0x1000, 'Daily', 'QUEST_FLAGS_DAILY: repeatable once a day'],
  [0x2000, 'PvP', 'QUEST_FLAGS_FLAGS_PVP: having it in the log forces the PvP flag'],
  [0x4000, 'Unavailable', 'QUEST_FLAGS_UNAVAILABLE: quests that are not generally available'],
  [0x8000, 'Weekly', 'QUEST_FLAGS_WEEKLY: repeatable once a week'],
  [
    0x10000,
    'Auto-complete',
    'QUEST_FLAGS_AUTOCOMPLETE: client completes it right away when objectives are already done'
  ],
  [0x20000, 'Item in tracker', 'QUEST_FLAGS_DISPLAY_ITEM_IN_TRACKER: shows a usable item in the quest tracker'],
  [0x40000, 'Objective text', 'QUEST_FLAGS_OBJ_TEXT: the objective text is used as the completion text'],
  [0x80000, 'Auto-accept (client)', 'QUEST_FLAGS_AUTO_ACCEPT: known to the client, but no 3.3.5a quest uses it']
])

/** quest_template_addon.SpecialFlags: read by the server only, never sent to the client. */
export const QUEST_SPECIAL_FLAGS = optionList([
  [0x1, 'Repeatable', 'QUEST_SPECIAL_FLAGS_REPEATABLE'],
  [
    0x2,
    'Exploration or event',
    'QUEST_SPECIAL_FLAGS_EXPLORATION_OR_EVENT: completed by exploring an area, a quest-complete spell, an areatrigger or a script'
  ],
  [
    0x4,
    'Auto-accept',
    'QUEST_SPECIAL_FLAGS_AUTO_ACCEPT: accepted automatically (3.3.5a only uses it in starter areas)'
  ],
  [0x8, 'Dungeon Finder', 'QUEST_SPECIAL_FLAGS_DF_QUEST: used by the Dungeon Finder'],
  [0x10, 'Monthly', 'QUEST_SPECIAL_FLAGS_MONTHLY: reset at the start of each month'],
  [0x20, 'Cast objective', 'QUEST_SPECIAL_FLAGS_CAST: the creature/object objectives are spell casts, not kills']
])

/** QuestSort.dbc, for QuestSortID below 0 (the list on the wiki). Positive ids are zones. */
export const QUEST_SORT = optionList([
  [22, 'Seasonal'],
  [24, 'Herbalism'],
  [25, 'Battlegrounds'],
  [41, 'Day of the Dead'],
  [61, 'Warlock'],
  [81, 'Warrior'],
  [82, 'Shaman'],
  [101, 'Fishing'],
  [121, 'Blacksmithing'],
  [141, 'Paladin'],
  [161, 'Mage'],
  [162, 'Rogue'],
  [181, 'Alchemy'],
  [182, 'Leatherworking'],
  [201, 'Engineering'],
  [241, 'Tournament'],
  [261, 'Hunter'],
  [262, 'Priest'],
  [263, 'Druid'],
  [264, 'Tailoring'],
  [304, 'Cooking'],
  [324, 'First Aid'],
  [364, 'Darkmoon Faire'],
  [366, 'Lunar Festival'],
  [369, 'Midsummer'],
  [370, 'Brewfest'],
  [371, 'Inscription'],
  [372, 'Death Knight'],
  [373, 'Jewelcrafting'],
  [374, 'Noblegarden'],
  [375, "Pilgrim's Bounty"],
  [376, 'Love is in the Air']
])

/** QuestFactionReward.dbc: row 1 for positive values, row 2 for negative ones. */
const FACTION_REWARD = [0, 10, 25, 75, 150, 250, 350, 500, 1000, 5]
export const REWARD_FACTION_VALUE: Option[] = [
  ...FACTION_REWARD.slice(1)
    .map((rep, i) => ({
      value: -(i + 1),
      label: `−${rep} reputation`,
      hint: `QuestFactionReward row 2, column ${i + 1}`
    }))
    .reverse(),
  { value: 0, label: 'None' },
  ...FACTION_REWARD.slice(1).map((rep, i) => ({
    value: i + 1,
    label: `+${rep} reputation`,
    hint: `QuestFactionReward row 1, column ${i + 1}`
  }))
]
