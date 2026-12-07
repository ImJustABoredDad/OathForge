import { faArrowRightArrowLeft, faShieldHalved, faTable } from '@fortawesome/free-solid-svg-icons'
import { createTabs } from '../../components/tabs'
import { h } from '../../lib/dom'
import type { PageInstance } from '../index'
import { renderImportExport } from './import-export'
import { renderItemSync } from './items'
import { saveDbcPageSettings, type DbcView } from './shared'
import { pageHeader } from '../../components/page-header'

/**
 * The tabs of the DBC page. Add a tab here: an id, a label and a render function. `render` draws
 * into the page's header slots and body; `renderPage` takes the whole page (a record list + editor
 * with its own header), with the tab strip under its header.
 */
type DbcTab = { id: string; label: string; icon: typeof faTable } & (
  | { render: (view: DbcView) => Promise<PageInstance>; renderPage?: undefined }
  | { renderPage: (root: HTMLElement, subheader: HTMLElement) => PageInstance; render?: undefined }
)
const TABS: DbcTab[] = [
  { id: 'import-export', label: 'Import/Export', icon: faArrowRightArrowLeft, render: renderImportExport },
  { id: 'items', label: 'Items', icon: faShieldHalved, render: renderItemSync }
]

/** The DBC page: a tab strip under the header, like the Loot page; each tab fills the body. */
export async function renderDbc(root: HTMLElement): Promise<PageInstance> {
  const saved = (await window.api.settings.get()).dbcPage.tab
  let current = TABS.some((t) => t.id === saved) ? saved : TABS[0]!.id
  let page: PageInstance = {}
  let opening = 0

  // Each tab gets its own elements, so a tab that is still loading after a switch can't draw into the next one.
  const newView = (): DbcView => ({
    status: h('span', { class: 'inline-status' }),
    actions: h('div', { class: 'header-actions' }),
    body: h('div', { class: 'page-body' })
  })
  let view = newView()
  const header = pageHeader(faTable, 'DBC', view.status, h('span', { class: 'spacer' }), view.actions)
  const tabs = createTabs(
    TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon })),
    (id) => void switchTo(id)
  )
  const subtabs = h('div', { class: 'subtabs' }, tabs.el)

  async function switchTo(id: string): Promise<void> {
    if (id === current) return
    if (page.canLeave && !(await page.canLeave())) {
      tabs.select(current)
      return
    }
    await show(id, true)
  }

  async function show(id: string, save: boolean): Promise<void> {
    const ticket = ++opening
    page.dispose?.()
    page = {}
    current = id
    tabs.select(id)
    const tab = TABS.find((t) => t.id === id)!
    if (save) void saveDbcPageSettings({ tab: id }).catch(() => {})
    if (tab.renderPage) {
      page = tab.renderPage(root, subtabs)
      return
    }
    if (!root.contains(header)) root.replaceChildren(header, subtabs, view.body)
    const next = newView()
    view.status.replaceWith(next.status)
    view.actions.replaceWith(next.actions)
    view.body.replaceWith(next.body)
    view = next
    const opened = await tab.render(next)
    // Switched again while this tab was opening: close it straight away.
    if (ticket !== opening) opened.dispose?.()
    else page = opened
  }

  root.replaceChildren(header, subtabs, view.body)
  await show(current, false)

  return {
    isDirty: () => page.isDirty?.() ?? false,
    canLeave: () => page.canLeave?.() ?? Promise.resolve(true),
    dispose: () => page.dispose?.()
  }
}
