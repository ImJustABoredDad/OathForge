/**
 * Value lists for creature columns. Sources: trinitycore.info (3.3.5 world database) and,
 * where the wiki has gaps, the TrinityCore source (UnitDefines.h, CreatureData.h,
 * ObjectDefines.h, CreatureAIRegistry.cpp).
 */
import { optionList, type Option } from '../schema'

const list = optionList

// ── creature_template ─────────────────────────────────────────────

export const EXPANSION = list([
  [0, 'Classic'],
  [1, 'The Burning Crusade'],
  [2, 'Wrath of the Lich King']
])

export const RANK = list([
  [0, 'Normal'],
  [1, 'Elite'],
  [2, 'Rare Elite'],
  [3, 'Boss', 'Corpse decays after 1 hour by default'],
  [4, 'Rare'],
  [5, 'Trivial']
])

export const UNIT_CLASS = list([
  [1, 'Warrior', 'Health only'],
  [2, 'Paladin', 'Health and mana (more health, less mana than Mage)'],
  [4, 'Rogue', 'Health only'],
  [8, 'Mage', 'Health and mana (less health, more mana than Paladin)']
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

export const CREATURE_TYPE = list([
  [0, 'None'],
  [1, 'Beast'],
  [2, 'Dragonkin'],
  [3, 'Demon'],
  [4, 'Elemental'],
  [5, 'Giant'],
  [6, 'Undead'],
  [7, 'Humanoid'],
  [8, 'Critter'],
  [9, 'Mechanical'],
  [10, 'Not specified'],
  [11, 'Totem'],
  [12, 'Non-combat pet'],
  [13, 'Gas cloud']
])

export const CREATURE_FAMILY = list([
  [0, 'None'],
  [1, 'Wolf'],
  [2, 'Cat'],
  [3, 'Spider'],
  [4, 'Bear'],
  [5, 'Boar'],
  [6, 'Crocolisk'],
  [7, 'Carrion Bird'],
  [8, 'Crab'],
  [9, 'Gorilla'],
  [11, 'Raptor'],
  [12, 'Tallstrider'],
  [15, 'Felhunter'],
  [16, 'Voidwalker'],
  [17, 'Succubus'],
  [19, 'Doomguard'],
  [20, 'Scorpid'],
  [21, 'Turtle'],
  [23, 'Imp'],
  [24, 'Bat'],
  [25, 'Hyena'],
  [26, 'Owl'],
  [27, 'Wind Serpent'],
  [28, 'Remote Control'],
  [29, 'Felguard'],
  [30, 'Dragonhawk'],
  [31, 'Ravager'],
  [32, 'Warp Stalker'],
  [33, 'Sporebat'],
  [34, 'Nether Ray'],
  [35, 'Serpent'],
  [37, 'Moth'],
  [38, 'Chimaera'],
  [39, 'Devilsaur'],
  [40, 'Ghoul'],
  [41, 'Silithid'],
  [42, 'Worm'],
  [43, 'Rhino'],
  [44, 'Wasp'],
  [45, 'Core Hound'],
  [46, 'Spirit Beast']
])

export const MOVEMENT_TYPE = list([
  [0, 'Idle', 'Stays in place'],
  [1, 'Random', 'Wanders inside the spawn’s wander distance'],
  [2, 'Waypoint', 'Follows a waypoint path']
])

/** Registered creature AI names (CreatureAIRegistry.cpp). Empty = default AI. */
export const AI_NAME = list([
  ['', '(default)', 'No AIName: the core picks an AI, or ScriptName takes over'],
  ['SmartAI', 'SmartAI', 'Uses smart_scripts'],
  ['NullCreatureAI', 'NullCreatureAI', 'Does nothing'],
  ['TriggerAI', 'TriggerAI'],
  ['AggressorAI', 'AggressorAI', 'Attacks anything in aggro range'],
  ['ReactorAI', 'ReactorAI', 'Attacks only when attacked'],
  ['PassiveAI', 'PassiveAI'],
  ['CritterAI', 'CritterAI'],
  ['GuardAI', 'GuardAI'],
  ['PetAI', 'PetAI'],
  ['TotemAI', 'TotemAI', 'Casts the spell in creature_template_spell index 1'],
  ['CombatAI', 'CombatAI'],
  ['ArcherAI', 'ArcherAI'],
  ['TurretAI', 'TurretAI'],
  ['VehicleAI', 'VehicleAI'],
  ['ScheduledChangeAI', 'ScheduledChangeAI']
])

/** Mouse cursor shown over the creature. NULL and '' both mean the default cursor. */
export const ICON_NAME = list([
  ['', '(default)'],
  ['Directions', 'Directions', 'Guards, teleporters'],
  ['Speak', 'Speak', 'Chat bubble: quest or gossip'],
  ['Buy', 'Buy', 'Brown bag: vendor only'],
  ['Trainer', 'Trainer', 'Book'],
  ['Taxi', 'Taxi', 'Winged boot'],
  ['Repair', 'Repair', 'Anvil'],
  ['Interact', 'Interact', 'Cog: quest or transport'],
  ['Pickup', 'Pickup', 'Hand'],
  ['LootAll', 'LootAll', 'Several bags'],
  ['Attack', 'Attack', 'Sword'],
  ['Gunner', 'Gunner', 'Turret or player-controlled'],
  ['vehichleCursor', 'vehichleCursor', 'Player-controlled vehicle (spelled this way in the client)'],
  ['Driver', 'Driver', 'Steering wheel'],
  ['Point', 'Point'],
  ['Quest', 'Quest', 'Unused'],
  ['PVP', 'PVP', 'Unused']
])

export const NPC_FLAGS = list([
  [0x1, 'Gossip', 'Opens a menu when there are several gossip options'],
  [0x2, 'Quest giver', 'Needed for any creature that gives or takes quests'],
  [0x4, 'Unknown 1', 'UNIT_NPC_FLAG_UNK1'],
  [0x8, 'Unknown 2', 'UNIT_NPC_FLAG_UNK2'],
  [0x10, 'Trainer', 'Has a trainer list'],
  [0x20, 'Class trainer'],
  [0x40, 'Profession trainer'],
  [0x80, 'Vendor', 'Needed for any creature that sells items'],
  [0x100, 'Vendor: ammo'],
  [0x200, 'Vendor: food'],
  [0x400, 'Vendor: poison'],
  [0x800, 'Vendor: reagent'],
  [0x1000, 'Repairer'],
  [0x2000, 'Flight master'],
  [0x4000, 'Spirit healer', 'Invisible to the living; PvE resurrect'],
  [0x8000, 'Spirit guide', 'Invisible to the living; PvP resurrect'],
  [0x10000, 'Innkeeper', 'Can set hearthstone'],
  [0x20000, 'Banker'],
  [0x40000, 'Petitioner', 'Guild and arena petitions'],
  [0x80000, 'Tabard designer'],
  [0x100000, 'Battlemaster', 'Queues players for battlegrounds'],
  [0x200000, 'Auctioneer'],
  [0x400000, 'Stable master'],
  [0x800000, 'Guild banker'],
  [0x1000000, 'Spellclick', 'Needs npc_spellclick_spells rows'],
  [0x2000000, 'Player vehicle', 'Mounts with vehicle data'],
  [0x4000000, 'Mailbox', 'Right-click opens the mailbox']
])

export const UNIT_FLAGS = list([
  [0x1, 'Server controlled', 'UNIT_FLAG_SERVER_CONTROLLED: movement controlled by the server'],
  [0x2, 'Not attackable', 'UNIT_FLAG_NON_ATTACKABLE'],
  [0x4, 'Remove client control', 'UNIT_FLAG_REMOVE_CLIENT_CONTROL (legacy)'],
  [0x8, 'Player controlled', 'UNIT_FLAG_PLAYER_CONTROLLED'],
  [0x10, 'Evading home', 'UNIT_FLAG_EVADING_HOME'],
  [0x20, 'Preparation', 'UNIT_FLAG_PREPARATION: no reagents for SPELL_ATTR5_NO_REAGENT_WHILE_PREP spells'],
  [0x40, 'Unknown 6', 'UNIT_FLAG_UNK_6'],
  [0x80, 'Not attackable 1', 'UNIT_FLAG_NOT_ATTACKABLE_1: with Player controlled = not PvP attackable'],
  [0x100, 'Immune to players', 'UNIT_FLAG_IMMUNE_TO_PC: no combat or assist with players'],
  [0x200, 'Immune to NPCs', 'UNIT_FLAG_IMMUNE_TO_NPC: no combat or assist with NPCs'],
  [0x400, 'Looting', 'UNIT_FLAG_LOOTING: loot animation'],
  [0x800, 'Pet in combat', 'UNIT_FLAG_PET_IN_COMBAT'],
  [0x1000, 'PvP enabling', 'UNIT_FLAG_PVP_ENABLING (moved to PvP flags in 3.0.3)'],
  [0x2000, 'Silenced', 'UNIT_FLAG_SILENCED'],
  [0x4000, 'Cannot swim', 'UNIT_FLAG_CANNOT_SWIM'],
  [0x8000, 'Can swim', 'UNIT_FLAG_CAN_SWIM: swim animation in water'],
  [0x10000, 'Not attackable 2', 'UNIT_FLAG_NON_ATTACKABLE_2: removes the attackable icon'],
  [0x20000, 'Pacified', 'UNIT_FLAG_PACIFIED: will not attack'],
  [0x40000, 'Stunned', 'UNIT_FLAG_STUNNED'],
  [0x80000, 'In combat', 'UNIT_FLAG_IN_COMBAT'],
  [0x100000, 'On taxi', 'UNIT_FLAG_ON_TAXI'],
  [0x200000, 'Disarmed', 'UNIT_FLAG_DISARMED'],
  [0x400000, 'Confused', 'UNIT_FLAG_CONFUSED'],
  [0x800000, 'Fleeing', 'UNIT_FLAG_FLEEING'],
  [0x1000000, 'Possessed', 'UNIT_FLAG_POSSESSED: controlled by a player (possess or vehicle)'],
  [0x2000000, 'Not selectable', 'UNIT_FLAG_UNINTERACTIBLE: cannot be clicked or targeted'],
  [0x4000000, 'Skinnable', 'UNIT_FLAG_SKINNABLE'],
  [0x8000000, 'Mount', 'UNIT_FLAG_MOUNT'],
  [0x10000000, 'Unknown 28', 'UNIT_FLAG_UNK_28'],
  [0x20000000, 'No chat emotes', 'UNIT_FLAG_PREVENT_EMOTES_FROM_CHAT_TEXT'],
  [0x40000000, 'Sheathe', 'UNIT_FLAG_SHEATHE'],
  [0x80000000, 'Immune to damage', 'UNIT_FLAG_IMMUNE']
])

export const UNIT_FLAGS2 = list([
  [0x1, 'Feign death'],
  [0x2, 'Hide body', 'Hides the model, shows only equipment'],
  [0x4, 'Ignore reputation'],
  [0x8, 'Comprehend language'],
  [0x10, 'Mirror image'],
  [0x20, 'Do not fade in', 'Appears instantly when summoned'],
  [0x40, 'Force movement'],
  [0x80, 'Disarm off-hand'],
  [0x100, 'Disable predicted stats', 'Used by raid frames'],
  [0x200, 'Unknown 1', 'UNIT_FLAG2_UNK_1'],
  [0x400, 'Disarm ranged', 'Does not hide the ranged weapon'],
  [0x800, 'Regenerate power'],
  [0x1000, 'Restrict party interaction', 'Only party or raid members can interact'],
  [0x2000, 'Prevent spellclick'],
  [0x4000, 'Allow enemy interact'],
  [0x8000, 'Cannot turn'],
  [0x10000, 'Unknown 2', 'UNIT_FLAG2_UNK2'],
  [0x20000, 'Play death animation', 'Special death animation'],
  [0x40000, 'Allow cheat spells', 'Allows spells with SPELL_ATTR7_IS_CHEAT_SPELL']
])

export const DYNAMIC_FLAGS = list([
  [0x1, 'Lootable'],
  [0x2, 'Track unit', 'Small dot on the minimap'],
  [0x4, 'Tapped', 'Grey name'],
  [0x8, 'Tapped by player'],
  [0x10, 'Special info'],
  [0x20, 'Dead', 'Looks dead, but can still be attacked'],
  [0x40, 'Refer a friend'],
  [0x80, 'Tapped by all threat list']
])

export const TYPE_FLAGS = list([
  [0x1, 'Tameable', 'Must be a beast with a family set'],
  [0x2, 'Visible to ghosts', 'Dead players can see it'],
  [0x4, 'Boss', 'Level shown as ??; immune to knockback'],
  [0x8, 'No wound animation', 'No wound animation on parry'],
  [0x10, 'No faction tooltip'],
  [0x20, 'More audible'],
  [0x40, 'Spell attackable'],
  [0x80, 'Interact while dead', 'Creature dead, player alive'],
  [0x100, 'Herbalism', 'Skin with herbalism'],
  [0x200, 'Mining', 'Skin with mining'],
  [0x400, 'No death message', 'Not shown in the combat log'],
  [0x800, 'Allow mounted combat'],
  [0x1000, 'Can assist', 'May help players in range'],
  [0x2000, 'No pet bar'],
  [0x4000, 'Mask UID'],
  [0x8000, 'Engineering', 'Skin with engineering'],
  [0x10000, 'Exotic pet', 'Also needs Tameable'],
  [0x20000, 'Use model collision size'],
  [0x40000, 'Interact in combat'],
  [0x80000, 'Collide with missiles'],
  [0x100000, 'No name plate'],
  [0x200000, 'No mounted animations'],
  [0x400000, 'Link all'],
  [0x800000, 'Interact only with creator'],
  [0x1000000, 'No unit event sounds'],
  [0x2000000, 'No shadow blob'],
  [0x4000000, 'Treat as raid unit', 'Targetable by party/raid-only spells'],
  [0x8000000, 'Force gossip', 'Single gossip option'],
  [0x10000000, 'Do not sheathe'],
  [0x20000000, 'No target on interaction'],
  [0x40000000, 'Hide name'],
  [0x80000000, 'Quest boss']
])

export const FLAGS_EXTRA = list([
  [0x1, 'Instance bind', 'Kill binds the instance to the killer and group'],
  [0x2, 'Civilian', 'Never aggroes'],
  [0x4, 'No parry'],
  [0x8, 'No parry haste', 'No counter-attack on parry'],
  [0x10, 'No block'],
  [0x20, 'No crushing blows'],
  [0x40, 'No XP', 'Kill gives no experience'],
  [0x80, 'Trigger', 'Invisible trigger creature'],
  [0x100, 'No taunt', 'Immune to taunt'],
  [0x200, 'No move flags update'],
  [0x400, 'Ghost visibility', 'Only visible to dead players'],
  [0x800, 'Use off-hand attack'],
  [0x1000, 'No sell vendor', 'Players cannot sell to this vendor'],
  [0x2000, 'Cannot enter combat'],
  [0x4000, 'World event', 'Custom flag for world event creatures'],
  [0x8000, 'Guard'],
  [0x10000, 'Ignore feign death'],
  [0x20000, 'No crits'],
  [0x40000, 'No skill gains', 'Does not raise weapon skills'],
  [0x80000, 'Taunt diminishing returns'],
  [0x100000, 'All diminishing returns', 'Subject to all diminishing returns like a player'],
  [0x200000, 'No player damage required', 'Kill credit without player damage'],
  [0x10000000, 'Dungeon boss', 'Set by the core at runtime. Do not set it in the database: it causes a startup error.'],
  [0x20000000, 'Ignore pathfinding'],
  [0x40000000, 'Immune to knockback']
])

export const MECHANIC_IMMUNE = list([
  [0x1, 'Charm'],
  [0x2, 'Disoriented'],
  [0x4, 'Disarm'],
  [0x8, 'Distract'],
  [0x10, 'Fear'],
  [0x20, 'Grip', 'Death Grip and similar'],
  [0x40, 'Root'],
  [0x80, 'Slow attack'],
  [0x100, 'Silence'],
  [0x200, 'Sleep'],
  [0x400, 'Snare'],
  [0x800, 'Stun'],
  [0x1000, 'Freeze'],
  [0x2000, 'Knockout', 'Incapacitate, e.g. Repentance'],
  [0x4000, 'Bleed'],
  [0x8000, 'Bandage'],
  [0x10000, 'Polymorph'],
  [0x20000, 'Banish'],
  [0x40000, 'Shield'],
  [0x80000, 'Shackle', 'Undead only'],
  [0x100000, 'Mount'],
  [0x200000, 'Infected', 'Frost Fever, Blood Plague…'],
  [0x400000, 'Turn', 'Turn Evil'],
  [0x800000, 'Horror', 'Death Coil'],
  [0x1000000, 'Invulnerability', 'Forbearance, Nether Protection…'],
  [0x2000000, 'Interrupt'],
  [0x4000000, 'Daze'],
  [0x8000000, 'Discovery'],
  [0x10000000, 'Immune shield', 'Divine Shield, Ice Block, Hand of Protection'],
  [0x20000000, 'Sapped'],
  [0x40000000, 'Enraged']
])

export const SCHOOL_IMMUNE = list([
  [0x1, 'Physical'],
  [0x2, 'Holy'],
  [0x4, 'Fire'],
  [0x8, 'Nature'],
  [0x10, 'Frost'],
  [0x20, 'Shadow'],
  [0x40, 'Arcane']
])

// ── creature_template_addon ──────────────────────────────────────

export const STAND_STATE = list([
  [0, 'Stand'],
  [1, 'Sit'],
  [2, 'Sit (chair)'],
  [3, 'Sleep'],
  [4, 'Sit (low chair)'],
  [5, 'Sit (medium chair)'],
  [6, 'Sit (high chair)'],
  [7, 'Dead', 'Empty health bar; combine with a dead emote to look dead'],
  [8, 'Kneel'],
  [9, 'Submerged', 'Below the ground']
])

export const ANIM_TIER = list([
  [0, 'Ground'],
  [1, 'Swim', 'Not handled by the client; should not be used'],
  [2, 'Hover', 'Flying animations; enables hover'],
  [3, 'Fly'],
  [4, 'Submerged']
])

export const VIS_FLAGS = list([
  [0x1, 'Unknown 1'],
  [0x2, 'Creep'],
  [0x4, 'Untrackable'],
  [0x8, 'Unknown 4'],
  [0x10, 'Unknown 5']
])

export const SHEATH_STATE = list([
  [0, 'Unarmed', 'No weapon drawn'],
  [1, 'Melee', 'Melee weapon drawn'],
  [2, 'Ranged', 'Ranged weapon drawn']
])

export const PVP_FLAGS = list([
  [0x1, 'PvP'],
  [0x2, 'Unknown 1'],
  [0x4, 'Free-for-all PvP'],
  [0x8, 'Sanctuary'],
  [0x10, 'Unknown 4'],
  [0x20, 'Unknown 5'],
  [0x40, 'Unknown 6'],
  [0x80, 'Unknown 7']
])

export const VISIBILITY_DISTANCE = list([
  [0, 'Normal (100 m)'],
  [1, 'Tiny (25 m)'],
  [2, 'Small (50 m)'],
  [3, 'Large (200 m)'],
  [4, 'Gigantic (400 m)'],
  [5, 'Infinite']
])

// ── creature_template_movement (CreatureData.h; an empty value keeps the server default) ──

const DEFAULT = (what: string): Option => ({ value: '', label: `Default (${what})`, hint: 'NULL: the server default' })

export const MOVE_GROUND: Option[] = [
  DEFAULT('run'),
  ...list([
    [0, 'None', 'Can’t move on the ground'],
    [1, 'Run'],
    [2, 'Hover']
  ])
]

export const MOVE_SWIM: Option[] = [
  DEFAULT('can swim'),
  ...list([
    [0, 'Can’t swim'],
    [1, 'Can swim']
  ])
]

export const MOVE_FLIGHT: Option[] = [
  DEFAULT('none'),
  ...list([
    [0, 'None'],
    [1, 'Disable gravity', 'Floats in the air'],
    [2, 'Can fly', 'Deprecated: use Disable gravity']
  ])
]

export const MOVE_ROOTED: Option[] = [
  DEFAULT('not rooted'),
  ...list([
    [0, 'Not rooted'],
    [1, 'Rooted', 'Never moves']
  ])
]

export const MOVE_CHASE: Option[] = [
  DEFAULT('run'),
  ...list([
    [0, 'Run'],
    [1, 'Can walk'],
    [2, 'Always walk']
  ])
]

export const MOVE_RANDOM: Option[] = [
  DEFAULT('walk'),
  ...list([
    [0, 'Walk'],
    [1, 'Can run'],
    [2, 'Always run']
  ])
]
