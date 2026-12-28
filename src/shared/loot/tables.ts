/**
 * The 12 *_loot_template tables, plus the ones only a game version has (AzerothCore's player_loot_template). They all have the same columns; they differ in what
 * Entry points to. Rules come from trinitycore.info and LootMgr.cpp (LootStoreItem::IsValid).
 */
import type { FieldDef, Option, Row, TableDef } from '../schema'

export type LootTableId =
  | 'creature'
  | 'gameobject'
  | 'item'
  | 'reference'
  | 'disenchant'
  | 'pickpocketing'
  | 'skinning'
  | 'fishing'
  | 'prospecting'
  | 'milling'
  | 'mail'
  | 'spell'
  | 'player' // AzerothCore only

export interface LootTableInfo {
  id: LootTableId
  table: string
  /** Short tab label. */
  label: string
  /** Singular/plural of what uses an entry ("creature"/"creatures"). */
  user: [string, string]
  /** The only entries the server asks for, when they are fixed ones instead of another table's ids. */
  entries?: LootTableEntry[]
}

/** An entry whose meaning is fixed by the server. */
export interface LootTableEntry {
  entry: number
  /** What the lists call it. */
  name: string
  /** What it drops from. */
  from: string
}

/** The loot tables of the game version selected: applyBuiltInVersion adds and removes the ones only that version has. */
export const LOOT_TABLES: LootTableInfo[] = [
  {
    id: 'creature',
    table: 'creature_loot_template',
    label: 'Creature',
    user: ['creature', 'creatures']
  },
  {
    id: 'gameobject',
    table: 'gameobject_loot_template',
    label: 'Game Object',
    user: ['game object', 'game objects']
  },
  {
    id: 'item',
    table: 'item_loot_template',
    label: 'Item',
    user: ['item', 'items']
  },
  {
    id: 'reference',
    table: 'reference_loot_template',
    label: 'Reference',
    user: ['referencing row', 'referencing rows']
  },
  {
    id: 'disenchant',
    table: 'disenchant_loot_template',
    label: 'Disenchant',
    user: ['item', 'items']
  },
  {
    id: 'pickpocketing',
    table: 'pickpocketing_loot_template',
    label: 'Pickpocket',
    user: ['creature', 'creatures']
  },
  {
    id: 'skinning',
    table: 'skinning_loot_template',
    label: 'Skinning',
    user: ['creature', 'creatures']
  },
  {
    id: 'fishing',
    table: 'fishing_loot_template',
    label: 'Fishing',
    user: ['area', 'areas']
  },
  {
    id: 'prospecting',
    table: 'prospecting_loot_template',
    label: 'Prospecting',
    user: ['item', 'items']
  },
  {
    id: 'milling',
    table: 'milling_loot_template',
    label: 'Milling',
    user: ['item', 'items']
  },
  {
    id: 'mail',
    table: 'mail_loot_template',
    label: 'Mail',
    user: ['sender', 'senders']
  },
  {
    id: 'spell',
    table: 'spell_loot_template',
    label: 'Spell',
    user: ['spell', 'spells']
  }
]

export const lootTableInfo = (id: LootTableId): LootTableInfo => LOOT_TABLES.find((t) => t.id === id)!
/** The lowest entry the table can have: 1, unless one of its fixed entries is 0. */
export const lootMinEntry = (info: LootTableInfo): number => Math.min(1, ...(info.entries ?? []).map((e) => e.entry))

/**
 * What tells two rows of an entry apart: the Item, or whatever a game version's table has in its primary key besides
 * Entry (AzerothCore's creature loot: Item, Reference and GroupId). Set by applyBuiltInVersion.
 */
export const LOOT_ROW_KEYS: Partial<Record<LootTableId, string[]>> = {}
export const lootRowKey = (id: LootTableId): string[] => LOOT_ROW_KEYS[id] ?? ['Item']
/** The row's own key within its entry, as one text to compare. */
export const lootKeyOf = (id: LootTableId, row: Row): string =>
  lootRowKey(id)
    .map((column) => Number(row[column]) || 0)
    .join('-')

export const LOOT_MODE: Option[] = [
  { value: 0x1, label: 'Default', short: 'D', hint: 'LOOT_MODE_DEFAULT: normal loot' },
  { value: 0x2, label: 'Hard mode 1', short: 'H1', hint: 'LOOT_MODE_HARD_MODE_1' },
  { value: 0x4, label: 'Hard mode 2', short: 'H2', hint: 'LOOT_MODE_HARD_MODE_2' },
  { value: 0x8, label: 'Hard mode 3', short: 'H3', hint: 'LOOT_MODE_HARD_MODE_3' },
  { value: 0x10, label: 'Hard mode 4', short: 'H4', hint: 'LOOT_MODE_HARD_MODE_4' },
  { value: 0x8000, label: 'Junk fish', short: 'J', hint: 'LOOT_MODE_JUNK_FISH' }
]

const col = (field: FieldDef): FieldDef => field

/** One loot row. Entry and Item together are the primary key. */
export const lootTemplate: TableDef = {
  name: 'loot_template',
  key: ['Entry', 'Item'],
  fields: [
    col({ column: 'Entry', label: 'Entry', type: 'u32', default: 0, readonly: true }),
    col({
      column: 'Item',
      label: 'Item',
      type: 'u32',
      default: 0,
      control: { kind: 'ref', lookup: 'lootItem' },
      hint: 'item_template entry. On a reference row it isn’t used, but must still be unique; use the reference id.'
    }),
    col({
      column: 'Reference',
      label: 'Reference',
      type: 'u32',
      default: 0,
      control: { kind: 'ref', lookup: 'referenceLoot' },
      hint: 'reference_loot_template entry to include. 0 = this row is a normal item.'
    }),
    col({
      column: 'Chance',
      label: 'Chance %',
      type: 'float',
      default: 100,
      hint: 'Percent chance. 0 only inside a group (the item shares what is left of the group). On a reference: chance the whole reference is used.'
    }),
    col({
      column: 'QuestRequired',
      label: 'Quest',
      type: 'i8',
      default: 0,
      control: { kind: 'bool' },
      hint: 'Only drops for players on a quest that needs the item. Ignored on reference rows.'
    }),
    col({
      column: 'LootMode',
      label: 'Loot mode',
      type: 'u16',
      default: 1,
      control: { kind: 'flags', options: LOOT_MODE },
      hint: 'Which loot modes the row drops in. 0 = never drops. Leave at Default unless a script switches modes.'
    }),
    col({
      column: 'GroupId',
      label: 'Group',
      type: 'u8',
      default: 0,
      hint: '0 = no group. At most one item of a group drops. Must be below 128.'
    }),
    col({
      column: 'MinCount',
      label: 'Min',
      type: 'u8',
      default: 1,
      hint: 'Minimum stack that drops. Must be at least 1.'
    }),
    col({
      column: 'MaxCount',
      label: 'Max',
      type: 'u8',
      default: 1,
      hint: 'Maximum stack that drops. On a reference row: how many times the reference is rolled.'
    }),
    col({ column: 'Comment', label: 'Comment', type: 'text', default: null, nullable: true, maxLength: 255 })
  ]
}

/** All rows of one Entry in one loot table. */
export interface LootRecord {
  entry: number
  /** Name of what uses the entry (creature, item, quest…), or ''. */
  name: string
  /** How many sources use it (creatures with this lootid, rows referencing it…). */
  users: number
  rows: Row[]
}

export interface LootListItem {
  entry: number
  name: string
  rows: number
  users: number
}

export interface LootUsage {
  /** Up to a few names of what uses the entry. */
  users: string[]
  userCount: number
  /** For reference entries: rows in other loot tables that include it. */
  referencedBy: { table: string; rows: number }[]
}
