/**
 * Value lists for gameobject_template and gameobject_template_addon, from trinitycore.info
 * (database/335/world/gameobject_template and gameobject_template_addon) and the TrinityCore
 * source (SharedDefines.h GameobjectTypes / GameObjectFlags, ObjectMgr::LoadGameObjectTemplate).
 */
import { LANGUAGE } from '../languages'
import type { LookupKind } from '../lookups'
import { optionList, type Option } from '../schema'

const list = optionList

export const GO_TYPE = list([
  [0, 'Door', 'GAMEOBJECT_TYPE_DOOR'],
  [1, 'Button', 'GAMEOBJECT_TYPE_BUTTON'],
  [2, 'Quest giver', 'GAMEOBJECT_TYPE_QUESTGIVER'],
  [3, 'Chest', 'GAMEOBJECT_TYPE_CHEST: also herbs, ore and other lootable nodes'],
  [4, 'Binder', 'GAMEOBJECT_TYPE_BINDER'],
  [5, 'Generic', 'GAMEOBJECT_TYPE_GENERIC'],
  [6, 'Trap', 'GAMEOBJECT_TYPE_TRAP'],
  [7, 'Chair', 'GAMEOBJECT_TYPE_CHAIR'],
  [8, 'Spell focus', 'GAMEOBJECT_TYPE_SPELL_FOCUS: anvils, forges, campfires…'],
  [9, 'Text', 'GAMEOBJECT_TYPE_TEXT: books, plaques'],
  [10, 'Goober', 'GAMEOBJECT_TYPE_GOOBER: a usable object (quest objects, levers…)'],
  [11, 'Transport', 'GAMEOBJECT_TYPE_TRANSPORT: elevators'],
  [12, 'Area damage', 'GAMEOBJECT_TYPE_AREADAMAGE'],
  [13, 'Camera', 'GAMEOBJECT_TYPE_CAMERA: plays a cinematic'],
  [14, 'Map object', 'GAMEOBJECT_TYPE_MAP_OBJECT'],
  [15, 'Map object transport', 'GAMEOBJECT_TYPE_MAP_OBJ_TRANSPORT: ships and zeppelins'],
  [16, 'Duel arbiter', 'GAMEOBJECT_TYPE_DUEL_ARBITER'],
  [17, 'Fishing node', 'GAMEOBJECT_TYPE_FISHINGNODE: the fishing bobber'],
  [18, 'Ritual', 'GAMEOBJECT_TYPE_RITUAL: summoning portals and the like'],
  [19, 'Mailbox', 'GAMEOBJECT_TYPE_MAILBOX'],
  [20, 'Do not use', 'GAMEOBJECT_TYPE_DO_NOT_USE'],
  [21, 'Guard post', 'GAMEOBJECT_TYPE_GUARDPOST'],
  [22, 'Spell caster', 'GAMEOBJECT_TYPE_SPELLCASTER: casts a spell on whoever uses it'],
  [23, 'Meeting stone', 'GAMEOBJECT_TYPE_MEETINGSTONE'],
  [24, 'Flag stand', 'GAMEOBJECT_TYPE_FLAGSTAND'],
  [25, 'Fishing hole', 'GAMEOBJECT_TYPE_FISHINGHOLE: fish schools'],
  [26, 'Flag drop', 'GAMEOBJECT_TYPE_FLAGDROP'],
  [27, 'Mini game', 'GAMEOBJECT_TYPE_MINI_GAME'],
  [28, 'Do not use 2', 'GAMEOBJECT_TYPE_DO_NOT_USE_2'],
  [29, 'Capture point', 'GAMEOBJECT_TYPE_CAPTURE_POINT'],
  [30, 'Aura generator', 'GAMEOBJECT_TYPE_AURA_GENERATOR'],
  [31, 'Dungeon difficulty', 'GAMEOBJECT_TYPE_DUNGEON_DIFFICULTY'],
  [32, 'Barber chair', 'GAMEOBJECT_TYPE_BARBER_CHAIR'],
  [33, 'Destructible building', 'GAMEOBJECT_TYPE_DESTRUCTIBLE_BUILDING'],
  [34, 'Guild bank', 'GAMEOBJECT_TYPE_GUILD_BANK'],
  [35, 'Trapdoor', 'GAMEOBJECT_TYPE_TRAPDOOR']
])

/** enum GameObjectFlags (SharedDefines.h); 0x100 is not defined. */
export const GO_FLAGS = list([
  [0x1, 'In use', 'GO_FLAG_IN_USE: no interaction while it animates'],
  [0x2, 'Locked', 'GO_FLAG_LOCKED: needs a key, spell or event to open; shows "Locked" in the tooltip'],
  [
    0x4,
    'Interact condition',
    'GO_FLAG_INTERACT_COND: untargetable; interaction needs a condition (GO_DYNFLAG_LO_ACTIVATE)'
  ],
  [0x8, 'Transport', 'GO_FLAG_TRANSPORT: carries players (boat, elevator, car)'],
  [0x10, 'Not selectable', 'GO_FLAG_NOT_SELECTABLE: not even in GM mode'],
  [0x20, 'No despawn', 'GO_FLAG_NODESPAWN: never despawns; typical for doors, which only change state'],
  [0x40, 'AI obstacle', 'GO_FLAG_AI_OBSTACLE: registered in the client’s AIObstacleMgr; purpose unknown'],
  [0x80, 'Freeze animation', 'GO_FLAG_FREEZE_ANIMATION'],
  [0x200, 'Damaged', 'GO_FLAG_DAMAGED: siege damaged'],
  [0x400, 'Destroyed', 'GO_FLAG_DESTROYED']
])

/** Registered in CreatureAIRegistry.cpp; any other AIName is cleared at startup. */
export const GO_AI_NAME = list([
  ['', '(default)', 'No AIName: ScriptName or the default AI'],
  ['SmartGameObjectAI', 'SmartGameObjectAI', 'Uses smart_scripts'],
  ['GameObjectAI', 'GameObjectAI'],
  ['NullGameObjectAI', 'NullGameObjectAI', 'Does nothing']
])

const CHAIR_HEIGHT = list([
  [0, 'Low', 'UNIT_STAND_STATE_SIT_LOW_CHAIR'],
  [1, 'Medium', 'UNIT_STAND_STATE_SIT_MEDIUM_CHAIR'],
  [2, 'High', 'UNIT_STAND_STATE_SIT_HIGH_CHAIR']
])

const TRAP_TYPE = list([
  [0, 'Stays after casting'],
  [1, 'Despawns after casting'],
  [2, 'Casts when spawned']
])

const DIFFICULTY = list([
  [0, 'Normal (10 / 5)', 'DUNGEON_DIFFICULTY_NORMAL / RAID_DIFFICULTY_10MAN_NORMAL'],
  [1, 'Heroic (25 / 5)', 'DUNGEON_DIFFICULTY_HEROIC / RAID_DIFFICULTY_25MAN_NORMAL'],
  [2, '10 heroic', 'RAID_DIFFICULTY_10MAN_HEROIC'],
  [3, '25 heroic', 'RAID_DIFFICULTY_25MAN_HEROIC']
])

const IGNORED_BY_PATHING = list([
  [-1, '-1'],
  [0, 'No'],
  [1, 'Yes']
])

/** How one DataN column is edited for a type. */
export interface GoDataField {
  /** 0–23. */
  n: number
  label: string
  hint?: string
  /** Id of another table or DBC file. */
  lookup?: LookupKind
  bool?: boolean
  options?: Option[]
  /** Not handled by the server, only sent to the client. */
  unused?: boolean
  /** Checked like ObjectMgr::LoadGameObjectTemplate does. */
  check?: 'lock' | 'linkedTrap' | 'spell' | 'bool' | 'chairHeight'
}

const UNUSED = 'Not handled by the server; only sent to the client.'

const f = (n: number, label: string, extra: Partial<GoDataField> = {}): GoDataField => ({
  n,
  label,
  ...extra,
  hint: [extra.hint, extra.unused ? UNUSED : ''].filter(Boolean).join(' ') || undefined
})
const lock = (n: number): GoDataField =>
  f(n, 'Lock', { hint: 'Lock.dbc id: the key, skill or spell needed to open it.', check: 'lock' })
const bool = (n: number, label: string, hint?: string, unused?: boolean): GoDataField =>
  f(n, label, { bool: true, hint, unused })
const large = (n: number): GoDataField => bool(n, 'Large', 'Visible from further away.')
const losOk = (n: number): GoDataField => bool(n, 'Ignore line of sight', 'Usable without line of sight.')
const noDamageImmune = (n: number): GoDataField =>
  f(n, 'No damage immune', {
    bool: true,
    check: 'bool',
    hint: 'Can’t be used by a player who is immune (e.g. Divine Shield).'
  })
const startOpen = (n: number): GoDataField => bool(n, 'Starts open', 'Spawns in the activated state.')
const autoClose = (n: number): GoDataField => f(n, 'Auto close time', { hint: 'Milliseconds until it resets.' })
const linkedTrap = (n: number): GoDataField =>
  f(n, 'Linked trap', {
    lookup: 'gameobject',
    check: 'linkedTrap',
    hint: 'gameobject_template entry of a Trap (type 6), triggered on use.'
  })
const spell = (n: number, label: string, hint?: string, unused?: boolean): GoDataField =>
  f(n, label, { lookup: 'spell', hint, unused })
const quest = (n: number, hint = 'The quest must be active to use it.'): GoDataField =>
  f(n, 'Quest', { lookup: 'quest', hint })
const pageMaterial = (n: number): GoDataField =>
  f(n, 'Page material', { hint: 'PageTextMaterial.dbc id: the background of the text window.' })
const language = (n: number): GoDataField => f(n, 'Language', { options: LANGUAGE, hint: 'Languages.dbc id' })
const openText = (n: number): GoDataField => f(n, 'Open text', { unused: true, hint: 'Unknown text id.' })
const closeText = (n: number): GoDataField => f(n, 'Close text', { unused: true, hint: 'Unknown text id.' })
const condition = (n: number, label = 'Condition 1'): GoDataField => f(n, label, { unused: true })
const event = (n: number, label: string, unused = false): GoDataField =>
  f(n, label, { unused, hint: unused ? 'Event id.' : 'event_scripts id; also usable from scripts and SmartAI.' })
const allowMounted = (n: number): GoDataField => bool(n, 'Usable mounted', 'Usable while mounted or in a vehicle.')
const serverOnly = (n: number): GoDataField => bool(n, 'Server only', 'Not visible in the client.')
const floatingTooltip = (n: number): GoDataField => bool(n, 'Floating tooltip', undefined, true)
const floatOnWater = (n: number): GoDataField => bool(n, 'Floats on water', undefined, true)
const gossip = (n: number): GoDataField => f(n, 'Gossip menu', { lookup: 'gossipMenu' })
const map = (n: number, hint?: string, unused?: boolean): GoDataField => f(n, 'Map', { lookup: 'map', hint, unused })
const empty = (n: number, label: string, hint?: string): GoDataField => f(n, label, { unused: true, hint })

/** Data0–Data23 per type (trinitycore.info gameobject_template). Types not listed use none. */
export const GO_DATA: Record<number, GoDataField[]> = {
  0: [
    startOpen(0),
    lock(1),
    autoClose(2),
    noDamageImmune(3),
    openText(4),
    closeText(5),
    f(6, 'Ignored by pathing', { options: IGNORED_BY_PATHING, unused: true }),
    condition(7)
  ],
  1: [
    startOpen(0),
    lock(1),
    autoClose(2),
    linkedTrap(3),
    noDamageImmune(4),
    large(5),
    openText(6),
    closeText(7),
    losOk(8),
    condition(9)
  ],
  2: [
    lock(0),
    f(1, 'Quest list', { unused: true }),
    pageMaterial(2),
    gossip(3),
    f(4, 'Custom animation', { unused: true, hint: '0–4.' }),
    noDamageImmune(5),
    openText(6),
    losOk(7),
    allowMounted(8),
    large(9),
    condition(10)
  ],
  3: [
    lock(0),
    f(1, 'Loot', { lookup: 'gameobjectLoot', hint: 'gameobject_loot_template Entry.' }),
    f(2, 'Restock time', { hint: 'Seconds; restocks if it wasn’t fully looted.' }),
    f(3, 'Consumable', { bool: true, check: 'bool', hint: 'Despawns after use.' }),
    f(4, 'Min successful opens', { hint: 'Mining, herbalism… Deprecated after 3.0.' }),
    f(5, 'Max successful opens', { hint: 'Deprecated after 3.0.' }),
    event(6, 'Looted event'),
    linkedTrap(7),
    quest(8, 'Quest that must be rewarded to use it (not used at the moment).'),
    f(9, 'Level', { hint: 'Minimum level to open, 0–80.' }),
    losOk(10),
    bool(11, 'Leave loot', undefined, true),
    bool(12, 'Not in combat', undefined, true),
    bool(13, 'Log loot', undefined, true),
    openText(14),
    bool(15, 'Group loot rules', 'Uses the group’s loot rules.'),
    floatingTooltip(16),
    condition(17)
  ],
  5: [
    floatingTooltip(0),
    bool(1, 'Highlight', undefined, true),
    serverOnly(2),
    large(3),
    floatOnWater(4),
    quest(5),
    condition(6)
  ],
  6: [
    lock(0),
    f(1, 'Level', { hint: 'The NPC level the spell is cast at.' }),
    f(2, 'Diameter', { hint: 'Activation diameter.' }),
    spell(3, 'Spell'),
    f(4, 'Trap type', { options: TRAP_TYPE }),
    f(5, 'Cooldown', { hint: 'Seconds.' }),
    autoClose(6),
    f(7, 'Start delay', { hint: 'Seconds.' }),
    serverOnly(8),
    bool(9, 'Stealthed', 'Needs stealth detection to be seen.'),
    large(10),
    bool(11, 'Invisible', 'Needs invisibility detection to be seen.'),
    openText(12),
    closeText(13),
    bool(14, 'Ignore totems', undefined, true),
    condition(15)
  ],
  7: [
    f(0, 'Slots', { hint: 'How many players can sit on it.' }),
    f(1, 'Height', { options: CHAIR_HEIGHT, check: 'chairHeight' }),
    bool(2, 'Only creator can use', undefined, true),
    event(3, 'Triggered event', true),
    condition(4)
  ],
  8: [
    f(0, 'Spell focus', { hint: 'SpellFocusObject.dbc id, as in Spell.dbc RequiresSpellFocus.' }),
    f(1, 'Radius', { hint: 'Yards.' }),
    linkedTrap(2),
    serverOnly(3),
    quest(4),
    large(5),
    floatingTooltip(6),
    floatOnWater(7),
    condition(8)
  ],
  9: [
    f(0, 'Page', { lookup: 'pageText', hint: 'page_text ID.' }),
    language(1),
    pageMaterial(2),
    allowMounted(3),
    condition(4)
  ],
  10: [
    lock(0),
    quest(1),
    event(2, 'Event'),
    autoClose(3),
    f(4, 'Custom animation', { hint: '0–4; sent to the client when used.' }),
    f(5, 'Consumable', { bool: true, check: 'bool', hint: 'Despawns after use.' }),
    f(6, 'Cooldown', { hint: 'Seconds.' }),
    f(7, 'Page', { lookup: 'pageText', hint: 'page_text ID.' }),
    language(8),
    pageMaterial(9),
    spell(10, 'Spell', 'Cast on the user.'),
    noDamageImmune(11),
    linkedTrap(12),
    large(13),
    openText(14),
    closeText(15),
    losOk(16),
    allowMounted(17),
    floatingTooltip(18),
    gossip(19),
    bool(20, 'World state sets state', undefined, true),
    floatOnWater(21),
    condition(22)
  ],
  11: [
    f(0, 'Pause', { hint: 'Possibly used as the object’s level.' }),
    startOpen(1),
    autoClose(2),
    event(3, 'Pause 1 event', true),
    event(4, 'Pause 2 event', true),
    map(5, 'Map-object transports are maps of their own.', true)
  ],
  12: [
    lock(0),
    f(1, 'Radius', { unused: true }),
    f(2, 'Min damage', { unused: true }),
    f(3, 'Max damage', { unused: true }),
    f(4, 'Damage school', { unused: true }),
    autoClose(5),
    openText(6),
    closeText(7)
  ],
  13: [lock(0), f(1, 'Cinematic', { hint: 'CinematicCamera.dbc id.' }), event(2, 'Event'), openText(3), condition(4)],
  15: [
    f(0, 'Taxi path', { hint: 'TaxiPath.dbc id: the route it travels.' }),
    f(1, 'Move speed'),
    f(2, 'Acceleration'),
    event(3, 'Start event', true),
    event(4, 'Stop event', true),
    f(5, 'Transport physics', { unused: true }),
    map(6, 'Map-object transports are maps of their own.'),
    f(7, 'World state 1', { unused: true }),
    bool(8, 'Can be stopped')
  ],
  18: [
    f(0, 'Participants', { hint: 'Players who must use it.' }),
    spell(1, 'Spell', 'Cast once enough players have used it.'),
    spell(2, 'Animation spell', 'Cast on each use.'),
    bool(3, 'Persistent', 'Stays active after it completes.'),
    spell(4, 'Caster target spell', 'Cast on a random user once it completes.'),
    f(5, 'Caster target spell targets', { hint: 'How many times that spell is cast.' }),
    bool(6, 'Casters grouped', 'Users must be in a party with the owner.'),
    bool(7, 'No target check', undefined, true),
    condition(8)
  ],
  19: [condition(0)],
  21: [f(0, 'Creature', { lookup: 'creature', unused: true }), f(1, 'Charges', { hint: 'Maximum number of uses.' })],
  22: [
    f(0, 'Spell', { lookup: 'spell', check: 'spell', hint: 'Cast on the user. Required.' }),
    f(1, 'Charges', { hint: 'Maximum number of uses.' }),
    bool(2, 'Party only', 'Users must be in a party with the owner.'),
    allowMounted(3),
    large(4),
    condition(5)
  ],
  23: [
    f(0, 'Min level', { hint: 'Minimum player level to use it.' }),
    f(1, 'Max level', { hint: 'Maximum player level to use it.' }),
    f(2, 'Area', { lookup: 'area', unused: true })
  ],
  24: [
    lock(0),
    spell(1, 'Pickup spell', undefined, true),
    f(2, 'Radius', { unused: true }),
    spell(3, 'Return aura', undefined, true),
    spell(4, 'Return spell', undefined, true),
    noDamageImmune(5),
    openText(6),
    losOk(7),
    condition(8)
  ],
  25: [
    f(0, 'Radius', { hint: 'How close the bobber must land.' }),
    f(1, 'Loot', { lookup: 'gameobjectLoot', hint: 'gameobject_loot_template Entry.' }),
    f(2, 'Min successful opens', { hint: 'Minimum number of catches.' }),
    f(3, 'Max successful opens', { hint: 'Maximum number of catches.' }),
    f(4, 'Lock', { hint: 'Lock.dbc id (usually 1628).', check: 'lock' })
  ],
  26: [lock(0), event(1, 'Event', true), spell(2, 'Pickup spell', undefined, true), noDamageImmune(3), openText(4)],
  27: [f(0, 'Game type', { unused: true })],
  29: [
    f(0, 'Radius', { hint: 'Players this close count toward the capture.' }),
    spell(1, 'Spell', 'Server-side spell.', true),
    f(2, 'World state 1', { hint: 'World state shown while capturing.' }),
    f(3, 'World state 2', { hint: 'World state of the capture progress.' }),
    event(4, 'Win event 1', true),
    event(5, 'Win event 2', true),
    event(6, 'Contested event 1', true),
    event(7, 'Contested event 2', true),
    event(8, 'Progress event 1', true),
    event(9, 'Progress event 2', true),
    event(10, 'Neutral event 1', true),
    event(11, 'Neutral event 2', true),
    f(12, 'Neutral percent', { hint: '0–100: the neutral part of the bar; the rest is split between the factions.' }),
    f(13, 'World state 3', { hint: 'World state of the neutral percent.' }),
    f(14, 'Min superiority', { unused: true, hint: 'Minimum players needed to capture.' }),
    f(15, 'Max superiority', { unused: true, hint: 'Maximum players counted.' }),
    f(16, 'Min time', { hint: 'Seconds for a full capture with the most players.' }),
    f(17, 'Max time', { hint: 'Seconds for a full capture with the fewest players.' }),
    large(18),
    bool(19, 'Highlight', undefined, true),
    f(20, 'Starting value', { unused: true, hint: '0 = Horde owned, 100 = Alliance owned.' }),
    f(21, 'Unidirectional', { unused: true })
  ],
  30: [
    startOpen(0),
    f(1, 'Radius', { unused: true }),
    spell(2, 'Aura 1', undefined, true),
    condition(3),
    spell(4, 'Aura 2', undefined, true),
    condition(5, 'Condition 2'),
    serverOnly(6)
  ],
  31: [map(0, 'Where it sends the player.'), f(1, 'Difficulty', { options: DIFFICULTY })],
  32: [f(0, 'Chair height', { options: CHAIR_HEIGHT, check: 'chairHeight' }), f(1, 'Height offset', { unused: true })],
  33: [
    f(0, 'Intact hits', { hint: 'Intact hits + damaged hits = total health.' }),
    f(1, 'Credit creature', { lookup: 'creature', unused: true, hint: 'Kill credit.' }),
    empty(2, 'Empty 1'),
    event(3, 'Intact event', true),
    f(4, 'Damaged display', { lookup: 'gameobjectDisplay', unused: true }),
    f(5, 'Damaged hits', { hint: 'At or below this, the object counts as damaged.' }),
    empty(6, 'Empty 3'),
    empty(7, 'Empty 4'),
    empty(8, 'Empty 5'),
    event(9, 'Damaged event'),
    f(10, 'Destroyed display', { lookup: 'gameobjectDisplay', unused: true }),
    empty(11, 'Empty 7'),
    empty(12, 'Empty 8'),
    empty(13, 'Empty 9'),
    event(14, 'Destroyed event'),
    empty(15, 'Empty 10'),
    f(16, 'Rebuild time', { unused: true, hint: 'Seconds.' }),
    empty(17, 'Empty 11'),
    f(18, 'Destructible data', { hint: 'DestructibleModelData.dbc id.' }),
    event(19, 'Rebuilding event'),
    empty(20, 'Empty 12'),
    empty(21, 'Empty 13'),
    event(22, 'Damage event', true),
    empty(23, 'Empty 14')
  ],
  34: [condition(0)],
  35: [f(0, 'When to pause', { unused: true }), startOpen(1), f(2, 'Auto close', { unused: true })]
}
