import {
  faAnglesLeft,
  faAnglesRight,
  faBug,
  faCubes,
  faDatabase,
  faDesktop,
  faPlay,
  faPuzzlePiece,
  faScrewdriverWrench,
  faTriangleExclamation,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import { accountSection } from '../components/account'
import { openBugReport } from '../components/bug-report'
import { openModal } from '../components/modal'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { PAGE_GROUPS, type PageDef, type PageGroup } from '../pages'
import { fillSlot } from '../plugins/registry'
import { inMenuOrder, keepMenuOrder, loadMenuOrder, makeSortable } from './menu-order'

export interface Sidebar {
  setActive(id: string): void
  /** Draws the buttons again (a plugin added or removed a page). */
  refresh(): void
}

const NARROW_KEY = 'sidebar.narrow'

const GROUP_ICONS: Record<PageGroup, IconDefinition> = {
  Tools: faScrewdriverWrench,
  Client: faDesktop,
  Database: faDatabase,
  Plugins: faCubes
}

/**
 * Fills `root` with the brand and the account (components/account.ts), then a row of icons, one per
 * group (Tools, Client, Database, Plugins), and the scrolling middle: the pages without a group and those of the one
 * group that is shown. Clicking a group's icon only shows its pages; opening a page shows the group it is in. A plugin's
 * page in one of the app's own groups is badged. Pinned under it: plugins' 'sidebar.bottom' slot, then one row of icons: Launch Client, the bottom-pinned pages, Report a Bug and the fold button. `pages` is asked again on every refresh().
 * The groups, and the pages in each, can be dragged into another order (menu-order.ts).
 */
export function createSidebar(root: HTMLElement, pages: () => PageDef[], onSelect: (id: string) => void): Sidebar {
  const buttons = new Map<string, HTMLButtonElement>()
  let active = ''
  /** Icons only: the whole sidebar folded to a narrow strip (names show as tooltips). */
  let narrow = localStorage.getItem(NARROW_KEY) === '1'
  /** The group the user looks at. Its pages may be gone for a moment (a plugin reloading): then the first one is shown. */
  let wanted: PageGroup = PAGE_GROUPS[0]
  const sections = new Map<PageGroup, { tab: HTMLButtonElement; parts: HTMLElement[]; ids: string[] }>()

  /** Shows one group's pages; the icon of the group with the open page stays coloured while looking at another. */
  const showGroup = (): void => {
    const shown = sections.has(wanted) ? wanted : [...sections.keys()][0]
    for (const [group, { tab, parts, ids }] of sections) {
      tab.classList.toggle('active', group === shown)
      tab.classList.toggle('here', ids.includes(active))
      tab.setAttribute('aria-pressed', String(group === shown))
      for (const part of parts) part.hidden = group !== shown
    }
  }

  const button = (page: PageDef): HTMLButtonElement => {
    const btn = h('button', { class: 'sidebar-btn', title: page.title }, fa(page.icon), h('span', {}, page.title))
    // The app's own tools (core plugins) look like any page; under Plugins the badge would say nothing new.
    if (!page.core && page.plugin) {
      btn.title = `${page.title} (plugin: ${page.plugin})`
      if (page.group !== 'Plugins') btn.append(fa(faPuzzlePiece, 'sidebar-plugin-badge'))
    }
    btn.addEventListener('click', () => onSelect(page.id))
    buttons.set(page.id, btn)
    return btn
  }

  const account = accountSection()
  const launch = launchButton()
  const bug = h(
    'button',
    { class: 'sidebar-btn', type: 'button', title: 'Tell us about something that doesn’t work' },
    fa(faBug),
    h('span', {}, 'Report a Bug')
  )
  bug.addEventListener('click', () => {
    const all = pages()
    openBugReport(
      all.map((page) => page.title),
      all.find((page) => page.id === active)?.title ?? ''
    )
  })
  const toggle = h('button', { class: 'sidebar-btn sidebar-toggle', type: 'button' })
  /** Sets the width class and the toggle's look from `narrow`. */
  const applyNarrow = (): void => {
    root.classList.toggle('narrow', narrow)
    toggle.replaceChildren(
      fa(narrow ? faAnglesRight : faAnglesLeft),
      h('span', {}, narrow ? 'Expand menu' : 'Collapse menu')
    )
    // Icons without a name beside them show it as our own tooltip (the built-in one would double it); the rest have a title.
    for (const btn of root.querySelectorAll<HTMLElement>('.sidebar-btn')) {
      btn.dataset.keep ??= btn.title
      const iconOnly = narrow || !!btn.closest('.sidebar-bar')
      btn.title = iconOnly ? '' : btn.dataset.keep
      if (iconOnly) btn.setAttribute('aria-label', btn.querySelector('span')?.textContent ?? '')
      else btn.removeAttribute('aria-label')
    }
  }
  const tip = h('div', { class: 'sidebar-tip', role: 'tooltip' })
  tip.hidden = true
  document.body.append(tip)
  root.addEventListener('mouseover', (event) => {
    const btn = (event.target as Element).closest<HTMLElement>('.sidebar-btn')
    const inBar = !!btn?.closest('.sidebar-bar')
    const inTabs = !!btn?.closest('.sidebar-tabs')
    const text = narrow || inBar ? btn?.querySelector('span')?.textContent : ''
    if (!btn || !text) return void (tip.hidden = true)
    const box = btn.getBoundingClientRect()
    tip.textContent = text
    tip.hidden = false
    // Beside the strip of icons; under the groups' row and above the bottom one, kept inside the window.
    const inRow = inBar && !narrow
    tip.style.left = `${inRow ? Math.max(4, box.left + (box.width - tip.offsetWidth) / 2) : box.right + 8}px`
    const middle = box.top + (box.height - tip.offsetHeight) / 2
    tip.style.top = `${!inRow ? middle : inTabs ? box.bottom + 6 : box.top - tip.offsetHeight - 6}px`
  })
  root.addEventListener('mouseleave', () => (tip.hidden = true))
  root.addEventListener('click', () => (tip.hidden = true))
  toggle.addEventListener('click', () => {
    narrow = !narrow
    localStorage.setItem(NARROW_KEY, narrow ? '1' : '0')
    applyNarrow()
  })
  const draw = (): void => {
    const all = pages()
    buttons.clear()
    sections.clear()
    /** The pages of a group (or of none) in the user's order. */
    const membersOf = (group?: PageGroup): PageDef[] =>
      inMenuOrder(
        'pages',
        all.filter((p) => !p.bottom && p.group === group),
        (p) => p.id
      )
    const sortable = (members: PageDef[]): void =>
      makeSortable(
        new Map(members.map((p) => [p.id, buttons.get(p.id)!])),
        () => false,
        (order) => keepMenuOrder('pages', order),
        draw
      )
    const loose = membersOf()
    const middle = h('div', { class: 'sidebar-scroll' }, ...loose.map(button))
    sortable(loose)
    for (const group of inMenuOrder('groups', [...PAGE_GROUPS], (g) => g)) {
      const members = membersOf(group)
      if (!members.length) continue
      const tab = h('button', { class: 'sidebar-btn', type: 'button' }, fa(GROUP_ICONS[group]), h('span', {}, group))
      tab.addEventListener('click', () => {
        wanted = group
        middle.scrollTop = 0
        showGroup()
      })
      const parts = [h('div', { class: 'sidebar-group' }, group), ...members.map(button)]
      sections.set(group, { tab, parts, ids: members.map((p) => p.id) })
      middle.append(...parts)
      sortable(members)
    }
    makeSortable(
      new Map([...sections].map(([group, { tab }]) => [group, tab])),
      () => !narrow,
      (order) => keepMenuOrder('groups', order),
      draw
    )
    root.replaceChildren(
      h(
        'div',
        { class: 'sidebar-brand' },
        h('img', { class: 'sidebar-logo', src: './branding/oath-forge-icon.png', alt: '' }),
        h('span', {}, 'Oath Forge')
      ),
      account,
      h('div', { class: 'sidebar-bar sidebar-tabs' }, ...[...sections.values()].map((s) => s.tab)),
      middle,
      h(
        'div',
        { class: 'sidebar-bottom' },
        fillSlot('sidebar.bottom', {}),
        h('div', { class: 'sidebar-bar' }, launch, ...all.filter((p) => p.bottom).map(button), bug, toggle)
      )
    )
    applyNarrow()
    markActive()
  }

  const markActive = (): void => {
    buttons.forEach((btn, key) => btn.classList.toggle('active', key === active))
    showGroup()
  }

  draw()
  loadMenuOrder(draw).catch((err) => console.error('Menu order:', errorMessage(err)))
  // The name shown beside an icon would stay there while the icon is dragged.
  root.addEventListener('dragstart', () => (tip.hidden = true))
  return {
    setActive(id) {
      active = id
      for (const [group, { ids }] of sections) if (ids.includes(id)) wanted = group
      markActive()
    },
    refresh: draw
  }
}

/** Starts Wow.exe from the client folder, or the program set in its place (Settings → Data Settings); shows why when it can't. */
function launchButton(): HTMLButtonElement {
  const btn = h(
    'button',
    {
      class: 'sidebar-btn',
      title: 'Start the game client (the program in the client folder, or the one set in Settings)'
    },
    fa(faPlay),
    h('span', {}, 'Launch Client')
  )
  btn.addEventListener('click', async () => {
    btn.disabled = true
    try {
      const error = await window.api.client.launch()
      if (error) showError(error)
    } catch (err) {
      showError(errorMessage(err))
    } finally {
      // Kept off briefly so a double click doesn't start two clients.
      setTimeout(() => (btn.disabled = false), 1500)
    }
  })
  return btn
}

function showError(message: string): void {
  openModal({
    title: 'Could not launch the client',
    icon: faTriangleExclamation,
    body: h('p', {}, message),
    buttons: [{ label: 'OK', kind: 'primary', onClick: () => {} }]
  })
}
