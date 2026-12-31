// The rows of a SmartAI script and the checks the server makes on them. Nothing here touches the page or
// the database, so dev/test.cjs runs it as it is.
//
// The checks follow SmartAIMgr::LoadSmartAIFromDB, IsEventValid, IsTargetValid and the action switch in
// SmartScriptMgr.cpp: what the server would refuse to load (errors) and what it loads but logs (warnings).
import {
  ALL_EVENT_FLAGS,
  ALL_PHASES,
  SCRIPT_TYPE_NAMES,
  LOADED_SCRIPT_TYPES,
  actionInfo,
  eventInfo,
  isAzerothCore,
  label,
  paramsOf,
  targetInfo
} from './smart-meta.js'

/** How many parameters each kind has: AzerothCore's events take one more. */
export const paramCount = (which) => (which === 'event' ? (isAzerothCore() ? 6 : 5) : which === 'action' ? 6 : 4)

const numbered = (prefix, count) => Array.from({ length: count }, (_, i) => prefix + (i + 1))
/** The columns of the server's smart_scripts, in the order rows are written. */
export const columns = () => [
  'entryorguid',
  'source_type',
  'id',
  'link',
  'event_type',
  'event_phase_mask',
  'event_chance',
  'event_flags',
  ...numbered('event_param', paramCount('event')),
  'action_type',
  ...numbered('action_param', paramCount('action')),
  'target_type',
  ...numbered('target_param', paramCount('target')),
  'target_x',
  'target_y',
  'target_z',
  'target_o',
  'comment'
]
const FLOATS = new Set(['target_x', 'target_y', 'target_z', 'target_o'])

/** A database row as a plain row: numbers where the column is one (the server reads them unsigned except the entry). */
export function rowFrom(raw) {
  const row = {}
  for (const c of columns()) {
    const v = raw[c]
    row[c] = c === 'comment' ? (v == null ? '' : String(v)) : Number(v ?? 0) || 0
  }
  return row
}

/** A new event row: when the script is a creature's, "when it enters combat, say line 0". */
export function blankRow(script, id) {
  const timed = script.type === 9
  return rowFrom({
    entryorguid: script.entry,
    source_type: script.type,
    id,
    link: 0,
    event_type: timed ? 0 : 4,
    event_phase_mask: 0,
    event_chance: 100,
    event_flags: 0,
    action_type: 1,
    target_type: 1
  })
}

export const paramValues = (row, which) => numbered(which + '_param', paramCount(which)).map((c) => row[c] ?? 0)
export const paramColumn = (which, index) => `${which}_param${index}`

export const scriptKey = (script) => `${script.type}:${script.entry}`
export const nextId = (rows) => rows.reduce((max, r) => Math.max(max, r.id), -1) + 1

/** The label of an event / action row type for the comment column. */
export const typeLabel = (which, id) => {
  const item = which === 'event' ? eventInfo(id) : which === 'action' ? actionInfo(id) : targetInfo(id)
  return item ? label(item.key) : `${which} ${id}`
}

/** "Hogger - Aggro - Talk": what the SAI editors write in the comment column. */
export const autoComment = (ownerName, row) =>
  [ownerName, typeLabel('event', row.event_type), typeLabel('action', row.action_type)].filter(Boolean).join(' - ')

// ── Editing rows ─────────────────────────────────────────────────────────

/** A copy of the row with the next free id and no link. */
export function duplicateRow(rows, id) {
  const source = rows.find((r) => r.id === id)
  if (!source) return null
  return { ...source, id: nextId(rows), link: 0 }
}

/**
 * The rows without row `id`. A row that linked to it links to what it linked to, so a chain stays whole.
 */
export function withoutRow(rows, id) {
  const gone = rows.find((r) => r.id === id)
  return rows.filter((r) => r.id !== id).map((r) => (gone && r.link === id ? { ...r, link: gone.link } : r))
}

/** Ids 0, 1, 2… in the current order of the ids; links follow. */
export function renumber(rows) {
  const sorted = [...rows].sort((a, b) => a.id - b.id)
  const map = new Map(sorted.map((r, i) => [r.id, i]))
  return sorted.map((r) => ({ ...r, id: map.get(r.id), link: r.link ? (map.get(r.link) ?? 0) : 0 }))
}

/** Rows in the order they are shown: by id, each row followed by the row it links to (as indented chains). */
export function ordered(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const linkedTo = new Set(rows.filter((r) => r.link && byId.has(r.link) && r.link !== r.id).map((r) => r.link))
  const out = []
  const seen = new Set()
  const walk = (row, depth) => {
    if (seen.has(row.id)) return
    seen.add(row.id)
    out.push({ row, depth })
    if (row.link && byId.has(row.link)) walk(byId.get(row.link), depth + 1)
  }
  for (const row of [...rows].sort((a, b) => a.id - b.id)) if (!linkedTo.has(row.id)) walk(row, 0)
  for (const row of [...rows].sort((a, b) => a.id - b.id)) walk(row, 1) // loops, shown anyway
  return out
}

// ── SQL ──────────────────────────────────────────────────────────────────

const quoteText = (s) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "''") + "'"
const sqlValue = (c, v) =>
  c === 'comment' ? quoteText(String(v)) : FLOATS.has(c) ? String(Number(v)) : String(Math.trunc(Number(v)))

/** The script as SQL a person can run: the old rows deleted, the new ones inserted. */
export function toSql(script, rows) {
  const head = `DELETE FROM \`smart_scripts\` WHERE \`source_type\` = ${script.type} AND \`entryorguid\` = ${script.entry};`
  if (!rows.length) return head + '\n'
  const names = columns()
  const cols = names.map((c) => '`' + c + '`').join(', ')
  const lines = [...rows]
    .sort((a, b) => a.id - b.id)
    .map((r) => '(' + names.map((c) => sqlValue(c, r[c])).join(', ') + ')')
  return `${head}\nINSERT INTO \`smart_scripts\` (${cols}) VALUES\n${lines.join(',\n')};\n`
}

// ── Checks ───────────────────────────────────────────────────────────────

const ENTRY_KINDS = new Set(['spell', 'creature', 'gameobject', 'quest', 'item'])
const KIND_TITLES = {
  spell: 'Spell',
  creature: 'Creature',
  gameobject: 'Game object',
  quest: 'Quest',
  item: 'Item',
  emote: 'Emote',
  faction: 'Faction',
  map: 'Map',
  area: 'Zone or area',
  waypointPath: 'Waypoint path',
  gossipMenu: 'Gossip menu',
  npcText: 'NPC text'
}
/** Pairs of parameters the server requires to be in order (IsMinMaxValid). */
const PAIRS = [
  ['min', 'max'],
  ['repeatMin', 'repeatMax'],
  ['cooldownMin', 'cooldownMax'],
  ['idMin', 'idMax'],
  ['phaseMin', 'phaseMax'],
  ['minId', 'maxId'],
  ['minHpPct', 'maxHpPct'],
  ['rangeMin', 'rangeMax']
]
/** The events that repeat on a timer: with no repeat time and no "not repeatable" flag the server flags them itself. */
const REPEATING = new Set([
  'UPDATE',
  'UPDATE_OOC',
  'UPDATE_IC',
  'HEALTH_PCT',
  'MANA_PCT',
  'RANGE',
  'FRIENDLY_HEALTH_PCT',
  'FRIENDLY_MISSING_BUFF',
  'HAS_AURA',
  'TARGET_BUFFED'
])
const AC_REPEATING = new Set([
  ...REPEATING,
  'TARGET_HEALTH_PCT',
  'TARGET_MANA_PCT',
  'FRIENDLY_HEALTH',
  'AREA_RANGE',
  'AREA_CASTING',
  'IS_BEHIND_TARGET',
  'IS_IN_MELEE_RANGE',
  'VICTIM_CASTING',
  'FRIENDLY_IS_CC'
])
const INVOKER_TARGETS = new Set([7, 16, 22])
const IGNORE_TEXT_TARGETS = new Set([9, 11, 19])
const MAX_PHASE = 12

/**
 * Problems of a script. `ctx` supplies what needs the database or the client, any of it optional:
 *   exists(kind, id)  true, false or undefined (not known yet: the id is listed in `wanted` to be read)
 *   owner             { found, name, aiName, scriptName } of the creature / game object (undefined: not read yet)
 *   hasText(entry, group)  creature_text rows for the creature's line (true/false/undefined)
 *   scriptExists(type, id) another script, for timed action lists
 * Returns { issues: [{ level: 'error' | 'warning' | 'info', id, message }], wanted: [[kind, id]] }.
 */
export function checkScript(script, rows, ctx = {}) {
  const issues = []
  const wanted = new Map()
  const add = (level, id, message) => issues.push({ level, id, message })
  const exists = (kind, id) => {
    const known = ctx.exists?.(kind, id)
    if (known === undefined && ctx.exists) wanted.set(kind + ':' + id, [kind, id])
    return known
  }

  const typeName = SCRIPT_TYPE_NAMES[script.type] ?? 'type ' + script.type
  if (!LOADED_SCRIPT_TYPES.includes(script.type))
    add(
      'error',
      null,
      `The server doesn't load ${typeName.toLowerCase()} scripts (only creature, game object, area trigger and timed action list ones): these rows are ignored.`
    )
  if (script.entry === 0) add('error', null, 'Entry 0 is not a script.')
  if (script.entry < 0 && ![0, 1].includes(script.type))
    add('error', null, 'A negative entry (a spawn GUID) works for creature and game object scripts only.')

  const owner = ctx.owner
  if (owner !== undefined && (script.type === 0 || script.type === 1) && script.entry !== 0) {
    const what = script.type === 0 ? 'creature' : 'game object'
    const smart = script.type === 0 ? 'SmartAI' : 'SmartGameObjectAI'
    if (!owner || !owner.found)
      add(
        'error',
        null,
        `${script.entry < 0 ? 'The ' + what + ' spawn ' + -script.entry : 'The ' + what + ' ' + script.entry} doesn't exist: the server skips the whole script.`
      )
    else if (owner.aiName !== smart)
      add(
        'error',
        null,
        `${owner.name || 'This ' + what} has AIName "${owner.aiName || ''}", not ${smart}: the server skips the whole script.`
      )
    else if (owner.scriptName)
      add(
        'warning',
        null,
        `${owner.name || 'This ' + what} also has the C++ script "${owner.scriptName}", which can replace its SmartAI.`
      )
  }

  if (!rows.length) {
    add('info', null, 'This script has no events.')
    return { issues, wanted: [...wanted.values()] }
  }

  const byId = new Map()
  const linkedTo = new Map()
  for (const r of rows) {
    if (byId.has(r.id)) add('error', r.id, `Event id ${r.id} is used twice: it must be unique in the script.`)
    byId.set(r.id, r)
  }
  for (const r of rows) if (r.link) linkedTo.set(r.link, r.id)

  const timerIds = new Set()
  const consumed = new Set()
  const storedTargets = new Set()
  for (const r of rows) {
    const action = actionInfo(r.action_type)
    if (action?.key === 'CREATE_TIMED_EVENT' || action?.key === 'TRIGGER_TIMED_EVENT') timerIds.add(r.action_param1)
    if (action?.key === 'STORE_TARGET_LIST') storedTargets.add(r.action_param1)
    if (r.event_type === 59) consumed.add(r.event_param1)
  }

  const timed = script.type === 9
  const ac335 = isAzerothCore()
  for (const r of rows) {
    const e = eventInfo(r.event_type)
    const a = actionInfo(r.action_type)
    const t = targetInfo(r.target_type)

    // Event
    if (!e) add('error', r.id, `Event type ${r.event_type} doesn't exist.`)
    else if (e.status)
      add('error', r.id, `Event ${e.id} (${label(e.key)}) is marked unused or unavailable in the server source.`)
    else if (!timed && !e.scripts.includes(script.type === 12 ? 11 : script.type))
      add('error', r.id, `Event "${label(e.key)}" can't be used in ${typeName.toLowerCase()} scripts.`)
    if (timed && r.event_type !== 0 && r.event_type !== 1 && r.event_type !== 60)
      add(
        'info',
        r.id,
        'In a timed action list the server replaces every event with a timer (initial and repeat time).'
      )

    // Action
    if (!a) add('error', r.id, `Action type ${r.action_type} doesn't exist.`)
    else if (r.action_type === 0) add('error', r.id, 'Action 0 (none) does nothing: the server skips the event.')
    else if (a.status)
      add('error', r.id, `Action ${a.id} (${label(a.key)}) is marked unused or unavailable in the server source.`)

    // Target
    if (!t) add('error', r.id, `Target type ${r.target_type} doesn't exist.`)
    else if (t.status) add('error', r.id, `Target ${t.id} (${label(t.key)}) is unused or unavailable.`)

    // Numbers
    if (r.event_phase_mask < 0 || r.event_phase_mask > ALL_PHASES)
      add('error', r.id, `Phase mask ${r.event_phase_mask} is over ${ALL_PHASES}: only the 12 phase bits exist.`)
    if (r.event_flags < 0 || r.event_flags > ALL_EVENT_FLAGS)
      add('error', r.id, `Event flags ${r.event_flags} include bits the server doesn't know.`)
    if (r.event_chance === 0) add('warning', r.id, 'Chance 0 never fires.')
    else if (r.event_chance > 100) add('info', r.id, 'A chance over 100 is the same as 100.')
    if (r.target_o && Math.abs(r.target_o) > 2 * Math.PI)
      add('error', r.id, 'The target orientation is in radians: it can only be between -2π and 2π.')

    // Links
    if (r.link) {
      if (r.link === r.id) add('error', r.id, 'The event links to itself: an endless loop, the server skips it.')
      else if (!byId.has(r.link)) add('error', r.id, `The event links to event ${r.link}, which doesn't exist.`)
    }
    if (r.event_type === 61 && !linkedTo.has(r.id))
      add('warning', r.id, 'A Link event only fires when another event links to it, and none does: it never runs.')
    if (linkedTo.has(r.id) && r.event_type !== 61 && !timed)
      add(
        'warning',
        r.id,
        `Event ${linkedTo.get(r.id)} links here, but this event isn't a Link event: it fires on its own too.`
      )

    // Parameters
    const eventParams = e ? paramsOf('event', e) : []
    const actionParams = a ? paramsOf('action', a) : []
    const targetParams = t ? paramsOf('target', t) : []
    const ev = (name) => r['event_param' + (eventParams.find((p) => p.name === name)?.index ?? 99)] ?? 0
    const ac = (name) => r['action_param' + (actionParams.find((p) => p.name === name)?.index ?? 99)] ?? 0
    for (const [which, params, count, item] of [
      ['event', eventParams, paramCount('event'), e],
      ['action', actionParams, paramCount('action'), a],
      ['target', targetParams, paramCount('target'), t]
    ]) {
      if (!item) continue
      for (let i = (item.params ?? []).length + 1; i <= count; i++) {
        const v = r[`${which}_param${i}`]
        if (v)
          add(
            'warning',
            r.id,
            `${label(which)} parameter ${i} has the value ${v} but this ${which} doesn't use it: it should be 0.`
          )
      }
      for (const p of params) {
        const v = r[`${which}_param${p.index}`] ?? 0
        if (p.bool && v > 1) add('info', r.id, `${label(which)}: ${p.label} is a yes/no value but holds ${v}.`)
        if (!p.kind) continue
        // A path of the `waypoints` table, which the app's waypoint paths don't list.
        if (p.kind === 'waypointPath' && which === 'action' && ac('pathSource') === 1) continue
        const title = KIND_TITLES[p.kind] ?? p.kind
        if (v === 0 && p.zeroOk) continue
        if (v === 0 && ENTRY_KINDS.has(p.kind)) {
          add('error', r.id, `The ${which}'s ${p.label.toLowerCase()} must be set (${title.toLowerCase()}).`)
          continue
        }
        if (v === 0 && p.kind === 'emote') continue
        if (exists(p.kind, v) === false)
          add('error', r.id, `${title} ${v} doesn't exist (${which} ${p.label.toLowerCase()}).`)
      }
    }
    for (const [lo, hi] of PAIRS)
      for (const [which, params] of [
        ['event', eventParams],
        ['action', actionParams]
      ]) {
        const a1 = params.find((p) => p.name === lo)
        const a2 = params.find((p) => p.name === hi)
        if (!a1 || !a2) continue
        const x = r[`${which}_param${a1.index}`]
        const y = r[`${which}_param${a2.index}`]
        if (y < x)
          add('error', r.id, `${label(which)}: ${a2.label} (${y}) is less than ${a1.label.toLowerCase()} (${x}).`)
      }
    if (e && (ac335 ? AC_REPEATING : REPEATING).has(e.key) && !timed) {
      const rMin = ev('repeatMin')
      const rMax = ev('repeatMax')
      const hasRepeat = eventParams.some((p) => p.name === 'repeatMin')
      if (hasRepeat && rMin === 0 && rMax === 0 && !(r.event_flags & 1))
        add(
          ac335 ? 'info' : 'warning',
          r.id,
          'No repeat time and not flagged "Not repeatable": the server flags it as not repeatable itself' +
            (ac335 ? '.' : ' and logs an error.')
        )
    }

    // Event rules
    if (e && !e.status) {
      const key = e.key
      if (['OOC_LOS', 'IC_LOS'].includes(key) && ev('hostilityMode') > 2)
        add('error', r.id, 'Hostility mode can only be 0, 1 or 2.')
      if (key === 'RESPAWN' && ev('type') > 2)
        add('error', r.id, 'The respawn condition can only be 0 (none), 1 (map) or 2 (area).')
      if (['FRIENDLY_HEALTH_PCT'].includes(key) && (ev('minHpPct') > 100 || ev('maxHpPct') > 100 || ev('hpPct') > 100))
        add('error', r.id, "A health percentage can't be over 100.")
      if (
        ['HEALTH_PCT', 'MANA_PCT', 'TARGET_HEALTH_PCT', 'TARGET_MANA_PCT'].includes(key) &&
        (ev('min') > 100 || ev('max') > 100)
      )
        add('warning', r.id, 'A percentage over 100 is never reached.')
      if (key === 'DAMAGED' && ev('rangeMin') > 100) add('error', r.id, 'The health percentage must be 1 to 100.')
      const needsRadius =
        key === 'FRIENDLY_MISSING_BUFF' ||
        key === 'FRIENDLY_HEALTH' ||
        (key === 'FRIENDLY_HEALTH_PCT' && (!ac335 || r.target_type === 1 || r.target_type === 7))
      if (needsRadius && ev('radius') === 0) add('error', r.id, 'The radius must not be 0.')
      if (['DISTANCE_CREATURE', 'DISTANCE_GAMEOBJECT'].includes(key)) {
        if (!ev('guid') && !ev('entry')) add('error', r.id, 'Give a GUID or an entry.')
        else if (ev('guid') && ev('entry')) add('error', r.id, 'Give a GUID or an entry, not both.')
      }
      if (key === 'TIMED_EVENT_TRIGGERED' && !timerIds.has(ev('id')))
        add('info', r.id, `No action in this script starts or triggers timed event ${ev('id')} (another script may).`)
      if (
        (key === 'WAYPOINT_REACHED' || key === 'ESCORT_REACHED') &&
        !ev('pointID') &&
        !ev('pathID') &&
        !ev('pointId') &&
        !ev('pathId')
      )
        add('info', r.id, 'Fires at every waypoint of every path.')
    }

    // Action rules
    if (a && !a.status && r.action_type !== 0) {
      const key = a.key
      const list = (prefix) =>
        actionParams.filter((p) => p.name.startsWith(prefix)).map((p) => r['action_param' + p.index])
      if (key === 'SET_EVENT_PHASE' && ac('phase') > MAX_PHASE)
        add('error', r.id, `Phase ${ac('phase')} is past the last phase (${MAX_PHASE}).`)
      if (key === 'INC_EVENT_PHASE') {
        if (!ac('inc') && !ac('dec')) add('error', r.id, 'The phase would change by 0: set Inc or Dec.')
        if (ac('inc') > MAX_PHASE || ac('dec') > MAX_PHASE) add('error', r.id, 'The phase would change by too much.')
      }
      if (key === 'RANDOM_PHASE') {
        const v = list('phases')
        if (!v.some(Boolean)) add('error', r.id, 'No phase is set.')
        if (v.some((x) => x > MAX_PHASE)) add('error', r.id, `A phase is past the last phase (${MAX_PHASE}).`)
      }
      if (key === 'RANDOM_PHASE_RANGE' && (ac('phaseMin') > MAX_PHASE || ac('phaseMax') > MAX_PHASE))
        add('error', r.id, `A phase is past the last phase (${MAX_PHASE}).`)
      if (key === 'RANDOM_EMOTE' && !list('emotes').some(Boolean)) add('error', r.id, 'No emote is set.')
      if (key === 'RANDOM_SOUND' && !list('sound').some(Boolean)) add('error', r.id, 'No sound is set.')
      if (key === 'CALL_RANDOM_TIMED_ACTIONLIST' && !list('actionLists').some(Boolean))
        add('error', r.id, 'No action list is set.')
      if (!ac335 && key === 'START_CLOSEST_WAYPOINT' && !list('wps').some(Boolean))
        add('error', r.id, 'No waypoint is set.')
      if (
        ac335 &&
        key === 'START_CLOSEST_WAYPOINT' &&
        (!ac('pathId1') || !ac('pathId2') || ac('pathId2') < ac('pathId1'))
      )
        add('error', r.id, 'Both path ids must be set, the second not lower than the first.')
      if (key === 'SET_SHEATH' && ac('sheath') > 2) add('error', r.id, 'The sheath can only be 0, 1 or 2.')
      if (key === 'SET_REACT_STATE' && ac('state') > 2) add('error', r.id, 'The react state can only be 0, 1 or 2.')
      if (key === 'SUMMON_CREATURE' && (ac('type') < 1 || ac('type') > 8))
        add('error', r.id, 'The summon type must be 1 to 8.')
      if (key === 'SET_MOVEMENT_SPEED') {
        if (ac('movementType') > 8) add('error', r.id, 'The movement type must be 0 to 8.')
        if (!ac('speedInteger') && !ac('speedFraction')) add('error', r.id, 'The speed is 0.')
      }
      if (['SET_POWER', 'ADD_POWER', 'REMOVE_POWER'].includes(key) && ac('powerType') > 6)
        add('error', r.id, 'The power type must be 0 to 6.')
      if (key === 'SET_HEALTH_PCT' && (ac('percent') === 0 || ac('percent') > 100))
        add('error', r.id, 'The health percentage must be 1 to 100.')
      if (key === 'ENABLE_TEMP_GOBJ' && !ac('duration')) add('error', r.id, 'The duration must not be 0.')
      if ((key === 'ADD_ITEM' || key === 'REMOVE_ITEM') && !ac('count')) add('error', r.id, 'The count must not be 0.')
      if (key === 'SET_INST_DATA' && ac('type') > 1)
        add('error', r.id, 'The data type can only be 0 (data) or 1 (boss state).')
      if (key === 'CALL_TIMED_ACTIONLIST' && ctx.scriptExists?.(9, ac('id')) === false)
        add('warning', r.id, `There is no timed action list ${ac('id')} (source type 9) in the database.`)
      if (key === 'CALL_RANDOM_TIMED_ACTIONLIST')
        for (const id of list('actionLists').filter(Boolean))
          if (ctx.scriptExists?.(9, id) === false)
            add('warning', r.id, `There is no timed action list ${id} (source type 9) in the database.`)
      if (
        (key === 'TALK' || key === 'SIMPLE_TALK') &&
        script.type === 0 &&
        !IGNORE_TEXT_TARGETS.has(r.target_type) &&
        ctx.hasText &&
        !(r.event_type === 52)
      ) {
        const entry = ctx.textEntry ?? script.entry
        if (entry > 0 && ctx.hasText(entry, ac('textGroupID')) === false)
          add('error', r.id, `Creature ${entry} has no creature_text for group ${ac('textGroupID')}.`)
      }
      if (key === 'INVOKER_CAST' || INVOKER_TARGETS.has(r.target_type)) {
        if (!timed && r.event_type !== 61 && e && !e.invoker)
          add(
            'error',
            r.id,
            `${key === 'INVOKER_CAST' ? 'This action' : 'This target'} needs an invoker (the unit that caused the event), but "${label(e.key)}" doesn't pass one.`
          )
      }
      if ((key === 'CREATE_TIMED_EVENT' || key === 'TRIGGER_TIMED_EVENT') && !consumed.has(ac('id')))
        add('info', r.id, `No "Timed event triggered" event with id ${ac('id')} in this script.`)
      if (key === 'MORPH_TO_ENTRY_OR_MODEL' || key === 'MOUNT_TO_ENTRY_OR_MODEL')
        if (ac('creature') && ac('model')) add('error', r.id, 'Give a creature or a model, not both.')
      if (key === 'WAYPOINT_START' && ac('pathId') === 0) add('error', r.id, 'The waypoint path must be set.')
      if ((key === 'WP_START' || key === 'ESCORT_START') && ac('pathID') === 0)
        add('error', r.id, 'The waypoint path must be set.')
    }
    if (t && !t.status) {
      if ([18, 21].includes(r.target_type) && !r['target_param1'])
        add('error', r.id, 'The maximum distance must not be 0.')
      if (r.target_type === 12 && !storedTargets.has(r.target_param1))
        add('info', r.id, `No action in this script stores target list ${r.target_param1} (another script may).`)
    }
  }

  // Chains that come back to where they started (said once, at the loop's lowest id).
  for (const r of rows) {
    const seen = new Set([r.id])
    let at = r
    while (at.link && byId.has(at.link)) {
      if (seen.has(at.link)) {
        const loop = []
        for (let x = byId.get(at.link); ; x = byId.get(x.link)) {
          loop.push(x.id)
          if (x.link === at.link) break
        }
        if (loop.length > 1 && Math.min(...loop) === r.id)
          add('error', r.id, `The links form a loop (events ${loop.join(' → ')}).`)
        break
      }
      seen.add(at.link)
      at = byId.get(at.link)
    }
  }
  const order = { error: 0, warning: 1, info: 2 }
  issues.sort((x, y) => order[x.level] - order[y.level] || (x.id ?? -1) - (y.id ?? -1))
  return { issues, wanted: [...wanted.values()] }
}
