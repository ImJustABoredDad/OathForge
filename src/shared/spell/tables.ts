/**
 * Spell.dbc as imported into the DBC database (table `spell`, DBCTool's layout): every column of a
 * 3.3.5 spell. Layout: SpellEntry in DBCStructure.h; value lists come from the TrinityCore source
 * (enums.ts) and from the small DBC tables around it (SpellCastTimes, SpellDuration, SpellRange,
 * SpellRadius, SpellFocusObject), which the page reads when it opens and puts in the lists below.
 */
import { localized, translationColumns } from '../dbc-fields'
import { col, type Control, type FieldDef, type Option, type Row, type TableDef } from '../schema'
import {
  AURA_INTERRUPT_FLAGS,
  AURA_STATES,
  AURA_TYPES,
  CHANNEL_INTERRUPT_FLAGS,
  CREATURE_TYPES,
  DAMAGE_CLASSES,
  DISPEL_TYPES,
  FAMILY_NAMES,
  INTERRUPT_FLAGS,
  MECHANICS,
  POWER_TYPES,
  PREVENTION_TYPES,
  PROC_FLAGS,
  SCHOOL_MASKS,
  SHAPESHIFT_FORMS,
  SPELL_ATTR0,
  SPELL_ATTR1,
  SPELL_ATTR2,
  SPELL_ATTR3,
  SPELL_ATTR4,
  SPELL_ATTR5,
  SPELL_ATTR6,
  SPELL_ATTR7,
  SPELL_EFFECTS,
  SPELL_TARGETS,
  TARGET_FLAGS
} from './enums'

export { translationColumns }

// ── Lists filled from the DBC database when the page opens ────────────
// (filled in place, so the controls that hold them see the rows)

export const CAST_TIMES: Option[] = []
export const DURATIONS: Option[] = []
export const RANGES: Option[] = []
export const RADII: Option[] = []
export const FOCUS_OBJECTS: Option[] = []

/** Fills a list in place. */
export function fillOptions(target: Option[], rows: Option[]): void {
  target.splice(0, target.length, ...rows)
}

const none: Option = { value: 0, label: 'None' }
/** A value list with "None" (0) in front, unless it has a 0 of its own. */
const withNone = (options: Option[]): Option[] => (options.some((o) => o.value === 0) ? options : [none, ...options])

/** A mask from a list of ids (bit = id − 1), for the stance and creature type masks. */
const maskOf = (options: Option[]): Option[] => options.map((o) => ({ ...o, value: 2 ** (Number(o.value) - 1) }))

/** The unit effects, auras and targets are picked from: the numeric value is always shown beside the name. */
const select = (options: Option[]): Control => ({ kind: 'select', options })
const flags = (options: Option[]): Control => ({ kind: 'flags', options })

// ── Columns ───────────────────────────────────────────────────────────

const u32 = (column: string, label: string, hint?: string, extra: Partial<FieldDef> = {}): FieldDef =>
  col(column, label, 'u32', 0, { hint, ...extra })
const i32 = (column: string, label: string, hint?: string, extra: Partial<FieldDef> = {}): FieldDef =>
  col(column, label, 'i32', 0, { hint, ...extra })
const real = (column: string, label: string, hint?: string, extra: Partial<FieldDef> = {}): FieldDef =>
  col(column, label, 'float', 0, { hint, ...extra })

/** One field per index 1…n, named `<column>_<i>` and labelled `<label> <i>`. */
const each = (n: number, make: (i: number, name: (column: string) => string) => FieldDef): FieldDef[] =>
  Array.from({ length: n }, (_, k) => make(k + 1, (column) => `${column}_${k + 1}`))

export const ATTRIBUTE_LISTS: { column: string; label: string; options: Option[] }[] = [
  { column: 'attributes', label: 'Attributes 0', options: SPELL_ATTR0 },
  { column: 'attributes_ex_1', label: 'Attributes 1 (Ex)', options: SPELL_ATTR1 },
  { column: 'attributes_ex_2', label: 'Attributes 2 (Ex2)', options: SPELL_ATTR2 },
  { column: 'attributes_ex_3', label: 'Attributes 3 (Ex3)', options: SPELL_ATTR3 },
  { column: 'attributes_ex_4', label: 'Attributes 4 (Ex4)', options: SPELL_ATTR4 },
  { column: 'attributes_ex_5', label: 'Attributes 5 (Ex5)', options: SPELL_ATTR5 },
  { column: 'attributes_ex_6', label: 'Attributes 6 (Ex6)', options: SPELL_ATTR6 },
  { column: 'attributes_ex_7', label: 'Attributes 7 (Ex7)', options: SPELL_ATTR7 }
]

/** Which effect, 1–3, a column belongs to (`effect_base_points_2` → 2). */
export const EFFECT_COUNT = 3

/** The columns of one effect panel, in the order the panel shows them. */
export const effectColumns = (i: number): string[] =>
  [
    'effect',
    'effect_apply_aura_name',
    'effect_base_points',
    'effect_die_sides',
    'effect_real_points_per_level',
    'effect_implicit_target_a',
    'effect_implicit_target_b',
    'effect_radius_index',
    'effect_mechanic',
    'effect_amplitude',
    'effect_multiple_value',
    'effect_chain_target',
    'effect_item_type',
    'effect_misc_value_a',
    'effect_misc_value_b',
    'effect_trigger_spell',
    'effect_points_per_combo_point',
    'effect_damage_multiplier',
    'effect_bonus_multiplier',
    'effect_spell_class_mask_a',
    'effect_spell_class_mask_b',
    'effect_spell_class_mask_c'
  ].map((c) => `${c}_${i}`)

export const spell: TableDef = {
  name: 'spell',
  key: ['id'],
  fields: [
    col('id', 'ID', 'u32', 0, {
      readonly: true,
      hint: 'The spell id. Items, trainers, auras, quests and .cast use it.'
    }),

    // Text
    ...localized('spell_name', 'Name', 'The spell’s name.', { control: { kind: 'text' } }),
    ...localized('spell_subtext', 'Rank', 'The line under the name (“Rank 1”, a profession level…).'),
    ...localized(
      'spell_desc',
      'Description',
      'The spellbook text. $s1, $d, $a1… are filled in by the client; see the preview.',
      { control: { kind: 'text', multiline: true } }
    ),
    ...localized(
      'spell_tooltip',
      'Aura tooltip',
      'The text of the buff or debuff this spell puts on someone (same tags as the description).',
      { control: { kind: 'text', multiline: true } }
    ),

    // Base
    u32('category', 'Category', 'SpellCategory.dbc id: spells in a category share a cooldown (potions, food…).'),
    u32('dispel', 'Dispel type', 'What can dispel the aura.', { control: select(DISPEL_TYPES) }),
    u32('mechanic', 'Mechanic', 'The mechanic of the spell (for immunities and resistance).', {
      control: select(MECHANICS)
    }),
    u32('spell_class_set', 'Spell family', 'SpellFamilyName: the class or group the spell belongs to.', {
      control: select(FAMILY_NAMES)
    }),
    ...each(3, (i, n) =>
      u32(
        n('spell_class_mask'),
        `Family flags ${i}`,
        'Which spells talents and auras of this family reach (SpellFamilyFlags).'
      )
    ),
    u32('damage_class', 'Damage class', 'DmgClass: which kind of attack it counts as.', {
      control: select(DAMAGE_CLASSES)
    }),
    u32('prevention_type', 'Prevention type', 'What stops the spell being cast: silence or pacify.', {
      control: select(PREVENTION_TYPES)
    }),
    u32('school_mask', 'Schools', 'The magic schools of the spell (a mask).', { control: flags(SCHOOL_MASKS) }),
    u32('cast_time_index', 'Cast time', 'SpellCastTimes.dbc row.', { control: select(CAST_TIMES) }),
    u32('duration_index', 'Duration', 'SpellDuration.dbc row: how long the aura lasts.', {
      control: select(DURATIONS)
    }),
    u32('range_index', 'Range', 'SpellRange.dbc row.', { control: select(RANGES) }),
    real('speed', 'Missile speed', 'Yards a second the missile flies. 0 = instant.'),
    u32('recovery_time', 'Cooldown (ms)', 'The spell’s own cooldown.'),
    u32('category_recovery_time', 'Category cooldown (ms)', 'The cooldown of everything in the spell’s category.'),
    u32('start_recovery_category', 'Global cooldown category', 'The category the global cooldown is taken from.'),
    u32('start_recovery_time', 'Global cooldown (ms)', 'The global cooldown the spell causes.'),
    u32('stack_amount', 'Stacks', 'How many times the aura stacks.'),
    u32('max_level', 'Max level', 'Level where the spell stops getting stronger (0 = never).'),
    u32('base_level', 'Base level', 'Level the spell’s numbers start from.'),
    u32('spell_level', 'Spell level', 'Level a player needs to learn it.'),
    u32('maximum_target_level', 'Max target level', 'Highest level of a target it works on (0 = any).'),
    u32('max_affected_targets', 'Max targets', 'How many targets an area spell reaches (0 = unlimited).'),
    u32('spell_priority', 'Spell priority', 'Used by the client to pick between similar spells.'),
    u32('modal_next_spell', 'Modal next spell', 'A spell the client casts next (stance and form toggles).', {
      control: { kind: 'ref', lookup: 'spell' }
    }),
    u32(
      'spell_focus_object',
      'Focus object',
      'SpellFocusObject.dbc: an object the caster must stand near (an anvil, a forge…).',
      {
        control: select(withNone(FOCUS_OBJECTS))
      }
    ),
    u32('facing_caster_flags', 'Facing flags', 'Bit 0: the target must be in front of the caster.'),
    u32('area_group_id', 'Area group', 'AreaGroup.dbc: where the spell can be cast.'),
    u32('min_faction_id', 'Required faction', 'Faction.dbc id the caster needs standing with.'),
    u32('min_reputation', 'Required reputation rank', 'The standing the caster needs.'),
    u32('req_aura_vision', 'Required aura vision', 'SpellAuraVisions.dbc row.'),
    u32(
      'spell_difficulty_id',
      'Difficulty',
      'SpellDifficulty.dbc row: other versions of the spell for 10/25 and heroic.'
    ),
    u32('spell_desc_variable_id', 'Description variables', 'SpellDescriptionVariables.dbc row used by $<name> tags.'),

    // Costs
    u32('power_type', 'Power type', 'What the spell costs.', { control: select(POWER_TYPES) }),
    u32('power_cost', 'Cost', 'Amount of the power.'),
    u32('power_cost_per_level', 'Cost per level', 'Extra cost for each level above the spell’s.'),
    u32('power_cost_percentage', 'Cost %', 'Cost as a percent of the base, when set.'),
    u32('power_per_second', 'Cost per second', 'For channels.'),
    u32('power_per_second_per_level', 'Cost per second per level', ''),
    u32('rune_cost_id', 'Rune cost', 'SpellRuneCost.dbc row (Death Knight).'),
    u32('power_display_id', 'Power display', 'PowerDisplay.dbc row.'),

    // Aura states and requirements
    u32('caster_aura_state', 'Caster aura state', 'The caster must be in this state (Defense, Berserking…).', {
      control: select(AURA_STATES)
    }),
    u32('target_aura_state', 'Target aura state', 'The target must be in this state.', {
      control: select(AURA_STATES)
    }),
    u32('excluded_caster_aura_state', 'Caster aura state (not)', 'The caster must not be in this state.', {
      control: select(AURA_STATES)
    }),
    u32('excluded_target_aura_state', 'Target aura state (not)', 'The target must not be in this state.', {
      control: select(AURA_STATES)
    }),
    u32('caster_aura_spell', 'Caster has aura', 'The caster must have this aura.', {
      control: { kind: 'ref', lookup: 'spell' }
    }),
    u32('target_aura_spell', 'Target has aura', 'The target must have this aura.', {
      control: { kind: 'ref', lookup: 'spell' }
    }),
    u32('excluded_caster_aura_spell', 'Caster lacks aura', 'The caster must not have this aura.', {
      control: { kind: 'ref', lookup: 'spell' }
    }),
    u32('excluded_target_aura_spell', 'Target lacks aura', 'The target must not have this aura.', {
      control: { kind: 'ref', lookup: 'spell' }
    }),
    u32('stances', 'Stances', 'Shapeshift forms it can be cast in (a mask; none = any).', {
      control: flags(maskOf(SHAPESHIFT_FORMS))
    }),
    u32('excluded_stances', 'Stances (not)', 'Forms it can’t be cast in.', {
      control: flags(maskOf(SHAPESHIFT_FORMS))
    }),
    u32('stance_bar_order', 'Stance bar order', ''),
    u32('targets', 'Target types', 'What the player can pick as the target (SpellCastTargetFlags).', {
      control: flags(TARGET_FLAGS)
    }),
    u32('target_creature_type', 'Creature types', 'Creature types it works on (a mask; none = all).', {
      control: flags(maskOf(CREATURE_TYPES))
    }),
    i32('equipped_item_class', 'Needs item class', 'Item class the caster must have equipped (-1 = none).'),
    i32('equipped_item_subclass_mask', 'Needs item subclasses', 'Subclasses of that class (a mask).'),
    i32('equipped_item_inventorytype_mask', 'Needs inventory types', 'Inventory types of that class (a mask).'),

    // Interrupts and procs
    u32('interrupt_flags', 'Interrupts', 'What interrupts the cast.', { control: flags(INTERRUPT_FLAGS) }),
    u32('aura_interrupt_flags', 'Aura interrupts', 'What removes the aura.', { control: flags(AURA_INTERRUPT_FLAGS) }),
    u32('channel_interrupt_flags', 'Channel interrupts', 'What interrupts the channel.', {
      control: flags(CHANNEL_INTERRUPT_FLAGS)
    }),
    u32('proc_flags', 'Proc flags', 'The events that trigger the aura (ProcFlags).', { control: flags(PROC_FLAGS) }),
    u32('proc_chance', 'Proc chance %', 'Chance it triggers on such an event.'),
    u32('proc_charges', 'Proc charges', 'How many times it can trigger before the aura goes.'),

    // Attributes
    ...ATTRIBUTE_LISTS.map((a) =>
      u32(a.column, a.label, 'Spell attribute bits (SpellAttr).', { control: flags(a.options) })
    ),
    u32('unk_1', 'Unknown 1', 'Column after Stances; unused by the server.'),
    u32('unk_2', 'Unknown 2', 'Column after Excluded stances; unused by the server.'),

    // Items
    ...each(2, (i, n) =>
      i32(n('totem'), `Tool ${i}`, 'An item the caster needs in the bags (a hammer, a rod…).', {
        control: { kind: 'ref', lookup: 'item' }
      })
    ),
    ...each(2, (i, n) =>
      u32(n('totem_category'), `Tool category ${i}`, 'TotemCategory.dbc: any item of this category will do.', {
        control: { kind: 'ref', lookup: 'totemCategory' }
      })
    ),
    ...each(8, (i, n) =>
      i32(n('reagent'), `Reagent ${i}`, 'An item the spell uses up (-1 = none).', {
        control: { kind: 'ref', lookup: 'item' }
      })
    ),
    ...each(8, (i, n) => u32(n('reagent_count'), `Reagent ${i} count`, 'How many of it.')),

    // Effects
    ...each(3, (i, n) => u32(n('effect'), `Effect ${i}`, 'What the spell does.', { control: select(SPELL_EFFECTS) })),
    ...each(3, (i, n) =>
      u32(n('effect_apply_aura_name'), `Aura ${i}`, 'The aura applied, when the effect applies one.', {
        control: select(AURA_TYPES)
      })
    ),
    ...each(3, (i, n) =>
      i32(
        n('effect_base_points'),
        `Base points ${i}`,
        'The effect’s value minus one; the value is base points + 1 + a roll of 1 to die sides.'
      )
    ),
    ...each(3, (i, n) =>
      i32(n('effect_die_sides'), `Die sides ${i}`, 'Random part: the roll is 1 to this (1 = none).')
    ),
    ...each(3, (i, n) =>
      real(n('effect_real_points_per_level'), `Points per level ${i}`, 'Added to the value for each level.')
    ),
    ...each(3, (i, n) =>
      u32(n('effect_implicit_target_a'), `Target A ${i}`, 'Who the effect affects.', {
        control: select(withNone(SPELL_TARGETS))
      })
    ),
    ...each(3, (i, n) =>
      u32(n('effect_implicit_target_b'), `Target B ${i}`, 'The second target (area spells need both).', {
        control: select(withNone(SPELL_TARGETS))
      })
    ),
    ...each(3, (i, n) =>
      u32(n('effect_radius_index'), `Radius ${i}`, 'SpellRadius.dbc row.', { control: select(withNone(RADII)) })
    ),
    ...each(3, (i, n) =>
      u32(n('effect_mechanic'), `Mechanic ${i}`, 'The mechanic of this effect.', { control: select(MECHANICS) })
    ),
    ...each(3, (i, n) =>
      u32(n('effect_amplitude'), `Period ${i} (ms)`, 'Milliseconds between ticks of a periodic aura.')
    ),
    ...each(3, (i, n) =>
      real(n('effect_multiple_value'), `Multiple value ${i}`, 'Used by some effects (heal on cleave…).')
    ),
    ...each(3, (i, n) =>
      u32(n('effect_chain_target'), `Chain targets ${i}`, 'How many targets a chain effect jumps to.')
    ),
    ...each(3, (i, n) =>
      u32(n('effect_item_type'), `Item ${i}`, 'The item created, for Create Item effects.', {
        control: { kind: 'ref', lookup: 'item' }
      })
    ),
    ...each(3, (i, n) =>
      i32(
        n('effect_misc_value_a'),
        `Misc value ${i}`,
        'What it means depends on the effect or aura (a stat, a school, a creature id…).'
      )
    ),
    ...each(3, (i, n) =>
      i32(n('effect_misc_value_b'), `Misc value B ${i}`, 'A second value; depends on the effect or aura.')
    ),
    ...each(3, (i, n) =>
      u32(n('effect_trigger_spell'), `Triggered spell ${i}`, 'The spell cast by a trigger effect or aura.', {
        control: { kind: 'ref', lookup: 'spell' }
      })
    ),
    ...each(3, (i, n) =>
      real(
        n('effect_points_per_combo_point'),
        `Points per combo point ${i}`,
        'Added to the value for each combo point.'
      )
    ),
    ...each(3, (i, n) =>
      real(n('effect_damage_multiplier'), `Damage multiplier ${i}`, 'Multiplier applied to the damage.')
    ),
    ...each(3, (i, n) =>
      real(n('effect_bonus_multiplier'), `Bonus multiplier ${i}`, 'How much spell power adds (1 = full).')
    ),
    ...each(3, (i, n) =>
      u32(
        n('effect_spell_class_mask_a'),
        `Affects family flags A ${i}`,
        'Spells of the family this aura changes (mask 1).'
      )
    ),
    ...each(3, (i, n) => u32(n('effect_spell_class_mask_b'), `Affects family flags B ${i}`, 'Mask 2.')),
    ...each(3, (i, n) => u32(n('effect_spell_class_mask_c'), `Affects family flags C ${i}`, 'Mask 3.')),

    // Visuals
    ...each(2, (i, n) =>
      u32(n('spell_visual'), `Visual ${i}`, 'SpellVisual.dbc row: the effects and models shown when it is cast.')
    ),
    u32('spell_missile_id', 'Missile', 'SpellMissile.dbc row.'),
    u32('spell_icon_id', 'Icon', 'SpellIcon.dbc row: the icon in the spellbook and on the bars.'),
    u32('active_icon_id', 'Active icon', 'SpellIcon.dbc row: the icon while the spell is active (toggles).')
  ]
}

/** Spells with their effects and auras listed, for the list and its filters. */
export interface SpellListItem {
  entry: number
  name: string
  rank: string
  effects: number[]
  auras: number[]
  family: number
  icon: number
  /** The item a crafting spell makes (0: it isn't one): the game shows that item's icon for it. */
  item: number
}

/**
 * The item a crafting spell makes: a trade spell (attribute 0x20) whose first effect is Create Item (24). Most have
 * the same few icons in Spell.dbc, and the game's crafting window shows the item's icon instead. 0 for other spells.
 */
export const craftedItem = (attributes: number, effect: number, item: number): number =>
  effect === 24 && (attributes & 0x20) !== 0 ? item : 0

/** Rows of the DBC database's small tables that the editor's dropdowns and tooltip texts use. */
export interface SpellLists {
  castTimes: Option[]
  durations: Option[]
  ranges: Option[]
  radii: Option[]
  focusObjects: Option[]
  /** Values for the description tags: duration in ms, radius in yards, max range in yards, by row id. */
  durationMs: Record<number, number>
  radiusYards: Record<number, number>
  rangeYards: Record<number, number>
}

export interface SpellIconItem {
  id: number
  /** The texture's file name without the folder, e.g. "Spell_Fire_Fireball". */
  name: string
  /** The texture's path as the table has it (no extension), e.g. "Interface\Icons\Spell_Fire_Fireball". */
  path: string
}

export interface SpellRecord {
  template: Row
}

export interface SpellUsage {
  /** Recipes (skilllineability rows) that use the spell. */
  recipes: number
}

/** Columns of the first tab pair: every table column on a tab is listed there, for the issues. */
export const SPELL_TEXT_COLUMNS = ['spell_name_enus', 'spell_subtext_enus', 'spell_desc_enus', 'spell_tooltip_enus']
