// Writes ../smart-data.js from the TrinityCore source, or ../smart-data-ac.js from the AzerothCore source:
// every SmartAI event, action and target with its parameter names, which script types an event may be
// used in, and whether the core marks it unused. Run it again after updating the server source (the editor then follows the server).
//
//   node dev/generate.cjs [path to the server source, default D:\TrinityCore\Source]
//
// Which server it is shows in its header (AzerothCore's enums mark where its own additions start).
//
// What it reads (src/server/game/AI/SmartScripts):
//   SmartScriptMgr.h   the SMART_EVENT / SMART_ACTION / SMARTAI_TARGETS enums and their comments, the
//                      parameter structs of the SmartEvent, SmartAction and SmartTarget unions, and
//                      SmartAIEventMask (which script types an event works in)
//   SmartScriptMgr.cpp the param-count functions: `case SMART_X: return sizeof(SmartAction::cast)`
//                      says which struct holds an action's parameters
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(process.argv[2] || 'D:/TrinityCore/Source')
const dir = path.join(root, 'src', 'server', 'game', 'AI', 'SmartScripts')
const header = fs.readFileSync(path.join(dir, 'SmartScriptMgr.h'), 'utf8').replace(/\r\n/g, '\n')
// Without the lines that are commented out: a `// case SMART_X: …` isn't a case.
const source = fs
  .readFileSync(path.join(dir, 'SmartScriptMgr.cpp'), 'utf8')
  .replace(/\r\n/g, '\n')
  .replace(/^[ \t]*\/\/.*$/gm, '')

const azerothCore = /SMART_EVENT_AC_START/.test(header)
const server = azerothCore ? 'AzerothCore' : 'TrinityCore'
/** The constants the parameter structs size their arrays with. */
const COUNTS = { SMART_ACTION_PARAM_COUNT: 6, MAX_EQUIPMENT_ITEMS: 3 }

/**
 * The structs of entries AzerothCore's size functions leave out or name otherwise (SmartScript.cpp reads
 * these members); null: it takes no parameters.
 */
const EXTRA_STRUCTS = azerothCore
  ? {
      SMART_ACTION_ADD_IMMUNITY: 'immunity',
      SMART_ACTION_REMOVE_IMMUNITY: 'immunity',
      SMART_ACTION_RANDOM_MUSIC: 'randomMusic',
      SMART_ACTION_CUSTOM_CAST: 'castCustom',
      SMART_ACTION_CONE_SUMMON: 'coneSummon',
      SMART_ACTION_PLAYER_TALK: 'playerTalk',
      SMART_ACTION_VORTEX_SUMMON: 'summonVortex',
      SMART_ACTION_CU_ENCOUNTER_START: null,
      SMART_TARGET_ROLE_SELECTION: 'roleSelection'
    }
  : {}

/** The text between the braces that open at `from` (the index of the "{"). */
function block(text, from) {
  let depth = 0
  for (let i = from; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(from + 1, i)
  }
  throw new Error('unbalanced braces')
}

/** The enums' own range markers (SMART_EVENT_END, SMART_ACTION_AC_START), not entries such as GAME_EVENT_END. */
const isMarker = (name) => /^SMART_(EVENT|ACTION|TARGET|AI_TARGETS)_((TC|AC)_)?(START_?|END)$/.test(name)

/** `enum NAME { A = 1, // comment ... }` → [{ id, name, comment }] */
function enumeration(name, prefix) {
  const at = header.search(new RegExp(`enum ${name}\\s*\\n\\{`))
  if (at < 0) throw new Error('enum not found: ' + name)
  const body = block(header, header.indexOf('{', at))
  const list = []
  for (const line of body.split('\n')) {
    const m = /^\s*(\w+)\s*=\s*(\d+)\s*,?\s*(?:\/\/\s*(.*))?$/.exec(line)
    if (!m || isMarker(m[1])) continue
    list.push({ id: Number(m[2]), name: m[1].slice(prefix.length), comment: (m[3] || '').trim() })
  }
  return list
}

/** The parameter structs of a union of the struct `name`: { structName: [fieldName…] }. */
function structs(name) {
  const at = header.search(new RegExp(`struct ${name}\\s*\\n\\{`))
  if (at < 0) throw new Error('struct not found: ' + name)
  const body = block(header, header.indexOf('{', at))
  const union = block(body, body.indexOf('union'))
  const out = {}
  const re = /struct\s*\{/g
  let m
  while ((m = re.exec(union))) {
    const open = m.index + m[0].length - 1
    const inner = block(union, open)
    const after = /^\s*(\w+)\s*;/.exec(union.slice(open + inner.length + 2))
    if (!after) continue
    const fields = []
    for (const decl of inner.split(';')) {
      // `uint32 name`, `uint32 name[COUNT]` or `std::array<uint32, COUNT> name`
      const text = decl
        .replace(/\/\/.*$/gm, '')
        .trim()
        .replace(/^std::array<\s*([\w:]+)\s*,\s*(\w+)\s*>\s+(\w+)$/, '$1 $3[$2]')
      const f = /^([\w:]+)\s+(\w+)(?:\[(\w+)\])?$/.exec(text)
      if (!f) continue
      const count = f[3] === undefined ? 1 : (COUNTS[f[3]] ?? Number(f[3]))
      if (count === 1) fields.push({ name: f[2], type: f[1] })
      else for (let i = 1; i <= count; i++) fields.push({ name: `${f[2]}${i}`, type: f[1] })
    }
    out[after[1]] = fields
    re.lastIndex = open + inner.length + 1
  }
  return out
}

/** `case SMART_X_NAME: return sizeof(Holder::struct)` / NO_PARAMS → { SMART_X_NAME: 'struct' | null } */
function structOf(holder) {
  const out = {}
  const re = new RegExp(`case (SMART_\\w+):\\s*return (?:sizeof\\(${holder}::(\\w+)\\)|NO_PARAMS)`, 'g')
  let m
  while ((m = re.exec(source))) out[m[1]] = m[2] || null
  return out
}

/** SmartAIEventMask: { SMART_EVENT_X: [script types] } */
function eventMasks() {
  const at = header.indexOf('const uint32 SmartAIEventMask')
  const body = block(header, header.indexOf('{', header.indexOf('=', at)))
  const out = {}
  for (const m of body.matchAll(/\{(SMART_EVENT_\w+),\s*([^}]*)\}/g)) {
    out[m[1]] = [...m[2].matchAll(/SMART_SCRIPT_TYPE_MASK_(\w+)/g)].map((x) => x[1])
  }
  return out
}

/** The events that pass an invoker (SmartAIMgr::EventHasInvoker): the others can't use invoker targets. */
function invokerEvents() {
  const at = source.indexOf('bool SmartAIMgr::EventHasInvoker')
  const body = block(source, source.indexOf('{', at))
  return new Set([...body.matchAll(/case (SMART_EVENT_\w+):/g)].map((m) => m[1]))
}

const TYPE_ORDER = [
  'CREATURE',
  'GAMEOBJECT',
  'AREATRIGGER',
  'EVENT',
  'GOSSIP',
  'QUEST',
  'SPELL',
  'TRANSPORT',
  'INSTANCE',
  'TIMED_ACTIONLIST',
  'SCENE',
  'AREATRIGGER_ENTITY'
]
const scriptTypes = enumeration('SmartScriptType', 'SMART_SCRIPT_TYPE_').map((t) => ({ ...t, name: t.name }))

const status = (comment) =>
  /UNUSED|DO NOT REUSE|DEPRECATED/i.test(comment)
    ? 'unused'
    : /RESERVED|NOT SUPPORTED YET|PENDING CHERRYPICK|NEEDS CHERRYPICK|don't use on 3\.3\.5a|used on 4\.3\.4|NYI/i.test(
          comment
        )
      ? 'unavailable'
      : ''

function build(kind, enumName, prefix, holder, structName) {
  const list = enumeration(enumName, prefix)
  const shape = structs(structName)
  const owner = structOf(holder)
  const masks = kind === 'event' ? eventMasks() : null
  const invokers = kind === 'event' ? invokerEvents() : null
  return list.map((e) => {
    const full = prefix + e.name
    const struct = owner[full] === undefined ? EXTRA_STRUCTS[full] : owner[full]
    let fields = struct ? shape[struct] : null
    if (struct && !fields) throw new Error(`no struct ${struct} for ${full}`)
    // Events share AzerothCore's minMaxRepeat; the comment says which of them read its two range fields.
    if (struct === 'minMaxRepeat' && fields.length === 6)
      fields = fields.slice(0, e.comment.replace(/\(.*\)/g, '').split(',').length)
    const item = {
      id: e.id,
      key: e.name,
      comment: e.comment.replace(/\s+/g, ' '),
      params: struct === undefined ? null : fields ? fields.map((f) => ({ name: f.name, type: f.type })) : [],
      status: status(e.comment)
    }
    if (masks) {
      const types = masks[full] || []
      item.scripts = TYPE_ORDER.map((t, i) => (types.includes(t) ? i : -1)).filter((i) => i >= 0)
      item.invoker = invokers.has(full)
    }
    return item
  })
}

const events = build('event', 'SMART_EVENT', 'SMART_EVENT_', 'SmartEvent', 'SmartEvent')
const actions = build('action', 'SMART_ACTION', 'SMART_ACTION_', 'SmartAction', 'SmartAction')
const targets = build('target', 'SMARTAI_TARGETS', 'SMART_TARGET_', 'SmartTarget', 'SmartTarget')

const missing = [...events, ...actions, ...targets].filter((x) => x.params === null && !x.status)
const revision = (() => {
  try {
    return require('node:child_process').execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim()
  } catch {
    return ''
  }
})()

const data = {
  source: server + ' SmartScriptMgr.h' + (revision ? ' @ ' + revision : ''),
  scriptTypes,
  events,
  actions,
  targets
}
const out = path.join(__dirname, '..', azerothCore ? 'smart-data-ac.js' : 'smart-data.js')
fs.writeFileSync(
  out,
  `// Generated by dev/generate.cjs from the ${server} source. Do not edit: run the generator again.\n` +
    'export const SMART = ' +
    JSON.stringify(data) +
    '\n'
)
console.log(
  `${events.length} events, ${actions.length} actions, ${targets.length} targets, ${scriptTypes.length} script types → ${out}`
)
if (missing.length)
  console.log('No parameter struct found (shown with raw params):', missing.map((m) => m.key).join(', '))
