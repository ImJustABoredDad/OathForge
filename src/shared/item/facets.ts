import { INVENTORY_TYPE, ITEM_CLASS, ITEM_SUBCLASS } from './enums'

/** What the pickers and lists filter items by, as names. */
export interface Facets {
  type?: string
  subtype?: string
  slot?: string
}

const nameOf = (options: { value: unknown; label: string }[], value: number): string | undefined =>
  options.find((o) => Number(o.value) === value)?.label

/** The names of an item's class, subclass and inventory type (slot). */
export function itemFacets(itemClass: number, subclass: number, slot: number): Facets {
  const subclasses = ITEM_SUBCLASS[itemClass]
  return {
    type: nameOf(ITEM_CLASS, itemClass) ?? `Class ${itemClass}`,
    subtype: subclasses ? (nameOf(subclasses, subclass) ?? `Subclass ${subclass}`) : undefined,
    slot: slot ? nameOf(INVENTORY_TYPE, slot) : undefined
  }
}
