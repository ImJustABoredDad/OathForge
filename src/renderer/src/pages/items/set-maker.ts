import { faLayerGroup, faPlus, faShieldHalved } from '@fortawesome/free-solid-svg-icons'
import { BONDING, CLASS_MASK, ITEM_SUBCLASS, QUALITY, SOCKET_COLOR, STAT_TYPE } from '@shared/item/enums'
import { itemListItem, itemTemplate } from '@shared/item/tables'
import { GEAR_SLOTS, SCHOOLS, gearRows, gearRow, validGearClasses, type GearSetDraft } from '@shared/item/set-maker'
import { fieldOf, type Option, type Value } from '@shared/schema'
import { createField } from '../../components/fields'
import { confirmModal, openModal } from '../../components/modal'
import { pageHeader } from '../../components/page-header'
import { indexOf } from '../../data/indexes'
import { errorMessage, h } from '../../lib/dom'
import { noteShown } from '../../lib/log'
import { fa } from '../../lib/icons'
import { invalidateLookups } from '../../lib/lookup-cache'
import type { PageInstance } from '../index'
import { DEFAULT_WEIGHTS, validWeight } from '@shared/item/gear-weights'
import { gearIcon, gearPreview } from './gear-preview'
import { editWeights } from './gear-weights'
import { pickAppearance } from './set-picker'

const field = (label: string, control: HTMLElement) =>
  h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control)
const numberInput = (label: string, value = 0, min = 0, max = 4294967295) =>
  h('input', {
    type: 'number',
    class: 'num',
    value: String(value),
    min: String(min),
    max: String(max),
    step: '1',
    'aria-label': label
  })
const select = (label: string, options: Option[], value = 0) =>
  h(
    'select',
    { 'aria-label': label },
    ...options.map((o) => h('option', { value: String(o.value), selected: o.value === value }, o.label))
  )
const section = (title: string, ...children: HTMLElement[]) =>
  h(
    'details',
    { class: 'panel gear-section', open: true },
    h('summary', {}, title),
    h('div', { class: 'gear-section-body' }, ...children)
  )
const schoolName = (id: string) => id[0]!.toUpperCase() + id.slice(1)
const value = (input: HTMLInputElement) =>
  input.validity.badInput ? NaN : input.value === '' ? 0 : input.valueAsNumber

export function renderSetMaker(root: HTMLElement, subheader: HTMLElement): PageInstance {
  let busy = false
  let dirty = false
  let disposed = false
  let completed = false
  const status = h('span', { class: 'inline-status', role: 'status' })
  const create = h('button', { class: 'btn primary' }, fa(faPlus), 'Create 8 items')
  const name = h('input', { type: 'text', maxlength: '255', placeholder: 'Set name', required: true })
  const first = numberInput('First entry', 1, 1, 4294967288)
  first.value = ''
  first.required = true
  first.placeholder = 'Loading...'
  const armorType = select(
    'Armor type',
    ITEM_SUBCLASS[4]!.filter((o) => [1, 2, 3, 4].includes(Number(o.value))),
    1
  )
  const quality = select('Quality', QUALITY, 4)
  const binding = select('Binding', BONDING)
  let allowableClass = -1
  const classes = h('button', { type: 'button', class: 'btn gear-classes', 'aria-haspopup': 'dialog' }, 'All classes')
  classes.onclick = () => {
    let selection: Value = allowableClass
    const control = createField(
      fieldOf(itemTemplate, 'AllowableClass'),
      {
        get: () => selection,
        set: (v) => {
          selection = v
        }
      },
      () => {}
    )
    control.refresh()
    openModal({
      title: 'Allowable classes',
      width: 550,
      body: control.el,
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => {} },
        {
          label: 'Apply',
          kind: 'primary',
          onClick: () => {
            if (typeof selection !== 'number' || !validGearClasses(selection))
              throw new Error('Choose at least one playable class or All classes.')
            if (selection === allowableClass) return
            allowableClass = selection
            const names = CLASS_MASK.filter((o) => (allowableClass & Number(o.value)) !== 0).map((o) => o.label)
            classes.title = classes.textContent = allowableClass === -1 ? 'All classes' : names.join(', ')
            changed()
          }
        }
      ]
    })
  }
  const level = numberInput('Item level', 1, 0, 65535)
  const required = numberInput('Required level', 0, 0, 255)
  const armor = numberInput('Armor', 0, 0, 65535)
  const chest = select(
    'Chest slot',
    [
      { value: 5, label: 'Chest' },
      { value: 20, label: 'Robe' }
    ],
    5
  )
  const resistances = SCHOOLS.map((s) => numberInput(schoolName(s) + ' resistance', 0, 0, 255))
  const sockets = Array.from({ length: 3 }, (_, i) => select('Socket ' + (i + 1), SOCKET_COLOR))
  const bonus = numberInput('Socket bonus enchantment ID', 0, 0, 2147483647)
  const stats = Array.from({ length: 10 }, (_, i) => ({
    type: select('Stat ' + (i + 1), [{ value: -1, label: 'Unused' }, ...STAT_TYPE], -1),
    amount: numberInput('Stat ' + (i + 1) + ' value', 0, -32768, 32767)
  }))
  const preview = gearPreview()
  let weights = { ...DEFAULT_WEIGHTS }
  const adjust = h('button', { class: 'btn small', type: 'button', disabled: true }, 'Edit weights')
  create.disabled = true
  adjust.onclick = () =>
    editWeights(weights, (next) => {
      weights = next
      refresh()
    })
  const parts = GEAR_SLOTS.map((def, i) => {
    const suffix = h('input', { type: 'text', 'aria-label': def.label + ' suffix', value: def.label, maxlength: '255' })
    const display = numberInput(def.label + ' display ID')
    display.value = ''
    display.placeholder = 'Manual ID'
    return {
      def,
      icon: gearIcon(def.label, () => gearRow(draft(true), i)),
      multiplier: h('td'),
      suffix,
      display,
      entry: h('span', { class: 'gear-entry' }),
      fullName: h('small', { class: 'muted' }),
      source: false
    }
  })
  const pick = h('button', { class: 'btn small', type: 'button' }, fa(faLayerGroup), 'Search Set Viewer')
  const appearance = h('span', { class: 'muted' }, 'Enter display IDs or choose a set.')
  const table = h(
    'table',
    { class: 'gear-table' },
    h(
      'thead',
      {},
      h('tr', {}, ...['Slot', 'Entry', 'Suffix / item name', 'Display ID', 'Weight'].map((text) => h('th', {}, text)))
    ),
    h(
      'tbody',
      {},
      ...parts.map(({ def, icon, multiplier, entry, suffix, display, fullName }) =>
        h(
          'tr',
          {},
          h('td', {}, h('span', { class: 'gear-slot' }, icon.el, def.label)),
          h('td', {}, entry),
          h('td', {}, suffix, fullName),
          h('td', {}, display),
          multiplier
        )
      )
    )
  )
  const form = h(
    'form',
    { class: 'gear-form' },
    section(
      'Set Maker',
      h(
        'div',
        { class: 'gear-basics' },
        field('Set name', name),
        field('First entry', first),
        field('Armor type', armorType),
        field('Chest slot', chest),
        field('Item level', level),
        field('Required level', required),
        field('Quality', quality),
        field('Armor', armor),
        field('Binding', binding),
        field('Allowable classes', classes)
      )
    ),
    h(
      'div',
      { class: 'gear-columns' },
      h(
        'div',
        { class: 'gear-stack' },
        section(
          'Shared stats',
          ...(itemTemplate.fields.some((f) => f.column === 'StatsCount')
            ? [h('div', { class: 'muted' }, 'StatsCount is always 10.')]
            : []),
          ...stats.map(({ type, amount }, i) =>
            h('div', { class: 'gear-stat' }, h('span', { class: 'muted' }, String(i + 1)), type, amount)
          )
        ),
        section(
          'Resistances',
          h('div', { class: 'gear-grid' }, ...SCHOOLS.map((s, i) => field(schoolName(s), resistances[i]!)))
        ),
        section(
          'Sockets',
          h('div', { class: 'gear-grid' }, ...sockets.map((control, i) => field('Socket ' + (i + 1), control))),
          field('Socket bonus (enchantment ID)', bonus)
        )
      ),
      h(
        'div',
        { class: 'gear-stack' },
        section(
          'Equipment',
          h('div', { class: 'gear-source' }, pick, adjust, appearance),
          h('div', { class: 'gear-scroll' }, table)
        )
      )
    )
  )
  const body = h('div', { class: 'page-body gear-maker' }, h('div', { class: 'gear-layout' }, form, preview.el))
  root.replaceChildren(
    pageHeader(faShieldHalved, 'Items', status, h('span', { class: 'spacer' }), create),
    subheader,
    body
  )

  function message(text: string, kind: 'ok' | 'error' | 'busy' = 'busy') {
    if (kind === 'error') noteShown(text)
    status.textContent = text
    status.title = text
    status.dataset.kind = kind
  }
  function refresh() {
    parts.forEach(({ entry, suffix, fullName }, i) => {
      entry.textContent = first.value && first.validity.valid ? String(first.valueAsNumber + i) : '-'
      fullName.textContent = [name.value.trim(), suffix.value.trim()].filter(Boolean).join(' ')
      fullName.title = fullName.textContent
    })
    preview.show(
      parts.map(({ def, icon, multiplier, display }) => {
        multiplier.textContent = String(weights[def.slot])
        const displayId = display.validity.valid ? value(display) : 0
        icon.update(displayId)
        return { displayId, inventoryType: def.slot === 'chest' ? Number(chest.value) : def.inventory }
      })
    )
  }
  function changed() {
    dirty = true
    message('Unsaved set')
    refresh()
  }
  form.addEventListener(
    'invalid',
    (event) => {
      const group = (event.target as HTMLElement).closest('details')
      if (group) group.open = true
    },
    true
  )
  form.oninput = changed
  form.onsubmit = (e) => {
    e.preventDefault()
    void save()
  }
  for (const part of parts)
    part.display.oninput = () => {
      part.source = false
      appearance.textContent = 'Custom displays'
    }
  pick.onclick = () =>
    pickAppearance((set) => {
      let count = 0
      for (const part of parts) {
        const piece = set.pieces.find((p) => p.slot === part.def.slot)
        if (piece?.displayId) {
          part.display.value = String(piece.displayId)
          if (piece.slot === 'chest') chest.value = String(piece.inventoryType)
          count++
        } else if (part.source) {
          part.display.value = ''
          if (part.def.slot === 'chest') chest.value = '5'
        }
        part.source = !!piece?.displayId
      }
      appearance.textContent = [set.name, set.variant, '#' + set.entry, count + '/8 matched']
        .filter(Boolean)
        .join(' / ')
      changed()
    })
  function draft(tooltip = false): GearSetDraft {
    return {
      weights,
      name: name.value,
      firstEntry: first.valueAsNumber,
      subclass: Number(armorType.value),
      quality: Number(quality.value),
      bonding: Number(binding.value),
      allowableClass,
      itemLevel: value(level),
      requiredLevel: value(required),
      robe: chest.value === '20',
      armor: value(armor),
      resistances: Object.fromEntries(
        SCHOOLS.map((s, i) => [s, value(resistances[i]!)])
      ) as GearSetDraft['resistances'],
      sockets: sockets.map((s) => Number(s.value)),
      socketBonus: value(bonus),
      stats: stats.map(({ type, amount }, i) => {
        if (!tooltip && type.value === '-1' && value(amount) !== 0)
          throw new Error('Choose a stat type for row ' + (i + 1) + '.')
        return { type: Math.max(0, Number(type.value)), value: type.value === '-1' ? 0 : value(amount) }
      }),
      pieces: Object.fromEntries(
        parts.map((p) => [p.def.slot, { suffix: p.suffix.value, displayId: value(p.display) }])
      ) as GearSetDraft['pieces']
    }
  }

  function setComplete(done: boolean) {
    completed = done
    for (const input of form.querySelectorAll('input')) input.readOnly = done
    for (const dropdown of form.querySelectorAll('select')) dropdown.disabled = done
    classes.disabled = done
    adjust.disabled = done
    pick.disabled = done
    create.replaceChildren(fa(faPlus), done ? 'Start another set' : 'Create 8 items')
    create.title = done ? 'Reuse these settings with a new name and first entry' : 'Create all eight pieces (Ctrl+S)'
  }

  async function save() {
    if (create.disabled || busy || completed || !form.reportValidity()) return
    busy = true
    create.disabled = true
    try {
      const input = draft()
      const rows = gearRows(input)
      const missing = rows.filter((r) => !r.displayid).map((r) => r.name)
      const confirmed = await confirmModal({
        title: 'Create eight items?',
        message: h(
          'div',
          { class: 'form-stack' },
          h(
            'p',
            {},
            'Create entries ' +
              input.firstEntry +
              ' through ' +
              (input.firstEntry + 7) +
              ' in item_template? Existing items will never be overwritten.'
          ),
          missing.length
            ? h(
                'p',
                { class: 'gear-warning' },
                'No display ID for ' + missing.join(', ') + '. These items will have no icon or model.'
              )
            : null
        ),
        confirmLabel: 'Create 8 items'
      })
      if (!confirmed || disposed) return
      form.inert = true
      message('Creating items...')
      const created = await window.api.items.createSet(input)
      dirty = false
      setComplete(true)
      message(
        'Created items ' + input.firstEntry + ' through ' + (input.firstEntry + 7) + '. Restart worldserver to apply.',
        'ok'
      )
      refresh()
      const index = indexOf('items')
      for (const item of created) index.upsert(itemListItem(item))
      invalidateLookups('item')
    } catch (err) {
      message((completed ? 'Items created. Could not update the list. ' : '') + errorMessage(err), 'error')
    } finally {
      form.inert = false
      busy = false
      create.disabled = false
    }
  }
  function onKey(e: KeyboardEvent) {
    if (!e.ctrlKey || e.key.toLowerCase() !== 's' || document.querySelector('.modal-overlay')) return
    e.preventDefault()
    void save()
  }
  window.addEventListener('keydown', onKey)
  create.onclick = () => {
    if (!completed) return void save()
    setComplete(false)
    first.value = String(first.valueAsNumber + 8)
    name.value = ''
    body.scrollTop = 0
    name.closest('details')!.open = true
    name.focus()
    message('Settings copied. Enter a new set name.')
    refresh()
  }
  void window.api.settings
    .get()
    .then((settings) => {
      if (disposed) return
      for (const { slot } of GEAR_SLOTS) {
        const saved = settings.setMakerWeights[slot]
        if (validWeight(saved)) weights[slot] = saved
      }
      refresh()
      create.disabled = adjust.disabled = false
    })
    .catch((err) => message(errorMessage(err), 'error'))
  void window.api.items
    .nextEntry()
    .then((id) => {
      if (!disposed && !first.value) {
        first.value = String(id)
        refresh()
      }
    })
    .catch((err) => {
      if (!disposed && !first.value) {
        first.placeholder = 'Enter ID'
        message(errorMessage(err), 'error')
      }
    })
  refresh()
  return {
    isDirty: () => dirty || busy,
    canLeave: async () =>
      !busy &&
      (!dirty ||
        (await confirmModal({
          title: 'Discard this set?',
          message: 'Leave without creating these items?',
          confirmLabel: 'Discard',
          danger: true
        }))),
    dispose() {
      disposed = true
      preview.dispose()
      for (const part of parts) part.icon.dispose()
      window.removeEventListener('keydown', onKey)
    }
  }
}
