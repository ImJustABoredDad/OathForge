import { faCoins, faPlus, faStore, faTrash, faUpRightFromSquare } from '@fortawesome/free-solid-svg-icons'
import type { ItemCard } from '@shared/lookups'
import {
  costItems,
  costSlots,
  describeExtendedCost,
  extendedCost,
  extendedCostErrors,
  type CostVendorUse,
  type ExtendedCostListItem,
  type ExtendedCostRecord
} from '@shared/extended-cost/tables'
import { asNumber, validateRow, type Row } from '@shared/schema'
import { plural } from '@shared/text'
import { dbcExport } from '../../components/dbc-export'
import { itemCards, itemIcon } from '../../components/item-card'
import { openPicker } from '../../components/picker'
import { iconCanvas } from '../../components/preview/item-tooltip'
import type { RecordPreview } from '../../components/preview/preview-panel'
import type { EditorContext, EditorIssue } from '../../components/record/record-editor'
import { createRecordIndex } from '../../components/record/record-index'
import { entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { debounce, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { navigate } from '../../lib/navigation'
import type { PageInstance } from '../index'
import type { NoteworthyTabContext } from './index'

/** The currency icons the client's vendor window shows. */
const HONOR_ICON = 'Interface\\PVPFrame\\PVP-Currency-Alliance.blp'
const ARENA_ICON = 'Interface\\PVPFrame\\PVP-ArenaPoints-Icon.blp'

const BRACKETS: Record<number, string> = { 0: 'any bracket', 1: '3v3 or 5v5', 2: '5v5' }

/** Vendor listings per cost, read once per opened record (the header chip and the Sold By panel share it). */
let vendorUses: { id: number; uses: Promise<CostVendorUse[]> } | null = null
function vendorsOf(id: number): Promise<CostVendorUse[]> {
  if (vendorUses?.id !== id) vendorUses = { id, uses: window.api.extendedCosts.vendors(id).catch(() => []) }
  return vendorUses.uses
}

// ── Cost tab ───────────────────────────────────────────────────────

function itemsPanel(ctx: EditorContext<ExtendedCostRecord>): HTMLElement {
  const row = (): Row => ctx.draft().template
  const used = costSlots.filter(
    (slot) => asNumber(row()['req_item_' + slot]) || asNumber(row()['req_item_cost_' + slot])
  )

  const add = h('button', { class: 'btn small' }, fa(faPlus), 'Add Item')
  add.disabled = used.length >= costSlots.length
  add.title = add.disabled
    ? 'A cost can ask for at most 5 different items.'
    : 'Pick an item the vendor takes as payment'
  add.addEventListener('click', async () => {
    const free = costSlots.find(
      (slot) => !asNumber(row()['req_item_' + slot]) && !asNumber(row()['req_item_cost_' + slot])
    )
    if (!free) return
    const picked = await openPicker('item')
    if (!picked) return
    row()['req_item_' + free] = Number(picked.id)
    row()['req_item_cost_' + free] = 1
    ctx.rebuild()
  })

  const lines = used.map((slot) => {
    const itemColumn = 'req_item_' + slot
    const icon = h('span', { class: 'cost-item-icon' }, itemIcon(undefined))
    let shown = -1
    const update = debounce(async () => {
      const id = asNumber(row()[itemColumn])
      if (id === shown) return
      shown = id
      const card = (await itemCards([id])).get(id)
      if (shown === id) icon.replaceChildren(itemIcon(card))
    }, 200)
    ctx.onUpdate(update)
    update()
    const del = h('button', { class: 'icon-btn small', title: 'Remove this item from the price' }, fa(faTrash))
    del.addEventListener('click', () => {
      row()[itemColumn] = 0
      row()['req_item_cost_' + slot] = 0
      ctx.rebuild()
    })
    return h(
      'div',
      { class: 'cost-item' },
      icon,
      ctx.field(extendedCost, 't', itemColumn, row, { compact: true }).el,
      h('span', { class: 'cost-times muted' }, '×'),
      ctx.field(extendedCost, 't', 'req_item_cost_' + slot, row, { compact: true }).el,
      del
    )
  })

  return h(
    'section',
    { class: 'panel' },
    h(
      'header',
      { class: 'panel-header' },
      h('h2', {}, 'Required Items'),
      h('span', { class: 'muted' }, `${used.length} of ${costSlots.length}`),
      h('span', { class: 'spacer' }),
      add
    ),
    h(
      'div',
      { class: 'cost-item-list' },
      ...(lines.length
        ? lines
        : [h('p', { class: 'muted iset-empty' }, 'No items. Add tokens or other items the vendor takes as payment.')])
    )
  )
}

/** The vendor listings that sell something for this cost, each opening the vendor. */
function soldByPanel(ctx: EditorContext<ExtendedCostRecord>): HTMLElement {
  const count = h('span', { class: 'muted' }, '…')
  const body = h('div', { class: 'cost-vendor-list' }, h('p', { class: 'muted iset-empty' }, 'Reading npc_vendor…'))
  void vendorsOf(ctx.entry()).then((uses) => {
    // One line per vendor, with the items it sells for this cost.
    const vendors = new Map<number, CostVendorUse[]>()
    for (const use of uses) vendors.set(use.vendor, [...(vendors.get(use.vendor) ?? []), use])
    count.textContent = `${plural(vendors.size, 'vendor')} · ${plural(uses.length, 'item')}`
    if (!uses.length) {
      body.replaceChildren(
        h(
          'p',
          { class: 'muted iset-empty' },
          'No vendor sells anything for this cost yet. Set it in Noteworthy → Vendors.'
        )
      )
      return
    }
    body.replaceChildren(
      ...[...vendors.values()].map((items) => {
        const { vendor, vendorName } = items[0]!
        const open = h(
          'button',
          { class: 'btn small ghost', title: 'Open this vendor' },
          fa(faUpRightFromSquare),
          'Open'
        )
        open.addEventListener('click', () => navigate('other', { tab: 'npc-vendor', entry: vendor }))
        const names = items.map((use) => use.itemName ?? `item ${use.item}`)
        return h(
          'div',
          { class: 'cost-vendor' },
          h(
            'span',
            { class: 'cost-vendor-name' },
            vendorName ?? `Creature ${vendor}`,
            h('span', { class: 'muted' }, ` #${vendor}`)
          ),
          h(
            'span',
            { class: 'cost-vendor-items muted', title: names.join('\n') },
            `${plural(items.length, 'item')}: ${names.join(', ')}`
          ),
          open
        )
      })
    )
  })
  return h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-header' }, fa(faStore), h('h2', {}, 'Sold With This Cost'), count),
    body
  )
}

function costTab(ctx: EditorContext<ExtendedCostRecord>): Node[] {
  const row = (): Row => ctx.draft().template
  return [
    ctx.section({ title: 'Currency', columns: ['honor_points', 'arena_points'] }, extendedCost, 't', row),
    itemsPanel(ctx),
    ctx.section(
      { title: 'Arena Requirement', columns: ['req_arena_rating', 'req_arena_slot'] },
      extendedCost,
      't',
      row
    ),
    ctx.section({ title: 'Client Data', columns: ['purchase_group'] }, extendedCost, 't', row),
    soldByPanel(ctx)
  ]
}

// ── In-game preview ────────────────────────────────────────────────

/** The price as the vendor window shows it: an amount and an icon per currency and item. */
function pricePreview(): RecordPreview<ExtendedCostRecord> {
  const price = h('div', { class: 'cost-price' })
  const notes = h('div', { class: 'cost-price-notes' })
  const el = h(
    'aside',
    { class: 'preview-pane' },
    h(
      'div',
      { class: 'preview-tooltip' },
      h('div', { class: 'preview-caption muted' }, 'As the vendor window shows the price'),
      h('div', { class: 'game-tooltip' }, price, notes)
    )
  )
  let version = 0
  const draw = debounce(async (record: ExtendedCostRecord | null) => {
    const mine = ++version
    if (!record) {
      price.replaceChildren()
      notes.replaceChildren()
      return
    }
    const t = record.template
    const items = costItems(t)
    const cards = await itemCards(items.map((cost) => cost.item))
    const parts: [number, string | null, string][] = []
    if (asNumber(t.honor_points)) parts.push([asNumber(t.honor_points), HONOR_ICON, 'Honor points'])
    if (asNumber(t.arena_points)) parts.push([asNumber(t.arena_points), ARENA_ICON, 'Arena points'])
    for (const { item, count } of items) {
      const card: ItemCard | undefined = cards.get(item)
      parts.push([count, card?.icon ?? null, card?.name ?? `Item ${item}`])
    }
    const pieces = await Promise.all(
      parts.map(async ([amount, icon, title]) =>
        h('span', { class: 'cost-price-part', title }, String(amount), await iconCanvas(icon, 16))
      )
    )
    if (mine !== version) return
    price.replaceChildren(
      ...(pieces.length ? pieces : [h('span', { class: 'tt-grey' }, 'Gold only (the item’s price)')])
    )
    const rating = asNumber(t.req_arena_rating)
    notes.replaceChildren(
      ...items.map(({ item, count }) =>
        h(
          'div',
          { class: `tt-line quality-${cards.get(item)?.quality ?? 1}` },
          `${count} × ${cards.get(item)?.name ?? `item ${item} (not in item_template)`}`
        )
      ),
      ...(rating
        ? [
            h(
              'div',
              { class: 'tt-line tt-red' },
              `Requires a personal arena rating of ${rating} (${BRACKETS[asNumber(t.req_arena_slot)] ?? 'any bracket'})`
            )
          ]
        : [])
    )
  }, 150)
  return { el, show: (record) => void draw(record), dispose: () => version++ }
}

// ── Page ───────────────────────────────────────────────────────────

export function renderExtendedCosts(root: HTMLElement, tab: NoteworthyTabContext, openEntry?: number): PageInstance {
  const api = window.api.extendedCosts
  const exporter = dbcExport({
    tables: ['itemextendedcost'],
    files: ['ItemExtendedCost.dbc'],
    noun: 'extended cost',
    isDirty: () => page.isDirty?.() ?? false
  })
  const page = renderRecordPage<ExtendedCostRecord, ExtendedCostListItem>(root, {
    title: tab.title,
    icon: tab.icon,
    subheader: tab.subheader,
    noun: 'extended cost',
    lookupKind: 'extendedCost',
    openEntry,
    hasName: false,
    entryHint: 'The ID vendors use in npc_vendor.ExtendedCost. 0 means gold only, so it can’t be a cost.',
    headerActions: exporter.actions,
    savedMessage:
      'Saved. Export ItemExtendedCost.dbc to the client (in a patch) and the server’s dbc folder, then restart the worldserver.',
    list: {
      index: createRecordIndex(() => api.listCosts()),
      settingsKey: 'extendedCostList',
      plural: 'extended costs',
      placeholder: 'Filter by price, item name or ID…',
      sorts: [entrySort('ID'), nameSort('Price')],
      matches: (row, query) => (row.name + ' ' + row.detail).toLowerCase().includes(query),
      row: (row) => ({ name: row.name, sub: row.detail || null, meta: [] })
    },
    editor: {
      table: extendedCost,
      chips: () => [],
      main: (record) => record.template,
      title: (record) => 'Extended Cost ' + record.template.id,
      tabs: [{ id: 'cost', label: 'Price', icon: faCoins, render: costTab, isDirty: costChanged }],
      issues: ({ template }) => {
        const errors = [...Object.entries(validateRow(extendedCost, template)), ...extendedCostErrors(template)]
        return errors.map(([column, message]): EditorIssue => ({
          level: 'error',
          tab: 'cost',
          key: 't:' + column,
          message
        }))
      }
    },
    preview: pricePreview,
    api,
    toListItem: (record) => describeExtendedCost(record.template),
    duplicateNote: () => 'Copies the currencies, items and arena requirement to a new cost ID.',
    loadChips: async (id) => {
      vendorUses = null
      const uses = await vendorsOf(id)
      return [uses.length ? `Sold by ${plural(new Set(uses.map((u) => u.vendor)).size, 'vendor')}` : 'Not sold yet']
    },
    prepareDelete: async (id) => {
      const uses = await api.vendors(id)
      if (uses.length)
        throw new Error(`Remove this cost from its ${plural(uses.length, 'vendor listing')} before deleting it.`)
      return {
        details: [h('p', {}, 'Export ItemExtendedCost.dbc again after deleting the cost.')],
        run: async () => {
          await api.delete(id)
          return 'Extended cost deleted. Export ItemExtendedCost.dbc to apply.'
        }
      }
    }
  })
  return {
    ...page,
    dispose: () => {
      page.dispose?.()
      exporter.dispose()
    }
  }
}

const costChanged = (draft: ExtendedCostRecord, original: ExtendedCostRecord): boolean =>
  extendedCost.fields.some(
    (field) => asNumber(draft.template[field.column]) !== asNumber(original.template[field.column])
  )
