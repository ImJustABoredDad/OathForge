/**
 * Lookups turn ids into names (and let the user search for ids). Some come from the world
 * database, some from the client's DBC files (see Settings → Data Settings).
 */
export type LookupKind =
  // World database
  | 'creature' // creature_template
  | 'gameobject' // gameobject_template
  | 'gameobjectLoot' // gameobject_loot_template
  | 'gameobjectScriptName' // ScriptName values already used in gameobject_template
  | 'item' // item_template, falling back to Item.dbc for client-only items
  | 'lootItem' // item_template only: loot can't use client-only items
  | 'referenceLoot' // reference_loot_template
  | 'quest' // quest_template
  | 'questGiverCreature' // creature_template, warning when it lacks the quest giver NPC flag
  | 'questGiverObject' // gameobject_template, warning when it isn't of type Quest giver
  | 'pageText' // page_text
  | 'broadcastText' // broadcast_text
  | 'npcText' // npc_text
  | 'creatureImmunities' // creature_immunities (AzerothCore; its ids can be below 0)
  | 'gossipMenu' // gossip_menu / gossip_menu_option
  | 'creatureLoot' // creature_loot_template
  | 'pickpocketLoot' // pickpocketing_loot_template
  | 'skinningLoot' // skinning_loot_template
  | 'disenchantLoot' // disenchant_loot_template
  | 'randomEnchant' // item_enchantment_template
  | 'waypointPath' // waypoint_data
  | 'scriptName' // ScriptName values already used in creature_template
  | 'itemScriptName' // ScriptName values already used in item_template
  // DBC files
  | 'faction' // FactionTemplate.dbc → Faction.dbc
  | 'factionId' // Faction.dbc
  | 'display' // CreatureDisplayInfo.dbc → CreatureModelData.dbc, checked against creature_model_info
  | 'itemDisplay' // ItemDisplayInfo.dbc (icon name)
  | 'gameobjectDisplay' // GameObjectDisplayInfo.dbc (model file)
  | 'spell' // Spell.dbc
  | 'emote' // Emotes.dbc
  | 'itemSet' // ItemSet.dbc
  | 'skill' // SkillLine.dbc
  | 'map' // Map.dbc
  | 'area' // AreaTable.dbc
  | 'enchant' // SpellItemEnchantment.dbc
  | 'gemProperties' // GemProperties.dbc → SpellItemEnchantment.dbc
  | 'totemCategory' // TotemCategory.dbc
  | 'itemLimitCategory' // ItemLimitCategory.dbc
  | 'holiday' // Holidays.dbc → HolidayNames.dbc
  | 'questSort' // QuestSort.dbc
  | 'mailTemplate' // MailTemplate.dbc
  | 'extendedCost' // ItemExtendedCost.dbc (vendor prices in honor, arena points, items)
  // DBC database
  | 'charTitle' // chartitles (CharTitles.dbc imported on the DBC page)

export const LOOKUP_TITLES: Record<LookupKind, string> = {
  creature: 'Creature',
  gameobject: 'Game object',
  gameobjectLoot: 'Game object loot',
  gameobjectScriptName: 'Script name',
  item: 'Item',
  lootItem: 'Item',
  referenceLoot: 'Reference loot',
  quest: 'Quest',
  questGiverCreature: 'Creature',
  questGiverObject: 'Game object',
  pageText: 'Page text',
  broadcastText: 'Broadcast text',
  npcText: 'NPC text',
  creatureImmunities: 'Immunities',
  gossipMenu: 'Gossip menu',
  creatureLoot: 'Creature loot',
  pickpocketLoot: 'Pickpocket loot',
  skinningLoot: 'Skinning loot',
  disenchantLoot: 'Disenchant loot',
  randomEnchant: 'Random enchantment',
  waypointPath: 'Waypoint path',
  scriptName: 'Script name',
  itemScriptName: 'Script name',
  faction: 'Faction',
  factionId: 'Faction',
  display: 'Display model',
  itemDisplay: 'Item display',
  gameobjectDisplay: 'Game object display',
  spell: 'Spell',
  emote: 'Emote',
  itemSet: 'Item set',
  skill: 'Skill',
  map: 'Map',
  area: 'Area',
  enchant: 'Enchantment',
  gemProperties: 'Gem properties',
  totemCategory: 'Tool category',
  itemLimitCategory: 'Limit category',
  holiday: 'Holiday',
  questSort: 'Quest sort',
  mailTemplate: 'Mail template',
  extendedCost: 'Extended cost',
  charTitle: 'Title'
}

/** Kinds that only resolve (id → description); every other kind can also be searched. */
export const NOT_SEARCHABLE: ReadonlySet<LookupKind> = new Set<LookupKind>([
  'creatureLoot',
  'pickpocketLoot',
  'skinningLoot',
  'disenchantLoot',
  'randomEnchant',
  'gameobjectLoot'
])

/** Kinds whose ids can be below 0 (0 is still none). */
export const SIGNED_KINDS: ReadonlySet<LookupKind> = new Set<LookupKind>(['creatureImmunities'])

export const isSearchable = (kind: LookupKind): boolean => !NOT_SEARCHABLE.has(kind)

export interface Resolved {
  /** Name or short description; null when the id doesn't exist. */
  label: string | null
  /** Something worth knowing even though the id exists, e.g. "not in creature_model_info". */
  warning?: string
}

import type { Facets } from './item/facets'

/** An item as a list row shows it: name in its quality colour, icon and slot. */
export interface ItemCard {
  id: number
  name: string
  /** item_template.Quality: 0 poor … 7 heirloom. */
  quality: number
  /** Client path of its icon with the extension ("Interface\\Icons\\INV_Sword_04.blp"); null without client data. */
  icon: string | null
  inventoryType: number
  itemLevel: number
  /** item_template.itemset: the set the server counts the item for (0: none). */
  itemSet: number
}

export interface LookupResult {
  id: number | string
  label: string
  detail?: string
  /** Client texture of a small picture for the row (a spell's icon), without the .blp: "Interface\\Icons\\Spell_Holy_Heal". */
  icon?: string
  /** What kind of thing it is, for the picker's filters (items: type, subtype and equipment slot, by name). */
  facets?: Facets
}

export type ResolveResponse = {
  results: Record<string, Resolved>
  /** Set when the data source isn't available, e.g. the DBC folder isn't set. */
  unavailable?: string
}
