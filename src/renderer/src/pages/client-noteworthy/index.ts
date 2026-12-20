import { faBookmark, faCoins, faLayerGroup, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { createTabs } from '../../components/tabs'
import { h } from '../../lib/dom'
import type { PageArgs } from '../../lib/navigation'
import type { PageInstance } from '../index'
import { renderExtendedCosts } from './extended-costs'
import { renderItemSets } from './item-sets'

/** What every tab gets: where to put its tab strip, and the page's title and icon. */
export interface NoteworthyTabContext {
  subheader: HTMLElement
  title: string
  icon: IconDefinition
}

interface NoteworthyTab {
  id: string
  label: string
  icon: IconDefinition
  render(root: HTMLElement, ctx: NoteworthyTabContext, openEntry?: number): PageInstance
}

/** Client files that need no page of their own, one tab each (imported into the DBC database). */
const TABS: NoteworthyTab[] = [
  { id: 'item-sets', label: 'Item Sets', icon: faLayerGroup, render: renderItemSets },
  { id: 'extended-costs', label: 'Extended Costs', icon: faCoins, render: renderExtendedCosts }
]

/**
 * Client → Noteworthy (page id `client-noteworthy`): DBC tables edited in the DBC database, a tab each.
 * Another page can open a tab and a record: navigate('client-noteworthy', { tab: 'extended-costs', entry }).
 */
export async function renderClientNoteworthy(root: HTMLElement, args?: PageArgs): Promise<PageInstance> {
  const saved = typeof args?.tab === 'string' ? args.tab : (await window.api.settings.get()).clientNoteworthyPage?.tab
  let current = TABS.find((t) => t.id === saved) ?? TABS[0]!
  let openEntry = typeof args?.entry === 'number' && args.entry > 0 ? args.entry : undefined
  let page: PageInstance = {}

  const tabs = createTabs(
    TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon })),
    (id) => void switchTo(id)
  )
  const subheader = h('div', { class: 'subtabs' }, tabs.el)

  function show(): void {
    page.dispose?.()
    page = current.render(root, { subheader, title: 'Noteworthy', icon: faBookmark }, openEntry)
    openEntry = undefined
    tabs.select(current.id)
  }

  async function switchTo(id: string): Promise<void> {
    if (id === current.id) return
    if (page.canLeave && !(await page.canLeave())) {
      tabs.select(current.id)
      return
    }
    current = TABS.find((t) => t.id === id) ?? current
    void window.api.settings.update('clientNoteworthyPage', { tab: current.id }).catch(() => {})
    show()
  }

  show()
  return {
    isDirty: () => page.isDirty?.() ?? false,
    canLeave: () => page.canLeave?.() ?? Promise.resolve(true),
    dispose: () => page.dispose?.()
  }
}
