/**
 * creature_template, creature_template_addon and creature_equip_template, column by column,
 * matching the TrinityCore 3.3.5 world database.
 */
import { DAMAGE_SCHOOL, REPUTATION_RANK } from '../item/enums'
import { col, type FieldDef, type Row, type TableDef } from '../schema'
import * as E from './enums'

const VERIFIED_BUILD = col('VerifiedBuild', 'Verified build', 'i32', null, {
  nullable: true,
  hint: 'TrinityDB marker: 0 = not parsed, >0 = parsed from that client build, -1 = placeholder, negative build = parsed then edited by hand'
})

export const creatureTemplate: TableDef = {
  name: 'creature_template',
  key: ['entry'],
  fields: [
    col('entry', 'Entry', 'u32', 0, { readonly: true, hint: 'Unique id of the creature' }),
    col('difficulty_entry_1', 'Difficulty 1', 'u32', 0, {
      control: { kind: 'ref', lookup: 'creature' },
      hint: 'Entry used in 25-man normal raids / heroic dungeons'
    }),
    col('difficulty_entry_2', 'Difficulty 2', 'u32', 0, {
      control: { kind: 'ref', lookup: 'creature' },
      hint: 'Entry used in 10-man heroic raids'
    }),
    col('difficulty_entry_3', 'Difficulty 3', 'u32', 0, {
      control: { kind: 'ref', lookup: 'creature' },
      hint: 'Entry used in 25-man heroic raids'
    }),
    col('KillCredit1', 'Kill credit 1', 'u32', 0, {
      control: { kind: 'ref', lookup: 'creature' },
      hint: 'Killing this creature also gives quest credit for that entry'
    }),
    col('KillCredit2', 'Kill credit 2', 'u32', 0, { control: { kind: 'ref', lookup: 'creature' } }),
    col('modelid1', 'Model 1', 'u32', 0, {
      control: { kind: 'ref', lookup: 'display' },
      hint: 'CreatureDisplayInfo id; also needs a creature_model_info row. One of the set models is picked at random.'
    }),
    col('modelid2', 'Model 2', 'u32', 0, { control: { kind: 'ref', lookup: 'display' } }),
    col('modelid3', 'Model 3', 'u32', 0, { control: { kind: 'ref', lookup: 'display' } }),
    col('modelid4', 'Model 4', 'u32', 0, { control: { kind: 'ref', lookup: 'display' } }),
    col('name', 'Name', 'text', '', { maxLength: 100 }),
    col('subname', 'Subname', 'text', null, {
      maxLength: 100,
      nullable: true,
      hint: 'Shown in <angle brackets> under the name'
    }),
    col('IconName', 'Cursor', 'text', null, {
      maxLength: 100,
      nullable: true,
      control: { kind: 'select', options: E.ICON_NAME },
      hint: 'Mouse cursor shown over the creature'
    }),
    col('gossip_menu_id', 'Gossip menu', 'u32', 0, {
      control: { kind: 'ref', lookup: 'gossipMenu' },
      hint: 'gossip_menu.MenuID. Custom menus should use ids above 50000.'
    }),
    col('minlevel', 'Min level', 'u8', 1),
    col('maxlevel', 'Max level', 'u8', 1),
    col('exp', 'Expansion', 'i16', 0, {
      control: { kind: 'select', options: E.EXPANSION },
      hint: 'Which creature_classlevelstats column is used for base health'
    }),
    col('faction', 'Faction', 'u16', 0, {
      control: { kind: 'ref', lookup: 'faction' },
      hint: 'FactionTemplate.dbc id. Creatures only assist others with the same faction.'
    }),
    col('npcflag', 'NPC flags', 'u32', 0, { control: { kind: 'flags', options: E.NPC_FLAGS } }),
    col('speed_walk', 'Walk speed', 'float', 1, { hint: '1 = normal walk speed (2.5 yd/s)' }),
    col('speed_run', 'Run speed', 'float', 1.14286, { hint: '1.14286 = normal run speed (8 yd/s)' }),
    col('scale', 'Scale', 'float', 1, { hint: '0 uses the model’s own scale' }),
    col('rank', 'Rank', 'u8', 0, { control: { kind: 'select', options: E.RANK } }),
    col('dmgschool', 'Melee school', 'i8', 0, { control: { kind: 'select', options: E.DAMAGE_SCHOOL } }),
    col('BaseAttackTime', 'Melee attack time', 'u32', 0, { hint: 'Milliseconds between melee attacks' }),
    col('RangeAttackTime', 'Ranged attack time', 'u32', 0, { hint: 'Milliseconds between ranged attacks' }),
    col('BaseVariance', 'Melee variance', 'float', 1, { hint: 'Multiplier on the class/level attack power' }),
    col('RangeVariance', 'Ranged variance', 'float', 1, {
      hint: 'Multiplier on the class/level ranged attack power'
    }),
    col('unit_class', 'Class', 'u8', 0, {
      control: { kind: 'select', options: E.UNIT_CLASS },
      hint: 'Decides base health and mana'
    }),
    col('unit_flags', 'Unit flags', 'u32', 0, { control: { kind: 'flags', options: E.UNIT_FLAGS } }),
    col('unit_flags2', 'Unit flags 2', 'u32', 0, { control: { kind: 'flags', options: E.UNIT_FLAGS2 } }),
    col('dynamicflags', 'Dynamic flags', 'u32', 0, { control: { kind: 'flags', options: E.DYNAMIC_FLAGS } }),
    col('family', 'Family', 'i8', 0, {
      control: { kind: 'select', options: E.CREATURE_FAMILY },
      hint: 'CreatureFamily.dbc: pet family'
    }),
    col('type', 'Type', 'u8', 0, { control: { kind: 'select', options: E.CREATURE_TYPE } }),
    col('type_flags', 'Type flags', 'u32', 0, { control: { kind: 'flags', options: E.TYPE_FLAGS } }),
    col('lootid', 'Loot', 'u32', 0, {
      control: { kind: 'ref', lookup: 'creatureLoot' },
      hint: 'creature_loot_template.Entry'
    }),
    col('pickpocketloot', 'Pickpocket loot', 'u32', 0, {
      control: { kind: 'ref', lookup: 'pickpocketLoot' },
      hint: 'pickpocketing_loot_template.Entry'
    }),
    col('skinloot', 'Skinning loot', 'u32', 0, {
      control: { kind: 'ref', lookup: 'skinningLoot' },
      hint: 'skinning_loot_template.Entry (also used for mining, herbalism and engineering)'
    }),
    col('PetSpellDataId', 'Pet spell data', 'u32', 0, {
      hint: 'CreatureSpellData.dbc id: spells shown on the pet bar'
    }),
    col('VehicleId', 'Vehicle', 'u32', 0, {
      hint: 'Vehicle.dbc id. Also needs npc_spellclick_spells rows.'
    }),
    col('mingold', 'Min money', 'u32', 0, { control: { kind: 'money' }, hint: 'In copper' }),
    col('maxgold', 'Max money', 'u32', 0, { control: { kind: 'money' }, hint: 'In copper' }),
    col('AIName', 'AI', 'text', '', {
      maxLength: 64,
      control: { kind: 'select', options: E.AI_NAME },
      hint: 'ScriptName overrides this when both are set'
    }),
    col('MovementType', 'Movement', 'u8', 0, { control: { kind: 'select', options: E.MOVEMENT_TYPE } }),
    col('HoverHeight', 'Hover height', 'float', 1, { hint: 'Height above the ground while hovering' }),
    col('HealthModifier', 'Health ×', 'float', 1),
    col('ManaModifier', 'Mana ×', 'float', 1),
    col('ArmorModifier', 'Armor ×', 'float', 1),
    col('DamageModifier', 'Damage ×', 'float', 1),
    col('ExperienceModifier', 'Experience ×', 'float', 1),
    col('RacialLeader', 'Racial leader', 'u8', 0, {
      control: { kind: 'bool' },
      hint: 'Killing it grants 100 honor'
    }),
    col('movementId', 'Movement id', 'u32', 0, { hint: 'Unknown; sent to the client as is' }),
    col('RegenHealth', 'Regenerates health', 'u8', 1, {
      control: { kind: 'bool' },
      hint: 'Regenerates health out of combat'
    }),
    col('mechanic_immune_mask', 'Mechanic immunities', 'u32', 0, {
      control: { kind: 'flags', options: E.MECHANIC_IMMUNE }
    }),
    col('spell_school_immune_mask', 'School immunities', 'u32', 0, {
      control: { kind: 'flags', options: E.SCHOOL_IMMUNE }
    }),
    col('flags_extra', 'Extra flags', 'u32', 0, { control: { kind: 'flags', options: E.FLAGS_EXTRA } }),
    col('ScriptName', 'Script name', 'text', '', {
      maxLength: 64,
      control: { kind: 'text', suggest: 'scriptName' },
      hint: 'C++ script bound to this creature'
    }),
    col('StringId', 'String id', 'text', null, {
      maxLength: 64,
      nullable: true,
      hint: 'Text id scripts can use to find this creature'
    }),
    VERIFIED_BUILD
  ]
}

export const creatureTemplateAddon: TableDef = {
  name: 'creature_template_addon',
  key: ['entry'],
  fields: [
    col('entry', 'Entry', 'u32', 0, { readonly: true }),
    col('path_id', 'Waypoint path', 'u32', 0, {
      control: { kind: 'ref', lookup: 'waypointPath' },
      hint: 'waypoint_data.id the creature follows'
    }),
    col('mount', 'Mount model', 'u32', 0, {
      control: { kind: 'ref', lookup: 'display' },
      hint: 'CreatureDisplayInfo id of the mount'
    }),
    col('MountCreatureID', 'Mount creature', 'u32', 0, {
      control: { kind: 'ref', lookup: 'creature' },
      hint: 'Not in use'
    }),
    col('StandState', 'Stand state', 'u8', 0, { control: { kind: 'select', options: E.STAND_STATE } }),
    col('AnimTier', 'Animation tier', 'u8', 0, { control: { kind: 'select', options: E.ANIM_TIER } }),
    col('VisFlags', 'Visibility flags', 'u8', 0, { control: { kind: 'flags', options: E.VIS_FLAGS } }),
    col('SheathState', 'Weapon', 'u8', 1, { control: { kind: 'select', options: E.SHEATH_STATE } }),
    col('PvPFlags', 'PvP flags', 'u8', 0, { control: { kind: 'flags', options: E.PVP_FLAGS } }),
    col('emote', 'Emote', 'u32', 0, {
      control: { kind: 'ref', lookup: 'emote' },
      hint: 'Emotes.dbc id the creature keeps playing'
    }),
    col('visibilityDistanceType', 'Visible from', 'u8', 0, {
      control: { kind: 'select', options: E.VISIBILITY_DISTANCE }
    }),
    col('auras', 'Auras', 'text', null, {
      nullable: true,
      maxLength: 16777215,
      control: { kind: 'idList', lookup: 'spell' },
      hint: 'Spells always applied to the creature'
    })
  ]
}

export const creatureEquipTemplate: TableDef = {
  name: 'creature_equip_template',
  key: ['CreatureID', 'ID'],
  fields: [
    col('CreatureID', 'Creature', 'u32', 0, { readonly: true }),
    col('ID', 'Set', 'u8', 1, { hint: 'Equipment set number. Sets start at 1 and count up.' }),
    col('ItemID1', 'Main hand', 'u32', 0, { control: { kind: 'ref', lookup: 'item' } }),
    col('ItemID2', 'Off hand', 'u32', 0, { control: { kind: 'ref', lookup: 'item' } }),
    col('ItemID3', 'Ranged', 'u32', 0, { control: { kind: 'ref', lookup: 'item' } }),
    VERIFIED_BUILD
  ]
}

/** creature_template_spell: up to 8 spells, by bar slot (Index 0–7, MAX_CREATURE_SPELLS). */
export const creatureTemplateSpell: TableDef = {
  name: 'creature_template_spell',
  key: ['CreatureID', 'Index'],
  fields: [
    col('CreatureID', 'Creature', 'u32', 0, { readonly: true }),
    col('Index', 'Slot', 'u8', 0),
    col('Spell', 'Spell', 'u32', 0, { control: { kind: 'ref', lookup: 'spell' } }),
    VERIFIED_BUILD
  ]
}

export const CREATURE_SPELL_SLOTS = 8

/**
 * The editor's view of creature_template_spell: one column per slot (`Spell0`–`Spell7`), empty
 * = no row. Saving writes only the slots that changed, so their other columns are kept.
 */
export const creatureSpells: TableDef = {
  name: 'creature_template_spell',
  key: [],
  view: true,
  fields: Array.from({ length: CREATURE_SPELL_SLOTS }, (_, i): FieldDef =>
    col(`Spell${i}`, `Slot ${i + 1}`, 'u32', null, {
      nullable: true,
      control: { kind: 'ref', lookup: 'spell' },
      hint: `Index ${i}: the spell on bar slot ${i + 1} when a player controls the creature (pets, vehicles, mind control); AI templates use them too`
    })
  )
}

/** Spell schools that take a resistance (creature_template_resistance.School; 0, physical, is armor). */
export const RESISTANCE_SCHOOLS = DAMAGE_SCHOOL.filter((s) => Number(s.value) >= 1 && Number(s.value) <= 6)

/** The editor's view of creature_template_resistance: one column per school (`School1`–`School6`), empty = no row. */
export const creatureResistances: TableDef = {
  name: 'creature_template_resistance',
  key: [],
  view: true,
  fields: RESISTANCE_SCHOOLS.map((s): FieldDef =>
    col(`School${s.value}`, s.label, 'i16', null, {
      nullable: true,
      hint: `Resistance to ${s.label.toLowerCase()} spells. Empty = no row.`
    })
  )
}

export const creatureTemplateMovement: TableDef = {
  name: 'creature_template_movement',
  key: ['CreatureId'],
  fields: [
    col('CreatureId', 'Creature', 'u32', 0, { readonly: true }),
    col('Ground', 'Ground', 'u8', null, { nullable: true, control: { kind: 'select', options: E.MOVE_GROUND } }),
    col('Swim', 'Swim', 'u8', null, { nullable: true, control: { kind: 'select', options: E.MOVE_SWIM } }),
    col('Flight', 'Flight', 'u8', null, { nullable: true, control: { kind: 'select', options: E.MOVE_FLIGHT } }),
    col('Rooted', 'Rooted', 'u8', null, { nullable: true, control: { kind: 'select', options: E.MOVE_ROOTED } }),
    col('Chase', 'Chasing', 'u8', null, {
      nullable: true,
      control: { kind: 'select', options: E.MOVE_CHASE },
      hint: 'How it moves when chasing a target'
    }),
    col('Random', 'Wandering', 'u8', null, {
      nullable: true,
      control: { kind: 'select', options: E.MOVE_RANDOM },
      hint: 'How it moves when wandering (random movement)'
    }),
    col('InteractionPauseTimer', 'Pause after talking', 'u32', null, {
      nullable: true,
      hint: 'Milliseconds it stands still after a player interacts with it. Empty = the server setting (Creature.MovingStopTimeForPlayer).'
    })
  ]
}

export const creatureOnkillReputation: TableDef = {
  name: 'creature_onkill_reputation',
  key: ['creature_id'],
  fields: [
    col('creature_id', 'Creature', 'u32', 0, { readonly: true }),
    col('RewOnKillRepFaction1', 'Faction 1', 'i16', 0, {
      control: { kind: 'ref', lookup: 'factionId' },
      hint: 'Faction.dbc id gaining (or losing) reputation'
    }),
    col('RewOnKillRepValue1', 'Reputation 1', 'i32', 0, { hint: 'Reputation per kill; below 0 is a loss' }),
    col('MaxStanding1', 'Up to 1', 'i8', 0, {
      control: { kind: 'select', options: REPUTATION_RANK },
      hint: 'Players already above this standing get nothing'
    }),
    col('IsTeamAward1', 'Team award 1', 'i8', 0, {
      control: { kind: 'bool' },
      hint: 'The faction’s parent team (e.g. Alliance) gets half of it too'
    }),
    col('RewOnKillRepFaction2', 'Faction 2', 'i16', 0, { control: { kind: 'ref', lookup: 'factionId' } }),
    col('RewOnKillRepValue2', 'Reputation 2', 'i32', 0),
    col('MaxStanding2', 'Up to 2', 'i8', 0, { control: { kind: 'select', options: REPUTATION_RANK } }),
    col('IsTeamAward2', 'Team award 2', 'i8', 0, { control: { kind: 'bool' } }),
    col('TeamDependent', 'By team', 'u8', 0, {
      control: { kind: 'bool' },
      hint: 'On: Alliance players get Faction 1 only, Horde players Faction 2 only. Off: everyone gets both.'
    })
  ]
}

/** A creature with all three tables. */
export interface CreatureRecord {
  template: Row
  /** null when the creature has no creature_template_addon row. */
  addon: Row | null
  equipment: Row[]
  /** creature_template_spell as `Spell0`–`Spell7` (creatureSpells). */
  spells: Row
  /** creature_template_resistance as `School1`–`School6` (creatureResistances). */
  resistances: Row
  /** null when it has no creature_template_movement row (server defaults). */
  movement: Row | null
  /** null when it has no creature_onkill_reputation row. */
  onkillReputation: Row | null
  /** creature_queststarter / creature_questender rows of this creature. */
  questStarts: Row[]
  questEnds: Row[]
}

export interface CreatureListItem {
  entry: number
  name: string
  subname: string | null
  minlevel: number
  maxlevel: number
  rank: number
}

export interface CreatureUsage {
  spawns: number
  /** Rows in creature_queststarter and creature_questender. */
  quests: number
}

/** Values for a new creature that the server accepts without startup errors (other than the model). */
export const NEW_CREATURE_OVERRIDES: Row = {
  faction: 35,
  unit_class: 1,
  BaseAttackTime: 2000,
  RangeAttackTime: 2000
}
