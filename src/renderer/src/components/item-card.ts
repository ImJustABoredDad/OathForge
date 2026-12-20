import type { ItemCard } from '@shared/lookups'
import { INVENTORY_TYPE } from '@shared/item/enums'
import { h } from '../lib/dom'
import { iconCanvas } from './preview/item-tooltip'

/** Name, quality, icon and slot of items, by id (ids item_template doesn't have are missing from the map). */
export async function itemCards(ids: number[]): Promise<Map<number, ItemCard>> {
  const wanted = ids.filter((id) => id > 0)
  if (!wanted.length) return new Map()
  try {
    return new Map((await window.api.lookups.items(wanted)).map((card) => [card.id, card]))
  } catch {
    return new Map()
  }
}

/** The slot an item goes in, by name ("Main Hand"); empty for items that aren't worn. */
export const slotName = (card: ItemCard): string =>
  card.inventoryType ? (INVENTORY_TYPE.find((o) => o.value === card.inventoryType)?.label ?? '') : ''

/** An item's icon, drawn when the texture has loaded (blank without client data). */
export function itemIcon(card: ItemCard | undefined, size = 28): HTMLElement {
  const box = h('span', { class: 'item-card-icon' })
  box.style.width = box.style.height = `${size}px`
  void iconCanvas(card?.icon ?? null, size).then((canvas) => box.replaceChildren(canvas))
  return box
}

/**
 * One item as a row shows it: icon, name in its quality colour and what it is. `card` undefined:
 * the id isn't in item_template (shown as missing).
 */
export function itemCardView(id: number, card: ItemCard | undefined, extra?: string): HTMLElement {
  const about = card ? [slotName(card), card.itemLevel ? `item level ${card.itemLevel}` : '', extra ?? ''] : []
  return h(
    'span',
    { class: 'item-card' },
    itemIcon(card),
    h(
      'span',
      { class: 'item-card-text' },
      h(
        'span',
        { class: `item-card-name ${card ? `quality-${card.quality}` : 'missing'}` },
        card ? card.name || '(no name)' : 'Not in item_template'
      ),
      h('span', { class: 'item-card-about' }, `#${id}`, ...about.filter(Boolean).map((text) => ` · ${text}`))
    )
  )
}
