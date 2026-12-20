import { faCoins, faDragon, faLink, faPenToSquare, faPlus, faStore, faUser } from '@fortawesome/free-solid-svg-icons'
import {
  MAX_VENDOR_ITEMS,
  NPC_FLAG_VENDOR,
  npcVendor,
  vendorCreature,
  type VendorListItem,
  type VendorRecord
} from '@shared/npc-vendor/tables'
import { asNumber, asText, defaultRow, type Row, type Value } from '@shared/schema'
import { plural } from '@shared/text'
import { openMultiPicker, openPicker } from '../../components/picker'
import { dataGrid } from '../../components/record/data-grid'
import type { EditorContext, EditorIssue } from '../../components/record/record-editor'
import { amountSort, entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { indexOf } from '../../data/indexes'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { navigate, type PageArgs } from '../../lib/navigation'
import type { PageInstance } from '../index'
import type { OtherTabContext } from './index'

const isVendor = (creature: Row): boolean => (asNumber(creature.npcflag) & NPC_FLAG_VENDOR) !== 0

// ── Checks ───────────────────────────────────────────────────────

/** Errors block saving. The rest follows ObjectMgr::LoadVendors and IsVendorItemValid. */
function findIssues(record: VendorRecord): EditorIssue[] {
  const issues: EditorIssue[] = []
  const entry = asNumber(record.creature.entry)
  const add = (level: EditorIssue['level'], message: string, tab = 'items', key?: string): void => {
    issues.push({ level, message, tab, key })
  }
  const onlyReference = record.includedBy.length > 0

  if (!record.isCreature) {
    if (onlyReference)
      add(
        'warning',
        `Entry ${entry} isn't a creature: the list only works included by other vendors (the server logs an error for it).`
      )
    else add('error', `Entry ${entry} isn't a creature and no vendor includes it: the server ignores it.`)
  } else if (!isVendor(record.creature) && !onlyReference)
    add(
      'warning',
      'The creature lacks the Vendor NPC flag, so the server ignores this list. Give it the flag on the Vendor tab.',
      'vendor'
    )

  const seen = new Map<string, number>()
  let count = 0
  record.items.forEach((row, i) => {
    const n = i + 1
    const item = asNumber(row.item)
    const max = asNumber(row.maxcount)
    const time = asNumber(row.incrtime)
    const at = (level: EditorIssue['level'], message: string): void => add(level, message, 'items', `items.${i}:item`)
    if (item === 0) at('error', `Row ${n}: pick an item.`)
    else if (item === -entry) at('error', `Row ${n} includes this vendor's own list: the server would loop forever.`)
    else if (item < 0) {
      if (max || time || asNumber(row.ExtendedCost))
        at(
          'warning',
          `Row ${n} includes vendor ${-item}: its stock, restock and cost are ignored (that list's own are used).`
        )
    } else {
      count++
      if (max > 0 && time === 0)
        at('error', `Row ${n}: limited stock (${max}) needs a restock time, or the server skips the item.`)
      if (max === 0 && time > 0)
        at('error', `Row ${n}: a restock time needs a limited stock (Stock above 0), or the server skips the item.`)
    }
    const same = `${item}:${asNumber(row.ExtendedCost)}`
    if (item !== 0 && seen.has(same))
      at(
        'error',
        `Rows ${seen.get(same)} and ${n} sell the same item for the same extended cost (only one row is allowed).`
      )
    else seen.set(same, n)
  })
  if (count > MAX_VENDOR_ITEMS)
    add('warning', `${count} items: the vendor window shows only the first ${MAX_VENDOR_ITEMS}.`)
  return issues
}

// ── Tabs ─────────────────────────────────────────────────────────

function itemsTab(ctx: EditorContext<VendorRecord>): Node[] {
  const entry = ctx.entry()
  const addList = h(
    'button',
    { class: 'btn ghost', title: "Include another vendor's whole list (a negative item: -its entry)" },
    fa(faLink),
    "Include a vendor's list"
  )
  addList.addEventListener('click', async () => {
    const vendor = await openPicker('creature')
    if (!vendor) return
    ctx.draft().items.push({ ...defaultRow(npcVendor), entry, item: -Number(vendor.id) })
    ctx.rebuild()
  })
  const manageCosts = h(
    'button',
    { class: 'btn ghost', title: 'Edit the prices in honor, arena points and items (Client → Noteworthy)' },
    fa(faCoins),
    'Extended Costs'
  )
  manageCosts.addEventListener('click', () => navigate('client-noteworthy', { tab: 'extended-costs' }))
  return [
    dataGrid(ctx, {
      title: 'Items for Sale',
      table: npcVendor,
      rows: (r) => r.items,
      columns: ['item', 'maxcount', 'incrtime', 'ExtendedCost'],
      widths: { maxcount: 80, incrtime: 100, ExtendedCost: 280 },
      reorder: true,
      addLabel: 'Add Item',
      newRows: async () => {
        const have = new Set(ctx.draft().items.map((r) => Number(r.item)))
        const items = await openMultiPicker('item', { have: (id) => have.has(Number(id)), noun: 'items' })
        return items?.map((item) => ({ entry, item: Number(item.id) })) ?? null
      },
      actions: [addList, manageCosts],
      empty: 'Sells nothing yet. Add items, then Save.',
      field: (index, column, row) => {
        const cell = ctx.field(npcVendor, 'items.' + index, column, () => row(ctx.draft()) ?? {}, { compact: true }).el
        if (column !== 'ExtendedCost') return cell
        // Next to the search button: open the cost this row uses (only when it uses one).
        const cost = (): number => asNumber(row(ctx.draft())?.ExtendedCost)
        const open = h('button', { class: 'icon-btn', type: 'button', title: 'Edit this cost' }, fa(faPenToSquare))
        open.addEventListener('click', () => navigate('client-noteworthy', { tab: 'extended-costs', entry: cost() }))
        const showOpen = (): void => {
          open.hidden = cost() <= 0
        }
        showOpen()
        ctx.onUpdate(showOpen)
        const inputRow = cell.querySelector('.input-row')
        inputRow?.insertBefore(open, inputRow.querySelector('.ref-name'))
        return cell
      }
    }),
    h(
      'p',
      { class: 'muted' },
      'Rows are sold in this order (the slot column). Limited stock: set both Stock and Restock. A negative item includes another vendor’s whole list.'
    )
  ]
}

function vendorTab(ctx: EditorContext<VendorRecord>): Node[] {
  const record = ctx.draft()
  const creature = (): Row => ctx.draft().creature
  const flag = isVendor(record.creature)
  const status = h(
    'p',
    {},
    record.isCreature
      ? flag
        ? '✔ The creature has the Vendor NPC flag.'
        : '✘ The creature lacks the Vendor NPC flag: the server ignores its list.'
      : `Entry ${asNumber(record.creature.entry)} has no creature_template row.`
  )
  const actions: HTMLElement[] = []
  if (record.isCreature && !flag) {
    const give = h('button', { class: 'btn primary' }, fa(faPlus), 'Give It the Vendor Flag')
    give.addEventListener('click', () => {
      creature().npcflag = asNumber(creature().npcflag) | NPC_FLAG_VENDOR
      ctx.rebuild()
    })
    actions.push(give)
  }
  if (record.isCreature) {
    const open = h('button', { class: 'btn' }, fa(faDragon), 'Open in Creatures')
    open.addEventListener('click', () => navigate('creatures', { entry: asNumber(creature().entry) }))
    actions.push(open)
  }
  const nodes: Node[] = [
    ctx.section({ title: 'Creature', columns: ['entry', 'name', 'subname'] }, vendorCreature, 't', creature),
    ctx.section({ title: 'NPC Flags', columns: ['npcflag'] }, vendorCreature, 't', creature, actions),
    status
  ]
  if (record.includedBy.length)
    nodes.push(
      h(
        'p',
        { class: 'muted' },
        `Included in the lists of ${plural(record.includedBy.length, 'vendor')}: ${record.includedBy.join(', ')}.`
      )
    )
  return nodes
}

// ── Page ─────────────────────────────────────────────────────────

const listMeta = (items: number, flagged: boolean, missing: boolean): { text: string; className?: string }[] => [
  { text: plural(items, 'item') },
  ...(flagged || missing ? [] : [{ text: 'no flag', className: 'list-rank' }])
]

/** The Vendors tab of the Noteworthy page. */
export function renderNpcVendor(root: HTMLElement, tab: OtherTabContext, args?: PageArgs): PageInstance {
  const api = window.api.npcVendor
  return renderRecordPage<VendorRecord, VendorListItem>(root, {
    title: tab.title,
    icon: tab.icon,
    noun: 'vendor',
    hasName: false,
    subheader: tab.subheader,
    openEntry: args?.entry,
    entryHint: 'The creature that sells: an existing creature_template entry with no items yet.',
    savedMessage: 'Saved. Restart worldserver (or .reload npc_vendor) to apply.',

    list: {
      index: indexOf('vendors'),
      settingsKey: 'vendorList',
      plural: 'vendors',
      placeholder: 'Filter by name, subname or entry…',
      sorts: [entrySort(), nameSort(), amountSort('items', 'Items', (v) => v.items)],
      matches: (v, q) => v.name.toLowerCase().includes(q) || (v.sub?.toLowerCase().includes(q) ?? false),
      row: (v) => ({ name: v.name, sub: v.sub, meta: listMeta(v.items, v.flagged, v.missing) })
    },

    editor: {
      table: vendorCreature,
      main: (r) => r.creature,
      title: (r) => asText(r.creature.name) || `Vendor ${asNumber(r.creature.entry)}`,
      subtitle: (r) => (r.creature.subname ? `<${r.creature.subname}>` : null),
      tabs: [
        {
          id: 'items',
          label: 'Items',
          icon: faStore,
          render: itemsTab,
          isDirty: (draft, original) => JSON.stringify(draft.items) !== JSON.stringify(original.items)
        },
        {
          id: 'vendor',
          label: 'Vendor',
          icon: faUser,
          render: vendorTab,
          isDirty: (draft, original) => draft.creature.npcflag !== original.creature.npcflag
        }
      ],
      issues: findIssues,
      // "changed" markers on the grid's cells: keys are items.<row>:<column>.
      keyValue: (record, key): Value | undefined => {
        const match = /^items\.(\d+):(.+)$/.exec(key)
        return match ? record.items[Number(match[1])]?.[match[2]!] : undefined
      },
      chips: (r) => [plural(r.items.length, 'row')]
    },

    api: {
      load: (entry) => api.load(entry),
      save: (record) => api.save(record),
      create: (entry, name, copyFrom) => api.create(entry, name, copyFrom)
    },
    toListItem: (r) => ({
      entry: asNumber(r.creature.entry),
      name: asText(r.creature.name) || '(not a creature)',
      sub: asText(r.creature.subname) || null,
      items: r.items.length,
      flagged: isVendor(r.creature),
      missing: !r.isCreature
    }),
    duplicateNote: (r) =>
      `Copies the ${plural(r.items.length, 'item')} of vendor ${asNumber(r.creature.entry)} to another creature.`,
    prepareDelete: async (entry, name) => {
      const { includedBy } = await api.usage(entry)
      return {
        details: [
          h(
            'p',
            {},
            `Remove every item vendor ${entry}${name ? ` "${name}"` : ''} sells? The creature itself is kept.` +
              (includedBy.length
                ? ` ${plural(includedBy.length, 'vendor')} include this list (${includedBy.join(', ')}) and will lose these items.`
                : '')
          )
        ],
        run: async () =>
          `Removed the ${plural(await api.delete(entry), 'item')} of vendor ${entry}. The creature itself is kept.`
      }
    }
  })
}
