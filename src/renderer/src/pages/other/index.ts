import { faComments, faBookmark, faStore, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { createTabs } from '../../components/tabs'
import { h } from '../../lib/dom'
import type { PageArgs } from '../../lib/navigation'
import type { PageInstance } from '../index'
import { renderNpcText } from './npc-text'
import { renderNpcVendor } from './npc-vendor'

/** What every Noteworthy page tab gets: where to put its tab strip, and the page's title and icon. */
export interface OtherTabContext {
  subheader: HTMLElement
  title: string
  icon: IconDefinition
}

interface OtherTab {
  id: string
  label: string
  icon: IconDefinition
  /** Renders the tab's record page (list + editor) into the page root. */
  render(root: HTMLElement, ctx: OtherTabContext, args?: PageArgs): PageInstance
}

/** Tables that don't need a page of their own, one tab each. Add new ones here. */
const TABS: OtherTab[] = [
  { id: 'npc-text', label: 'NPC Text', icon: faComments, render: renderNpcText },
  { id: 'npc-vendor', label: 'Vendors', icon: faStore, render: renderNpcVendor }
]

/** The Noteworthy page (internal id `other`): a tab per table, each with its own list and editor (like the Loot page). */
export async function renderOther(root: HTMLElement, args?: PageArgs): Promise<PageInstance> {
  // Another page can send the user to a tab and a record in it: navigate('other', { tab, entry }).
  const saved = typeof args?.tab === 'string' ? args.tab : (await window.api.settings.get()).otherPage.tab
  let current = TABS.find((t) => t.id === saved) ?? TABS[0]!
  let openWith = args
  let page: PageInstance = {}

  const tabs = createTabs(
    TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon })),
    (id) => void switchTo(id)
  )
  const subheader = h('div', { class: 'subtabs' }, tabs.el)

  function show(): void {
    page.dispose?.()
    page = current.render(root, { subheader, title: 'Noteworthy', icon: faBookmark }, openWith)
    openWith = undefined
    tabs.select(current.id)
  }

  async function switchTo(id: string): Promise<void> {
    if (id === current.id) return
    if (page.canLeave && !(await page.canLeave())) {
      tabs.select(current.id)
      return
    }
    current = TABS.find((t) => t.id === id) ?? current
    void window.api.settings.update('otherPage', { tab: current.id }).catch(() => {})
    show()
  }

  show()
  return {
    isDirty: () => page.isDirty?.() ?? false,
    canLeave: () => page.canLeave?.() ?? Promise.resolve(true),
    dispose: () => page.dispose?.()
  }
}
