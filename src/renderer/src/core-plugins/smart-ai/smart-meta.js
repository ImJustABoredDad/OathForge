// What the generated data (smart-data.js) can't say: what a parameter holds (a spell, a creature, a
// flag set…), its value list, and how to phrase an event, action or target in a sentence.
// Value lists are from the TrinityCore source (enum names in the comments).
import { SMART } from './smart-data.js'

/** Lookup kinds of the app (core.lookups) that a parameter can hold. */
const KIND_BY_FIELD = {
  spell: 'spell', spellId: 'spell', spell_id: 'spell',
  creature: 'creature', creatureEntry: 'creature',
  quest: 'quest', questID: 'quest',
  emote: 'emote',
  emotes: 'emote',
  factionID: 'faction',
  pathID: 'waypointPath',
  mapID: 'map', map: 'map',
  zoneId: 'area', area: 'area', areaLightId: null,
  gossipMenuId: 'gossipMenu', gossipNpcTextId: 'npcText',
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

// ── Value lists: [value, label] ──────────────────────────────────────────

const REACT_STATES = [[0, 'Passive'], [1, 'Defensive'], [2, 'Aggressive']]
const SUMMON_TYPES = [
  [1, 'Timed or dead despawn'], [2, 'Timed or corpse despawn'], [3, 'Timed despawn'],
  [4, 'Timed despawn out of combat'], [5, 'Corpse despawn'], [6, 'Corpse timed despawn'],
  [7, 'Dead despawn'], [8, 'Manual despawn']
]
const MOVE_TYPES = [
  [0, 'Walk'], [1, 'Run'], [2, 'Run back'], [3, 'Swim'], [4, 'Swim back'], [5, 'Turn rate'],
  [6, 'Flight'], [7, 'Flight back'], [8, 'Pitch rate']
]
const POWERS = [[0, 'Mana'], [1, 'Rage'], [2, 'Focus'], [3, 'Energy'], [4, 'Happiness'], [5, 'Runes'], [6, 'Runic power']]
const LOOT_STATES = [[0, 'Not ready'], [1, 'Ready'], [2, 'Activated'], [3, 'Just deactivated']]
const GO_STATES = [[0, 'Active'], [1, 'Ready'], [2, 'Active alternative']]
const SHEATH = [[0, 'Unarmed'], [1, 'Melee'], [2, 'Ranged']]
const HOSTILITY = [[0, 'Hostile only'], [1, 'Not hostile'], [2, 'Any']]
const RESPAWN_CONDITION = [[0, 'None'], [1, 'Map'], [2, 'Area']]
const TIMER_TYPES = [[0, 'Out of combat'], [1, 'In combat'], [2, 'Always']]
const SLOTS = [[0, 'Default'], [1, 'Active'], [2, 'Controlled']]
const SPAWN_TYPES = [[0, 'Creature'], [1, 'Game object']]
const CREDIT_TYPES = [[0, 'Monster kill'], [1, 'Event']]
const INST_DATA_TYPES = [[0, 'Set data'], [1, 'Set boss state']]
const GO_ACTIONS = [
  [0, 'None'], [1, 'Animate custom 0'], [2, 'Animate custom 1'], [3, 'Animate custom 2'], [4, 'Animate custom 3'],
  [5, 'Disturb (triggers a trap)'], [6, 'Unlock'], [7, 'Lock'], [8, 'Open'], [9, 'Open and unlock'], [10, 'Close'],
  [11, 'Toggle open'], [12, 'Destroy'], [13, 'Rebuild']
]

export const CAST_FLAGS = [
  [0x01, 'Interrupt previous cast'], [0x02, 'Triggered (no cost, no cast time)'],
  [0x20, 'Only if the target lacks the aura'], [0x40, 'Stop combat movement if cast succeeds']
]
export const EVENT_FLAGS = [
  [0x001, 'Not repeatable'], [0x080, 'Debug only'], [0x100, "Don't reset"], [0x200, 'While charmed']
]
export const SUMMON_FLAGS = [[1, 'Personal spawn'], [2, 'Prefer unit']]
export const SPAWN_FLAGS = [[1, 'Ignore respawn'], [2, 'Force spawn'], [4, "Don't save respawn"]]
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

/** Parameters that may be 0 where the server accepts "none / any" (everything else of a lookup kind must exist). */
const ZERO_OK_ACTION = new Set([
  'REMOVEAURASFROMSPELL.spell', 'WP_START.quest', 'WP_STOP.quest', 'FOLLOW.entry', 'MORPH_TO_ENTRY_OR_MODEL.creature',
  'MOUNT_TO_ENTRY_OR_MODEL.creature', 'SET_FACTION.factionID', 'INTERRUPT_SPELL.spell_id', 'RANDOM_EMOTE.emotes',
  'PLAY_EMOTE.emote', 'SET_EMOTE_STATE.emote', 'SEND_GOSSIP_MENU.gossipNpcTextId'
])
/** Events whose spell must be given (the others treat 0 as "any"). */
const SPELL_REQUIRED_EVENTS = new Set([
  'VICTIM_CASTING', 'FRIENDLY_MISSING_BUFF', 'HAS_AURA', 'TARGET_BUFFED', 'ON_SPELL_CAST', 'ON_SPELL_FAILED',
  'ON_SPELL_START', 'ON_AURA_APPLIED', 'ON_AURA_REMOVED'
])

// ── Names ────────────────────────────────────────────────────────────────

const WORDS = {
  IC: '(in combat)', OOC: '(out of combat)', LOS: 'line of sight', GO: 'game object', WP: 'waypoint',
  PCT: '%', HP: 'HP', NPC: 'NPC', PC: 'player', AI: 'AI', CC: 'crowd control', INST: 'instance', GOBJ: 'game object',
  GOBJECT: 'game object', DATA64: 'data (64-bit)', INCREMENT: 'increment'
}

/** SPELLHIT_TARGET → "Spellhit target". */
export function label(key) {
  const words = key.split('_').map((w) => WORDS[w] ?? w.toLowerCase())
  const text = words.join(' ').replace(/ %/, '%')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export const SCRIPT_TYPE_NAMES = {
  0: 'Creature', 1: 'Game object', 2: 'Area trigger', 3: 'Event', 4: 'Gossip', 5: 'Quest', 6: 'Spell',
  7: 'Transport', 8: 'Instance', 9: 'Timed action list', 10: 'Scene', 11: 'Area trigger entity', 12: 'Area trigger entity (custom)'
}
/** The types the server loads (SmartAIMgr::LoadSmartAIFromDB; the rest log "not yet implemented"). */
export const LOADED_SCRIPT_TYPES = [0, 1, 2, 9]

// ── Lookups of the generated data ────────────────────────────────────────

const index = (list) => new Map(list.map((x) => [x.id, x]))
const EVENTS = index(SMART.events)
const ACTIONS = index(SMART.actions)
const TARGETS = index(SMART.targets)
export const section = { event: EVENTS, action: ACTIONS, target: TARGETS }
export const eventInfo = (id) => EVENTS.get(Number(id))
export const actionInfo = (id) => ACTIONS.get(Number(id))
export const targetInfo = (id) => TARGETS.get(Number(id))
export const targetOptions = SMART.targets.filter((t) => !t.status).map((t) => [t.id, label(t.key)])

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
    let kind = full in KIND_OVERRIDES ? KIND_OVERRIDES[full] : (KIND_BY_FIELD[p.name] ?? KIND_BY_FIELD[base] ?? null)
    const list = ENUMS[full] ?? null
    if (list) {
      kind = null
      if (list.targets && !list.options) list.options = targetOptions
    }
    const spellRequired = which === 'event' ? SPELL_REQUIRED_EVENTS.has(item.key) : true
    const zeroOk =
      which === 'action'
        ? ZERO_OK_ACTION.has(`${item.key}.${p.name}`) || ZERO_OK_ACTION.has(`${item.key}.${base}`)
        : which === 'target' || kind !== 'spell' || !spellRequired
    return {
      index: i + 1,
      name: p.name,
      // min / max alone say little: the server's comment names them ("InitialMin", "MinDmg"…)
      label: labels && (p.name === 'min' || p.name === 'max') ? humanise(labels[i]) : humanise(p.name),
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
const TARGET_PHRASES = {
  NONE: '', SELF: 'itself', VICTIM: 'its victim', ACTION_INVOKER: 'the invoker', POSITION: 'a position',
  HOSTILE_RANDOM: 'a random enemy', HOSTILE_SECOND_AGGRO: 'its second target', HOSTILE_LAST_AGGRO: 'its last target',
  CLOSEST_PLAYER: 'the closest player', INVOKER_PARTY: "the invoker's party", OWNER_OR_SUMMONER: 'its owner',
  THREAT_LIST: 'everything on its threat list', STORED: 'stored targets {id}', LOOT_RECIPIENTS: 'the loot recipients',
  CLOSEST_CREATURE: 'the closest {entry}', CREATURE_RANGE: '{creature} within {maxDist} yards',
  CLOSEST_GAMEOBJECT: 'the closest game object {entry}', PLAYER_RANGE: 'players within {maxDist} yards',
  CLOSEST_FRIENDLY: 'the closest friendly', CLOSEST_ENEMY: 'the closest enemy'
}

/**
 * A sentence for an event, action or target row. `name(kind, id)` returns a known name or null (names are read in the
 * background); `value` is shown for parameters with no name.
 */
export function sentence(which, typeId, values, name) {
  const item = section[which].get(Number(typeId))
  if (!item) return `Unknown ${which} ${typeId}`
  const params = paramsOf(which, item)
  const phrases = which === 'event' ? EVENT_PHRASES : which === 'action' ? ACTION_PHRASES : TARGET_PHRASES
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
  const phrase = phrases[item.key]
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
      return p && Number(values[p.index - 1] ?? 0) ? text.replace(/\{(\w+)\}/g, (_x, f) => (byName.get(f) ? shown(byName.get(f)) : '')) : ''
    })
    .replace(/\{(\w+)\}/g, (_, field) => (byName.get(field) ? shown(byName.get(field)) : '?'))
    .trim()
}
