import { asNumber, col, type Row, type TableDef } from '../schema'

export const costSlots = [1, 2, 3, 4, 5] as const

export const extendedCost: TableDef = {
  name: 'itemextendedcost',
  key: ['id'],
  fields: [
    col('id', 'ID', 'u32', 0, { readonly: true }),
    col('honor_points', 'Honor points', 'u32', 0),
    col('arena_points', 'Arena points', 'u32', 0),
    col('req_arena_rating', 'Personal arena rating', 'u32', 0),
    col('req_arena_slot', 'Minimum arena bracket', 'u32', 0, {
      hint: 'Used when a personal arena rating is required.',
      control: {
        kind: 'select',
        options: [
          { value: 0, label: 'Any bracket' },
          { value: 1, label: '3v3 or 5v5' },
          { value: 2, label: '5v5 only' }
        ]
      }
    }),
    col('purchase_group', 'Purchase group', 'u32', 0, {
      hint: 'Client DBC field. Preserve the existing value unless you need to change it.'
    }),
    ...costSlots.flatMap((slot) => [
      col('req_item_' + slot, 'Item ' + slot, 'u32', 0, { control: { kind: 'ref', lookup: 'lootItem' } }),
      col('req_item_cost_' + slot, 'Quantity ' + slot, 'u32', 0)
    ])
  ]
}

export interface ExtendedCostRecord {
  template: Row
}

export interface ExtendedCostListItem {
  entry: number
  /** What it costs: "2400 honor + 20 × Emblem of Triumph". */
  name: string
  /** The arena rating it needs, or empty. */
  detail: string
}

/** A vendor listing that sells an item for this cost (npc_vendor). */
export interface CostVendorUse {
  vendor: number
  vendorName: string | null
  item: number
  itemName: string | null
}

/** The items a cost asks for, slot by slot, without empty slots. */
export const costItems = (row: Row): { slot: number; item: number; count: number }[] =>
  costSlots
    .map((slot) => ({ slot, item: asNumber(row['req_item_' + slot]), count: asNumber(row['req_item_cost_' + slot]) }))
    .filter((cost) => cost.item > 0)

/** What a cost asks for in words; `itemName` names the items (without it: "item 47241"). */
export function describeExtendedCost(row: Row, itemName?: (id: number) => string | undefined): ExtendedCostListItem {
  const parts: string[] = []
  if (asNumber(row.honor_points)) parts.push(asNumber(row.honor_points) + ' honor')
  if (asNumber(row.arena_points)) parts.push(asNumber(row.arena_points) + ' arena points')
  for (const { item, count } of costItems(row)) parts.push(count + ' × ' + (itemName?.(item) || 'item ' + item))
  const rating = asNumber(row.req_arena_rating)
  return {
    entry: asNumber(row.id),
    name: parts.join(' + ') || 'No additional cost',
    detail: rating ? 'Needs ' + rating + ' personal arena rating' : ''
  }
}

export function extendedCostErrors(row: Row): [string, string][] {
  const errors: [string, string][] = []
  if (asNumber(row.req_arena_slot) > 2 && asNumber(row.req_arena_rating))
    errors.push(['req_arena_slot', 'Select a valid bracket when an arena rating is required.'])
  const used = new Set<number>()
  for (const slot of costSlots) {
    const key = 'req_item_' + slot
    const item = asNumber(row[key])
    const count = asNumber(row['req_item_cost_' + slot])
    if (item && !count) errors.push(['req_item_cost_' + slot, 'Enter a quantity for this item.'])
    if (count && !item) errors.push([key, 'Choose the item required for this quantity.'])
    if (item && used.has(item)) errors.push([key, 'Combine duplicate items into one slot.'])
    if (item) used.add(item)
  }
  return errors
}
