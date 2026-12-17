/** item_template, column by column, matching the TrinityCore 3.3.5 world database. */
import { col, type FieldDef, type Row, type TableDef } from '../schema'
import * as E from './enums'

const stats = (): FieldDef[] =>
  Array.from({ length: 10 }, (_, i) => [
    col(`stat_type${i + 1}`, `Stat ${i + 1}`, 'u8', 0, { control: { kind: 'select', options: E.STAT_TYPE } }),
    col(`stat_value${i + 1}`, `Value ${i + 1}`, 'i16', 0)
  ]).flat()

const spells = (): FieldDef[] =>
  Array.from({ length: 5 }, (_, i) => {
    const n = i + 1
    return [
      col(`spellid_${n}`, 'Spell', 'i32', 0, { control: { kind: 'ref', lookup: 'spell' } }),
      col(`spelltrigger_${n}`, 'Trigger', 'u8', 0, { control: { kind: 'select', options: E.SPELL_TRIGGER } }),
      col(`spellcharges_${n}`, 'Charges', 'i16', 0, {
        hint: '0 = unlimited. Negative: the item is destroyed after that many uses. Positive: the spell stops after that many uses.'
      }),
      col(`spellppmRate_${n}`, 'Procs per minute', 'float', 0, { hint: 'Only for "Chance on hit"' }),
      col(`spellcooldown_${n}`, 'Cooldown (ms)', 'i32', -1, { hint: '-1 uses the spell’s own cooldown' }),
      col(`spellcategory_${n}`, 'Category', 'u16', 0, { hint: 'SpellCategory.dbc id' }),
      col(`spellcategorycooldown_${n}`, 'Category cooldown (ms)', 'i32', -1, {
        hint: 'Cooldown for other spells in the category. -1 uses the default.'
      })
    ]
  }).flat()

const sockets = (): FieldDef[] =>
  Array.from({ length: 3 }, (_, i) => [
    col(`socketColor_${i + 1}`, `Socket ${i + 1}`, 'i8', 0, { control: { kind: 'select', options: E.SOCKET_COLOR } }),
    col(`socketContent_${i + 1}`, `Socket ${i + 1} content`, 'i32', 0, {
      hint: 'Meaning unclear (the wiki is unsure); usually 0'
    })
  ]).flat()

const resistances = (): FieldDef[] =>
  (['holy', 'fire', 'nature', 'frost', 'shadow', 'arcane'] as const).map((school) =>
    col(`${school}_res`, `${school[0]!.toUpperCase()}${school.slice(1)} resistance`, 'u8', 0)
  )

export const itemTemplate: TableDef = {
  name: 'item_template',
  key: ['entry'],
  fields: [
    col('entry', 'Entry', 'u32', 0, { readonly: true }),
    col('class', 'Class', 'u8', 0, { control: { kind: 'select', options: E.ITEM_CLASS } }),
    col('subclass', 'Subclass', 'u8', 0, {
      control: { kind: 'dependentSelect', dependsOn: 'class', optionsBy: E.ITEM_SUBCLASS }
    }),
    col('SoundOverrideSubclass', 'Impact sound', 'i8', -1, {
      control: { kind: 'select', options: E.SOUND_OVERRIDE },
      hint: 'Use the hit sound of this weapon type instead of its own'
    }),
    col('name', 'Name', 'text', '', { maxLength: 255 }),
    col('displayid', 'Display', 'u32', 0, {
      control: { kind: 'ref', lookup: 'itemDisplay' },
      hint: 'ItemDisplayInfo.dbc id: icon and model'
    }),
    col('Quality', 'Quality', 'u8', 0, { control: { kind: 'select', options: E.QUALITY } }),
    col('Flags', 'Flags', 'u32', 0, { control: { kind: 'flags', options: E.ITEM_FLAGS } }),
    col('FlagsExtra', 'Extra flags', 'u32', 0, { control: { kind: 'flags', options: E.ITEM_FLAGS_EXTRA } }),
    col('BuyCount', 'Buy stack', 'u8', 1, {
      hint: 'How many a vendor sells at once. Limited vendors restock this many each time.'
    }),
    col('BuyPrice', 'Buy price', 'i64', 0, { control: { kind: 'money' }, hint: 'In copper' }),
    col('SellPrice', 'Sell price', 'u32', 0, { control: { kind: 'money' }, hint: 'In copper. 0 = cannot be sold.' }),
    col('InventoryType', 'Equip slot', 'u8', 0, { control: { kind: 'select', options: E.INVENTORY_TYPE } }),
    col('AllowableClass', 'Classes', 'i32', -1, {
      control: { kind: 'flags', options: E.CLASS_MASK, all: { value: -1, label: 'All classes' } }
    }),
    col('AllowableRace', 'Races', 'i32', -1, {
      control: { kind: 'flags', options: E.RACE_MASK, all: { value: -1, label: 'All races' } },
      hint: 'Alliance = 1101, Horde = 690'
    }),
    col('ItemLevel', 'Item level', 'u16', 0),
    col('RequiredLevel', 'Required level', 'u8', 0),
    col('RequiredSkill', 'Required skill', 'u16', 0, { control: { kind: 'ref', lookup: 'skill' } }),
    col('RequiredSkillRank', 'Skill rank', 'u16', 0),
    col('requiredspell', 'Required spell', 'u32', 0, { control: { kind: 'ref', lookup: 'spell' } }),
    col('requiredhonorrank', 'Honor rank', 'u32', 0, { control: { kind: 'select', options: E.HONOR_RANK } }),
    col('RequiredCityRank', 'City rank', 'u32', 0, { hint: 'Unknown or unused' }),
    col('RequiredReputationFaction', 'Reputation faction', 'u16', 0, {
      control: { kind: 'ref', lookup: 'factionId' },
      hint: 'Faction.dbc id (the server reads it as a faction, not a faction template)'
    }),
    col('RequiredReputationRank', 'Reputation rank', 'u16', 0, {
      control: { kind: 'select', options: E.REPUTATION_RANK }
    }),
    col('maxcount', 'Max owned', 'i32', 0, { hint: '0 = unlimited' }),
    col('stackable', 'Stack size', 'i32', 1, { nullable: true }),
    col('ContainerSlots', 'Bag slots', 'u8', 0),
    col('StatsCount', 'Stats used', 'u8', 0, { hint: 'How many stat slots are used (max 10)' }),
    ...stats(),
    col('ScalingStatDistribution', 'Scaling distribution', 'i16', 0, {
      hint: 'ScalingStatDistribution.dbc id, for level-scaling (heirloom) stats'
    }),
    col('ScalingStatValue', 'Scaling value', 'u32', 0, { hint: 'Column mask in ScalingStatValues.dbc' }),
    col('dmg_min1', 'Min damage', 'float', 0),
    col('dmg_max1', 'Max damage', 'float', 0),
    col('dmg_type1', 'Damage school', 'u8', 0, { control: { kind: 'select', options: E.DAMAGE_SCHOOL } }),
    col('dmg_min2', 'Bonus min damage', 'float', 0),
    col('dmg_max2', 'Bonus max damage', 'float', 0),
    col('dmg_type2', 'Bonus damage school', 'u8', 0, { control: { kind: 'select', options: E.DAMAGE_SCHOOL } }),
    col('armor', 'Armor', 'u16', 0),
    ...resistances(),
    col('delay', 'Speed (ms)', 'u16', 1000, { hint: 'Milliseconds between swings' }),
    col('ammo_type', 'Ammo', 'u8', 0, { control: { kind: 'select', options: E.AMMO_TYPE } }),
    col('RangedModRange', 'Range modifier', 'float', 0, { hint: 'Bows, guns and crossbows; Blizzard items use 100' }),
    ...spells(),
    col('bonding', 'Binding', 'u8', 0, { control: { kind: 'select', options: E.BONDING } }),
    col('description', 'Description', 'text', '', { maxLength: 255, hint: 'Orange text at the bottom of the tooltip' }),
    col('PageText', 'Page text', 'u32', 0, {
      control: { kind: 'ref', lookup: 'pageText' },
      hint: 'page_text shown when the item is read'
    }),
    col('LanguageID', 'Language', 'u8', 0, { control: { kind: 'select', options: E.LANGUAGE } }),
    col('PageMaterial', 'Page material', 'u8', 0, { hint: 'PageTextMaterial.dbc id: page background' }),
    col('startquest', 'Starts quest', 'u32', 0, { control: { kind: 'ref', lookup: 'quest' } }),
    col('lockid', 'Lock', 'u32', 0, { hint: 'Lock.dbc id' }),
    col('Material', 'Material', 'i8', 0, {
      control: { kind: 'select', options: E.MATERIAL },
      hint: 'Sound when moved in bags'
    }),
    col('sheath', 'Sheath', 'u8', 0, { control: { kind: 'select', options: E.SHEATH } }),
    col('RandomProperty', 'Random property', 'i32', 0, {
      control: { kind: 'ref', lookup: 'randomEnchant' },
      hint: 'item_enchantment_template entry ("of the Bear"). Cannot be used together with Random suffix.'
    }),
    col('RandomSuffix', 'Random suffix', 'u32', 0, {
      control: { kind: 'ref', lookup: 'randomEnchant' },
      hint: 'item_enchantment_template entry. Cannot be used together with Random property.'
    }),
    col('block', 'Block value', 'u32', 0),
    col('itemset', 'Item set', 'u32', 0, { control: { kind: 'ref', lookup: 'itemSet' } }),
    col('MaxDurability', 'Durability', 'u16', 0),
    col('area', 'Area', 'u32', 0, {
      control: { kind: 'ref', lookup: 'area' },
      hint: 'The item is destroyed when the player leaves this zone'
    }),
    col('Map', 'Map', 'i16', 0, {
      control: { kind: 'ref', lookup: 'map' },
      hint: 'The item is destroyed when the player leaves this map'
    }),
    col('BagFamily', 'Bag family', 'i32', 0, {
      control: { kind: 'flags', options: E.BAG_FAMILY },
      hint: 'What a special bag can hold, or which special bags can hold this item'
    }),
    col('TotemCategory', 'Tool category', 'i32', 0, {
      control: { kind: 'ref', lookup: 'totemCategory' },
      hint: 'This item works as the tool (totem, rod…) spells of this category need'
    }),
    ...sockets(),
    col('socketBonus', 'Socket bonus', 'i32', 0, {
      control: { kind: 'ref', lookup: 'enchant' },
      hint: 'Enchantment applied when every socket has a matching gem'
    }),
    col('GemProperties', 'Gem properties', 'i32', 0, {
      control: { kind: 'ref', lookup: 'gemProperties' },
      hint: 'Makes this item a gem (class Gem)'
    }),
    col('RequiredDisenchantSkill', 'Disenchant skill', 'i16', -1, {
      hint: 'Enchanting skill needed to disenchant. -1 = cannot be disenchanted.'
    }),
    col('ArmorDamageModifier', 'Bonus armor', 'float', 0),
    col('duration', 'Duration (s)', 'u32', 0, { hint: 'Seconds until the item disappears. 0 = forever.' }),
    col('ItemLimitCategory', 'Limit category', 'i16', 0, { control: { kind: 'ref', lookup: 'itemLimitCategory' } }),
    col('HolidayId', 'Holiday', 'u32', 0, {
      control: { kind: 'ref', lookup: 'holiday' },
      hint: 'The item is destroyed when this holiday isn’t active'
    }),
    col('ScriptName', 'Script name', 'text', '', {
      maxLength: 64,
      control: { kind: 'text', suggest: 'itemScriptName' }
    }),
    col('DisenchantID', 'Disenchant loot', 'u32', 0, {
      control: { kind: 'ref', lookup: 'disenchantLoot' },
      hint: 'disenchant_loot_template entry'
    }),
    col('FoodType', 'Pet food', 'u8', 0, { control: { kind: 'select', options: E.FOOD_TYPE } }),
    col('minMoneyLoot', 'Min money inside', 'u32', 0, { control: { kind: 'money' } }),
    col('maxMoneyLoot', 'Max money inside', 'u32', 0, { control: { kind: 'money' } }),
    col('flagsCustom', 'Custom flags', 'u32', 0, { control: { kind: 'flags', options: E.ITEM_FLAGS_CUSTOM } }),
    col('VerifiedBuild', 'Verified build', 'i32', null, {
      nullable: true,
      hint: 'TrinityDB marker: 0 = not parsed, >0 = parsed from that client build, -1 = placeholder, negative build = parsed then edited by hand'
    })
  ]
}

export interface ItemRecord {
  template: Row
}

export interface ItemListItem {
  entry: number
  name: string
  Quality: number
  ItemLevel: number
  RequiredLevel: number
  class: number
  subclass: number
  InventoryType: number
}

export function itemListItem({ template: t }: ItemRecord): ItemListItem {
  return {
    entry: Number(t.entry),
    name: String(t.name ?? ''),
    Quality: Number(t.Quality),
    ItemLevel: Number(t.ItemLevel),
    RequiredLevel: Number(t.RequiredLevel),
    class: Number(t.class),
    subclass: Number(t.subclass),
    InventoryType: Number(t.InventoryType)
  }
}

export interface ItemUsage {
  /** Rows in each *_loot_template that drop this item (only tables with rows are listed). */
  loot: { table: string; rows: number }[]
  vendors: number
  creatureEquipment: number
}

/** Values for a new item, on top of the column defaults. */
export const NEW_ITEM_OVERRIDES: Row = { Quality: 1 }

export const ITEM_LIST_COLUMNS = [
  'entry',
  'name',
  'Quality',
  'ItemLevel',
  'RequiredLevel',
  'class',
  'subclass',
  'InventoryType'
]
