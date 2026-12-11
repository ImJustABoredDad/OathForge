import { faPlay, faPuzzlePiece, faStar, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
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

/**
 * Fills `root` with the brand, the pages without a group (the Editor), each group under its
 * heading (Client, Database, Tools, then Plugins: every page a plugin adds, badged), plugins' 'sidebar.bottom' slot, and the
 * bottom-pinned pages. `pages` is asked again on every refresh().
 */
export function createSidebar(root: HTMLElement, pages: () => PageDef[], onSelect: (id: string) => void): Sidebar {
  const buttons = new Map<string, HTMLButtonElement>()
  let active = ''

  const button = (page: PageDef): HTMLButtonElement => {
    const btn = h('button', { class: 'sidebar-btn' }, fa(page.icon), h('span', {}, page.title))
    if (page.core) {
      btn.title = `${page.title} (core plugin)`
      btn.append(fa(faStar, 'sidebar-plugin-badge'))
    } else if (page.plugin) {
      btn.title = `${page.title} (plugin: ${page.plugin})`
      btn.append(fa(faPuzzlePiece, 'sidebar-plugin-badge'))
    }
    btn.addEventListener('click', () => onSelect(page.id))
    buttons.set(page.id, btn)
    return btn
  }

  const launch = launchButton()
  const draw = (): void => {
    const all = pages()
    buttons.clear()
    root.replaceChildren(
      h(
        'div',
        { class: 'sidebar-brand' },
        h('img', { class: 'sidebar-logo', src: './branding/oath-forge-icon.png', alt: '' }),
        h('span', {}, 'Oath Forge')
      ),
      ...all.filter((p) => !p.bottom && !p.group).map(button),
      ...PAGE_GROUPS.flatMap((group) => {
        const members = all.filter((p) => !p.bottom && p.group === group)
        return members.length ? [h('div', { class: 'sidebar-group' }, group), ...members.map(button)] : []
      }),
      h('div', { class: 'spacer' }),
      fillSlot('sidebar.bottom', {}),
      launch,
      ...all.filter((p) => p.bottom).map(button)
    )
    sidebar.setActive(active)
  }

  const sidebar: Sidebar = {
    setActive(id) {
      active = id
      buttons.forEach((btn, key) => btn.classList.toggle('active', key === id))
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
