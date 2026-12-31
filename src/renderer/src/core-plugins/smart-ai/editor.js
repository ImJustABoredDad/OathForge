import { createSelection } from '../../components/record/selection'
import { confirmModal } from '../../components/modal'
// Smart AI: edit the smart_scripts of creatures, game objects, area triggers and timed action lists.
//
// What an event, action or target takes, and which events a script type may use, is read from the server's
// source into smart-data.js (TrinityCore) and smart-data-ac.js (AzerothCore) (dev/generate.cjs), so the editor knows what the server knows. smart-model.js holds
// the checks (the server's own validation, run as you type); the SQL is in the core query catalog.
import {
  SMART,
  ALL_PHASES,
  EVENT_FLAGS,
  LOADED_SCRIPT_TYPES,
  PHASES,
  SCRIPT_TYPE_NAMES,
  actionInfo,
  eventInfo,
  eventsFor,
  label,
  paramsOf,
  sentence,
  setNpcFlagOptions,
  targetInfo,
  targetOptions,
  usable
} from './smart-meta.js'
import {
  autoComment,
  blankRow,
  checkScript,
  columns,
  duplicateRow,
  nextId,
  ordered,
  paramColumn,
  paramCount,
  paramValues,
  renumber,
  rowFrom,
  toSql,
  typeLabel,
  withoutRow
} from './smart-model.js'

export function createSmartAiEditor(core) {
  const h = core.ui.createElement
  const kids = (list) => list.filter((x) => x !== null && x !== undefined && x !== false)
  const queries = core.database.queries

  try {
    const flags = core.schema.enums.creature.NPC_FLAGS
    if (flags) setNpcFlagOptions(flags.map((o) => [o.value, o.label]))
  } catch {
    // the NPC flag actions then take a plain number
  }

  const EDITABLE_TYPES = LOADED_SCRIPT_TYPES
  const DBC_KINDS = new Set(['spell', 'emote', 'faction', 'map', 'area'])
  /** Actions that read the target's position (x, y, z, o). */
  const POSITION_ACTIONS = new Set([
    'SUMMON_CREATURE',
    'SUMMON_GO',
    'TELEPORT',
    'JUMP_TO_POS',
    'MOVE_TO_POS',
    'MOVE_OFFSET',
    'SET_ORIENTATION',
    'SUMMON_CREATURE_GROUP'
  ])

  // ── State ───────────────────────────────────────────────────────────────

  /** Lives as long as the plugin, so an unsaved script is still there when the page is opened again. */
  const state = {
    list: [],
    listError: '',
    text: '',
    type: 'all',
    sortBy: 'entry',
    descending: false,
    /** The open script: { type, entry, rows, saved, selected, owner, ownerName } */
    script: null,
    check: { issues: [], wanted: [] },
    loading: false
  }
  /** The page's elements while it is open. */
  let ui = null
  let saving = false

  const names = new Map()
  const textCache = new Map()
  const listCache = new Map()
  let dbcReady

  const dirty = () =>
    !!state.script && (state.script.saved === null || JSON.stringify(state.script.rows) !== state.script.saved)
  const scriptTypeName = (t) => SCRIPT_TYPE_NAMES[t] ?? 'Type ' + t
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

  // ── Names, in the background ────────────────────────────────────────────

  const nameOf = (kind, id) => names.get(kind + ':' + id)?.name || null
  /** true or false, or undefined until it has been read. Unknown (no client data) counts as true. */
  function exists(kind, id) {
    const e = names.get(kind + ':' + id)
    if (!e) return undefined
    return e.known ? e.name !== null : true
  }

  async function loadNames(pairs) {
    const todo = pairs.filter(([k, id]) => !names.has(k + ':' + id))
    if (!todo.length) return
    if (dbcReady === undefined && todo.some(([k]) => DBC_KINDS.has(k))) {
      try {
        // Map 1 (Kalimdor) is in every 3.3.5 Map.dbc; no name means the client data isn't there. (Id 0 is never looked up.)
        dbcReady = (await core.lookups.getName('map', 1)) != null
      } catch {
        dbcReady = false
      }
    }
    await Promise.all(
      todo.map(async ([kind, id]) => {
        const key = kind + ':' + id
        if (DBC_KINDS.has(kind) && !dbcReady) return void names.set(key, { name: null, known: false })
        try {
          names.set(key, { name: (await core.lookups.getName(kind, id)) ?? null, known: true })
        } catch {
          names.set(key, { name: null, known: false })
        }
      })
    )
  }

  /** The lookups the open script's rows hold, to be read. */
  function namePairs(rows) {
    const pairs = []
    for (const r of rows)
      for (const [which, item] of [
        ['event', eventInfo(r.event_type)],
        ['action', actionInfo(r.action_type)],
        ['target', targetInfo(r.target_type)]
      ])
        for (const p of paramsOf(which, item)) {
          const v = r[paramColumn(which, p.index)]
          if (p.kind && v) pairs.push([p.kind, v])
        }
    return pairs
  }

  // ── Reading and writing ─────────────────────────────────────────────────

  async function loadList() {
    state.loading = true
    state.listError = ''
    try {
      const rows = await queries.run('smart-ai.scripts.list')
      state.list = rows.map((r) => ({
        type: Number(r.source_type),
        entry: Number(r.entryorguid),
        events: Number(r.events),
        name: r.owner_name || '',
        ai: r.ai_name || ''
      }))
    } catch (err) {
      state.listError = err?.message ?? String(err)
      state.list = []
    }
    state.loading = false
    renderList()
  }

  async function loadOwner(script) {
    let owner
    if (script.type === 0 || script.type === 1) {
      const q =
        (script.type === 0 ? 'smart-ai.owner.creature' : 'smart-ai.owner.gameobject') +
        (script.entry < 0 ? '-spawn' : '')
      try {
        const rows = await queries.run(q, [Math.abs(script.entry)])
        owner = rows[0]
          ? {
              found: true,
              entry: Number(rows[0].entry),
              name: rows[0].name || '',
              aiName: rows[0].AIName || '',
              scriptName: rows[0].ScriptName || ''
            }
          : { found: false }
      } catch {
        owner = undefined
      }
    } else if (script.type === 9) {
      const name = await core.lookups.getName('creature', Math.floor(script.entry / 100)).catch(() => null)
      script.ownerName = name ? `${name} (list ${script.entry % 100})` : ''
    }
    if (state.script !== script) return
    script.owner = owner
    if (owner?.found) script.ownerName = owner.name
    renderAll()
    recheck()
  }

  async function openScript(type, entry, draftRows, createIfMissing = false) {
    if (state.script && dirty() && !(await leaveScript())) return
    let rows = draftRows
    if (!rows) {
      try {
        rows = (await queries.run('smart-ai.scripts.select', [type, entry])).map(rowFrom)
      } catch (err) {
        return core.ui.showToast('Could not read the script: ' + (err?.message ?? err), 'error')
      }
    }
    if (createIfMissing && rows.length === 0) {
      draftRows = rows = [blankRow({ type, entry }, 0)]
    }
    const script = {
      type,
      entry,
      rows,
      saved: draftRows ? null : JSON.stringify(rows),
      selected: rows[0]?.id ?? null,
      owner: undefined,
      ownerName: ''
    }
    const known = state.list.find((s) => s.type === type && s.entry === entry)
    if (known?.name) script.ownerName = known.name
    state.script = script
    state.check = { issues: [], wanted: [] }
    renderAll()
    void loadNames(namePairs(rows)).then(() => renderRows())
    void loadOwner(script)
    recheck()
  }

  async function leaveScript() {
    const choice = await core.ui.confirmUnsavedChanges(
      `${scriptTypeName(state.script.type)} script ${state.script.entry}`
    )
    if (choice === 'cancel') return false
    if (choice === 'save') return (await save()) && !dirty()
    return true
  }

  /** Writes the open script: its old rows are deleted and the draft's inserted, in one transaction. */
  async function save() {
    if (saving) return false
    saving = true
    try {
      return await saveScript()
    } finally {
      saving = false
    }
  }

  async function saveScript() {
    const s = state.script
    if (!s) return false
    const draft = JSON.stringify(s.rows)
    const rows = renumberIfDuplicate(s.rows).map((row) => ({ ...row }))
    const errors = state.check.issues.filter((i) => i.level === 'error')
    if (errors.length) {
      const ok = await core.ui.showConfirm(
        `The script has ${plural(errors.length, 'error')}: the server skips the events they belong to (or the whole script) when it loads them. Save anyway?`,
        { title: 'Save with errors', confirmLabel: 'Save anyway' }
      )
      if (!ok) return false
    }
    for (const r of rows) if (!r.comment.trim()) r.comment = autoComment(s.ownerName, r)
    const names = columns()
    const tokens = {
      columns: names.map((c) => '`' + c + '`').join(', '),
      placeholders: names.map(() => '?').join(', ')
    }
    try {
      await queries.transaction([
        ['smart-ai.scripts.delete', [s.type, s.entry]],
        ...[...rows].sort((a, b) => a.id - b.id).map((r) => ['smart-ai.scripts.insert', names.map((c) => r[c]), tokens])
      ])
    } catch (err) {
      core.ui.showToast('Could not save: ' + (err?.message ?? err), 'error')
      return false
    }
    // Keep any edits made while the database write was in flight.
    if (JSON.stringify(s.rows) === draft) s.rows = rows
    s.saved = JSON.stringify(rows)
    core.ui.showToast(
      `Saved ${plural(rows.length, 'event')}. Reload with .reload smart_scripts (creatures pick it up when they reset).`,
      'success'
    )
    renderAll()
    void loadList()
    return true
  }

  /** Event ids are the table's key with the script: two rows with one id would fail to insert. */
  const renumberIfDuplicate = (rows) => (new Set(rows.map((r) => r.id)).size === rows.length ? rows : renumber(rows))

  // ── Checks ──────────────────────────────────────────────────────────────

  let checkTimer = 0
  function recheck(now = false) {
    clearTimeout(checkTimer)
    checkTimer = setTimeout(runCheck, now ? 0 : 250)
  }

  async function runCheck() {
    const s = state.script
    if (!s) return
    const needText = new Map()
    const needLists = new Set()
    const ctx = {
      owner: s.owner,
      textEntry: s.owner?.entry,
      exists,
      hasText(entry, group) {
        const key = entry + ':' + group
        if (!textCache.has(key)) return void needText.set(key, [entry, group])
        return textCache.get(key)
      },
      scriptExists(type, id) {
        if (!listCache.has(id)) return void needLists.add(id)
        return listCache.get(id)
      }
    }
    state.check = checkScript({ type: s.type, entry: s.entry }, s.rows, ctx)
    renderIssues()
    renderRows()
    const more = state.check.wanted.length || needText.size || needLists.size
    if (!more) return
    await Promise.all([
      loadNames(state.check.wanted),
      ...[...needText].map(async ([key, [entry, group]]) => {
        try {
          const rows = await queries.run('smart-ai.text.exists', [entry, group])
          textCache.set(key, Number(rows[0]?.n ?? 0) > 0)
        } catch {
          textCache.set(key, true)
        }
      }),
      needLists.size
        ? (async () => {
            const ids = [...needLists].filter((n) => Number.isInteger(n) && n > 0)
            try {
              const rows = ids.length
                ? await queries.run('smart-ai.scripts.exist-in', [], { tokens: { ids: ids.join(',') } })
                : []
              const found = new Set(rows.map((r) => Number(r.entryorguid)))
              for (const id of needLists) listCache.set(id, found.has(id))
            } catch {
              for (const id of needLists) listCache.set(id, true)
            }
          })()
        : null
    ])
    if (state.script === s) runCheck()
  }

  // ── Editing ─────────────────────────────────────────────────────────────

  const selectedRow = () => state.script?.rows.find((r) => r.id === state.script.selected) ?? null

  /** After any change to a row. */
  function changed(structural = false) {
    renderRows()
    updateHead()
    if (structural) renderEditor()
    recheck()
  }

  function addRow(row) {
    const s = state.script
    s.rows.push(row)
    s.selected = row.id
    renderAll()
    recheck()
    void loadNames(namePairs([row])).then(() => renderRows())
  }

  function addEvent() {
    const s = state.script
    if (!s) return
    addRow(blankRow(s, nextId(s.rows)))
  }

  /** An event that fires after the selected one (and after the last one linked to it): event type Link, a link from it. */
  function addLinked() {
    const s = state.script
    const row = selectedRow()
    if (!s || !row) return
    let end = row
    const seen = new Set([end.id])
    while (end.link && !seen.has(end.link)) {
      const next = s.rows.find((r) => r.id === end.link)
      if (!next) break
      end = next
      seen.add(end.id)
    }
    const added = { ...blankRow(s, nextId(s.rows)), event_type: s.type === 9 ? 0 : 61, action_type: 1, target_type: 1 }
    end.link = added.id
    addRow(added)
  }

  function duplicateSelected() {
    const s = state.script
    const copy = s && duplicateRow(s.rows, s.selected)
    if (copy) addRow(copy)
  }

  function deleteSelected() {
    const s = state.script
    const row = selectedRow()
    if (!s || !row) return
    const index = ordered(s.rows).findIndex((o) => o.row.id === row.id)
    s.rows = withoutRow(s.rows, row.id)
    const after = ordered(s.rows)
    s.selected = after[Math.min(index, after.length - 1)]?.row.id ?? null
    renderAll()
    recheck()
  }

  function renumberRows() {
    const s = state.script
    if (!s) return
    const sorted = [...s.rows].sort((a, b) => a.id - b.id)
    const at = sorted.findIndex((r) => r.id === s.selected)
    s.rows = renumber(s.rows)
    s.selected = at >= 0 ? at : null
    renderAll()
    recheck()
  }

  async function newScript() {
    const type = h(
      'select',
      { name: 'type' },
      ...EDITABLE_TYPES.map((t) => h('option', { value: String(t) }, scriptTypeName(t)))
    )
    const entry = h('input', { name: 'entry', type: 'number', placeholder: 'Entry', style: 'width:140px' })
    const hint = h('p', { class: 'sai-note' })
    const refresh = () => {
      const t = Number(type.value)
      hint.textContent =
        t === 0
          ? 'The creature entry (creature_template). A negative number is the GUID of one spawn: that spawn only.'
          : t === 1
            ? 'The game object entry (gameobject_template). A negative number is the GUID of one spawn.'
            : t === 2
              ? 'The AreaTrigger.dbc id.'
              : 'The list id. By convention creature entry × 100 plus 0, 1, 2…; an action "Run timed action list" starts it.'
    }
    type.addEventListener('change', refresh)
    refresh()
    const pick = h(
      'button',
      {
        type: 'button',
        class: 'btn small',
        onclick: async () => {
          const t = Number(type.value)
          const kind = t === 0 || t === 9 ? 'creature' : t === 1 ? 'gameobject' : null
          if (!kind) return
          const found = await core.lookups.pick(kind)
          if (found) entry.value = String(t === 9 ? Number(found.id) * 100 : found.id)
        }
      },
      'Find…'
    )
    const result = await core.ui.showDialog({
      title: 'New script',
      body: h(
        'div',
        { style: 'display:grid;gap:10px' },
        h('label', {}, 'Script for a ', type),
        h('div', { style: 'display:flex;gap:6px' }, entry, pick),
        hint
      ),
      buttons: ['Cancel', 'Open'],
      validate: (r) =>
        Number.isInteger(Number(r.values.entry)) && Number(r.values.entry) !== 0 ? null : 'Enter an entry (not 0).'
    })
    if (result.button !== 'Open') return
    const t = Number(result.values.type)
    const e = Number(result.values.entry)
    if (state.list.some((s) => s.type === t && s.entry === e)) return openScript(t, e)
    const rows = [blankRow({ type: t, entry: e }, 0)]
    await openScript(t, e, rows)
  }

  async function copyScript() {
    const s = state.script
    if (!s) return
    if (dirty()) return core.ui.showToast('Save or revert your changes first.', 'error')
    const result = await core.ui.showDialog({
      title: 'Copy script to another entry',
      body: h(
        'div',
        { style: 'display:grid;gap:8px' },
        h(
          'p',
          { class: 'sai-note' },
          `Copies the ${plural(s.rows.length, 'event')} of ${scriptTypeName(s.type).toLowerCase()} ${s.entry} to another ${scriptTypeName(s.type).toLowerCase()} as an unsaved script, so you can look it over first. Text lines (creature_text) and spells aren't copied.`
        ),
        h('input', { name: 'entry', type: 'number', placeholder: 'New entry' })
      ),
      buttons: ['Cancel', 'Copy'],
      validate: (r) =>
        Number.isInteger(Number(r.values.entry)) && Number(r.values.entry) !== 0 && Number(r.values.entry) !== s.entry
          ? null
          : 'Enter a different entry.'
    })
    if (result.button !== 'Copy') return
    const entry = Number(result.values.entry)
    if (state.list.some((x) => x.type === s.type && x.entry === entry)) {
      const ok = await core.ui.showConfirm(
        `${scriptTypeName(s.type)} ${entry} already has a script. Saving the copy replaces it.`,
        { confirmLabel: 'Continue', danger: true }
      )
      if (!ok) return
    }
    const rows = s.rows.map((r) => ({ ...r, entryorguid: entry }))
    state.script = null
    await openScript(s.type, entry, rows)
  }

  const scriptKey = (s) => s.type + ':' + s.entry

  async function deleteScripts(rows) {
    if (!rows.length || saving) return
    const current = state.script
    const includesOpen = current && rows.some((row) => scriptKey(row) === scriptKey(current))
    if (includesOpen && dirty()) return core.ui.showToast('Save or revert the open script first.', 'error')
    const ok = await confirmModal({
      title: 'Delete ' + plural(rows.length, 'script') + '?',
      message: h(
        'div',
        { class: 'form-stack' },
        h('p', {}, 'All events in these scripts will be permanently deleted. Their owners will be kept.'),
        h(
          'div',
          { class: 'delete-review' },
          ...rows.map((s) =>
            h(
              'section',
              {},
              h('strong', {}, scriptTypeName(s.type) + ' ' + s.entry + '  ' + s.name),
              plural(s.events, 'event')
            )
          )
        )
      ),
      confirmLabel: 'Delete ' + rows.length,
      danger: true
    })
    if (!ok || saving || state.script !== current || (includesOpen && dirty())) return
    saving = true
    const page = ui
    page.root.inert = true
    try {
      await queries.transaction(rows.map((s) => ['smart-ai.scripts.delete', [s.type, s.entry]]))
      if (includesOpen) state.script = null
      page.selection.end()
      await loadList()
      renderAll()
      core.ui.showToast('Deleted ' + plural(rows.length, 'script') + '.', 'success')
    } catch (err) {
      core.ui.showToast('Could not delete: ' + (err?.message ?? err), 'error')
    } finally {
      page.root.inert = false
      saving = false
    }
  }

  async function deleteScript() {
    if (ui.selectedScripts) return deleteScripts(ui.selectedScripts)
    const s = state.script
    if (!s || saving) return
    if (s.saved === null) {
      const discard = await core.ui.showConfirm('Discard this unsaved draft?', { confirmLabel: 'Discard draft' })
      if (discard && state.script === s) {
        state.script = null
        renderAll()
      }
      return
    }
    const ok = await core.ui.showConfirm(
      `Delete all ${plural(s.rows.length, 'event')} of ${scriptTypeName(s.type).toLowerCase()} ${s.entry} from the database? This can't be undone.`,
      { confirmLabel: 'Delete script', danger: true }
    )
    if (!ok || state.script !== s || saving) return
    try {
      await queries.run('smart-ai.scripts.delete', [s.type, s.entry])
    } catch (err) {
      return core.ui.showToast('Could not delete: ' + (err?.message ?? err), 'error')
    }
    state.script = null
    core.ui.showToast('Script deleted.', 'success')
    renderAll()
    void loadList()
  }

  async function showSql() {
    const s = state.script
    if (!s) return
    const text = toSql(
      s,
      s.rows.map((r) => (r.comment.trim() ? r : { ...r, comment: autoComment(s.ownerName, r) }))
    )
    const area = h('textarea', { class: 'sai-sql', readonly: true })
    area.value = text
    const result = await core.ui.showDialog({
      title: `SQL of ${scriptTypeName(s.type).toLowerCase()} ${s.entry}`,
      body: area,
      buttons: ['Close', 'Copy'],
      width: 820
    })
    if (result.button === 'Copy') {
      try {
        await navigator.clipboard.writeText(text)
        core.ui.showToast('SQL copied.', 'success')
      } catch {
        core.ui.showToast('Could not copy: select the text and copy it.', 'error')
      }
    }
  }

  async function setAi() {
    const s = state.script
    const owner = s?.owner
    if (!owner?.found) return
    const gameObject = s.type === 1
    const ai = gameObject ? 'SmartGameObjectAI' : 'SmartAI'
    const ok = await core.ui.showConfirm(
      `Set the AIName of ${gameObject ? 'game object' : 'creature'} ${owner.entry} (${owner.name}) to ${ai}? This changes the ${gameObject ? 'gameobject_template' : 'creature_template'}, so every spawn of it uses SmartAI.`,
      { confirmLabel: 'Set AIName' }
    )
    if (!ok) return
    try {
      await queries.run(gameObject ? 'smart-ai.owner.set-gameobject-ai' : 'smart-ai.owner.set-creature-ai', [
        owner.entry
      ])
      core.lookups.invalidate(gameObject ? 'gameobject' : 'creature')
    } catch (err) {
      return core.ui.showToast('Could not set the AIName: ' + (err?.message ?? err), 'error')
    }
    owner.aiName = ai
    core.ui.showToast(`AIName set to ${ai}.`, 'success')
    renderAll()
    recheck(true)
    void loadList()
  }

  // ── Controls ────────────────────────────────────────────────────────────

  const icon = (name) => core.ui.icon(name)
  function button(text, onClick, options = {}) {
    const b = h(
      'button',
      {
        class: 'btn small' + (options.primary ? ' primary' : '') + (options.danger ? ' danger-text' : ''),
        type: 'button',
        title: options.title ?? '',
        onclick: onClick
      },
      options.icon ? icon(options.icon) : null,
      text
    )
    b.disabled = !!options.disabled
    return b
  }

  /** A dialog of checkboxes for a flag field: resolves the new value (bits not in the list are kept), or null. */
  async function flagsDialog(title, options, current) {
    const known = options.reduce((m, [bit]) => m | bit, 0)
    const body = h(
      'div',
      { class: 'sai-checks' },
      ...options.map(([bit, text]) => {
        const input = h('input', { type: 'checkbox', name: 'f' + bit })
        input.checked = (current & bit) !== 0
        return h('label', {}, input, `${text}`, h('span', { class: 'sai-note' }, '0x' + bit.toString(16)))
      })
    )
    const result = await core.ui.showDialog({ title, body, buttons: ['Cancel', 'OK'], width: 460 })
    if (result.button !== 'OK') return null
    let value = current & ~known
    for (const [bit] of options) if (result.values['f' + bit]) value |= bit
    return value >>> 0
  }

  const flagsText = (options, value, empty) => {
    const on = options.filter(([bit]) => (value & bit) !== 0).map(([, text]) => text)
    return on.length ? on.join(', ') : empty
  }

  function numberInput(value, onChange, options = {}) {
    const input = h('input', { type: 'number', value: String(value), step: options.step ?? '1', class: 'num' })
    if (options.min !== undefined) input.min = String(options.min)
    input.addEventListener('input', () => {
      const v = Number(input.value)
      if (input.value !== '' && Number.isFinite(v)) onChange(v)
    })
    return input
  }

  /** The control of one parameter: a select for a value list, a switch for yes/no, a name and Find… for ids. */
  function paramField(which, row, p) {
    const col = paramColumn(which, p.index)
    const wrap = h('div', { class: 'sai-param' }, h('label', { title: p.name }, p.label))
    const holder = h('div', { class: 'sai-value' })
    wrap.append(holder)
    const set = (v) => {
      row[col] = v
      changed()
    }
    if (p.list?.options) {
      const options = p.list.options
      if (p.list.flags) {
        const b = h(
          'button',
          { type: 'button', class: 'btn small sai-flags', title: flagsText(options, row[col], 'None') },
          flagsText(options, row[col], 'None')
        )
        b.addEventListener('click', async () => {
          const v = await flagsDialog(p.label, options, row[col])
          if (v === null) return
          set(v)
          b.textContent = b.title = flagsText(options, v, 'None')
        })
        holder.append(b)
      } else {
        const select = h(
          'select',
          {},
          ...options.map(([v, text]) => h('option', { value: String(v) }, `${v} · ${text}`))
        )
        if (!options.some(([v]) => v === row[col]))
          select.append(h('option', { value: String(row[col]) }, `${row[col]} · other`))
        select.value = String(row[col])
        select.addEventListener('change', () => set(Number(select.value)))
        holder.append(select)
      }
      return wrap
    }
    if (p.bool) {
      const box = h('input', { type: 'checkbox', class: 'switch' })
      box.checked = row[col] !== 0
      box.addEventListener('change', () => set(box.checked ? 1 : 0))
      holder.append(box)
      return wrap
    }
    holder.append(numberInput(row[col], set, { min: 0 }))
    if (p.kind) {
      const chip = h('div', { class: 'sai-name' })
      const show = () => {
        const v = row[col]
        const n = v ? nameOf(p.kind, v) : null
        const known = names.get(p.kind + ':' + v)
        chip.textContent = !v
          ? p.zeroOk
            ? 'none / any'
            : 'not set'
          : (n ?? (known?.known === false ? '' : known ? 'does not exist' : '…'))
        chip.classList.toggle('missing', !!v && known?.known === true && n === null)
      }
      const input = holder.firstChild
      input.addEventListener('input', () => {
        show()
        if (row[col]) void loadNames([[p.kind, row[col]]]).then(show)
      })
      holder.append(
        h(
          'button',
          {
            type: 'button',
            class: 'btn small',
            title: 'Find…',
            onclick: async () => {
              const found = await core.lookups.pick(p.kind)
              if (!found) return
              input.value = String(found.id)
              set(Number(found.id))
              void loadNames([[p.kind, Number(found.id)]]).then(show)
            }
          },
          icon('magnifying-glass')
        ),
        chip
      )
      show()
      // The script's names may still be loading when the event is opened: show this one when it arrives.
      if (row[col] && !names.has(p.kind + ':' + row[col])) void loadNames([[p.kind, row[col]]]).then(show)
    }
    return wrap
  }

  /** A select of types (event, action or target) with the card's description under it. */
  function typeSelect(which, row, options, onChange) {
    const column = which + '_type'
    const select = h(
      'select',
      {},
      ...options.map(([id, text]) => h('option', { value: String(id) }, `${id} · ${text}`))
    )
    if (!options.some(([id]) => id === row[column]))
      select.append(h('option', { value: String(row[column]) }, `${row[column]} · not usable`))
    select.value = String(row[column])
    select.addEventListener('change', () => onChange(Number(select.value)))
    return select
  }

  function card(which, row, script) {
    const timed = script.type === 9
    const item =
      which === 'event'
        ? eventInfo(row.event_type)
        : which === 'action'
          ? actionInfo(row.action_type)
          : targetInfo(row.target_type)
    const body = h(
      'div',
      { class: 'sai-card' },
      h('h3', {}, which === 'event' ? (timed ? 'Timer' : 'When') : which === 'action' ? 'Do' : 'To')
    )
    let options
    if (which === 'event') options = timed ? null : eventsFor(script.type).map((e) => [e.id, label(e.key)])
    else if (which === 'action') options = SMART.actions.filter(usable).map((a) => [a.id, label(a.key)])
    else options = targetOptions
    if (options)
      body.append(
        typeSelect(which, row, options, (id) => {
          row[which + '_type'] = id
          // The old parameters mean something else for another type: start from zero.
          for (let i = 1; i <= paramCount(which); i++) row[paramColumn(which, i)] = 0
          changed(true)
        })
      )
    else
      body.append(
        h(
          'p',
          { class: 'sai-note' },
          'A timed action list runs its rows on timers: the first time after the initial time, then again after the repeat time.'
        )
      )
    if (item?.comment) body.append(h('p', { class: 'sai-note' }, item.comment))
    if (item?.status)
      body.append(
        h(
          'p',
          { class: 'sai-note', style: 'color:var(--error)' },
          'The server source marks this unused or unavailable.'
        )
      )
    for (const p of paramsOf(which, item)) body.append(paramField(which, row, p))
    if (which === 'event' && !timed) {
      const phase = h(
        'button',
        { type: 'button', class: 'btn small sai-flags' },
        flagsText(PHASES, row.event_phase_mask, 'Every phase')
      )
      phase.addEventListener('click', async () => {
        const v = await flagsDialog('Event phases', PHASES, row.event_phase_mask)
        if (v === null) return
        row.event_phase_mask = v
        phase.textContent = flagsText(PHASES, v, 'Every phase')
        changed()
      })
      const flags = h(
        'button',
        { type: 'button', class: 'btn small sai-flags' },
        flagsText(EVENT_FLAGS, row.event_flags, 'None')
      )
      flags.addEventListener('click', async () => {
        const v = await flagsDialog('Event flags', EVENT_FLAGS, row.event_flags)
        if (v === null) return
        row.event_flags = v
        flags.textContent = flagsText(EVENT_FLAGS, v, 'None')
        changed()
      })
      body.append(
        h('div', { class: 'sai-param' }, h('label', {}, 'Phase'), h('div', {}, phase)),
        h(
          'div',
          { class: 'sai-param' },
          h('label', {}, 'Chance %'),
          h(
            'div',
            {},
            numberInput(
              row.event_chance,
              (v) => {
                row.event_chance = v
                changed()
              },
              { min: 0 }
            )
          )
        ),
        h('div', { class: 'sai-param' }, h('label', {}, 'Flags'), h('div', {}, flags))
      )
    }
    if (which === 'target') {
      const needs =
        row.target_type === 8 ||
        POSITION_ACTIONS.has(actionInfo(row.action_type)?.key ?? '') ||
        [row.target_x, row.target_y, row.target_z, row.target_o].some(Boolean)
      if (needs)
        body.append(
          h(
            'div',
            { class: 'sai-position' },
            ...[
              ['target_x', 'X'],
              ['target_y', 'Y'],
              ['target_z', 'Z'],
              ['target_o', 'O (rad)']
            ].map(([col, text]) =>
              h(
                'label',
                {},
                text,
                numberInput(
                  row[col],
                  (v) => {
                    row[col] = v
                    changed()
                  },
                  { step: 'any' }
                )
              )
            )
          )
        )
    }
    return body
  }

  // ── Drawing ─────────────────────────────────────────────────────────────

  function eventText(row, script) {
    const values = paramValues(row, 'event')
    if (script.type !== 9) return sentence('event', row.event_type, values, nameOf)
    const [min, max, rMin, rMax] = values
    const range = (a, b) => (a === b ? `${a}` : `${a}–${b}`)
    return `After ${range(min, max)} ms` + (rMin || rMax ? `, then every ${range(rMin, rMax)} ms` : '')
  }

  function targetText(row) {
    if (row.target_type === 8 || [row.target_x, row.target_y, row.target_z].some(Boolean)) {
      const at = `${row.target_x.toFixed(1)}, ${row.target_y.toFixed(1)}, ${row.target_z.toFixed(1)}`
      return row.target_type === 8
        ? `Position ${at}`
        : sentence('target', row.target_type, paramValues(row, 'target'), nameOf) + ` · ${at}`
    }
    return sentence('target', row.target_type, paramValues(row, 'target'), nameOf)
  }

  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
  /** The list's sort buttons, like every list in the app: click to sort, click again to reverse. */
  const SORTS = [
    ['entry', 'ID', 'arrow-down-1-9', 'arrow-down-9-1'],
    ['name', 'Name', 'arrow-down-a-z', 'arrow-down-z-a'],
    ['events', 'Events', 'arrow-down-short-wide', 'arrow-down-wide-short']
  ]

  function renderSortButtons() {
    for (const [key, label, up, down] of SORTS) {
      const btn = ui.sortButtons[key]
      const on = state.sortBy === key
      const reversed = on && state.descending
      btn.classList.toggle('active', on)
      btn.replaceChildren(icon(reversed ? down : up), label)
      btn.title = on
        ? `Sorted by ${label.toLowerCase()}, ${reversed ? 'descending' : 'ascending'}. Click to reverse.`
        : `Sort by ${label.toLowerCase()}`
    }
  }

  /** Height of a row (.list-row in list.css), and the extra ones drawn above and below, so fast scrolling doesn't flash. */
  const ROW_HEIGHT = 40
  const OVERSCAN = 8
  const resize = new ResizeObserver(() => renderListRows())
  /** The scripts that pass the filter, in the list's order. */
  let shown = []
  const shownName = (s) => s.name || (s.entry < 0 ? `Spawn ${-s.entry}` : `${scriptTypeName(s.type)} ${s.entry}`)

  function renderList() {
    if (!ui) return
    const text = state.text.trim().toLowerCase()
    const found = state.list.filter(
      (s) =>
        (state.type === 'all' || s.type === state.type) &&
        (!text || String(s.entry).includes(text) || s.name.toLowerCase().includes(text))
    )
    const compare = {
      entry: (a, b) => a.entry - b.entry || a.type - b.type,
      name: (a, b) => collator.compare(shownName(a), shownName(b)) || a.entry - b.entry,
      events: (a, b) => a.events - b.events || a.entry - b.entry
    }[state.sortBy]
    found.sort(state.descending ? (a, b) => compare(b, a) : compare)
    ui.selection.update(found)
    renderSortButtons()
    ui.count.textContent =
      text || state.type !== 'all'
        ? `${found.length.toLocaleString()} of ${state.list.length.toLocaleString()} scripts`
        : `${found.length.toLocaleString()} script${found.length === 1 ? '' : 's'}`
    ui.reload.classList.toggle('spinning', state.loading)
    shown = found
    const note = state.listError
      ? h('div', { class: 'sai-more', style: 'color:var(--error)' }, state.listError)
      : !found.length && !state.loading
        ? h('div', { class: 'sai-more' }, state.list.length ? 'No script matches.' : 'No scripts yet.')
        : null
    ui.spacer.style.height = `${found.length * ROW_HEIGHT}px`
    ui.note.replaceChildren(...kids([note]))
    renderListRows()
  }

  /** Draws only the rows in (or near) the visible part of the list: there are thousands of scripts. */
  function renderListRows() {
    if (!ui) return
    const open = state.script
    const first = Math.max(0, Math.floor(ui.list.scrollTop / ROW_HEIGHT) - OVERSCAN)
    const last = Math.ceil((ui.list.scrollTop + ui.list.clientHeight) / ROW_HEIGHT) + OVERSCAN
    ui.layer.style.transform = `translateY(${first * ROW_HEIGHT}px)`
    ui.layer.replaceChildren(
      ...shown.slice(first, last).map((s) => {
        const item = h(
          'button',
          {
            class: 'list-row' + (open && open.type === s.type && open.entry === s.entry ? ' active' : ''),
            type: 'button'
          },
          h('span', { class: 'list-entry' }, String(s.entry)),
          h(
            'span',
            { class: 'list-main' },
            h('span', { class: 'list-name' }, shownName(s)),
            h(
              'span',
              { class: 'list-sub' },
              `${scriptTypeName(s.type)}${(s.type === 0 && s.ai !== 'SmartAI') || (s.type === 1 && s.ai !== 'SmartGameObjectAI') ? ' · not using SmartAI' : ''}`
            )
          ),
          h('span', { class: 'list-meta' }, h('span', {}, plural(s.events, 'event')))
        )
        ui.selection.bind(item, s, () => openScript(s.type, s.entry))
        return item
      })
    )
  }

  function updateHead() {
    if (!ui?.save) return
    const isDirty = dirty()
    ui.save.disabled = !isDirty
    ui.revert.disabled = !isDirty || state.script?.saved === null
    ui.copy.disabled = !state.script
    ui.remove.disabled = ui.selectedScripts ? !ui.selectedScripts.length : !state.script
    ui.mark.hidden = !isDirty
    updateMainFoot()
  }

  function updateMainFoot() {
    if (!ui) return
    const rows = state.script?.rows.length ?? 0
    ui.mainCount.textContent = state.script ? plural(rows, 'event') : ''
  }

  function renderHead() {
    const s = state.script
    if (!s) {
      ui.head.replaceChildren()
      ui.head.hidden = true
      updateHead()
      return
    }
    ui.head.hidden = false
    const owner = s.owner
    const smart = s.type === 1 ? 'SmartGameObjectAI' : 'SmartAI'
    const more = [
      button('Add event', addEvent, { icon: 'plus' }),
      button('Renumber', renumberRows, { title: 'Ids 0, 1, 2… in order; links follow' }),
      button('SQL', showSql, { icon: 'code', title: 'The script as SQL' }),
      owner?.found && owner.aiName !== smart
        ? button(`Set AIName to ${smart}`, setAi, {
            title: 'The server only loads the script for creatures whose AIName is SmartAI'
          })
        : null
    ]
    ui.head.replaceChildren(
      h(
        'div',
        { class: 'sai-title' },
        h('h1', {}, s.ownerName || `${scriptTypeName(s.type)} ${s.entry}`),
        h('span', {}, `${scriptTypeName(s.type)} · ${s.entry < 0 ? 'spawn GUID ' + -s.entry : s.entry}`),
        owner?.found ? h('span', {}, `AIName: ${owner.aiName || '(none)'}`) : null
      ),
      h('div', { class: 'sai-actions' }, ...kids(more))
    )
    updateHead()
  }

  function renderIssues() {
    if (!ui) return
    const s = state.script
    if (!s) return void ui.issues.replaceChildren()
    const { issues } = state.check
    ui.issues.hidden = false
    if (!issues.length) {
      ui.issues.replaceChildren(h('div', { class: 'sai-issue ok' }, 'No problems found.'))
      return
    }
    ui.issues.replaceChildren(
      ...issues.map((i) => {
        const el = h(
          'button',
          { type: 'button', class: 'sai-issue ' + i.level, title: 'Show the event' },
          h('i'),
          i.id === null ? i.message : `Event ${i.id}: ${i.message}`
        )
        el.addEventListener('click', () => {
          if (i.id === null || !s.rows.some((r) => r.id === i.id)) return
          s.selected = i.id
          renderRows()
          renderEditor()
        })
        return el
      })
    )
  }

  function renderRows() {
    if (!ui) return
    const s = state.script
    updateMainFoot()
    if (!s) return void ui.rows.replaceChildren()
    const worst = new Map()
    for (const i of state.check.issues) {
      if (i.id === null || i.level === 'info') continue
      if (worst.get(i.id) !== 'error') worst.set(i.id, i.level)
    }
    const timed = s.type === 9
    const header = h(
      'div',
      { class: 'sai-row head' },
      h('span', {}, 'Id'),
      h('span', {}, timed ? 'Timer' : 'When'),
      h('span', {}, 'Do'),
      h('span', {}, 'To'),
      h('span', {}, '')
    )
    ui.rows.replaceChildren(
      ...kids([
        header,
        ...ordered(s.rows).map(({ row, depth }) => {
          const level = worst.get(row.id)
          const tags = [
            row.event_phase_mask ? h('em', { title: 'Phase mask' }, 'P' + row.event_phase_mask) : null,
            row.event_chance !== 100 ? h('em', { title: 'Chance' }, row.event_chance + '%') : null,
            row.event_flags & 1 ? h('em', { title: 'Not repeatable' }, 'once') : null
          ]
          const el = h(
            'div',
            { class: 'sai-row' + (row.id === s.selected ? ' active' : ''), title: row.comment },
            h('span', { class: 'sai-id' }, level ? h('i', { class: 'sai-dot ' + level }) : null, String(row.id)),
            h('span', { style: `padding-left:${depth * 14}px` }, (depth ? '↳ ' : '') + eventText(row, s)),
            h('span', {}, sentence('action', row.action_type, paramValues(row, 'action'), nameOf)),
            h('span', {}, targetText(row)),
            h('span', { class: 'sai-tags' }, ...tags)
          )
          el.addEventListener('click', () => {
            s.selected = row.id
            renderRows()
            renderEditor()
          })
          return el
        }),
        !s.rows.length ? h('div', { class: 'sai-more' }, 'No events yet: press Add event.') : null
      ])
    )
  }

  function renderEditor() {
    if (!ui) return
    const s = state.script
    const row = selectedRow()
    if (!s || !row) return void ui.edit.replaceChildren()
    const commentInput = h('input', {
      type: 'text',
      value: row.comment,
      placeholder: 'Comment (filled in on save when empty)'
    })
    commentInput.addEventListener('input', () => {
      row.comment = commentInput.value
      updateHead()
    })
    const linkInput = numberInput(
      row.link,
      (v) => {
        row.link = v
        changed()
      },
      { min: 0 }
    )
    const idInput = numberInput(
      row.id,
      (v) => {
        const old = row.id
        if (s.rows.some((r) => r !== row && r.id === v)) return core.ui.showToast(`Event id ${v} is taken.`, 'error')
        for (const r of s.rows) if (r.link === old) r.link = v
        row.id = v
        s.selected = v
        changed()
      },
      { min: 0 }
    )
    ui.edit.replaceChildren(
      h(
        'div',
        { class: 'sai-edit-head' },
        h('h2', {}, `Event ${row.id}`),
        button('Add linked event', addLinked, { icon: 'plus', title: 'A Link event that runs after this one' }),
        button('Duplicate', duplicateSelected, { icon: 'copy' }),
        button('Delete', deleteSelected, { icon: 'trash', danger: true })
      ),
      h('div', { class: 'sai-cards' }, card('event', row, s), card('action', row, s), card('target', row, s)),
      h(
        'div',
        { class: 'sai-bottom' },
        h('label', {}, 'Id', idInput),
        h(
          'label',
          { title: 'The event that runs after this one (0 for none). That event should use the Link event type.' },
          'Link to',
          linkInput
        ),
        h('label', {}, 'Comment', commentInput),
        button('Auto comment', () => {
          row.comment = autoComment(s.ownerName, row)
          commentInput.value = row.comment
          updateHead()
        })
      )
    )
  }

  function renderAll() {
    if (!ui) return
    renderList()
    renderHead()
    renderIssues()
    renderRows()
    renderEditor()
    ui.empty.hidden = !!state.script
    ui.scroll.hidden = !state.script
    ui.mainFoot.hidden = !state.script
    updateHead()
  }

  function draw(root) {
    const search = h('input', {
      type: 'search',
      placeholder: 'Find by name or entry',
      spellcheck: 'false',
      value: state.text
    })
    search.addEventListener('input', () => {
      state.text = search.value
      ui.list.scrollTop = 0
      renderList()
    })
    // The script kinds, as the other lists' type drop-down.
    const typeSelect = h(
      'select',
      { title: 'Filter by script type' },
      ...[
        ['all', 'Any type'],
        [0, 'Creatures'],
        [1, 'Game objects'],
        [2, 'Area triggers'],
        [9, 'Timed action lists']
      ].map(([value, text]) => h('option', { value: String(value) }, text))
    )
    typeSelect.value = String(state.type)
    typeSelect.addEventListener('change', () => {
      state.type = typeSelect.value === 'all' ? 'all' : Number(typeSelect.value)
      ui.list.scrollTop = 0
      renderList()
    })
    const sortButtons = {}
    for (const [key] of SORTS) {
      const btn = h('button', { class: 'sort-btn', type: 'button' })
      btn.addEventListener('click', () => {
        state.descending = state.sortBy === key ? !state.descending : false
        state.sortBy = key
        renderList()
      })
      sortButtons[key] = btn
    }
    const reload = h(
      'button',
      {
        class: 'icon-btn small',
        type: 'button',
        title: 'Reload the list from the database',
        onclick: () => loadList()
      },
      icon('rotate')
    )
    const note = h('div', {})
    const spacer = h('div', { class: 'list-spacer' })
    const layer = h('div', { class: 'list-layer' })
    ui = {
      root,
      list: h('div', { class: 'list-rows' }, note, spacer, layer),
      note,
      spacer,
      layer,
      count: h('span', {}),
      foot: null,
      sortButtons,
      reload,
      copy: button('Copy to…', copyScript, { icon: 'copy', title: 'Copy the script to another entry' }),
      remove: button('Delete', deleteScript, { icon: 'trash', danger: true, title: 'Delete this script' }),
      head: h('div', { class: 'sai-head' }),
      issues: h('div', { class: 'sai-issues' }),
      rows: h('div', { class: 'sai-rows' }),
      edit: h('div', { class: 'sai-edit' }),
      empty: h(
        'div',
        { class: 'sai-empty' },
        h('h2', {}, 'Smart AI'),
        h(
          'p',
          {},
          'Pick a script on the left, or start one with + New. A script is a list of events: when something happens (an event), do something (an action) to someone (a target).'
        ),
        h(
          'p',
          {},
          'The editor knows what the server accepts: it reads the events, actions and targets from the TrinityCore source, and checks a script the way the server does when it loads it. Saving writes the whole script in one transaction; apply it with .reload smart_scripts.'
        )
      ),
      newBtn: button('New', newScript, {
        icon: 'plus',
        title: 'Start a script for a creature, object, trigger or list'
      }),
      save: button('Save', () => save(), {
        primary: true,
        icon: 'check',
        title: 'Write the script to the database (Ctrl+S)'
      }),
      revert: button(
        'Revert',
        async () => {
          const s = state.script
          if (!s) return
          if (!(await core.ui.showConfirm('Drop your changes and read the script again?', { confirmLabel: 'Revert' })))
            return
          state.script = null
          await openScript(s.type, s.entry)
        },
        { icon: 'rotate', title: 'Drop the changes and read the script again' }
      ),
      mark: h('span', { class: 'dirty-note' }, 'Unsaved changes'),
      mainCount: h('span', {})
    }
    for (const b of [ui.newBtn, ui.copy, ui.remove, ui.save, ui.revert]) b.classList.remove('small')
    ui.remove.classList.add('ghost', 'danger-text')
    ui.foot = h('div', { class: 'list-footer muted' }, ui.count)
    ui.body = h('div', { class: 'sai-body' }, ui.rows, ui.edit)
    ui.scroll = h('div', { class: 'sai-scroll' }, ui.body)
    ui.mainFoot = h('div', { class: 'list-footer muted' }, ui.mainCount)
    core.ui.addScrollTop?.(ui.list, ui.foot)
    ui.list.addEventListener('scroll', renderListRows, { passive: true })
    resize.disconnect()
    resize.observe(ui.list)
    core.ui.addScrollTop?.(ui.scroll, ui.mainFoot)

    ui.selection = createSelection(
      scriptKey,
      () => (state.script ? scriptKey(state.script) : null),
      renderList,
      (rows) => {
        ui.selectedScripts = rows
        ui.remove.replaceChildren(icon('trash'), rows ? 'Delete selected (' + rows.length + ')' : 'Delete')
        ui.remove.title = rows ? 'Review selected scripts' : 'Delete this script'
        ui.remove.classList.toggle('danger', !!rows?.length)
        ui.remove.classList.toggle('ghost', !rows?.length)
        ui.remove.classList.toggle('danger-text', !rows?.length)
        updateHead()
      }
    )
    const side = h(
      'aside',
      { class: 'list panel' },
      h('div', { class: 'list-search' }, icon('magnifying-glass'), search, ui.selection.toggle),
      h('div', { class: 'list-sort' }, h('div', { class: 'sort-group' }, ...Object.values(sortButtons)), reload),
      h('div', { class: 'list-facets' }, typeSelect),
      ui.selection.bar,
      ui.list,
      ui.foot
    )
    const main = h('div', { class: 'sai-main panel' }, ui.head, ui.issues, ui.empty, ui.scroll, ui.mainFoot)
    root.replaceChildren(
      core.ui.pageHeader('Smart AI', {
        icon: 'bolt',
        actions: [ui.newBtn, ui.copy, ui.remove, h('span', { class: 'spacer' }), ui.mark, ui.revert, ui.save]
      }),
      h('div', { class: 'page-body split sai' }, side, main)
    )
    ui.issues.hidden = true
    renderAll()
    if (!state.list.length) void loadList()
  }

  // ── Registration ────────────────────────────────────────────────────────

  return function render(root, args) {
    draw(root)
    if (args && typeof args.entry === 'number') {
      void openScript(
        typeof args.type === 'number' ? args.type : 0,
        args.entry,
        undefined,
        args.createIfMissing === true
      )
    }
    const onKey = (event) => {
      if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's' && dirty()) {
        event.preventDefault()
        void save()
      }
    }
    document.addEventListener('keydown', onKey)
    return {
      isDirty: dirty,
      async canLeave() {
        if (saving) return false
        if (!dirty()) return true
        if (!(await leaveScript())) return false
        if (dirty()) state.script = null
        return true
      },
      dispose() {
        document.removeEventListener('keydown', onKey)
        clearTimeout(checkTimer)
        resize.disconnect()
        ui = null
      }
    }
  }
}
