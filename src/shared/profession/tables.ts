/**
 * Professions and their recipes, as three DBC tables in the DBC database (DBCTool's layouts):
 *
 * - `skillline` (SkillLine.dbc): the skill itself (Blacksmithing, Cooking…), its category and icon.
 * - `skilllineability` (SkillLineAbility.dbc): the spells that belong to a skill. For a crafting
 *   skill these are its recipes: the spell is what the player casts to craft, the row says at which
 *   skill value it turns orange, yellow, green and grey, and how it is learned.
 * - `skillraceclassinfo` (SkillRaceClassInfo.dbc): which races and classes can have the skill, and
 *   which SkillTiers.dbc row gives its ranks (Apprentice 75, Journeyman 150…).
 *
 * Layouts: SkillLineEntry, SkillLineAbilityEntry and SkillRaceClassInfoEntry in DBCStructure.h (3.3.5).
 */
import { col, optionList, type Option, type Row, type TableDef } from '../schema'
import { localized } from '../dbc-fields'

/** SkillCategory (SharedDefines.h) and SkillLineCategory.dbc: which tab of the skills window a skill is in. */
export const SKILL_CATEGORIES: Option[] = optionList([
  [5, 'Attributes'],
  [6, 'Weapon skills'],
  [7, 'Class skills'],
  [8, 'Armor proficiencies'],
  [9, 'Secondary skills', 'Cooking, First Aid, Fishing, Riding: learned beside the two primary professions'],
  [10, 'Languages'],
  [11, 'Professions', 'Primary professions: a character has two of them (the server’s limit is a config option)'],
  [12, 'Not displayed']
])

export const CATEGORY_PROFESSION = 11
export const CATEGORY_SECONDARY = 9

/** How a character gets the ability (AbilityLearnType in DBCEnums.h; 0 means it has to be taught). */
export const ACQUIRE_METHODS: Option[] = optionList([
  [
    0,
    'Taught',
    'Not learned by the skill: a trainer, a recipe item, a quest or a command has to teach the spell. The usual way for recipes.'
  ],
  [
    1,
    'At skill value',
    'Learned on its own when the skill reaches the Orange value (LearnSkillRewardedSpells), and forgotten again if the skill drops below it.'
  ],
  [2, 'With the skill', 'Learned together with the skill, whatever its value (Player::LearnSpell).']
])

/** SkillRaceClassInfoFlags (DBCEnums.h). */
export const SKILL_FLAGS: Option[] = optionList([
  [0x2, 'No skill-up message'],
  [0x10, 'Always max value', 'The skill starts at its maximum for the character’s level or rank'],
  [0x20, 'Can be unlearned', 'The skill can be abandoned in the skills window'],
  [0x80, 'Sort by skill', 'The spellbook also sorts the skill’s spells by skill id'],
  [0x100, 'Not trainable'],
  [0x400, 'Single value', 'The skill always shows 1 (a display flag)']
])

/** Races and classes as bit masks (1 << (id − 1)), as the skill tables use them. */
export const RACES: Option[] = optionList([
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

export const CLASSES: Option[] = optionList([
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

export const skillLine: TableDef = {
  name: 'skillline',
  key: ['id'],
  fields: [
    col('id', 'ID', 'u32', 0, {
      readonly: true,
      hint: 'The skill id: skill_… tables, npc_trainer, item requirements (RequiredSkill) and .setskill use it.'
    }),
    col('category', 'Category', 'u32', CATEGORY_PROFESSION, {
      hint: 'Which part of the skills window it is listed under. Only Professions and Secondary skills have crafting recipes.',
      control: { kind: 'select', options: SKILL_CATEGORIES }
    }),
    col('cost', 'Cost', 'u32', 0, { hint: 'Skill field 2. Unused by the 3.3.5 server (it uses SkillTiers).' }),
    ...localized('name', 'Name', 'The skill’s name in the skills window and in “Requires <skill>” texts.'),
    ...localized('desc', 'Description', 'Shown in the skills window under the name.'),
    col('icon_id', 'Icon', 'u32', 0, {
      hint: 'SpellIcon.dbc id, the skill’s icon (the same as the icon of its spells).'
    }),
    ...localized(
      'verb',
      'Verb',
      'What the skill is called while crafting, e.g. “Smelting” (shown in the cast bar of tradeskill windows).'
    ),
    col('can_link', 'Can link', 'u32', 0, {
      hint: '1: the player can link the skill’s recipe list into chat (professions with a crafting window).',
      control: { kind: 'bool' }
    })
  ]
}

export const skillLineAbility: TableDef = {
  name: 'skilllineability',
  key: ['id'],
  fields: [
    col('id', 'ID', 'u32', 0, { readonly: true }),
    col('skill_line', 'Skill', 'u32', 0, {
      hint: 'The skill (skillline.id) this spell belongs to.',
      control: { kind: 'ref', lookup: 'skill' }
    }),
    col('spell_id', 'Spell', 'u32', 0, {
      hint: 'The spell: what the player casts to craft the item (Spell.dbc).'
    }),
    col('required_races', 'Races', 'u32', 0, {
      hint: 'Races that can learn it (none ticked = all).',
      control: { kind: 'flags', options: RACES }
    }),
    col('required_classes', 'Classes', 'u32', 0, {
      hint: 'Classes that can learn it (none ticked = all).',
      control: { kind: 'flags', options: CLASSES }
    }),
    col('excluded_races', 'Excluded races', 'u32', 0, {
      hint: 'The 3.3.5 server ignores this column (DBCStructure.h leaves it out).',
      control: { kind: 'flags', options: RACES }
    }),
    col('excluded_classes', 'Excluded classes', 'u32', 0, {
      hint: 'The 3.3.5 server ignores this column (DBCStructure.h leaves it out).',
      control: { kind: 'flags', options: CLASSES }
    }),
    col('min_skill_value', 'Orange', 'u32', 1, {
      hint: 'The skill value the recipe needs (MinSkillLineRank). Below it the recipe can’t be used; from here it is orange: always gives a skill-up.'
    }),
    col('spell_parent_id', 'Replaced by', 'u32', 0, {
      hint: 'A spell that replaces this one in the spellbook once it is learned (SupercededBySpell), e.g. the next rank of a profession.',
      control: { kind: 'ref', lookup: 'spell' }
    }),
    col('acquire_method', 'Learned', 'u32', 0, {
      hint: 'How a character gets the spell.',
      control: { kind: 'select', options: ACQUIRE_METHODS }
    }),
    col('skill_grey_level', 'Grey', 'u32', 0, {
      hint: 'From this skill value the recipe is grey: it never gives a skill-up (TrivialSkillLineRankHigh).'
    }),
    col('skill_yellow_level', 'Yellow', 'u32', 0, {
      hint: 'From this skill value the recipe is yellow (TrivialSkillLineRankLow). Green is halfway between yellow and grey.'
    }),
    col('character_points_1', 'Character points 1', 'u32', 0, { hint: 'Unused by the 3.3.5 server.' }),
    col('character_points_2', 'Character points 2', 'u32', 0, { hint: 'Unused by the 3.3.5 server.' })
  ]
}

export const skillRaceClassInfo: TableDef = {
  name: 'skillraceclassinfo',
  key: ['id'],
  fields: [
    col('id', 'ID', 'u32', 0, { readonly: true }),
    col('skill_id', 'Skill', 'u32', 0, {
      hint: 'The skill (skillline.id).',
      control: { kind: 'ref', lookup: 'skill' }
    }),
    col('race_mask', 'Races', 'u32', 0, {
      hint: 'Races this row applies to (none ticked = all). The server uses the first row that fits the character.',
      control: { kind: 'flags', options: RACES }
    }),
    col('class_mask', 'Classes', 'u32', 0, {
      hint: 'Classes this row applies to (none ticked = all).',
      control: { kind: 'flags', options: CLASSES }
    }),
    col('flags', 'Flags', 'u32', 0x20, {
      hint: 'How the skill behaves for these characters.',
      control: { kind: 'flags', options: SKILL_FLAGS }
    }),
    col('min_level', 'Min level', 'u32', 0, { hint: 'Unused by the 3.3.5 server.' }),
    col('skill_tier_id', 'Tier', 'u32', 0, {
      hint: 'SkillTiers.dbc row: the skill’s ranks (Apprentice, Journeyman…) and the value each reaches. 0 = none.'
    }),
    col('skill_cost_id', 'Cost id', 'u32', 0, { hint: 'SkillCostsData.dbc row. Unused by the 3.3.5 server.' })
  ]
}

export const ABILITY_COLUMNS = skillLineAbility.fields.map((f) => f.column)

/** One reagent of a recipe spell. */
export interface RecipeReagent {
  item: number
  count: number
}

/**
 * What a recipe's spell makes and needs: the columns of its Spell.dbc row that matter for crafting,
 * written back with the profession (and only those; the rest of the spell is left alone).
 */
export interface RecipeSpell {
  id: number
  /** The spell's name (shown in the crafting window as the recipe name). */
  name: string
  /** The item it creates (effect 1, SPELL_EFFECT_CREATE_ITEM) and how many. */
  item: number
  count: number
  reagents: RecipeReagent[]
  /**
   * A spell to copy for a new recipe spell (its tools, focus object, cast time, icon and so on are
   * kept); 0 when the spell exists and only the fields above are changed.
   */
  template: number
  /** The columns in SPELL_EXTRA_COLUMNS to write (those not listed are left as the spell or its template has them). */
  extra: Record<string, number>
}

/** What the recipe grid shows about a spell that is in the database (read, not edited here). */
export interface RecipeInfo extends RecipeSpell {
  /** The first effect is Create Item (24). */
  creates: boolean
  /** Names of the effects of the spell, for spells that don't create items. */
  effects: number[]
  /** The spell's description (tooltip text), for the hover text. */
  description: string
  /** SpellIcon.dbc id. */
  icon: number
  /** A crafting spell: the game shows the icon of the item it makes. */
  crafting: boolean
}

export const MAX_REAGENTS = 8

/**
 * The other Spell.dbc columns a recipe spell's dialog can change, besides name, item and reagents:
 * the tools and focus object the crafter needs, the cast time and the icon. Nothing else of the
 * spell is written from the Professions page.
 */
export const SPELL_EXTRA_COLUMNS = [
  'totem_1',
  'totem_2',
  'totem_category_1',
  'totem_category_2',
  'spell_focus_object',
  'cast_time_index',
  'spell_icon_id'
] as const

/** A spell that teaches a rank of the skill (Apprentice, Journeyman…): it has the Skill effect for that skill. */
export interface SkillSpell {
  id: number
  name: string
  rank: string
  icon: number
  /** The rank it gives: Skill effect base points + 1 (1 Apprentice … 6 Grand Master). */
  tier: number
}

export interface ProfessionRecord {
  skill: Row
  /** skilllineability rows of this skill, in order of the orange value. */
  abilities: Row[]
  /** skillraceclassinfo rows of this skill. */
  races: Row[]
  /** Recipe spells to write with Save: new ones (with a template) and changed ones. Empty after a save. */
  spells: RecipeSpell[]
}

export interface ProfessionListItem {
  entry: number
  name: string
  category: number
  /** skilllineability rows. */
  recipes: number
  /** skillraceclassinfo rows. */
  rules: number
  /** SpellIcon.dbc id (0: none). */
  icon: number
}

/** One SkillTiers.dbc row: the value each rank reaches, for the tier list. */
export interface SkillTier {
  id: number
  values: number[]
}

/** "75 · 150 · 225 · 300 · 375 · 450" */
export const tierLabel = (t: SkillTier): string => t.values.join(' · ') || 'no ranks'

export interface ProfessionUsage {
  /** skilllineability rows. */
  recipes: number
  /** skillraceclassinfo rows. */
  rules: number
}

/**
 * Orange, yellow, green and grey as the game shows a recipe's difficulty (Player::UpdateCraftSkill):
 * green is halfway between yellow and grey.
 */
export const greenLevel = (yellow: number, grey: number): number => Math.floor((yellow + grey) / 2)
