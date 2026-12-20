import {
  faAnglesLeft,
  faAnglesRight,
  faChevronDown,
  faPlay,
  faPuzzlePiece,
  faTriangleExclamation
} from '@fortawesome/free-solid-svg-icons'
import { openModal } from '../components/modal'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { PAGE_GROUPS, type PageDef } from '../pages'
import { fillSlot } from '../plugins/registry'

export interface Sidebar {
  setActive(id: string): void
  /** Draws the buttons again (a plugin added or removed a page). */
  refresh(): void
}

const COLLAPSED_KEY = 'sidebar.collapsed'
const NARROW_KEY = 'sidebar.narrow'

/** The headings the user folded away (kept in the browser profile next to the app, so each copy of the app has its own). */
function loadCollapsed(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((g): g is string => typeof g === 'string') : [])
  } catch {
    return new Set()
  }
}

/**
 * Fills `root` with the brand, then the scrolling middle: the pages without a group and each group
 * under a heading that folds it (Tools, Client, Database, then Plugins: every page a plugin adds,
 * badged); the middle scrolls when there are more pages than room. Pinned under it: plugins'
 * 'sidebar.bottom' slot, Launch WoW and the bottom-pinned pages. `pages` is asked again on every refresh().
 */
export function createSidebar(root: HTMLElement, pages: () => PageDef[], onSelect: (id: string) => void): Sidebar {
  const buttons = new Map<string, HTMLButtonElement>()
  let active = ''
  const collapsed = loadCollapsed()
  /** Icons only: the whole sidebar folded to a narrow strip (names show as tooltips). */
  let narrow = localStorage.getItem(NARROW_KEY) === '1'
  /** Each group's heading and page buttons, to fold and unfold without drawing again. */
  const sections = new Map<string, { heading: HTMLButtonElement; members: { id: string; btn: HTMLButtonElement }[] }>()

  /** A folded group hides its pages, except the open one so the sidebar still shows where you are. */
  const applyFolds = (): void => {
    for (const [group, { heading, members }] of sections) {
      // The narrow strip shows every page: its headings are only rules, they fold nothing.
      const folded = !narrow && collapsed.has(group)
      heading.classList.toggle('collapsed', folded)
      heading.setAttribute('aria-expanded', String(!folded))
      heading.title = folded ? `Show ${group}` : `Hide ${group}`
      for (const { id, btn } of members) btn.hidden = folded && id !== active
    }
  }

  const button = (page: PageDef): HTMLButtonElement => {
    const btn = h('button', { class: 'sidebar-btn', title: page.title }, fa(page.icon), h('span', {}, page.title))
    // Only other plugins' pages are badged: the app's own tools (core plugins) look like any page.
    if (!page.core && page.plugin) {
      btn.title = `${page.title} (plugin: ${page.plugin})`
      btn.append(fa(faPuzzlePiece, 'sidebar-plugin-badge'))
    }
    btn.addEventListener('click', () => onSelect(page.id))
    buttons.set(page.id, btn)
    return btn
  }

  const launch = launchButton()
  const toggle = h('button', { class: 'sidebar-btn sidebar-toggle', type: 'button' })
  /** Sets the width class and the toggle's look from `narrow`. */
  const applyNarrow = (): void => {
    root.classList.toggle('narrow', narrow)
    toggle.replaceChildren(fa(narrow ? faAnglesRight : faAnglesLeft), h('span', {}, 'Collapse menu'))
    toggle.dataset.keep = narrow ? 'Expand the menu' : 'Collapse the menu to icons'
    toggle.dataset.tip = narrow ? 'Expand the menu' : ''
    // Narrow: the name shows as our own tooltip (the built-in one would double it); wide: the usual title.
    for (const btn of root.querySelectorAll<HTMLElement>('.sidebar-btn')) {
      btn.dataset.keep ??= btn.title
      btn.title = narrow ? '' : btn.dataset.keep
    }
    applyFolds()
  }
  const tip = h('div', { class: 'sidebar-tip', role: 'tooltip' })
  tip.hidden = true
  document.body.append(tip)
  root.addEventListener('mouseover', (event) => {
    const btn = (event.target as Element).closest<HTMLElement>('.sidebar-btn')
    const text = narrow && btn ? (btn.dataset.tip ?? btn.querySelector('span')?.textContent) : ''
    if (!btn || !text) return void (tip.hidden = true)
    const box = btn.getBoundingClientRect()
    tip.textContent = text
    tip.hidden = false
    tip.style.left = `${box.right + 8}px`
    tip.style.top = `${box.top + (box.height - tip.offsetHeight) / 2}px`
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
    const middle = h('div', { class: 'sidebar-scroll' }, ...all.filter((p) => !p.bottom && !p.group).map(button))
    for (const group of PAGE_GROUPS) {
      const members = all.filter((p) => !p.bottom && p.group === group).map((p) => ({ id: p.id, btn: button(p) }))
      if (!members.length) continue
      const heading = h('button', { class: 'sidebar-group', type: 'button' }, h('span', {}, group), fa(faChevronDown))
      heading.addEventListener('click', () => {
        if (!collapsed.delete(group)) collapsed.add(group)
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]))
        applyFolds()
      })
      sections.set(group, { heading, members })
      middle.append(heading, ...members.map((m) => m.btn))
    }
    root.replaceChildren(
      h(
        'div',
        { class: 'sidebar-brand' },
        h('img', { class: 'sidebar-logo', src: './branding/oath-forge-icon.png', alt: '' }),
        h('span', {}, 'Oath Forge')
      ),
      middle,
      h(
        'div',
        { class: 'sidebar-bottom' },
        fillSlot('sidebar.bottom', {}),
        launch,
        ...all.filter((p) => p.bottom).map(button),
        toggle
      )
    )
    applyNarrow()
    sidebar.setActive(active)
  }

  const sidebar: Sidebar = {
    setActive(id) {
      active = id
      buttons.forEach((btn, key) => btn.classList.toggle('active', key === id))
      applyFolds()
    },
    refresh: draw
  }
  draw()
  return sidebar
}

/** Starts Wow.exe from the client folder (Settings → Data Settings); shows why when it can't. */
function launchButton(): HTMLButtonElement {
  const btn = h(
    'button',
    { class: 'sidebar-btn', title: 'Start Wow.exe from the client folder set in Settings' },
    fa(faPlay),
    h('span', {}, 'Launch WoW')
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
    title: 'Could not launch WoW',
    icon: faTriangleExclamation,
    body: h('p', {}, message),
    buttons: [{ label: 'OK', kind: 'primary', onClick: () => {} }]
  })
}
