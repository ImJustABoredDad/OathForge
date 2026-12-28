import {
  faMagnifyingGlass,
  faMagnifyingGlassMinus,
  faPlus,
  faTriangleExclamation,
  faXmark
} from '@fortawesome/free-solid-svg-icons'
import { isSearchable, LOOKUP_TITLES, SIGNED_KINDS, type LookupKind } from '@shared/lookups'
import type { FieldDef, Option, Row, Value } from '@shared/schema'
import { debounce, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { resolveLookup } from '../lib/lookup-cache'
import { openMultiPicker, openPicker } from './picker'

/** Where a field reads and writes its value. */
export interface Binding {
  get(): Value
  set(value: Value): void
  /** The whole row, for controls that depend on another column. */
  row?(): Row
}

export interface FieldView {
  el: HTMLElement
  field: FieldDef
  /** Re-reads the value from the binding (after revert, load…). */
  refresh(): void
  setError(message: string | null): void
  setChanged(changed: boolean): void
  focus(): void
}

export interface FieldOptions {
  /** For grid cells: no label (the column header is the label), errors as a tooltip, small flag toggles. */
  compact?: boolean
}

/** Builds the editor for one column, picking the control from the field definition. */
export function createField(
  field: FieldDef,
  binding: Binding,
  onChange: () => void,
  options: FieldOptions = {}
): FieldView {
  const compact = options.compact ?? false
  const control = field.control ?? { kind: field.type === 'text' ? 'text' : 'number' }
  const set = (value: Value): void => {
    binding.set(value)
    onChange()
  }

  let body: Control
  switch (control.kind) {
    case 'select': {
      const options = control.options
      body = selectControl(field, () => options, binding, set)
      break
    }
    case 'dependentSelect': {
      const { dependsOn, optionsBy } = control
      const none: Option[] = []
      body = selectControl(field, () => optionsBy[Number(binding.row?.()[dependsOn])] ?? none, binding, set)
      break
    }
    case 'flags':
      body = compact
        ? flagToggles(control.options, binding, set)
        : flagsControl(field, control.options, control.all, binding, set)
      break
    case 'bool':
      body = boolControl(field, binding, set, compact)
      break
    case 'money':
      body = moneyControl(field, binding, set)
      break
    case 'ref':
      body = refControl(field, control.lookup, binding, set, control.negative)
      break
    case 'idList':
      body = idListControl(field, control.lookup, binding, set)
      break
    case 'text':
      body =
        'suggest' in control || 'multiline' in control
          ? textControl(field, binding, set, control.suggest, control.multiline)
          : textControl(field, binding, set)
      break
    default:
      body = numberControl(field, binding, set)
  }

  const error = h('div', { class: 'field-error' })
  const label =
    control.kind === 'bool' || compact
      ? null
      : h(
          'div',
          { class: 'field-label', title: field.hint },
          field.label,
          field.hint ? h('span', { class: 'field-info' }, 'ⓘ') : null,
          h('span', { class: 'field-column' }, field.column)
        )
  const el = h(
    'div',
    { class: `field field-${control.kind}${compact ? ' compact' : ''}`, 'data-column': field.column },
    label,
    body.el,
    compact ? null : error
  )
  if (field.readonly) el.classList.add('readonly')

  return {
    el,
    field,
    refresh: body.refresh,
    focus: body.focus,
    setError(message) {
      el.classList.toggle('invalid', !!message)
      error.textContent = message ?? ''
      if (compact) el.title = message ?? ''
    },
    setChanged(changed) {
      el.classList.toggle('changed', changed)
    }
  }
}

interface Control {
  el: HTMLElement
  refresh(): void
  focus(): void
}

// ── Number and text ───────────────────────────────────────────────

/** Parses typed text. Text that isn't a valid number is kept as is, so validation can flag it. */
function parseNumber(field: FieldDef, raw: string): Value {
  const text = raw.trim()
  if (text === '') return field.nullable ? null : raw
  if (field.type === 'float') return /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text) ? Number(text) : raw
  return /^-?\d+$/.test(text) ? Number(text) : raw
}

function numberInput(
  field: FieldDef,
  binding: Binding,
  set: (v: Value) => void
): Control & { input: HTMLInputElement } {
  const input = h('input', { type: 'text', class: 'num', spellcheck: 'false', inputmode: 'decimal' })
  input.readOnly = !!field.readonly
  input.addEventListener('input', () => set(parseNumber(field, input.value)))
  input.addEventListener('blur', refresh)
  function refresh(): void {
    const value = binding.get()
    // Don't rewrite what the user is typing ("1." is still 1).
    if (document.activeElement === input && parseNumber(field, input.value) === value) return
    input.value = value === null ? '' : String(value)
  }
  return { el: input, input, refresh, focus: () => input.focus() }
}

function numberControl(field: FieldDef, binding: Binding, set: (v: Value) => void): Control {
  return numberInput(field, binding, set)
}

function textControl(
  field: FieldDef,
  binding: Binding,
  set: (v: Value) => void,
  suggest?: LookupKind,
  multiline = false
): Control {
  const input = multiline
    ? h('textarea', { rows: '2', spellcheck: 'false' })
    : h('input', { type: 'text', spellcheck: 'false' })
  if (field.maxLength && field.maxLength < 1000) input.maxLength = field.maxLength
  input.readOnly = !!field.readonly
  input.placeholder = field.nullable ? 'NULL' : ''
  /** A text box grows with its text, so long gossip texts can be read whole. */
  const fit = (): void => {
    if (!multiline) return
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight + 2}px`
  }
  input.addEventListener('input', () => {
    set(input.value === '' && field.nullable ? null : input.value)
    fit()
  })
  const refresh = (): void => {
    const value = binding.get()
    const text = value === null ? '' : String(value)
    if (input.value !== text) {
      input.value = text
      // Not in the page yet on the first refresh; measure once it is.
      requestAnimationFrame(fit)
    }
  }
  let el: HTMLElement = input
  if (suggest) {
    const btn = iconButton(faMagnifyingGlass, 'Pick from values already in use', async () => {
      const result = await openPicker(suggest)
      if (result) {
        set(String(result.id))
        refresh()
      }
    })
    el = h('div', { class: 'input-row' }, input, btn)
  }
  return { el, refresh, focus: () => input.focus() }
}

// ── Choices ───────────────────────────────────────────────────────

/** A dropdown. `options` is read on every refresh, so dependent choices (item subclass) stay current. */
function selectControl(field: FieldDef, options: () => Option[], binding: Binding, set: (v: Value) => void): Control {
  const select = h('select')
  const numeric = field.type !== 'text'
  let shown: Option[] = []

  select.addEventListener('change', () => {
    const opt = shown[Number(select.value)]
    if (!opt) return
    set(opt.value === '' && field.nullable ? null : opt.value)
    refresh()
  })

  function refresh(): void {
    const current = options()
    if (current !== shown) {
      shown = current
      select.replaceChildren(
        ...shown.map((opt, i) =>
          h(
            'option',
            { value: String(i), title: opt.hint },
            numeric && opt.value !== '' ? `${opt.label} (${opt.value})` : opt.label
          )
        )
      )
    }
    const value = binding.get()
    const index = shown.findIndex((o) => o.value === value || (value === null && o.value === ''))
    select.querySelector('option[value=unknown]')?.remove()
    if (index >= 0) select.value = String(index)
    else {
      const text = shown.length ? `Unknown value: ${value}` : `${value} (no list for this class)`
      select.append(h('option', { value: 'unknown' }, text))
      select.value = 'unknown'
    }
    select.title = shown[index]?.hint ?? ''
  }
  return { el: select, refresh, focus: () => select.focus() }
}

function boolControl(field: FieldDef, binding: Binding, set: (v: Value) => void, compact = false): Control {
  const box = h('input', { type: 'checkbox' })
  box.addEventListener('change', () => set(box.checked ? 1 : 0))
  const el = compact
    ? h('label', { class: 'check' }, box)
    : h(
        'label',
        { class: 'check', title: field.hint },
        box,
        h('span', {}, field.label),
        field.hint ? h('span', { class: 'field-info' }, 'ⓘ') : null,
        h('span', { class: 'field-column' }, field.column)
      )
  return {
    el,
    refresh: () => {
      const value = binding.get()
      box.checked = typeof value === 'number' && value !== 0
      box.indeterminate = typeof value === 'number' && value !== 0 && value !== 1
    },
    focus: () => box.focus()
  }
}

function flagsControl(
  field: FieldDef,
  options: Option[],
  all: { value: number; label: string } | undefined,
  binding: Binding,
  set: (v: Value) => void
): Control {
  const number = numberInput(field, binding, set)
  const hex = h('span', { class: 'flags-hex' })
  const other = h('span', { class: 'flags-other' })
  const knownMask = options.reduce((mask, o) => (mask | Number(o.value)) >>> 0, 0)
  const signed = field.type === 'i8' || field.type === 'i16' || field.type === 'i32'
  const isAll = (): boolean => all !== undefined && binding.get() === all.value
  /** The bits currently set; the "all" value counts as every listed bit. */
  const bits = (): number => (isAll() ? knownMask : toUint(binding.get()))
  /** Signed columns store the same bits as a signed number. */
  const store = (mask: number): number => (signed ? mask | 0 : mask >>> 0)

  const allBox = h('input', { type: 'checkbox' })
  allBox.addEventListener('change', () => {
    set(allBox.checked ? all!.value : 0)
    refresh()
  })

  const boxes = options.map((opt) => {
    const bit = Number(opt.value)
    const box = h('input', { type: 'checkbox' })
    box.addEventListener('change', () => {
      const current = bits()
      set(store(box.checked ? current | bit : current & ~bit))
      refresh()
    })
    const el = h(
      'label',
      { class: 'flag', title: opt.hint ?? '' },
      box,
      h('span', {}, opt.label),
      h('span', { class: 'flag-bit' }, `0x${bit.toString(16).toUpperCase()}`)
    )
    return { bit, box, el }
  })

  function refresh(): void {
    number.refresh()
    const value = bits()
    const everything = isAll()
    hex.textContent = everything ? all!.label : `0x${value.toString(16).toUpperCase()}`
    allBox.checked = everything
    allLabel?.classList.toggle('on', everything)
    for (const { bit, box, el } of boxes) {
      box.checked = (value & bit) !== 0
      el.classList.toggle('on', box.checked)
    }
    const unknownBits = everything ? 0 : (value & ~knownMask) >>> 0
    other.textContent = unknownBits ? `+ unlisted bits 0x${unknownBits.toString(16).toUpperCase()}` : ''
  }

  const allLabel = all
    ? h(
        'label',
        { class: 'flag flag-all' },
        allBox,
        h('span', {}, all.label),
        h('span', { class: 'flag-bit' }, String(all.value))
      )
    : null
  const el = h(
    'div',
    { class: 'flags' },
    h('div', { class: 'flags-value' }, number.input, hex, other),
    h('div', { class: 'flags-grid' }, allLabel, ...boxes.map((b) => b.el))
  )
  number.input.addEventListener('input', refresh)
  return { el, refresh, focus: number.focus }
}

/** Compact bitmask for grid cells: one small toggle per flag, labelled with its short name. */
function flagToggles(options: Option[], binding: Binding, set: (v: Value) => void): Control {
  const buttons = options.map((opt) => {
    const bit = Number(opt.value)
    const btn = h(
      'button',
      { class: 'flag-toggle', type: 'button', title: `${opt.label}${opt.hint ? ` — ${opt.hint}` : ''}` },
      opt.short ?? opt.label
    )
    btn.addEventListener('click', () => {
      const current = toUint(binding.get())
      set((current & bit ? current & ~bit : current | bit) >>> 0)
      refresh()
    })
    return { bit, btn }
  })
  const other = h('span', { class: 'flags-other' })
  const knownMask = options.reduce((mask, o) => (mask | Number(o.value)) >>> 0, 0)
  function refresh(): void {
    const value = toUint(binding.get())
    for (const { bit, btn } of buttons) btn.classList.toggle('on', (value & bit) !== 0)
    const unknownBits = (value & ~knownMask) >>> 0
    other.textContent = unknownBits ? `+0x${unknownBits.toString(16).toUpperCase()}` : ''
  }
  return {
    el: h('div', { class: 'flag-toggles' }, ...buttons.map((b) => b.btn), other),
    refresh,
    focus: () => buttons[0]?.btn.focus()
  }
}

function toUint(value: Value): number {
  return typeof value === 'number' && Number.isFinite(value) ? value >>> 0 : 0
}

function moneyControl(field: FieldDef, binding: Binding, set: (v: Value) => void): Control {
  const number = numberInput(field, binding, set)
  const pretty = h('span', { class: 'ref-name muted' })
  const refresh = (): void => {
    number.refresh()
    const value = binding.get()
    pretty.textContent = typeof value === 'number' ? formatMoney(value) : ''
  }
  number.input.addEventListener('input', refresh)
  return { el: h('div', { class: 'input-row' }, number.input, pretty), refresh, focus: number.focus }
}

export function formatMoney(copper: number): string {
  if (copper < 0) return `−${formatMoney(-copper)}`
  const g = Math.floor(copper / 10000)
  const s = Math.floor((copper % 10000) / 100)
  const c = copper % 100
  return [g && `${g}g`, s && `${s}s`, (c || (!g && !s)) && `${c}c`].filter(Boolean).join(' ')
}

// ── References to other tables / DBC files ────────────────────────

function refControl(
  field: FieldDef,
  kind: LookupKind,
  binding: Binding,
  set: (v: Value) => void,
  negative?: LookupKind
): Control {
  const number = numberInput(field, binding, set)
  const name = h('span', { class: 'ref-name' })
  const parts: HTMLElement[] = [number.input]
  // With a negative kind each search button says what it finds; that kind is stored as -id.
  for (const [searched, sign] of [[kind, 1], ...(negative ? [[negative, -1]] : [])] as [LookupKind, number][]) {
    if (!isSearchable(searched) || field.readonly) continue
    const title = negative ? `Search ${LOOKUP_TITLES[searched].toLowerCase()}s` : 'Search'
    parts.push(
      // The search for the negative kind shows a minus: what it picks is stored as -id.
      iconButton(sign < 0 ? faMagnifyingGlassMinus : faMagnifyingGlass, title, async () => {
        const result = await openPicker(searched)
        if (result) {
          set(sign * Number(result.id))
          refresh()
        }
      })
    )
  }
  parts.push(name)

  const signed = SIGNED_KINDS.has(kind)
  let shown: Value | undefined
  let request = 0
  const lookup = debounce(() => void showName(), 150)

  async function showName(): Promise<void> {
    const value = binding.get()
    const mine = ++request
    if (typeof value !== 'number' || value === 0 || (value < 0 && !negative && !signed)) {
      setName('none', typeof value === 'number' ? 'None' : '')
      return
    }
    const searched = value < 0 && negative ? negative : kind
    const state = await resolveLookup(searched, negative ? Math.abs(value) : value)
    if (mine !== request) return
    if (state.error) setName('missing', state.error)
    else if (state.label)
      setName(
        state.warning ? 'warn' : 'found',
        negative && negative !== kind ? `${LOOKUP_TITLES[searched]}: ${state.label}` : state.label,
        state.warning
      )
    else if (state.unavailable) setName('none', `#${value}`, state.unavailable)
    else setName('missing', 'Not found')
  }

  function setName(kindClass: string, text: string, title?: string): void {
    name.className = `ref-name ${kindClass}`
    name.replaceChildren(kindClass === 'warn' ? fa(faTriangleExclamation) : '', text)
    name.title = title ?? text
  }

  function refresh(): void {
    number.refresh()
    const value = binding.get()
    if (value !== shown) {
      shown = value
      lookup()
    }
  }
  number.input.addEventListener('input', refresh)
  return { el: h('div', { class: 'input-row' }, ...parts), refresh, focus: number.focus }
}

function idListControl(field: FieldDef, kind: LookupKind, binding: Binding, set: (v: Value) => void): Control {
  const input = h('input', { type: 'text', spellcheck: 'false', placeholder: 'Spell ids separated by spaces' })
  const chips = h('div', { class: 'chips' })
  const ids = (): number[] =>
    String(binding.get() ?? '')
      .split(/\s+/)
      .filter((s) => /^\d+$/.test(s))
      .map(Number)
  const write = (list: number[]): void => set(list.length ? list.join(' ') : field.nullable ? null : '')

  input.addEventListener('input', () => {
    set(input.value.trim() === '' && field.nullable ? null : input.value)
    renderChips()
  })
  const addBtn = iconButton(faPlus, 'Add spells', async () => {
    const have = new Set(ids())
    const result = await openMultiPicker(kind, { have: (id) => have.has(Number(id)), noun: 'spells' })
    if (result?.length) {
      write([...ids(), ...result.map((r) => Number(r.id))])
      refresh()
    }
  })

  function renderChips(): void {
    chips.replaceChildren(
      ...ids().map((id, index) => {
        const label = h('span', {}, '…')
        void resolveLookup(kind, id).then((state) => {
          label.textContent = state.label ?? (state.unavailable ? '' : 'not found')
          label.title = state.unavailable ?? ''
          chip.classList.toggle('missing', !state.label && !state.unavailable)
        })
        const remove = h('button', { class: 'chip-remove', title: 'Remove' }, fa(faXmark))
        remove.addEventListener('click', () => {
          const list = ids()
          list.splice(index, 1)
          write(list)
          refresh()
        })
        const chip = h('span', { class: 'chip' }, h('b', {}, String(id)), label, remove)
        return chip
      })
    )
  }

  function refresh(): void {
    const value = binding.get()
    const text = value === null ? '' : String(value)
    if (document.activeElement !== input && input.value !== text) input.value = text
    renderChips()
  }
  return {
    el: h('div', { class: 'id-list' }, h('div', { class: 'input-row' }, input, addBtn), chips),
    refresh,
    focus: () => input.focus()
  }
}

function iconButton(
  icon: Parameters<typeof fa>[0],
  title: string,
  onClick: () => void | Promise<void>
): HTMLButtonElement {
  const btn = h('button', { class: 'icon-btn', title, type: 'button' }, fa(icon))
  btn.addEventListener('click', () => void onClick())
  return btn
}
