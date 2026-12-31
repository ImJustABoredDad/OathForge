import './lib/log' // first: what goes wrong from here on is in the log
import type { Dispose } from '@shared/plugin-api'
import { unsavedChangesModal } from './components/modal'
import { confirmCloseWhileRecording, recordButton } from './components/record-button'
import { followPluginLink } from './components/plugin-link'
import { askAboutOldPlugins, updatePluginsByThemselves } from './components/old-plugins'
import { subscribersOnly } from './components/plugin-store'
import { offerUpdate } from './components/update-dialog'
import { createSidebar } from './layout/sidebar'
import { errorMessage } from './lib/dom'
import { setNavigator, type PageArgs } from './lib/navigation'
import { toast } from './components/toast'
import { CORE_PLUGINS } from './core-plugins'
import { applyAppearance } from './lib/theme'
import { pages, type PageDef, type PageInstance } from './pages'
import { setVersion } from './plugins/versions'
import { loadPlugins, pluginStates, runningPlugins, startCorePlugins, stopLapsed, watchPlugins } from './plugins/loader'
import {
  clearSlots,
  fillSlot,
  findView,
  onPagesChanged,
  pageOpened,
  pluginPageDefs,
  setCurrentPage
} from './plugins/registry'
import { onProvidersChange } from './plugins/providers'

// The saved theme and accent colour, before anything else draws (this window and plugin windows).
void window.api.settings.get().then((s) => applyAppearance(s.appearance))

const sidebarRoot = document.getElementById('sidebar') as HTMLElement
const pageRoot = document.getElementById('page') as HTMLElement

/** The app's pages with the plugins' pages before the bottom-pinned ones (Settings). */
function allPages(): PageDef[] {
  return [...pages.filter((p) => !p.bottom), ...pluginPageDefs(), ...pages.filter((p) => p.bottom)]
}

/** The page the app opens on: the Editor, or the first tool that is on, or Plugins when every tool is off. */
function homePage(): string {
  const list = allPages()
  return (
    (
      list.find((p) => p.id === 'map') ??
      list.find((p) => !p.bottom && !p.action) ??
      list.find((p) => p.id === 'plugins')
    )?.id ?? 'plugins'
  )
}

let currentId = ''
let currentArgs: PageArgs | undefined
let current: PageInstance = {}
let pageCleanups: Dispose[] = []

/** A plugin swapped a provider since the open page was drawn: what it drew still holds the old piece. */
let piecesSwapped = false
onProvidersChange(() => (piecesSwapped = true))

/** The plugin a page or view belongs to, '' for the app's own: what the count of used tools goes by (main/usage.ts). */
function toolOf(id: string): string {
  if (id.startsWith('view:')) return id.slice(5).split('/')[0]!
  const core = CORE_PLUGINS.find((p) => p.pages.some((page) => page.id === id))
  if (core) return core.id
  return pluginPageDefs().some((page) => page.id === id) ? id.split('.')[0]! : '' // "<plugin>.<page>"
}

/** Says once that used tools are counted, and only then lets it start. */
async function tellOfUsage(): Promise<void> {
  const { usage } = await window.api.settings.get()
  if (usage.told) return
  toast(
    'Oath Forge reports that it is open and which tools get used, without your name, account or work, to see what to improve. You can opt out at any time under Settings → Other Settings.',
    'info',
    20
  )
  await window.api.settings.update('usage', { ...usage, told: true })
}

/** Draws a page into the content area, then lets plugins add to it. */
async function show(id: string, render: PageDef['render'], args?: PageArgs): Promise<void> {
  closeCurrent()
  currentId = id
  currentArgs = args
  // Before drawing, so the page (and plugins' editor hooks on it) know which page it is.
  setCurrentPage(id)
  void window.api.usage.opened(toolOf(id))
  piecesSwapped = false
  try {
    current = (await render(pageRoot, args)) ?? {}
  } catch (err) {
    pageRoot.textContent = `Could not open this page: ${errorMessage(err)}`
  }
  decorate()
}

/** Where the page that is being drawn again was scrolled to, until it is there again. */
let scrolledTo: number | null = null

/** Draws the open page again and scrolls back to where it was, also when the page fills itself a moment later. */
async function redraw(page: PageDef): Promise<void> {
  const body = (): Element | null => pageRoot.querySelector(':scope > .page-body')
  const top = (scrolledTo ??= body()?.scrollTop ?? 0)
  await show(page.id, page.render, currentArgs)
  const end = performance.now() + 1000
  const scroll = (): void => {
    const element = currentId === page.id ? body() : null
    element?.scrollTo(0, top)
    if (element && element.scrollTop < top - 1 && performance.now() < end) requestAnimationFrame(scroll)
    else scrolledTo = null
  }
  scroll()
}

/** Lets plugins add to the open page: its header slot and their page-open handlers. */
function decorate(): void {
  pageCleanups.forEach((fn) => fn())
  pageRoot.querySelector(':scope > .page-header > .plugin-slot')?.remove()
  const header = pageRoot.querySelector(':scope > .page-header')
  header?.append(fillSlot('page.header', { pageId: currentId }, 'page.header'))
  // The Record button, last: the top right of every page.
  if (header && !header.querySelector(':scope > .record-btn')) header.append(recordButton())
  else if (header) header.append(header.querySelector(':scope > .record-btn')!)
  pageCleanups = pageOpened(currentId, pageRoot)
}

function closeCurrent(): void {
  current.dispose?.()
  current = {}
  pageCleanups.forEach((fn) => fn())
  pageCleanups = []
  clearSlots(['sidebar.bottom'])
}

// Closing the window with unsaved changes: cancel the close, ask (Save / Discard / Cancel),
// then close for real.
let closing = false
window.addEventListener('beforeunload', (e) => {
  if (closing || !current.isDirty?.()) return
  e.preventDefault()
  e.returnValue = false
  const ask = current.canLeave ? current.canLeave() : unsavedChangesModal('The open page').then((c) => c === 'discard')
  void ask.then((ok) => {
    if (!ok) return
    closing = true
    window.close()
  })
})

// Closing the main window while a session is recorded: main keeps it open and asks here. Once
// stopped (and written), it closes (the unsaved-changes check above still runs).
let askingToStop = false
window.api.recording.onCloseRequested(() => {
  if (askingToStop) return
  askingToStop = true
  void confirmCloseWhileRecording().then((ok) => {
    askingToStop = false
    if (ok) window.close()
  })
})

// A window of its own (api.ui.openWindow): "#window=view:<plugin>/<view>&args=…" or "page:<id>".
const params = new URLSearchParams(location.hash.slice(1))
const target = params.get('window')
if (target) void openWindowContent(target, params.get('args'))
else openMainWindow()

function openMainWindow(): void {
  const sidebar = createSidebar(sidebarRoot, allPages, (id) => void openPage(id))
  setNavigator((id, args) => void openPage(id, args))

  async function openPage(id: string, args?: PageArgs): Promise<void> {
    const page = allPages().find((p) => p.id === id)
    // A plugin's menu item: runs its function, the open page stays.
    if (page?.action) {
      page.action(args)
      return
    }
    // A link to a tool that is turned off (Creatures' Open button, the Editor's Template button…): say so.
    if (!page) {
      const owner = CORE_PLUGINS.find((p) => p.pages.some((pg) => pg.id === id))
      if (owner) toast(`The ${owner.name} plugin is turned off. Turn it on on the Plugins page.`, 'info')
      return
    }
    // The open page again, with a record to open: it's opened afresh.
    if (id === currentId && !args) return
    if (current.canLeave && !(await current.canLeave())) return
    sidebar.setActive(id)
    await show(id, page.render, args)
  }

  onPagesChanged(() => {
    sidebar.refresh()
    // A plugin page that was open went away with its plugin (unless it's back soon: a reload).
    if (currentId && !allPages().some((p) => p.id === currentId))
      setTimeout(() => {
        if (!allPages().some((p) => p.id === currentId)) void openPage(homePage())
      }, 1000)
  })

  // The core plugins (the app's own tools) start first: the sidebar and the first page come from them.
  // Their lists (creatures, items) load in the background as they start.
  // The game version first, as they read its table definitions while they start; a game version plugin's hooks run when
  // the plugin starts, if its version is the one selected.
  const versionReady = window.api.settings
    .get()
    .then((s) => setVersion(s.gameVersion.selected))
    .catch((err) => console.error('Game version:', errorMessage(err)))
  void versionReady.then(startCorePlugins).then(() => {
    sidebar.refresh()
    void openPage(homePage())
    void offerUpdate()
    tellOfUsage().catch((err) => console.warn('Usage:', errorMessage(err)))
  })
  // Plugins start after the first page has drawn, and can be turned on, off and reloaded at any
  // time: the open page is drawn again with their additions (editor tabs, buttons…) when it has
  // no unsaved changes; otherwise (and on the Editor, which is slow to draw, unless a provider changed) only its header slot
  // and page-open handlers run again.
  let running = ''
  watchPlugins(() => {
    const now = runningPlugins()
      .map((id) => `${id}:${pluginStates().find((s) => s.info.id === id)?.runs}`)
      .join()
    if (now === running) return
    running = now
    const page = allPages().find((p) => p.id === currentId)
    if (
      page &&
      (currentId !== 'map' || piecesSwapped) &&
      currentId !== 'plugins' &&
      !page.action &&
      !current.isDirty?.()
    )
      void redraw(page)
    else decorate()
  })
  void versionReady
    .then(loadPlugins)
    .then(() => {
      sidebar.refresh()
      void updatePluginsByThemselves()
      askAboutOldPlugins()
    })
    .then(stopLapsed)
    .then((reasons) => (reasons.length ? subscribersOnly(reasons.join('\n\n')) : undefined))
    .catch((err) => console.warn('Subscription plugins:', errorMessage(err)))
    // The website's Install button: the one that started the app, then those pressed while it runs.
    .then(() => {
      window.api.plugins.onLinked(() => void followPluginLink())
      return followPluginLink()
    })
    .catch((err) => console.error('Install link:', errorMessage(err)))
}

async function openWindowContent(target: string, rawArgs: string | null): Promise<void> {
  document.body.classList.add('popup-window')
  sidebarRoot.hidden = true
  let args: PageArgs = {}
  try {
    args = rawArgs ? (JSON.parse(rawArgs) as PageArgs) : {}
  } catch {
    // Unreadable args: opened without.
  }
  if (target.startsWith('page:')) {
    const id = target.slice(5)
    // Pages navigate inside the window.
    setNavigator((next, nextArgs) => {
      const page = allPages().find((p) => p.id === next)
      if (page) void show(next, page.render, nextArgs)
    })
    await loadPlugins() // the page may be a plugin's
    const page = allPages().find((p) => p.id === id)
    if (!page) {
      pageRoot.textContent = `There is no page "${id}".`
      return
    }
    await show(id, page.render, args)
    return
  }
  const key = target.slice(5) // view:<plugin>/<view>
  await loadPlugins()
  const view = findView(key)
  if (!view) {
    pageRoot.textContent = `The view "${key}" isn't there: is its plugin turned on?`
    return
  }
  await show(`view:${key}`, view.render, args)
}
