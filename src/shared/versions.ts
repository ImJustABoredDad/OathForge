import type { LootTableInfo } from './loot/tables'
import type { EnumPatch, TablePatch } from './plugin-api'
import { col, optionList, type FieldDef } from './schema'

/**
 * The game versions built into the app besides TrinityCore 3.3.5 (what the table definitions and value lists in
 * src/shared describe): AzerothCore. A version is a query set (main/database/queries/<version>.ts) and what differs in its
 * tables and value lists, laid over the 3.3.5 definitions while it is the one selected (Settings → Game Version; see
 * applyBuiltInVersion in schema-overrides.ts). Plain data: both processes and the build read it.
 *
 * A plugin can still bring a version of its own (plugin.json "gameVersion"); it works the same way.
 */

/** The names of a server's three databases. */
export interface VersionDatabases {
  authDatabase: string
  worldDatabase: string
  charactersDatabase: string
}

export interface BuiltInVersion {
  /** What settings.gameVersion.selected holds ('' for TrinityCore). */
  id: string
  name: string
  /** The query set its SQL is in: the file name (without .sql) in every folder of queries, and in a plugin's queries folder. */
  querySet: string
  /** The database names its server uses unless told otherwise. */
  databases: VersionDatabases
  tables: [table: string, patch: TablePatch][]
  enums: [list: string, patch: EnumPatch][]
  /** The loot tables whose rows are told apart by more than their Item: the columns of the key besides Entry. */
  lootRowKeys?: Record<string, string[]>
  /** Loot tables only this version has: tabs on the Loot page while it is selected. */
  lootTables?: LootTableInfo[]
}

export const TRINITYCORE = ''
export const AZEROTHCORE = 'azerothcore'

/** Models a creature can have (creature_template.modelid1–4; creature_template_model.Idx 0–3). */
export const CREATURE_MODELS = 4

const range = (n: number, from = 0): number[] => Array.from({ length: n }, (_, i) => i + from)
const all = (columns: string[], change: Partial<FieldDef>): Record<string, Partial<FieldDef>> =>
  Object.fromEntries(columns.map((c) => [c, change]))

/**
 * AzerothCore, as its current world database has it. Its creatures keep their models in creature_template_model: the
 * editor still shows them as four models (modelid1–4), with a scale and a chance each (modelscale1–4, modelchance1–4);
 * the creature repository reads and writes the rows. Columns that hold the same thing under another name or packed
 * together (npc_text's em…, creature_template_addon's bytes1 and bytes2) keep the 3.3.5 names here and are
 * translated where rows are read and written (main/database/row-codec.ts).
 */
const azerothCore: BuiltInVersion = {
  id: AZEROTHCORE,
  name: 'AzerothCore 3.3.5',
  querySet: 'azerothcore-3.3.5',
  lootRowKeys: { creature: ['Item', 'Reference', 'GroupId'] },
  // Removing the insignia of a player's corpse. Entry is the TeamId of the player who loots (Player::SendLoot).
  lootTables: [
    {
      id: 'player',
      table: 'player_loot_template',
      label: 'Player',
      user: ['faction', 'factions'],
      entries: [
        { entry: 0, name: 'Looted by Alliance players', from: 'Horde player corpses' },
        { entry: 1, name: 'Looted by Horde players', from: 'Alliance player corpses' }
      ]
    }
  ],
  databases: { authDatabase: 'acore_auth', worldDatabase: 'acore_world', charactersDatabase: 'acore_characters' },
  tables: [
    ['creature_template', { remove: ['scale', 'mechanic_immune_mask', 'spell_school_immune_mask', 'StringId'] }],
    ...range(CREATURE_MODELS, 1).map((i): [string, TablePatch] => [
      'creature_template',
      {
        after: `modelid${i}`,
        add: [
          col(`modelscale${i}`, `Model ${i} scale`, 'float', 1, {
            hint: `creature_template_model.DisplayScale: the creature’s size when it uses model ${i} (1 = the model’s own size)`
          }),
          col(`modelchance${i}`, `Model ${i} chance`, 'float', 1, {
            hint: `creature_template_model.Probability: how often model ${i} is picked, compared with the others (1 and 1: half the time each). All at 0: equal chances.`
          })
        ],
        change: {
          [`modelid${i}`]: {
            hint: `creature_template_model.CreatureDisplayID (Idx ${i - 1}): a CreatureDisplayInfo id; also needs a creature_model_info row. One of the set models is picked at random, by its chance.`
          }
        }
      }
    ]),
    [
      'creature_template',
      {
        after: 'speed_run',
        add: [
          col('speed_swim', 'Swim speed', 'float', 1, { hint: '1 = normal swim speed (4.72 yd/s)' }),
          col('speed_flight', 'Flight speed', 'float', 1, { hint: '1 = normal flight speed (7 yd/s)' }),
          col('detection_range', 'Detection range', 'float', 20, {
            hint: 'Yards from which it notices enemies of its own level (20 is normal)'
          })
        ]
      }
    ],
    [
      'creature_template',
      {
        after: 'RegenHealth',
        add: [
          col('CreatureImmunitiesId', 'Immunities', 'i32', 0, {
            control: { kind: 'ref', lookup: 'creatureImmunities' },
            hint: 'creature_immunities.ID: the row with the schools, mechanics, effects and auras it is immune to. 0 = none. Several creatures can share a row.'
          })
        ]
      }
    ],
    ['creature_template_addon', { remove: ['MountCreatureID'] }],
    ['creature_onkill_reputation', { change: all(['RewOnKillRepValue1', 'RewOnKillRepValue2'], { type: 'float' }) }],
    [
      'gameobject_template',
      {
        remove: ['StringId'],
        // Data1 and Data6 are signed.
        change: all(
          range(24)
            .filter((i) => i !== 1 && i !== 6)
            .map((i) => `Data${i}`),
          { type: 'u32' }
        )
      }
    ],
    [
      'item_template',
      {
        remove: ['StatsCount'],
        change: {
          ...all(
            range(10, 1).map((i) => `stat_value${i}`),
            { type: 'i32' }
          ),
          armor: { type: 'u32' },
          ...all(
            ['holy', 'fire', 'nature', 'frost', 'shadow', 'arcane'].map((s) => `${s}_res`),
            { type: 'i16', nullable: true }
          )
        }
      }
    ],
    ['npc_vendor', { change: { maxcount: { type: 'u32' } } }],
    [
      'quest_template',
      {
        remove: ['RewardBonusMoney', 'RewardFactionFlags'],
        after: 'RewardMoney',
        add: [
          col('RewardMoneyDifficulty', 'Money difficulty', 'u32', 0, {
            hint: 'Column of quest_money_reward (1–9): with the player’s level it gives the money, instead of Money. 0 = use Money.'
          })
        ]
      }
    ],
    [
      'quest_template',
      {
        after: 'RequiredItemCount6',
        add: [col('Unknown0', 'Unknown', 'u8', 0, { hint: 'Unknown0: not used by the server' })]
      }
    ],
    ['quest_template_addon', { change: { SpecialFlags: { type: 'u32' }, BreadcrumbForQuestId: { type: 'u32' } } }],
    [
      'quest_request_items',
      {
        remove: ['EmoteOnCompleteDelay', 'EmoteOnIncompleteDelay'],
        change: { VerifiedBuild: { nullable: true, default: null } }
      }
    ],
    ['quest_details', { change: { VerifiedBuild: { nullable: true, default: null } } }],
    ['quest_offer_reward', { change: { VerifiedBuild: { nullable: true, default: null } } }]
  ],
  enums: [
    [
      'creature.FLAGS_EXTRA',
      {
        add: optionList([
          [0x400000, 'Avoid AoE', 'CREATURE_FLAG_EXTRA_AVOID_AOE: ignored by area attacks (triggers, totems)'],
          [0x800000, 'No dodge', 'CREATURE_FLAG_EXTRA_NO_DODGE: its target can’t dodge its attacks'],
          [0x1000000, 'Module', 'CREATURE_FLAG_EXTRA_MODULE: for modules; the core doesn’t use it'],
          [0x2000000, 'Don’t call for help', 'CREATURE_FLAG_EXTRA_DONT_CALL_ASSISTANCE'],
          [0x4000000, 'Ignore calls for help', 'CREATURE_FLAG_EXTRA_IGNORE_ALL_ASSISTANCE_CALLS'],
          [
            0x8000000,
            'Keep the entry’s SmartAI',
            'CREATURE_FLAG_EXTRA_DONT_OVERRIDE_ENTRY_SAI: a spawn with a script of its own runs the entry’s script too'
          ],
          [0x80000000, 'Hard reset', 'CREATURE_FLAG_EXTRA_HARD_RESET: despawns and spawns again when it evades']
        ])
      }
    ],
    ['creature.UNIT_FLAGS2', { remove: [0x200], add: optionList([[0x1000000, 'Unused 6', 'UNIT_FLAG2_UNUSED_6']]) }],
    ['creature.AI_NAME', { remove: ['ScheduledChangeAI'] }],
    [
      'gameobject.GO_FLAGS',
      {
        remove: [0x80],
        add: optionList([
          [0x40, 'Triggered', 'GO_FLAG_TRIGGERED: typically summoned objects, set off by a spell or an event'],
          [0x100, 'Impact', 'GO_FLAG_IMPACT: a destructible building plays an impact effect on each change']
        ])
      }
    ],
    [
      'quest.QUEST_SPECIAL_FLAGS',
      {
        add: optionList([
          [
            0x40,
            'No reputation spillover',
            'QUEST_SPECIAL_FLAGS_NO_REP_SPILLOVER: only the listed factions get reputation, not their allies'
          ],
          [0x80, 'Can fail in any state', 'QUEST_SPECIAL_FLAGS_CAN_FAIL_IN_ANY_STATE'],
          [0x100, 'Not for Loremaster', 'QUEST_SPECIAL_FLAGS_NO_LOREMASTER_COUNT: doesn’t count for the achievement']
        ])
      }
    ]
  ]
}

/** TrinityCore first: '' and what the definitions already describe. */
export const BUILT_IN_VERSIONS: BuiltInVersion[] = [
  {
    id: TRINITYCORE,
    name: 'TrinityCore 3.3.5',
    querySet: 'trinitycore-3.3.5',
    databases: { authDatabase: 'auth', worldDatabase: 'world', charactersDatabase: 'characters' },
    tables: [],
    enums: []
  },
  azerothCore
]

/** The built-in version `id` names; undefined for one a plugin brings. */
export const builtInVersion = (id: string): BuiltInVersion | undefined => BUILT_IN_VERSIONS.find((v) => v.id === id)
