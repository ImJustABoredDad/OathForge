// Tests of the Smart AI plugin's data and logic (no app needed): node dev/test.cjs   (Node 22.12 or newer)
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const load = (name) => import(pathToFileURL(path.join(__dirname, '..', name)).href)

;(async () => {
  const { SMART } = await load('smart-data.js')
  const meta = await load('smart-meta.js')
  const model = await load('smart-model.js')

  // ── The generated data follows the server's header ─────────────────────
  assert.equal(SMART.events.length, 91)
  assert.equal(SMART.actions.length, 159)
  assert.equal(SMART.targets.length, 31)
  assert.equal(meta.eventInfo(4).key, 'AGGRO')
  assert.equal(meta.actionInfo(11).key, 'CAST')
  assert.equal(meta.targetInfo(7).key, 'ACTION_INVOKER')
  assert.deepEqual(
    meta.actionInfo(11).params.map((p) => p.name),
    ['spell', 'castFlags', 'triggerFlags', 'targetsLimit']
  )
  assert.equal(meta.eventInfo(4).invoker, true)
  assert.equal(meta.eventInfo(0).invoker, false)
  assert.ok(meta.eventInfo(36).status === '' && meta.eventInfo(12).status === 'unused')
  assert.ok(
    meta.eventsFor(1).every((e) => e.scripts.includes(1)),
    'a game object script gets only the events a game object can use'
  )
  assert.ok(!meta.eventsFor(1).some((e) => e.key === 'AGGRO'))
  assert.ok(meta.eventsFor(0).some((e) => e.key === 'AGGRO'))
  assert.ok(
    SMART.actions.filter((a) => !a.status).every((a) => a.params !== null),
    'every usable action has its parameters'
  )
  assert.ok(SMART.events.filter((a) => !a.status).every((a) => a.params !== null))
  assert.ok(SMART.targets.filter((a) => !a.status).every((a) => a.params !== null))

  // ── Parameters and sentences ───────────────────────────────────────────
  assert.deepEqual(
    meta.paramsOf('event', meta.eventInfo(0)).map((p) => p.label),
    ['Initial min', 'Initial max', 'Repeat min', 'Repeat max']
  )
  const cast = meta.paramsOf('action', meta.actionInfo(11))
  assert.equal(cast[0].kind, 'spell')
  assert.equal(cast[1].list.flags, true)
  assert.equal(meta.paramsOf('action', meta.actionInfo(1))[2].bool, true)
  assert.equal(meta.paramsOf('action', meta.actionInfo(56))[0].kind, 'item')
  assert.equal(meta.paramsOf('action', meta.actionInfo(50))[0].kind, 'gameobject')
  assert.equal(
    meta.paramsOf('event', meta.eventInfo(22))[0].kind,
    null,
    'receive emote is a text emote, not Emotes.dbc'
  )
  assert.equal(
    meta.sentence('action', 11, [8921, 2, 0, 0], (k, id) => (k === 'spell' && id === 8921 ? 'Moonfire' : null)),
    'Cast Moonfire (8921)'
  )
  assert.equal(meta.sentence('action', 1, [3, 0, 1], null), 'Say line 3 to the target')
  assert.equal(meta.sentence('action', 8, [2], null), 'Set react state Aggressive')
  assert.equal(meta.sentence('event', 4, [], null), 'Enters combat')
  assert.equal(meta.sentence('target', 7, [], null), 'the invoker')
  assert.match(meta.sentence('action', 129, [], null), /Scene play|unavailable|129/i)
  assert.equal(meta.label('UPDATE_IC'), 'Update (in combat)')

  // ── Rows ───────────────────────────────────────────────────────────────
  const script = { type: 0, entry: 1234 }
  const row = (id, extra = {}) => model.rowFrom({ ...model.blankRow(script, id), ...extra })
  assert.equal(model.columns().length, 30)
  assert.equal(model.blankRow(script, 0).event_type, 4)
  assert.equal(model.blankRow({ type: 9, entry: 123400 }, 0).event_type, 0)
  assert.equal(model.nextId([row(0), row(5)]), 6)
  assert.equal(model.nextId([]), 0)
  assert.equal(model.autoComment('Hogger', row(0)), 'Hogger - Aggro - Talk')

  const chain = [row(0, { link: 1 }), row(1, { event_type: 61, link: 2 }), row(2, { event_type: 61 }), row(3)]
  assert.deepEqual(
    model.ordered(chain).map((o) => [o.row.id, o.depth]),
    [
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 0]
    ]
  )
  const gone = model.withoutRow(chain, 1)
  assert.equal(gone.find((r) => r.id === 0).link, 2, 'the chain stays whole when a middle event goes')
  const spaced = [row(4, { link: 9 }), row(9, { event_type: 61 }), row(20)]
  const renum = model.renumber(spaced)
  assert.deepEqual(
    renum.map((r) => [r.id, r.link]),
    [
      [0, 1],
      [1, 0],
      [2, 0]
    ]
  )
  const dup = model.duplicateRow(chain, 0)
  assert.equal(dup.id, 4)
  assert.equal(dup.link, 0)

  const sql = model.toSql({ type: 0, entry: -55 }, [row(0, { comment: "It's a \\ test" })])
  assert.match(sql, /^DELETE FROM `smart_scripts` WHERE `source_type` = 0 AND `entryorguid` = -55;/)
  assert.match(sql, /'It''s a \\\\ test'/)
  assert.equal((sql.match(/\(/g) || []).length >= 2, true)
  assert.equal(
    model.toSql(script, []),
    'DELETE FROM `smart_scripts` WHERE `source_type` = 0 AND `entryorguid` = 1234;\n'
  )

  // ── Checks ─────────────────────────────────────────────────────────────
  const issuesOf = (sc, rows, ctx) => model.checkScript(sc, rows, ctx).issues
  const has = (issues, level, pattern, id) =>
    issues.some((i) => i.level === level && pattern.test(i.message) && (id === undefined || i.id === id))
  const good = (id, extra = {}) => row(id, { action_type: 1, action_param1: 0, target_type: 1, ...extra })
  const smartOwner = { found: true, entry: 1234, name: 'Hogger', aiName: 'SmartAI', scriptName: '' }

  assert.deepEqual(issuesOf(script, [good(0)], { owner: smartOwner }), [], 'a plain say-on-aggro script is clean')

  let i = issuesOf({ type: 1, entry: 5 }, [good(0)], {})
  assert.ok(has(i, 'error', /can't be used in game object/, 0), 'Aggro in a game object script')

  i = issuesOf(script, [good(0, { link: 7 })], {})
  assert.ok(has(i, 'error', /doesn't exist/, 0), 'link to a missing event')
  i = issuesOf(script, [good(0, { link: 0 })].concat(good(1, { link: 1 })), {})
  assert.ok(has(i, 'error', /links to itself/, 1))
  i = issuesOf(
    script,
    [
      good(0, { link: 1 }),
      good(1, { event_type: 61, link: 0 }),
      good(2, { event_type: 61, link: 3 }),
      good(3, { event_type: 61, link: 2 })
    ],
    {}
  )
  assert.ok(has(i, 'error', /loop \(events 2 → 3\)/, 2), 'a loop is said once')
  assert.equal(i.filter((x) => /loop/.test(x.message)).length, 1)
  i = issuesOf(script, [good(0), good(0)], {})
  assert.ok(has(i, 'error', /used twice/))
  i = issuesOf(script, [good(0, { event_phase_mask: 5000, event_flags: 5000 })], {})
  assert.ok(has(i, 'error', /Phase mask 5000/) && has(i, 'error', /Event flags 5000/))
  i = issuesOf(script, [good(0, { event_chance: 0 })], {})
  assert.ok(has(i, 'warning', /Chance 0/))
  i = issuesOf(script, [good(0, { action_type: 0 })], {})
  assert.ok(has(i, 'error', /Action 0/))
  i = issuesOf(script, [good(0, { event_type: 12 })], {})
  assert.ok(has(i, 'error', /unused or unavailable/))

  // timers and pairs
  i = issuesOf(
    script,
    [good(0, { event_type: 0, event_param1: 5000, event_param2: 1000, event_param3: 100, event_param4: 100 })],
    {}
  )
  assert.ok(has(i, 'error', /Initial max \(1000\) is less than initial min/))
  i = issuesOf(script, [good(0, { event_type: 0, event_param1: 1, event_param2: 2 })], {})
  assert.ok(has(i, 'warning', /No repeat time/), 'a repeating event with no repeat time')
  i = issuesOf(script, [good(0, { event_type: 0, event_param1: 1, event_param2: 2, event_flags: 1 })], {})
  assert.ok(!has(i, 'warning', /No repeat time/))
  i = issuesOf(script, [good(0, { event_param4: 9 })], {})
  assert.ok(has(i, 'warning', /parameter 4 has the value 9/), 'a parameter the event does not use')

  // actions
  const cast0 = (extra) => good(0, { action_type: 11, ...extra })
  i = issuesOf(script, [cast0({})], {})
  assert.ok(has(i, 'error', /spell must be set/))
  const seen = []
  i = model.checkScript(script, [cast0({ action_param1: 99 })], { exists: (k, id) => (seen.push([k, id]), undefined) })
  assert.deepEqual(i.wanted, [['spell', 99]], 'ids that must exist are listed to be read')
  i = issuesOf(script, [cast0({ action_param1: 99 })], { exists: () => false })
  assert.ok(has(i, 'error', /Spell 99 doesn't exist/))
  i = issuesOf(script, [cast0({ action_param1: 99 })], { exists: () => true })
  assert.ok(!has(i, 'error', /Spell/))
  i = issuesOf(script, [good(0, { action_type: 22, action_param1: 13 })], {})
  assert.ok(has(i, 'error', /past the last phase/))
  i = issuesOf(script, [good(0, { action_type: 23 })], {})
  assert.ok(has(i, 'error', /change by 0/))
  i = issuesOf(script, [good(0, { action_type: 12, action_param1: 0 })], {})
  assert.ok(has(i, 'error', /creature must be set/) && has(i, 'error', /summon type/))
  i = issuesOf(script, [good(0, { action_type: 10 })], {})
  assert.ok(has(i, 'error', /No emote is set/))
  i = issuesOf(script, [good(0, { action_type: 8, action_param1: 3 })], {})
  assert.ok(has(i, 'error', /react state/))
  i = issuesOf(script, [good(0, { action_type: 56, action_param1: 6948, action_param2: 0 })], { exists: () => true })
  assert.ok(has(i, 'error', /count must not be 0/))
  i = issuesOf(script, [good(0, { action_type: 80, action_param1: 123400 })], { scriptExists: () => false })
  assert.ok(has(i, 'warning', /no timed action list 123400/i))
  i = issuesOf(script, [good(0, { action_type: 1, action_param1: 4 })], { hasText: () => false })
  assert.ok(has(i, 'error', /no creature_text for group 4/))
  i = issuesOf(script, [good(0, { action_type: 1, action_param1: 4, target_type: 11 })], { hasText: () => false })
  assert.ok(!has(i, 'error', /creature_text/), 'the server ignores the text check for creature-range targets')
  i = issuesOf({ type: 9, entry: 123400 }, [good(0, { event_type: 0, action_type: 1, action_param1: 4 })], {
    hasText: () => false
  })
  assert.ok(!has(i, 'error', /creature_text/), 'and for timed action lists')

  // targets and invokers
  i = issuesOf(script, [good(0, { event_type: 0, event_param3: 1, event_param4: 1, target_type: 7 })], {})
  assert.ok(has(i, 'error', /needs an invoker/))
  i = issuesOf(script, [good(0, { event_type: 4, target_type: 7 })], {})
  assert.ok(!has(i, 'error', /invoker/), 'Aggro passes an invoker')
  i = issuesOf(script, [good(0, { event_type: 4, action_type: 134, action_param1: 1 })], { exists: () => true })
  assert.ok(!has(i, 'error', /invoker/))
  i = issuesOf(script, [good(0, { target_type: 21 })], {})
  assert.ok(has(i, 'error', /maximum distance/))
  i = issuesOf(script, [good(0, { target_type: 8, target_o: 10 })], {})
  assert.ok(has(i, 'error', /radians/))

  // links and linked events
  i = issuesOf(script, [good(0), good(1, { event_type: 61 })], {})
  assert.ok(has(i, 'warning', /never runs/, 1))
  i = issuesOf(script, [good(0, { link: 1 }), good(1, { event_type: 4 })], {})
  assert.ok(has(i, 'warning', /isn't a Link event/, 1))

  // the owner
  i = issuesOf(script, [good(0)], { owner: { found: false } })
  assert.ok(has(i, 'error', /doesn't exist: the server skips the whole script/))
  i = issuesOf(script, [good(0)], { owner: { ...smartOwner, aiName: '' } })
  assert.ok(has(i, 'error', /not SmartAI/))
  i = issuesOf({ type: 1, entry: 9 }, [good(0, { event_type: 63 })], {
    owner: { found: true, entry: 9, name: 'Door', aiName: 'SmartAI', scriptName: '' }
  })
  assert.ok(has(i, 'error', /not SmartGameObjectAI/))
  i = issuesOf(script, [good(0)], { owner: { ...smartOwner, scriptName: 'npc_hogger' } })
  assert.ok(has(i, 'warning', /C\+\+ script/))
  i = issuesOf({ type: 3, entry: 1 }, [good(0)], {})
  assert.ok(has(i, 'error', /doesn't load event scripts/))
  i = issuesOf({ type: 2, entry: -5 }, [good(0, { event_type: 46 })], {})
  assert.ok(has(i, 'error', /negative entry/))
  i = issuesOf(script, [], {})
  assert.ok(has(i, 'info', /no events/))

  // timed action lists
  i = issuesOf({ type: 9, entry: 123400 }, [good(0, { event_type: 0, event_param1: 500, event_param2: 500 })], {})
  assert.deepEqual(
    i.filter((x) => x.level !== 'info'),
    [],
    'a timer row in a timed action list is clean'
  )

  // ── AzerothCore ────────────────────────────────────────────────────────
  meta.useServer('azerothcore')
  assert.equal(meta.SMART.events.length, 93)
  assert.equal(meta.SMART.actions.length, 179)
  assert.equal(meta.SMART.targets.length, 37)
  for (const kind of ['events', 'actions', 'targets'])
    assert.ok(
      meta.SMART[kind].filter((a) => !a.status).every((a) => a.params !== null),
      'every usable AzerothCore entry has its parameters'
    )
  assert.equal(model.columns().length, 31)
  assert.ok(model.columns().includes('event_param6'))
  assert.deepEqual(
    meta.paramsOf('event', meta.eventInfo(0)).map((p) => p.label),
    ['Initial min', 'Initial max', 'Repeat min', 'Repeat max']
  )
  assert.deepEqual(
    meta.paramsOf('event', meta.eventInfo(9)).map((p) => p.label),
    ['Initial min', 'Initial max', 'Repeat min', 'Repeat max', 'Range min', 'Range max']
  )
  assert.equal(meta.sentence('event', 9, [0, 0, 1000, 1000, 5, 30], null), 'Target between 5 and 30 yards')
  assert.equal(meta.sentence('action', 232, [123400, 1, 0], null), 'Start waypoints 123400')
  assert.equal(meta.sentence('target', 203, [30, 2, 1], null), 'Healers')
  assert.match(model.toSql(script, [row(0, { event_type: 9, event_param6: 30 })]), /`event_param6`/)
  assert.deepEqual(issuesOf(script, [good(0)], { owner: smartOwner }), [])
  i = issuesOf(
    script,
    [good(0, { event_type: 9, event_param5: 30, event_param6: 5, event_param3: 1, event_param4: 1 })],
    {}
  )
  assert.ok(has(i, 'error', /Range max \(5\) is less than range min/))
  i = issuesOf(script, [good(0, { action_type: 53 })], {})
  assert.ok(has(i, 'error', /waypoint path must be set/))
  i = issuesOf(script, [good(0, { action_type: 232, action_param1: 9, action_param3: 1 })], { exists: () => false })
  assert.ok(!has(i, 'error', /doesn't exist/), 'a path of the waypoints table is not looked for in waypoint_data')
  i = issuesOf(script, [good(0, { action_type: 113, action_param1: 9, action_param2: 5 })], {})
  assert.ok(has(i, 'error', /not lower than the first/))
  meta.useServer('')
  assert.equal(model.columns().length, 30)

  console.log('PASS: Smart AI data, sentences, rows, SQL and checks')
})().catch((err) => {
  console.error(err)
  process.exit(1)
})
