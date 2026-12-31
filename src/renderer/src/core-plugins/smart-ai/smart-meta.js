// What the generated data (smart-data.js for TrinityCore, smart-data-ac.js for AzerothCore) can't say: what a parameter holds (a spell, a creature, a
// flag set…), its value list, and how to phrase an event, action or target in a sentence.
// Value lists are from the servers' sources. useServer() picks whose SmartAI the lookups below answer for; the two
// share most ids but not all: AzerothCore's own (escorts, waypoints, formations…) are in the AC_ lists.
import { SMART as TRINITYCORE_SMART } from './smart-data.js'
import { SMART as AZEROTHCORE_SMART } from './smart-data-ac.js'

/** The generated data of the server in use. */
export let SMART = TRINITYCORE_SMART
let azerothCore = false
export const isAzerothCore = () => azerothCore

/** Lookup kinds of the app (core.lookups) that a parameter can hold. */
const KIND_BY_FIELD = {
  spell: 'spell',
  spellId: 'spell',
  spell_id: 'spell',
  creature: 'creature',
  creatureEntry: 'creature',
  quest: 'quest',
  questID: 'quest',
  emote: 'emote',
  emotes: 'emote',
  factionID: 'faction',
  pathID: 'waypointPath',
  mapID: 'map',
  map: 'map',
  zoneId: 'area',
  area: 'area',
  areaLightId: null,
  gossipMenuId: 'gossipMenu',
  gossipNpcTextId: 'npcText',
  textGroupID: null
}

/** "SECTION.KEY.field" → kind, where the field name alone doesn't say (or says it wrong). */
const KIND_OVERRIDES = {
  'action.FOLLOW.entry': 'creature',
  'action.SUMMON_GO.entry': 'gameobject',
  'action.ADD_ITEM.entry': 'item',
  'action.REMOVE_ITEM.entry': 'item',
  'action.UPDATE_TEMPLATE.creature': 'creature',
  'event.RESPAWN.map': 'map',
  'event.RESPAWN.area': 'area',
  'event.GOSSIP_SELECT.sender': 'gossipMenu',
  'event.TRANSPORT_ADDCREATURE.creature': 'creature',
  'event.DISTANCE_CREATURE.entry': 'creature',
  'event.DISTANCE_GAMEOBJECT.entry': 'gameobject',
  'event.TEXT_OVER.creatureEntry': 'creature',
  'event.AREATRIGGER_ONTRIGGER.id': null,
  'event.RECEIVE_EMOTE.emote': null,
  'target.CREATURE_GUID.entry': 'creature',
  'target.GAMEOBJECT_GUID.entry': 'gameobject',
  'target.CLOSEST_CREATURE.entry': 'creature',
  'target.CREATURE_RANGE.creature': 'creature',
  'target.CREATURE_DISTANCE.creature': 'creature',
  'target.GAMEOBJECT_RANGE.entry': 'gameobject',
  'target.GAMEOBJECT_DISTANCE.entry': 'gameobject',
  'target.CLOSEST_GAMEOBJECT.entry': 'gameobject',
  'target.CLOSEST_UNSPAWNED_GAMEOBJECT.entry': 'gameobject',
  'action.CROSS_CAST.targetParam1': null,
  'action.CROSS_CAST.targetParam2': null,
  'action.CROSS_CAST.targetParam3': null
}
/** The same for AzerothCore's own fields. An escort's path is in the `waypoints` table, not in waypoint_data. */
const AC_KIND_OVERRIDES = {
  'event.NEAR_UNIT.entry': null,
  'event.ESCORT_START.pathID': null,
  'event.ESCORT_REACHED.pathID': null,
  'event.ESCORT_PAUSED.pathID': null,
  'event.ESCORT_RESUMED.pathID': null,
  'event.ESCORT_STOPPED.pathID': null,
  'event.ESCORT_ENDED.pathID': null,
  'event.WAYPOINT_REACHED.pathId': 'waypointPath',
  'event.WAYPOINT_ENDED.pathId': 'waypointPath',
  'action.ESCORT_START.pathID': null,
  'action.WAYPOINT_START.pathId': 'waypointPath',
  'action.WAYPOINT_DATA_RANDOM.pathId1': 'waypointPath',
  'action.WAYPOINT_DATA_RANDOM.pathId2': 'waypointPath',
  'action.START_CLOSEST_WAYPOINT.pathId1': 'waypointPath',
  'action.START_CLOSEST_WAYPOINT.pathId2': 'waypointPath',
  'action.CONE_SUMMON.summonEntry': 'creature',
  'action.VORTEX_SUMMON.summonEntry': 'creature',
  'action.SUMMON_RADIAL.summonEntry': 'creature',
  'target.SUMMONED_CREATURES.entry': 'creature',
  'target.FORMATION.entry': 'creature',
  'target.HOSTILE_SECOND_AGGRO.aura': 'spell',
  'target.HOSTILE_LAST_AGGRO.aura': 'spell',
  'target.HOSTILE_RANDOM.aura': 'spell',
  'target.HOSTILE_RANDOM_NOT_TOP.aura': 'spell'
}

// ── Value lists: [value, label] ──────────────────────────────────────────

const REACT_STATES = [
  [0, 'Passive'],
  [1, 'Defensive'],
  [2, 'Aggressive']
]
const SUMMON_TYPES = [
  [1, 'Timed or dead despawn'],
  [2, 'Timed or corpse despawn'],
  [3, 'Timed despawn'],
  [4, 'Timed despawn out of combat'],
  [5, 'Corpse despawn'],
  [6, 'Corpse timed despawn'],
  [7, 'Dead despawn'],
  [8, 'Manual despawn']
]
const MOVE_TYPES = [
  [0, 'Walk'],
  [1, 'Run'],
  [2, 'Run back'],
  [3, 'Swim'],
  [4, 'Swim back'],
  [5, 'Turn rate'],
  [6, 'Flight'],
  [7, 'Flight back'],
  [8, 'Pitch rate']
]
const POWERS = [
  [0, 'Mana'],
  [1, 'Rage'],
  [2, 'Focus'],
  [3, 'Energy'],
  [4, 'Happiness'],
  [5, 'Runes'],
  [6, 'Runic power']
]
const LOOT_STATES = [
  [0, 'Not ready'],
  [1, 'Ready'],
  [2, 'Activated'],
  [3, 'Just deactivated']
]
const GO_STATES = [
  [0, 'Active'],
  [1, 'Ready'],
  [2, 'Active alternative']
]
const SHEATH = [
  [0, 'Unarmed'],
  [1, 'Melee'],
  [2, 'Ranged']
]
const HOSTILITY = [
  [0, 'Hostile only'],
  [1, 'Not hostile'],
  [2, 'Any']
]
const RESPAWN_CONDITION = [
  [0, 'None'],
  [1, 'Map'],
  [2, 'Area']
]
const TIMER_TYPES = [
  [0, 'Out of combat'],
  [1, 'In combat'],
  [2, 'Always']
]
const SLOTS = [
  [0, 'Default'],
  [1, 'Active'],
  [2, 'Controlled']
]
const SPAWN_TYPES = [
  [0, 'Creature'],
  [1, 'Game object']
]
const CREDIT_TYPES = [
  [0, 'Monster kill'],
  [1, 'Event']
]
const INST_DATA_TYPES = [
  [0, 'Set data'],
  [1, 'Set boss state']
]
const GO_ACTIONS = [
  [0, 'None'],
  [1, 'Animate custom 0'],
  [2, 'Animate custom 1'],
  [3, 'Animate custom 2'],
  [4, 'Animate custom 3'],
  [5, 'Disturb (triggers a trap)'],
  [6, 'Unlock'],
  [7, 'Lock'],
  [8, 'Open'],
  [9, 'Open and unlock'],
  [10, 'Close'],
  [11, 'Toggle open'],
  [12, 'Destroy'],
  [13, 'Rebuild']
]

const CAST_FLAGS = [
  [0x01, 'Interrupt previous cast'],
  [0x02, 'Triggered (no cost, no cast time)'],
  [0x20, 'Only if the target lacks the aura'],
  [0x40, 'Stop combat movement if cast succeeds']
]
const AC_CAST_FLAGS = [
  ...CAST_FLAGS,
  [0x80, 'Only with more than one enemy'],
  [0x100, 'Only if the target uses mana'],
  [0x200, 'Allow combat movement when out of line of sight'],
  [0x400, "Main spell (its range is the creature's chase distance)"]
]
const TC_EVENT_FLAGS = [
  [0x001, 'Not repeatable'],
  [0x080, 'Debug only'],
  [0x100, "Don't reset"],
  [0x200, 'While charmed']
]
const AC_EVENT_FLAGS = [
  [0x001, 'Not repeatable'],
  [0x002, 'Difficulty 0 (normal / 10 player)'],
  [0x004, 'Difficulty 1 (heroic / 25 player)'],
  [0x008, 'Difficulty 2 (10 player heroic)'],
  [0x010, 'Difficulty 3 (25 player heroic)'],
  [0x080, 'Debug only'],
  [0x100, "Don't reset"],
  [0x200, 'While charmed']
]
export let EVENT_FLAGS = TC_EVENT_FLAGS
const SUMMON_FLAGS = [
  [1, 'Personal spawn'],
  [2, 'Prefer unit']
]
const SPAWN_FLAGS = [
  [1, 'Ignore respawn'],
  [2, 'Force spawn'],
  [4, "Don't save respawn"]
]
export const PHASES = Array.from({ length: 12 }, (_, i) => [1 << i, 'Phase ' + (i + 1)])
export const ALL_PHASES = 4095
export const ALL_EVENT_FLAGS = 0x3ff

/** "SECTION.KEY.field" → { options, flags? }. NPC flags are added by the page from the app's own list. */
const ENUMS = {
  'action.SET_REACT_STATE.state': { options: REACT_STATES },
  'action.SUMMON_CREATURE.type': { options: SUMMON_TYPES },
  'action.SUMMON_CREATURE.flags': { options: SUMMON_FLAGS, flags: true },
  'action.SUMMON_GO.summonType': { options: SUMMON_TYPES },
  'action.CAST.castFlags': { options: CAST_FLAGS, flags: true },
  'action.SELF_CAST.castFlags': { options: CAST_FLAGS, flags: true },
  'action.CROSS_CAST.castFlags': { options: CAST_FLAGS, flags: true },
  'action.INVOKER_CAST.castFlags': { options: CAST_FLAGS, flags: true },
  'action.SET_SHEATH.sheath': { options: SHEATH },
  'action.SET_MOVEMENT_SPEED.movementType': { options: MOVE_TYPES },
  'action.SET_POWER.powerType': { options: POWERS },
  'action.ADD_POWER.powerType': { options: POWERS },
  'action.REMOVE_POWER.powerType': { options: POWERS },
  'action.GO_SET_LOOT_STATE.state': { options: LOOT_STATES },
  'action.GO_SET_GO_STATE.state': { options: GO_STATES },
  'action.ACTIVATE_GAMEOBJECT.gameObjectAction': { options: GO_ACTIONS },
  'action.CALL_TIMED_ACTIONLIST.timerType': { options: TIMER_TYPES },
  'action.FOLLOW.creditType': { options: CREDIT_TYPES },
  'action.SET_INST_DATA.type': { options: INST_DATA_TYPES },
  'action.PAUSE_MOVEMENT.movementSlot': { options: SLOTS },
  'action.RESUME_MOVEMENT.movementSlot': { options: SLOTS },
  'action.SPAWN_SPAWNGROUP.spawnflags': { options: SPAWN_FLAGS, flags: true },
  'action.DESPAWN_SPAWNGROUP.spawnflags': { options: SPAWN_FLAGS, flags: true },
  'action.RESPAWN_BY_SPAWNID.spawnType': { options: SPAWN_TYPES },
  'action.CROSS_CAST.targetType': { targets: true },
  'event.OOC_LOS.hostilityMode': { options: HOSTILITY },
  'event.IC_LOS.hostilityMode': { options: HOSTILITY },
  'event.RESPAWN.type': { options: RESPAWN_CONDITION },
  'event.GO_LOOT_STATE_CHANGED.lootState': { options: LOOT_STATES },
  'action.SET_NPC_FLAG.flag': { npcFlags: true },
  'action.ADD_NPC_FLAG.flag': { npcFlags: true },
  'action.REMOVE_NPC_FLAG.flag': { npcFlags: true }
}
const FORCED_MOVEMENT = [
  [0, "The path's own"],
  [1, 'Walk'],
  [2, 'Run'],
  [3, 'Fly']
]
const PATH_SOURCES = [
  [0, 'waypoint_data'],
  [1, 'waypoints (escort paths)']
]
const LIVING_STATES = [
  [0, 'Alive or dead'],
  [1, 'Alive'],
  [2, 'Dead']
]
const UNIT_KINDS = [
  [0, 'Creature'],
  [1, 'Game object']
]
const STORED_KINDS = [
  [1, 'Creature'],
  [2, 'Game object']
]
const FLAG_FIELDS = [
  [0, 'Unit flags'],
  [1, 'Unit flags 2']
]
const MUSIC_TO = [
  [0, 'The targets'],
  [1, 'Players in the zone'],
  [2, 'Players in the area']
]
const IMMUNITIES = [
  [0, 'Spell effect'],
  [1, 'Aura type'],
  [2, 'School'],
  [3, 'Damage school'],
  [4, 'Dispel type'],
  [5, 'Mechanic'],
  [6, 'Spell id'],
  [7, 'Everything but a spell id']
]
/** What AzerothCore has more or otherwise. */
const AC_ENUMS = {
  'action.CAST.castFlags': { options: AC_CAST_FLAGS, flags: true },
  'action.SELF_CAST.castFlags': { options: AC_CAST_FLAGS, flags: true },
  'action.INVOKER_CAST.castFlags': { options: AC_CAST_FLAGS, flags: true },
  'action.CROSS_CAST.flags': { options: AC_CAST_FLAGS, flags: true },
  'action.CUSTOM_CAST.flags': { options: AC_CAST_FLAGS, flags: true },
  'action.SUMMON_GO.summonType': {
    options: [
      [0, 'Timed, or when the summoner dies'],
      [1, 'Timed']
    ]
  },
  'action.FOLLOW.aliveState': { options: LIVING_STATES },
  'action.ESCORT_START.forcedMovement': { options: FORCED_MOVEMENT },
  'action.ESCORT_START.reactState': { options: REACT_STATES },
  'action.START_CLOSEST_WAYPOINT.forcedMovement': { options: FORCED_MOVEMENT },
  'action.START_CLOSEST_WAYPOINT.pathSource': { options: PATH_SOURCES },
  'action.WAYPOINT_START.pathSource': { options: PATH_SOURCES },
  'action.SET_UNIT_FLAG.type': { options: FLAG_FIELDS },
  'action.REMOVE_UNIT_FLAG.type': { options: FLAG_FIELDS },
  'action.MUSIC.type': { options: MUSIC_TO },
  'action.RANDOM_MUSIC.type': { options: MUSIC_TO },
  'action.ADD_IMMUNITY.type': { options: IMMUNITIES },
  'action.REMOVE_IMMUNITY.type': { options: IMMUNITIES },
  'action.SCRIPTED_SPAWN.state': {
    options: [
      [0, 'Stop respawning'],
      [1, 'Respawn once'],
      [2, 'Respawn']
    ]
  },
  'action.SET_ORIENTATION_TARGET.type': {
    options: [
      [0, 'Its home orientation'],
      [1, "The target's orientation field"],
      [2, 'This unit'],
      [3, 'The target given below']
    ]
  },
  'action.SET_ORIENTATION_TARGET.targetType': { targets: true },
  'action.SET_ANIM_TIER.animTier': {
    options: [
      [0, 'Ground'],
      [1, 'Swim'],
      [2, 'Hover'],
      [3, 'Fly'],
      [4, 'Submerged']
    ]
  },
  'action.INSTALL_AI_TEMPLATE.id': {
    options: [
      [0, 'Basic'],
      [1, 'Caster'],
      [2, 'Turret'],
      [3, 'Passive'],
      [4, 'Caged (game object part)'],
      [5, 'Caged (NPC part)']
    ]
  },
  'action.FOLLOW_GROUP.followState': {
    options: [
      [0, 'Stop following'],
      [1, 'Follow']
    ]
  },
  'action.FOLLOW_GROUP.followType': {
    options: [
      [0, 'None'],
      [1, 'Circle'],
      [2, 'Half circle behind'],
      [3, 'Half circle in front'],
      [4, 'Line'],
      [5, 'Column'],
      [6, 'Angular (like geese)'],
      [7, 'Single file']
    ]
  },
  'event.GO_STATE_CHANGED.state': { options: GO_STATES },
  'event.NEAR_UNIT.type': { options: UNIT_KINDS },
  'event.NEAR_UNIT_NEGATION.type': { options: UNIT_KINDS },
  'event.CHARMED.onRemove': {
    options: [
      [0, 'On apply'],
      [1, 'On remove']
    ]
  },
  'target.CREATURE_RANGE.livingState': { options: LIVING_STATES },
  'target.CREATURE_DISTANCE.livingState': { options: LIVING_STATES },
  'target.SUMMONED_CREATURES.livingState': { options: LIVING_STATES },
  'target.ROLE_SELECTION.roleMask': {
    options: [
      [1, 'Tanks'],
      [2, 'Healers'],
      [4, 'Damage dealers']
    ],
    flags: true
  },
  'target.INSTANCE_STORAGE.type': { options: STORED_KINDS },
  'target.SHARED_OWNER_ENTITIES.type': { options: STORED_KINDS },
  'target.FORMATION.type': {
    options: [
      [0, 'Members'],
      [1, 'Leader'],
      [2, 'All']
    ]
  }
}

/** Names of AzerothCore fields the struct member says wrong (min / max are the first timer where a range follows). */
const FIRST_TIMER = { min: 'Initial min', max: 'Initial max' }
const AC_FIELD_LABELS = {
  RANGE: FIRST_TIMER,
  IS_BEHIND_TARGET: FIRST_TIMER,
  AREA_CASTING: FIRST_TIMER,
  AREA_RANGE: FIRST_TIMER,
  IS_IN_MELEE_RANGE: FIRST_TIMER,
  FRIENDLY_HEALTH_PCT: FIRST_TIMER,
  DAMAGED: { rangeMin: 'Health below % (once)' }
}

/** Parameters that may be 0 where the server accepts "none / any" (everything else of a lookup kind must exist). */
const ZERO_OK_ACTION = new Set([
  'REMOVEAURASFROMSPELL.spell',
  'WP_START.quest',
  'WP_STOP.quest',
  'FOLLOW.entry',
  'MORPH_TO_ENTRY_OR_MODEL.creature',
  'MOUNT_TO_ENTRY_OR_MODEL.creature',
  'SET_FACTION.factionID',
  'INTERRUPT_SPELL.spell_id',
  'RANDOM_EMOTE.emotes',
  'PLAY_EMOTE.emote',
  'SET_EMOTE_STATE.emote',
  'SEND_GOSSIP_MENU.gossipNpcTextId',
  'ESCORT_START.quest',
  'ESCORT_STOP.quest'
])
/** Events whose spell must be given (the others treat 0 as "any"). */
const SPELL_REQUIRED_EVENTS = new Set([
  'VICTIM_CASTING',
  'FRIENDLY_MISSING_BUFF',
  'HAS_AURA',
  'TARGET_BUFFED',
  'ON_SPELL_CAST',
  'ON_SPELL_FAILED',
  'ON_SPELL_START',
  'ON_AURA_APPLIED',
  'ON_AURA_REMOVED'
])

// ── Names ────────────────────────────────────────────────────────────────

const WORDS = {
  IC: '(in combat)',
  OOC: '(out of combat)',
  LOS: 'line of sight',
  GO: 'game object',
  WP: 'waypoint',
  PCT: '%',
  HP: 'HP',
  NPC: 'NPC',
  PC: 'player',
  AI: 'AI',
  CC: 'crowd control',
  INST: 'instance',
  GOBJ: 'game object',
  GOBJECT: 'game object',
  DATA64: 'data (64-bit)',
  INCREMENT: 'increment'
}

/** SPELLHIT_TARGET → "Spellhit target". */
export function label(key) {
  const words = key.split('_').map((w) => WORDS[w] ?? w.toLowerCase())
  const text = words.join(' ').replace(/ %/, '%')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export const SCRIPT_TYPE_NAMES = {
  0: 'Creature',
  1: 'Game object',
  2: 'Area trigger',
  3: 'Event',
  4: 'Gossip',
  5: 'Quest',
  6: 'Spell',
  7: 'Transport',
  8: 'Instance',
  9: 'Timed action list',
  10: 'Scene',
  11: 'Area trigger entity',
  12: 'Area trigger entity (custom)'
}
/** The types the server loads (SmartAIMgr::LoadSmartAIFromDB; the rest log "not yet implemented"). */
export const LOADED_SCRIPT_TYPES = [0, 1, 2, 9]

// ── Lookups of the generated data ────────────────────────────────────────

const index = (list) => new Map(list.map((x) => [x.id, x]))
const section = {}
export let targetOptions = []
export const eventInfo = (id) => section.event.get(Number(id))
export const actionInfo = (id) => section.action.get(Number(id))
export const targetInfo = (id) => section.target.get(Number(id))

/** Answer for this game version's SmartAI: 'azerothcore', or anything else for TrinityCore. */
export function useServer(version) {
  azerothCore = version === 'azerothcore'
  SMART = azerothCore ? AZEROTHCORE_SMART : TRINITYCORE_SMART
  EVENT_FLAGS = azerothCore ? AC_EVENT_FLAGS : TC_EVENT_FLAGS
  section.event = index(SMART.events)
  section.action = index(SMART.actions)
  section.target = index(SMART.targets)
  targetOptions = SMART.targets.filter((t) => !t.status).map((t) => [t.id, label(t.key)])
}
useServer('')

/** An entry of the shared table, or AzerothCore's own where it has one. */
const pick = (shared, own, key) => (azerothCore && key in own ? own[key] : shared[key])

/** The app's NPC flag list (core.schema.enums.creature.NPC_FLAGS), for the NPC flag actions. */
export function setNpcFlagOptions(options) {
  for (const key of Object.keys(ENUMS)) {
    if (ENUMS[key].npcFlags) Object.assign(ENUMS[key], { options, flags: true })
  }
}

/** Usable (not marked unused or unavailable by the server source). */
export const usable = (item) => !item.status

/** Events a script type can use. A timed action list takes none of its own: every row is a timer. */
export function eventsFor(scriptType) {
  const type = scriptType === 12 ? 11 : scriptType
  return SMART.events.filter((e) => usable(e) && e.scripts.includes(type))
}

/** Comment parts that name the parameters when there are as many as parameters ("InitialMin, InitialMax…"). */
function commentLabels(item, count) {
  const parts = item.comment
    .replace(/\(.*?\)/g, '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return parts.length === count && parts.every((p) => /^[A-Za-z][\w% /+-]{0,24}$/.test(p)) ? parts : null
}

/** "repeatMin" → "Repeat min", "pointID" → "Point ID". */
const humanise = (name) => {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/_/g, ' ')
    .split(' ')
    .map((w) => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase()))
  const text = words.join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** A parameter of an event, action or target: { index (1-based), name, label, bool, kind, enum, zeroOk, required }. */
export function paramsOf(which, item) {
  if (!item || !item.params) return []
  const labels = commentLabels(item, item.params.length)
  return item.params.map((p, i) => {
    const full = `${which}.${item.key}.${p.name}`
    const base = p.name.replace(/\d+$/, '')
    const own = pick(KIND_OVERRIDES, AC_KIND_OVERRIDES, full)
    let kind = own !== undefined ? own : (KIND_BY_FIELD[p.name] ?? KIND_BY_FIELD[base] ?? null)
    let list = pick(ENUMS, AC_ENUMS, full) ?? null
    if (list) {
      kind = null
      if (list.targets) list = { ...list, options: targetOptions }
    }
    const ownLabel = azerothCore && which === 'event' ? AC_FIELD_LABELS[item.key]?.[p.name] : undefined
    const spellRequired =
      which === 'event' ? SPELL_REQUIRED_EVENTS.has(item.key) && !(azerothCore && item.key === 'VICTIM_CASTING') : true
    const zeroOk =
      which === 'action'
        ? ZERO_OK_ACTION.has(`${item.key}.${p.name}`) || ZERO_OK_ACTION.has(`${item.key}.${base}`)
        : which === 'target' || kind !== 'spell' || !spellRequired
    return {
      index: i + 1,
      name: p.name,
      // min / max alone say little: the server's comment names them ("InitialMin", "MinDmg"…)
      label: ownLabel ?? (labels && (p.name === 'min' || p.name === 'max') ? humanise(labels[i]) : humanise(p.name)),
      bool: p.type === 'SAIBool',
      kind,
      list,
      zeroOk,
      array: /\d$/.test(p.name) && ['emotes', 'phases', 'actionLists', 'wps', 'sounds'].includes(base)
    }
  })
}

// ── Sentences ────────────────────────────────────────────────────────────

/** Phrases with {field} placeholders: the field's value, or its name when it has one. */
const ACTION_PHRASES = {
  TALK: 'Say line {textGroupID}{useTalkTarget? to the target}',
  SIMPLE_TALK: 'Make the target say line {textGroupID}',
  SET_FACTION: 'Set faction {factionID}',
  MORPH_TO_ENTRY_OR_MODEL: 'Morph into {creature}{model? model {model}}',
  SOUND: 'Play sound {sound}',
  PLAY_EMOTE: 'Play emote {emote}',
  SET_EMOTE_STATE: 'Set emote state {emote}',
  FAIL_QUEST: 'Fail quest {quest}',
  OFFER_QUEST: 'Offer quest {questID}',
  SET_REACT_STATE: 'Set react state {state}',
  CAST: 'Cast {spell}',
  SELF_CAST: 'Cast {spell} on itself',
  INVOKER_CAST: 'Make the invoker cast {spell}',
  CROSS_CAST: 'Make {targetType} cast {spell}',
  SUMMON_CREATURE: 'Summon {creature}',
  SUMMON_GO: 'Summon game object {entry}',
  SET_EVENT_PHASE: 'Set phase {phase}',
  INC_EVENT_PHASE: 'Change phase by +{inc} / -{dec}',
  EVADE: 'Evade',
  FOLLOW: 'Follow',
  DIE: 'Die',
  FORCE_DESPAWN: 'Despawn',
  WP_START: 'Start waypoints {pathID}',
  WP_PAUSE: 'Pause waypoints for {delay} ms',
  WP_STOP: 'Stop waypoints',
  WP_RESUME: 'Resume waypoints',
  ADD_ITEM: 'Give item {entry} x{count}',
  REMOVE_ITEM: 'Take item {entry} x{count}',
  TELEPORT: 'Teleport to map {mapID}',
  SET_RUN: 'Run: {run}',
  CREATE_TIMED_EVENT: 'Start timed event {id}',
  TRIGGER_TIMED_EVENT: 'Trigger timed event {id}',
  REMOVE_TIMED_EVENT: 'Remove timed event {id}',
  CALL_TIMED_ACTIONLIST: 'Run timed action list {id}',
  CALL_RANDOM_TIMED_ACTIONLIST: 'Run a random timed action list',
  SET_NPC_FLAG: 'Set NPC flags {flag}',
  ADD_NPC_FLAG: 'Add NPC flags {flag}',
  REMOVE_NPC_FLAG: 'Remove NPC flags {flag}',
  SEND_GOSSIP_MENU: 'Show gossip menu {gossipMenuId}',
  MOVE_TO_POS: 'Move to the target position (point {pointId})',
  RANDOM_MOVE: 'Move randomly within {distance} yards',
  SET_HEALTH_PCT: 'Set health to {percent}%',
  SET_IMMUNE_PC: 'Immune to players: {immunePC}',
  SET_IMMUNE_NPC: 'Immune to NPCs: {immuneNPC}',
  SET_UNINTERACTIBLE: 'Not interactible: {uninteractible}',
  SET_DATA: 'Set data {field} = {data}',
  SET_COUNTER: 'Counter {counterId}: {value}',
  GAME_EVENT_START: 'Start game event {id}',
  GAME_EVENT_STOP: 'Stop game event {id}',
  AUTO_ATTACK: 'Auto attack: {attack}',
  CALL_FOR_HELP: 'Call for help within {range} yards',
  FLEE_FOR_ASSIST: 'Flee for assistance',
  CLOSE_GOSSIP: 'Close the gossip window',
  ACTIVATE_GAMEOBJECT: 'Game object: {gameObjectAction}',
  SET_HOVER: 'Hover: {enable}',
  SET_ROOT: 'Root: {root}'
}
const AC_ACTION_PHRASES = {
  ESCORT_START: 'Start escort path {pathID} ({forcedMovement})',
  ESCORT_PAUSE: 'Pause the escort for {delay} ms',
  ESCORT_STOP: 'Stop the escort',
  ESCORT_RESUME: 'Resume the escort',
  WAYPOINT_START: 'Start waypoints {pathId}',
  WAYPOINT_DATA_RANDOM: 'Start a random waypoint path, {pathId1} to {pathId2}',
  START_CLOSEST_WAYPOINT: 'Start the closest waypoint path, {pathId1} to {pathId2}',
  MOVEMENT_STOP: 'Stop moving',
  MOVEMENT_PAUSE: 'Pause movement for {timer} ms',
  MOVEMENT_RESUME: 'Resume movement',
  SET_FLY: 'Fly: {fly}',
  SET_SWIM: 'Swim: {swim}',
  SET_HOVER: 'Hover: {state}',
  ADD_AURA: 'Add aura {spell}',
  CUSTOM_CAST: 'Cast {spell} with its own values ({bp1}, {bp2}, {bp3})',
  CONE_SUMMON: 'Summon {summonEntry} in a cone',
  VORTEX_SUMMON: 'Summon {summonEntry} in a spiral',
  SUMMON_RADIAL: 'Summon {repetitions} {summonEntry} in a circle',
  MUSIC: 'Play music {sound}',
  RANDOM_MUSIC: 'Play random music',
  EXIT_VEHICLE: 'Leave the vehicle',
  DISMOUNT: 'Dismount',
  FOLLOW_GROUP: 'Followers: {followState} ({followType})',
  SET_SCALE: 'Set scale to {scale}%',
  SET_GOSSIP_MENU: 'Set gossip menu {gossipMenuId}',
  INC_DATA: 'Add {data} to data {field}',
  DO_ACTION: 'Do script action {actionId}',
  ADD_IMMUNITY: 'Add immunity: {type} {id}',
  REMOVE_IMMUNITY: 'Remove immunity: {type} {id}'
}
const EVENT_PHRASES = {
  UPDATE_IC: 'Every {repeatMin}-{repeatMax} ms in combat (first {min}-{max})',
  UPDATE_OOC: 'Every {repeatMin}-{repeatMax} ms out of combat (first {min}-{max})',
  UPDATE: 'Every {repeatMin}-{repeatMax} ms (first {min}-{max})',
  HEALTH_PCT: 'Health between {min}% and {max}%',
  MANA_PCT: 'Mana between {min}% and {max}%',
  AGGRO: 'Enters combat',
  DEATH: 'Dies',
  EVADE: 'Evades',
  KILL: 'Kills a unit',
  SPELLHIT: 'Is hit by {spell}',
  RANGE: 'Target between {min} and {max} yards',
  OOC_LOS: 'Sees a unit out of combat within {maxDist} yards',
  IC_LOS: 'Sees a unit in combat within {maxDist} yards',
  RESPAWN: 'Respawns',
  RESET: 'Resets',
  AI_INIT: 'AI initialises',
  JUST_SUMMONED: 'Is summoned',
  JUST_CREATED: 'Is created',
  ACCEPTED_QUEST: 'Quest {quest} accepted',
  REWARD_QUEST: 'Quest {quest} rewarded',
  RECEIVE_EMOTE: 'Receives emote {emote}',
  REACHED_HOME: 'Reaches home',
  DAMAGED: 'Takes {min}-{max} damage',
  DATA_SET: 'Data {id} set to {value}',
  WAYPOINT_REACHED: 'Reaches waypoint {pointID}',
  WAYPOINT_ENDED: 'Waypoint path ends',
  TIMED_EVENT_TRIGGERED: 'Timed event {id} fires',
  LINK: 'Linked from another event',
  GOSSIP_HELLO: 'Is talked to',
  GOSSIP_SELECT: 'Gossip option {action} of menu {sender} chosen',
  TEXT_OVER: 'Line {textGroupID} finished',
  SUMMONED_UNIT: 'Summons {creature}',
  DISTANCE_CREATURE: 'A creature is within {dist} yards',
  GAME_EVENT_START: 'Game event {gameEventId} starts',
  GAME_EVENT_END: 'Game event {gameEventId} ends',
  ON_SPELL_CAST: 'Casts {spell}',
  ON_SPELLCLICK: 'Is spell-clicked'
}
const AC_EVENT_PHRASES = {
  RANGE: 'Target between {rangeMin} and {rangeMax} yards',
  IS_BEHIND_TARGET: 'Is behind its target, {rangeMin} to {rangeMax} yards away',
  AREA_CASTING: 'An enemy player casts within {rangeMin} to {rangeMax} yards',
  AREA_RANGE: 'An enemy is within {rangeMin} to {rangeMax} yards',
  IS_IN_MELEE_RANGE: 'Its target is in melee range{invert? or not (inverted)}',
  TARGET_HEALTH_PCT: "Target's health between {min}% and {max}%",
  TARGET_MANA_PCT: "Target's mana between {min}% and {max}%",
  FRIENDLY_HEALTH: 'A friend within {radius} yards misses {hpDeficit} health',
  FRIENDLY_HEALTH_PCT: 'A friend is at {hpPct}% health or less',
  NEAR_PLAYERS: 'At least {minCount} players within {radius} yards',
  NEAR_PLAYERS_NEGATION: 'Fewer than {maxCount} players within {radius} yards',
  NEAR_UNIT: '{count} of {type} {entry} within {range} yards',
  NEAR_UNIT_NEGATION: 'Fewer than {count} of {type} {entry} within {range} yards',
  WAYPOINT_REACHED: 'Reaches waypoint {pointId}',
  ESCORT_START: 'Starts escort path {pathID}',
  ESCORT_REACHED: 'Reaches escort point {pointID}',
  ESCORT_PAUSED: 'Escort pauses',
  ESCORT_RESUMED: 'Escort resumes',
  ESCORT_STOPPED: 'Escort is stopped',
  ESCORT_ENDED: 'Escort path ends',
  SUMMONED_UNIT_EVADE: 'A summoned {creature} evades'
}
const TARGET_PHRASES = {
  NONE: '',
  SELF: 'itself',
  VICTIM: 'its victim',
  ACTION_INVOKER: 'the invoker',
  POSITION: 'a position',
  HOSTILE_RANDOM: 'a random enemy',
  HOSTILE_SECOND_AGGRO: 'its second target',
  HOSTILE_LAST_AGGRO: 'its last target',
  CLOSEST_PLAYER: 'the closest player',
  INVOKER_PARTY: "the invoker's party",
  OWNER_OR_SUMMONER: 'its owner',
  THREAT_LIST: 'everything on its threat list',
  STORED: 'stored targets {id}',
  LOOT_RECIPIENTS: 'the loot recipients',
  CLOSEST_CREATURE: 'the closest {entry}',
  CREATURE_RANGE: '{creature} within {maxDist} yards',
  CLOSEST_GAMEOBJECT: 'the closest game object {entry}',
  PLAYER_RANGE: 'players within {maxDist} yards',
  CLOSEST_FRIENDLY: 'the closest friendly',
  CLOSEST_ENEMY: 'the closest enemy'
}
const AC_TARGET_PHRASES = {
  PLAYER_WITH_AURA: 'players with {spellId}',
  RANDOM_POINT: 'a random point within {range} yards',
  ROLE_SELECTION: '{roleMask}',
  SUMMONED_CREATURES: 'its summoned {entry}',
  FORMATION: 'its formation ({type})'
}

/**
 * A sentence for an event, action or target row. `name(kind, id)` returns a known name or null (names are read in the
 * background); `value` is shown for parameters with no name.
 */
export function sentence(which, typeId, values, name) {
  const item = section[which].get(Number(typeId))
  if (!item) return `Unknown ${which} ${typeId}`
  const params = paramsOf(which, item)
  const shown = (p) => {
    const v = Number(values[p.index - 1] ?? 0)
    const options = p.list?.options
    if (options) {
      if (p.list.flags) {
        const names = options.filter(([bit]) => (v & bit) !== 0).map(([, l]) => l)
        return names.length ? names.join(' + ') : String(v)
      }
      return options.find(([val]) => val === v)?.[1] ?? String(v)
    }
    if (p.bool) return v ? 'yes' : 'no'
    if (p.kind && v) {
      const n = name?.(p.kind, v)
      return n ? `${n} (${v})` : String(v)
    }
    return String(v)
  }
  const phrase =
    which === 'event'
      ? pick(EVENT_PHRASES, AC_EVENT_PHRASES, item.key)
      : which === 'action'
        ? pick(ACTION_PHRASES, AC_ACTION_PHRASES, item.key)
        : pick(TARGET_PHRASES, AC_TARGET_PHRASES, item.key)
  if (phrase === undefined) {
    const used = params
      .filter((p) => Number(values[p.index - 1] ?? 0) !== 0)
      .map((p) => `${p.label.toLowerCase()} ${shown(p)}`)
    return label(item.key) + (used.length ? ` (${used.join(', ')})` : '')
  }
  const byName = new Map(params.map((p) => [p.name, p]))
  return phrase
    .replace(/\{(\w+)\?([^}]*)\}/g, (_, field, text) => {
      const p = byName.get(field)
      return p && Number(values[p.index - 1] ?? 0)
        ? text.replace(/\{(\w+)\}/g, (_x, f) => (byName.get(f) ? shown(byName.get(f)) : ''))
        : ''
    })
    .replace(/\{(\w+)\}/g, (_, field) => (byName.get(field) ? shown(byName.get(field)) : '?'))
    .trim()
}
