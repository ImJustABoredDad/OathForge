/**
 * Value lists for item_template columns. Sources: trinitycore.info (3.3.5 world database)
 * and the TrinityCore source (ItemTemplate.h), which agree for every list below.
 */
import { optionList, type Option } from '../schema'

const list = optionList

export const ITEM_CLASS = list([
  [0, 'Consumable'],
  [1, 'Container'],
  [2, 'Weapon'],
  [3, 'Gem'],
  [4, 'Armor'],
  [5, 'Reagent'],
  [6, 'Projectile'],
  [7, 'Trade goods'],
  [9, 'Recipe'],
  [11, 'Quiver'],
  [12, 'Quest'],
  [13, 'Key'],
  [14, 'Permanent'],
  [15, 'Miscellaneous'],
  [16, 'Glyph']
])

export const WEAPON_SUBCLASS = list([
  [0, 'Axe (1H)'],
  [1, 'Axe (2H)'],
  [2, 'Bow'],
  [3, 'Gun'],
  [4, 'Mace (1H)'],
  [5, 'Mace (2H)'],
  [6, 'Polearm'],
  [7, 'Sword (1H)'],
  [8, 'Sword (2H)'],
  [10, 'Staff'],
  [11, 'Exotic'],
  [12, 'Exotic'],
  [13, 'Fist weapon'],
  [14, 'Miscellaneous (tools)'],
  [15, 'Dagger'],
  [16, 'Thrown'],
  [17, 'Spear'],
  [18, 'Crossbow'],
  [19, 'Wand'],
  [20, 'Fishing pole']
])

/** Subclass choices for each class. */
export const ITEM_SUBCLASS: Record<number, Option[]> = {
  0: list([
    [0, 'Consumable'],
    [1, 'Potion'],
    [2, 'Elixir'],
    [3, 'Flask'],
    [4, 'Scroll'],
    [5, 'Food & drink'],
    [6, 'Item enhancement'],
    [7, 'Bandage'],
    [8, 'Other']
  ]),
  1: list([
    [0, 'Bag'],
    [1, 'Soul bag'],
    [2, 'Herb bag'],
    [3, 'Enchanting bag'],
    [4, 'Engineering bag'],
    [5, 'Gem bag'],
    [6, 'Mining bag'],
    [7, 'Leatherworking bag'],
    [8, 'Inscription bag']
  ]),
  2: WEAPON_SUBCLASS,
  3: list([
    [0, 'Red'],
    [1, 'Blue'],
    [2, 'Yellow'],
    [3, 'Purple'],
    [4, 'Green'],
    [5, 'Orange'],
    [6, 'Meta'],
    [7, 'Simple'],
    [8, 'Prismatic']
  ]),
  4: list([
    [0, 'Miscellaneous'],
    [1, 'Cloth'],
    [2, 'Leather'],
    [3, 'Mail'],
    [4, 'Plate'],
    [6, 'Shield'],
    [7, 'Libram'],
    [8, 'Idol'],
    [9, 'Totem'],
    [10, 'Sigil']
  ]),
  5: list([[0, 'Reagent']]),
  6: list([
    [2, 'Arrow'],
    [3, 'Bullet']
  ]),
  7: list([
    [0, 'Trade goods'],
    [1, 'Parts'],
    [2, 'Explosives'],
    [3, 'Devices'],
    [4, 'Jewelcrafting'],
    [5, 'Cloth'],
    [6, 'Leather'],
    [7, 'Metal & stone'],
    [8, 'Meat'],
    [9, 'Herb'],
    [10, 'Elemental'],
    [11, 'Other'],
    [12, 'Enchanting'],
    [13, 'Materials'],
    [14, 'Armor enchantment'],
    [15, 'Weapon enchantment']
  ]),
  9: list([
    [0, 'Book'],
    [1, 'Leatherworking'],
    [2, 'Tailoring'],
    [3, 'Engineering'],
    [4, 'Blacksmithing'],
    [5, 'Cooking'],
    [6, 'Alchemy'],
    [7, 'First aid'],
    [8, 'Enchanting'],
    [9, 'Fishing'],
    [10, 'Jewelcrafting']
  ]),
  11: list([
    [2, 'Quiver (arrows)'],
    [3, 'Ammo pouch (bullets)']
  ]),
  12: list([[0, 'Quest']]),
  13: list([
    [0, 'Key'],
    [1, 'Lockpick']
  ]),
  14: list([[0, 'Permanent']]),
  15: list([
    [0, 'Junk'],
    [1, 'Reagent'],
    [2, 'Pet'],
    [3, 'Holiday'],
    [4, 'Other'],
    [5, 'Mount']
  ]),
  16: list([
    [1, 'Warrior'],
    [2, 'Paladin'],
    [3, 'Hunter'],
    [4, 'Rogue'],
    [5, 'Priest'],
    [6, 'Death Knight'],
    [7, 'Shaman'],
    [8, 'Mage'],
    [9, 'Warlock'],
    [11, 'Druid']
  ])
}

export const SOUND_OVERRIDE = list([
  [-1, 'None'],
  ...WEAPON_SUBCLASS.map((o): [number, string] => [Number(o.value), o.label])
])

export const QUALITY = list([
  [0, 'Poor (grey)'],
  [1, 'Common (white)'],
  [2, 'Uncommon (green)'],
  [3, 'Rare (blue)'],
  [4, 'Epic (purple)'],
  [5, 'Legendary (orange)'],
  [6, 'Artifact'],
  [7, 'Heirloom', 'Bind to account; also needs the "Bound to account" flag']
])

export const INVENTORY_TYPE = list([
  [0, 'Not equippable'],
  [1, 'Head'],
  [2, 'Neck'],
  [3, 'Shoulders'],
  [4, 'Shirt'],
  [5, 'Chest'],
  [6, 'Waist'],
  [7, 'Legs'],
  [8, 'Feet'],
  [9, 'Wrists'],
  [10, 'Hands'],
  [11, 'Finger'],
  [12, 'Trinket'],
  [13, 'One-hand'],
  [14, 'Shield'],
  [15, 'Ranged (bow)'],
  [16, 'Back'],
  [17, 'Two-hand'],
  [18, 'Bag'],
  [19, 'Tabard'],
  [20, 'Robe'],
  [21, 'Main hand'],
  [22, 'Off hand'],
  [23, 'Held in off-hand'],
  [24, 'Ammo'],
  [25, 'Thrown'],
  [26, 'Ranged (gun, wand)'],
  [27, 'Quiver'],
  [28, 'Relic']
])

export const ITEM_FLAGS = list([
  [0x1, 'No pickup'],
  [0x2, 'Conjured'],
  [0x4, 'Has loot', 'Right-click opens it for loot (item_loot_template)'],
  [0x8, 'Heroic tooltip', 'Green "Heroic" text'],
  [0x10, 'Deprecated', 'Cannot be equipped or used'],
  [0x20, 'Cannot be destroyed', 'Except by a spell'],
  [0x40, 'Player cast', 'Its spells are castable by players'],
  [0x80, 'No equip cooldown', 'No 30 second cooldown after equipping'],
  [0x100, 'Multi-loot quest'],
  [0x200, 'Is wrapper', 'Can wrap other items'],
  [0x400, 'Uses resources'],
  [0x800, 'Multi drop', 'Party loot: looting it does not remove it'],
  [0x1000, 'Refundable', 'Can be returned to the vendor for its extended cost'],
  [0x2000, 'Petition', 'Guild or arena charter'],
  [0x4000, 'Has text', 'Readable'],
  [0x8000, 'No disenchant'],
  [0x10000, 'Real duration'],
  [0x20000, 'No creator'],
  [0x40000, 'Prospectable'],
  [0x80000, 'Unique equipped', 'Only one can be equipped'],
  [0x100000, 'Ignore for auras'],
  [0x200000, 'Usable in arena'],
  [0x400000, 'No durability loss', 'Some thrown weapons'],
  [0x800000, 'Usable when shapeshifted'],
  [0x1000000, 'Quest glow'],
  [0x2000000, 'Hide unusable recipe', 'Only lootable when the player meets the requirements and doesn’t know it'],
  [0x4000000, 'Not usable in arena'],
  [0x8000000, 'Bound to account', 'Needs quality Heirloom'],
  [0x10000000, 'No reagent cost', 'Its spell ignores reagents'],
  [0x20000000, 'Millable'],
  [0x40000000, 'Report to guild chat'],
  [0x80000000, 'No progressive loot']
])

export const ITEM_FLAGS_EXTRA = list([
  [0x1, 'Horde only'],
  [0x2, 'Alliance only'],
  [0x4, 'Extended cost also costs gold', 'With an extended cost, the buy price in gold is also required'],
  [0x8, 'Classify as caster'],
  [0x10, 'Classify as physical'],
  [0x20, 'Everyone can roll need'],
  [0x40, 'No trade bind on acquire'],
  [0x80, 'Can trade bind on acquire'],
  [0x100, 'Can only roll greed'],
  [0x200, 'Caster weapon'],
  [0x400, 'Delete on login'],
  [0x800, 'Internal item'],
  [0x1000, 'No vendor value'],
  [0x2000, 'Show before discovered'],
  [0x4000, 'Override gold cost'],
  [0x8000, 'Ignore rated BG restrictions'],
  [0x10000, 'Not usable in rated BG'],
  [0x20000, 'Battle.net account trade'],
  [0x40000, 'Confirm before use'],
  [0x80000, 'Re-evaluate bonding on transform'],
  [0x100000, 'No transform on charge depletion'],
  [0x200000, 'No alter item visual'],
  [0x400000, 'No source for item visual'],
  [0x800000, 'Ignore quality for item visual source'],
  [0x1000000, 'No durability'],
  [0x2000000, 'Role: tank'],
  [0x4000000, 'Role: healer'],
  [0x8000000, 'Role: damage'],
  [0x10000000, 'Can drop in challenge mode'],
  [0x20000000, 'Never stack in loot UI'],
  [0x40000000, 'Disenchant to loot table'],
  [0x80000000, 'Used in a tradeskill']
])

export const ITEM_FLAGS_CUSTOM = list([
  [0x1, 'Duration in real time', 'The duration keeps ticking while the player is offline'],
  [0x2, 'Ignore quest status', 'No quest status check when it drops'],
  [0x4, 'Follow loot rules', 'Always follows group, master and need-before-greed rules']
])

export const CLASS_MASK = list([
  [0x1, 'Warrior'],
  [0x2, 'Paladin'],
  [0x4, 'Hunter'],
  [0x8, 'Rogue'],
  [0x10, 'Priest'],
  [0x20, 'Death Knight'],
  [0x40, 'Shaman'],
  [0x80, 'Mage'],
  [0x100, 'Warlock'],
  [0x400, 'Druid']
])

export const RACE_MASK = list([
  [0x1, 'Human'],
  [0x2, 'Orc'],
  [0x4, 'Dwarf'],
  [0x8, 'Night Elf'],
  [0x10, 'Undead'],
  [0x20, 'Tauren'],
  [0x40, 'Gnome'],
  [0x80, 'Troll'],
  [0x200, 'Blood Elf'],
  [0x400, 'Draenei']
])

export const HONOR_RANK = list([
  [0, 'None'],
  [1, 'Private / Scout'],
  [2, 'Corporal / Grunt'],
  [3, 'Sergeant / Sergeant'],
  [4, 'Master Sergeant / Senior Sergeant'],
  [5, 'Sergeant Major / First Sergeant'],
  [6, 'Knight / Stone Guard'],
  [7, 'Knight-Lieutenant / Blood Guard'],
  [8, 'Knight-Captain / Legionnaire'],
  [9, 'Knight-Champion / Centurion'],
  [10, 'Lieutenant Commander / Champion'],
  [11, 'Commander / Lieutenant General'],
  [12, 'Marshal / General'],
  [13, 'Field Marshal / Warlord'],
  [14, 'Grand Marshal / High Warlord']
])

export const REPUTATION_RANK = list([
  [0, 'Hated'],
  [1, 'Hostile'],
  [2, 'Unfriendly'],
  [3, 'Neutral'],
  [4, 'Friendly'],
  [5, 'Honored'],
  [6, 'Revered'],
  [7, 'Exalted']
])

export const STAT_TYPE = list([
  [0, 'Mana'],
  [1, 'Health'],
  [3, 'Agility'],
  [4, 'Strength'],
  [5, 'Intellect'],
  [6, 'Spirit'],
  [7, 'Stamina'],
  [12, 'Defense rating'],
  [13, 'Dodge rating'],
  [14, 'Parry rating'],
  [15, 'Block rating'],
  [16, 'Hit rating (melee)'],
  [17, 'Hit rating (ranged)'],
  [18, 'Hit rating (spell)'],
  [19, 'Crit rating (melee)'],
  [20, 'Crit rating (ranged)'],
  [21, 'Crit rating (spell)'],
  [22, 'Hit taken rating (melee)'],
  [23, 'Hit taken rating (ranged)'],
  [24, 'Hit taken rating (spell)'],
  [25, 'Crit taken rating (melee)'],
  [26, 'Crit taken rating (ranged)'],
  [27, 'Crit taken rating (spell)'],
  [28, 'Haste rating (melee)'],
  [29, 'Haste rating (ranged)'],
  [30, 'Haste rating (spell)'],
  [31, 'Hit rating'],
  [32, 'Crit rating'],
  [33, 'Hit taken rating'],
  [34, 'Crit taken rating'],
  [35, 'Resilience rating'],
  [36, 'Haste rating'],
  [37, 'Expertise rating'],
  [38, 'Attack power'],
  [39, 'Ranged attack power'],
  [41, 'Spell healing (deprecated)'],
  [42, 'Spell damage (deprecated)'],
  [43, 'Mana regeneration'],
  [44, 'Armor penetration rating'],
  [45, 'Spell power'],
  [46, 'Health regeneration'],
  [47, 'Spell penetration'],
  [48, 'Block value']
])

export const DAMAGE_SCHOOL = list([
  [0, 'Physical'],
  [1, 'Holy'],
  [2, 'Fire'],
  [3, 'Nature'],
  [4, 'Frost'],
  [5, 'Shadow'],
  [6, 'Arcane']
])

export const AMMO_TYPE = list([
  [0, 'None'],
  [2, 'Arrows'],
  [3, 'Bullets']
])

export const SPELL_TRIGGER = list([
  [0, 'On use', 'Use, after the equip cooldown'],
  [1, 'On equip'],
  [2, 'Chance on hit', 'Uses the procs-per-minute rate'],
  [4, 'Soulstone'],
  [5, 'On use (no delay)', 'Use, without the equip cooldown'],
  [6, 'Learn spell', 'In spell 2, with the generic learn spell in spell 1']
])

export const BONDING = list([
  [0, 'Does not bind'],
  [1, 'Binds when picked up'],
  [2, 'Binds when equipped'],
  [3, 'Binds when used'],
  [4, 'Quest item'],
  [5, 'Quest item (unused)']
])

export const LANGUAGE = list([
  [0, 'None (universal)'],
  [1, 'Orcish'],
  [2, 'Darnassian'],
  [3, 'Taurahe'],
  [6, 'Dwarvish'],
  [7, 'Common'],
  [8, 'Demonic'],
  [9, 'Titan'],
  [10, 'Thalassian'],
  [11, 'Draconic'],
  [12, 'Kalimag'],
  [13, 'Gnomish'],
  [14, 'Troll'],
  [33, 'Gutterspeak'],
  [35, 'Draenei'],
  [36, 'Zombie'],
  [37, 'Gnomish Binary'],
  [38, 'Goblin Binary']
])

export const MATERIAL = list([
  [-1, 'Consumable'],
  [0, 'Not defined'],
  [1, 'Metal'],
  [2, 'Wood'],
  [3, 'Liquid'],
  [4, 'Jewelry'],
  [5, 'Chain'],
  [6, 'Plate'],
  [7, 'Cloth'],
  [8, 'Leather']
])

export const SHEATH = list([
  [0, 'None'],
  [1, 'Two-hand (back, pointing down)'],
  [2, 'Staff (back, pointing up)'],
  [3, 'One-hand (left hip)'],
  [4, 'Shield (back)'],
  [5, 'Tool'],
  [7, 'Off-hand (right hip)']
])

export const SOCKET_COLOR = list([
  [0, 'None'],
  [1, 'Meta'],
  [2, 'Red'],
  [4, 'Yellow'],
  [8, 'Blue']
])

export const BAG_FAMILY = list([
  [0x1, 'Arrows'],
  [0x2, 'Bullets'],
  [0x4, 'Soul shards'],
  [0x8, 'Leatherworking supplies'],
  [0x10, 'Inscription supplies'],
  [0x20, 'Herbs'],
  [0x40, 'Enchanting supplies'],
  [0x80, 'Engineering supplies'],
  [0x100, 'Keys'],
  [0x200, 'Gems'],
  [0x400, 'Mining supplies'],
  [0x800, 'Soulbound equipment'],
  [0x1000, 'Vanity pets'],
  [0x2000, 'Currency tokens'],
  [0x4000, 'Quest items']
])

export const FOOD_TYPE = list([
  [0, 'None'],
  [1, 'Meat'],
  [2, 'Fish'],
  [3, 'Cheese'],
  [4, 'Bread'],
  [5, 'Fungus'],
  [6, 'Fruit'],
  [7, 'Raw meat'],
  [8, 'Raw fish']
])

/** "Epic", without the colour note some quality labels carry. */
export const qualityName = (quality: unknown): string =>
  (QUALITY.find((o) => o.value === quality)?.label ?? '').replace(/ \(.*\)$/, '')
