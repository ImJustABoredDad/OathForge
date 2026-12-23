import { renderModifier } from './modifier'
import { extensionsOf } from '../../plugins/registry'
import { renderSeries } from './series'
import { createTabs } from '../../components/tabs'
import { itemFacets } from '@shared/item/facets'
import type { PageArgs } from '../../lib/navigation'
import { renderSetMaker } from './set-maker'
import {
  faSliders,
  faArrowTrendUp,
  faLayerGroup,
  faArrowDownShortWide,
  faArrowDownWideShort,
  faShieldHalved
} from '@fortawesome/free-solid-svg-icons'
import { INVENTORY_TYPE, ITEM_CLASS, ITEM_SUBCLASS, qualityName } from '@shared/item/enums'
import { itemListItem, itemTemplate, type ItemListItem, type ItemRecord } from '@shared/item/tables'
import type { Option } from '@shared/schema'
import { entrySort, nameSort, type RecordListConfig } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { indexOf } from '../../data/indexes'
import { h } from '../../lib/dom'
import type { PageInstance } from '../index'
import { provider } from '../../plugins/providers'
import { findItemIssues } from './issues'
import { ITEM_TABS } from './layout'
import { plural } from '@shared/text'
import { usageNote } from '../../components/record/delete-plans'

const label = (options: Option[] | undefined, value: unknown): string | undefined =>
  options?.find((o) => o.value === value)?.label

/** "Sword (1H) · One-hand", "Potion", "Cloth · Chest"… */
function kindOf(itemClass: number, subclass: number, slot: number): string {
  const sub = label(ITEM_SUBCLASS[itemClass], subclass) ?? label(ITEM_CLASS, itemClass) ?? `Class ${itemClass}`
  const where = slot > 0 ? label(INVENTORY_TYPE, slot) : undefined
  return where ? `${sub} · ${where}` : sub
}

export function renderItems(root: HTMLElement, args?: PageArgs): PageInstance {
  const views = [
    { id: 'item', label: 'Item', icon: faShieldHalved, render: renderItem },
    { id: 'set', label: 'Set', icon: faLayerGroup, render: renderSetMaker },
    ...extensionsOf('items').series.map(({ plugin, value }, i) => ({
      id: plugin + '-' + i,
      label: value.label,
      icon: faArrowTrendUp,
      render: (host: HTMLElement, bar: HTMLElement) => renderSeries(host, bar, value)
    })),
    ...extensionsOf('items').modifiers.map(({ plugin, value }, i) => ({
      id: plugin + '-modifier-' + i,
      label: value.label,
      icon: faSliders,
      render: (host: HTMLElement, bar: HTMLElement) => renderModifier(host, bar, value, itemList())
    }))
  ]
  let current = views.find((v) => v.id === args?.tab) ?? views[0]!
  const tabs = createTabs(views, (id) => void switchTo(id))
  const subheader = h('div', { class: 'subtabs' }, tabs.el)
  const show = (entry?: number): PageInstance => {
    tabs.select(current.id)
    return current.render(root, subheader, entry)
  }
  let page = show(args?.entry)
  async function switchTo(id: string) {
    const next = views.find((v) => v.id === id)
    if (!next || next === current) return
    if (page.canLeave && !(await page.canLeave())) {
      tabs.select(current.id)
      return
    }
    page.dispose?.()
    current = next
    page = show()
  }
  return {
    isDirty: () => page.isDirty?.() ?? false,
    canLeave: () => page.canLeave?.() ?? Promise.resolve(true),
    dispose: () => page.dispose?.()
  }
}

function itemList(): RecordListConfig<ItemListItem> {
  return {
    index: indexOf('items'),
    settingsKey: 'itemList',
    plural: 'items',
    placeholder: 'Filter by name or entry…',
    sorts: [
      entrySort(),
      nameSort(),
      {
        key: 'level',
        label: 'iLvl',
        ascending: faArrowDownShortWide,
        descending: faArrowDownWideShort,
        compare: (a, b) => a.ItemLevel - b.ItemLevel || a.Quality - b.Quality || a.entry - b.entry
      }
    ],
    matches: (item, q) => item.name.toLowerCase().includes(q),
    facets: (item) => itemFacets(item.class, item.subclass, item.InventoryType),
    row: (item) => ({
      name: item.name,
      nameClass: `quality-${item.Quality}`,
      sub: kindOf(item.class, item.subclass, item.InventoryType),
      meta: [
        { text: `iLvl ${item.ItemLevel}` },
        ...(item.RequiredLevel > 0 ? [{ text: `Req ${item.RequiredLevel}`, className: 'muted' }] : [])
      ]
    })
  }
}

function renderItem(root: HTMLElement, subheader: HTMLElement, openEntry?: number): PageInstance {
  return renderRecordPage<ItemRecord, ItemListItem>(root, {
    title: 'Items',
    subheader,
    openEntry,
    icon: faShieldHalved,
    noun: 'item',
    lookupKind: 'item',
    savedMessage: 'Saved. Restart worldserver to apply; players may also need to clear their client cache (WDB).',

    list: itemList(),

    editor: {
      table: itemTemplate,
      main: (r) => r.template,
      tabs: ITEM_TABS,
      issues: findItemIssues,
      titleClass: (r) => `quality-${r.template.Quality}`,
      subtitle: (r) => kindOf(Number(r.template.class), Number(r.template.subclass), Number(r.template.InventoryType)),
      chips: (r) => [
        qualityName(r.template.Quality),
        `Item level ${r.template.ItemLevel}`,
        ...(Number(r.template.RequiredLevel) > 0 ? [`Requires level ${r.template.RequiredLevel}`] : [])
      ]
    },

    preview: () => provider('itemPreview')(),
    api: window.api.items,
    toListItem: itemListItem,
    duplicateNote: (r) => `Copies item ${r.template.entry} with all its values.`,
    prepareDelete: async (entry, name) => {
      const usage = await window.api.items.usage(entry)
      const uses = [
        ...usage.loot.map((l) => `${plural(l.rows, 'row')} in ${l.table}`),
        ...(usage.vendors ? [`${plural(usage.vendors, 'vendor row')} (npc_vendor)`] : []),
        ...(usage.creatureEquipment ? [`${plural(usage.creatureEquipment, 'creature equipment set')}`] : [])
      ]
      return {
        details: [
          h('p', {}, `Delete item ${entry} "${name}"? This removes its item_template row. It cannot be undone.`),
          usageNote(
            'Still used here (these rows are not changed):',
            uses,
            'Not used in any loot table, vendor or creature equipment.'
          )
        ],
        run: async () => {
          await window.api.items.delete(entry)
          return `Deleted item ${entry}.`
        }
      }
    }
  })
}
