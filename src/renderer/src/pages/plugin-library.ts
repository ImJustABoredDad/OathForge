import {
  faCrown,
  faDownload,
  faPuzzlePiece,
  faRotateRight,
  faSpinner,
  faToggleOn,
  faTrash
} from '@fortawesome/free-solid-svg-icons'
import type { LibraryPlugin, PluginCategory } from '@shared/plugin-store'
import { askToUninstallPlugin, askToUpdatePlugin, subscribersOnly } from '../components/plugin-store'
import { toast } from '../components/toast'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { loadPlugins, pluginStates } from '../plugins/loader'
import type { ButtonMaker } from './plugins'

const CATEGORIES: { id: PluginCategory; title: string; about: string }[] = [
  { id: 'free', title: 'Free', about: 'For everyone.' },
  { id: 'subscription', title: 'Subscription', about: 'Only for subscribers.' },
  { id: 'third-party', title: 'Third Party', about: 'Made by other people, not by Oath Forge.' }
]

const sizeText = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

export interface Library {
  el: HTMLElement
  /** Every plugin of the website, once it answered. */
  plugins(): LibraryPlugin[]
  /** Asks for the website's plugins; `fresh`: not the list of a few minutes ago. */
  load(fresh?: boolean): Promise<void>
  draw(): void
}

/**
 * The Library tab of the Plugins page: the website's plugins by category, to install, update and turn on. `turnOn`
 * asks and turns an installed one on; `loaded` is called when the list has changed.
 */
export function pluginLibrary(
  button: ButtonMaker,
  turnOn: (id: string, name: string) => Promise<void>,
  loaded: () => void
): Library {
  let plugins: LibraryPlugin[] | null = null
  let problem = ''
  const installing = new Set<string>()

  const search = h('input', { type: 'search', placeholder: 'Search plugins', 'aria-label': 'Search plugins' })
  const category = h('select', { 'aria-label': 'Category' })
  /** Offers the categories that have plugins; the picked one stays when it still does. */
  const fillCategories = (): void => {
    const picked = category.value
    const used = CATEGORIES.filter((c) => plugins?.some((p) => p.category === c.id))
    category.replaceChildren(
      h('option', { value: '' }, 'All categories'),
      ...used.map((c) => h('option', { value: c.id }, c.title))
    )
    category.value = used.some((c) => c.id === picked) ? picked : ''
  }
  fillCategories()
  const list = h('div', { class: 'library-groups' })
  search.addEventListener('input', () => draw())
  category.addEventListener('change', () => draw())

  async function load(fresh = false): Promise<void> {
    try {
      plugins = await window.api.plugins.library(fresh)
      problem = ''
      fillCategories()
    } catch (err) {
      problem = errorMessage(err)
    }
    loaded()
  }

  async function install(plugin: LibraryPlugin): Promise<void> {
    installing.add(plugin.id)
    draw()
    try {
      const refused = await window.api.plugins.refusal(plugin.id)
      if (refused) return await subscribersOnly(refused)
      await window.api.plugins.install(plugin.id)
      await loadPlugins()
      toast(`${plugin.name} is installed. Turn it on to use it.`, 'success')
    } finally {
      installing.delete(plugin.id)
      await load()
    }
  }

  /** What can be done with a plugin now. */
  function actions(plugin: LibraryPlugin): (HTMLElement | null)[] {
    if (installing.has(plugin.id)) return [h('span', { class: 'muted' }, fa(faSpinner, 'fa-spin'), ' Installing…')]
    const state = pluginStates().find((s) => s.info.id === plugin.id)
    const tooOld = plugin.needsApp
      ? h(
          'span',
          { class: 'muted' },
          `Version ${plugin.version} needs Oath Forge ${plugin.needsApp}. Update the app first.`
        )
      : null
    if (!state) return [tooOld ?? button(faDownload, 'Install', () => install(plugin), 'primary')]
    return [
      h('span', { class: 'chip found' }, state.info.enabled ? 'Installed, on' : 'Installed'),
      plugin.newer
        ? (tooOld ??
          button(
            faDownload,
            `Update to ${plugin.version}`,
            async () => askToUpdatePlugin(plugin, () => void load()),
            'primary'
          ))
        : null,
      state.info.enabled ? null : button(faToggleOn, 'Turn On', () => turnOn(plugin.id, plugin.name)),
      button(
        faTrash,
        'Uninstall',
        async () => askToUninstallPlugin(plugin.id, plugin.name, () => void load()),
        'danger-text'
      )
    ]
  }

  const card = (plugin: LibraryPlugin): HTMLElement =>
    h(
      'section',
      { class: 'panel library-card' },
      h(
        'header',
        {},
        fa(plugin.category === 'subscription' ? faCrown : faPuzzlePiece, 'core-star'),
        h('strong', {}, plugin.name),
        h('span', { class: 'muted' }, `v${plugin.version}`)
      ),
      h('p', {}, plugin.description),
      h(
        'p',
        { class: 'muted' },
        [plugin.author && `By ${plugin.author}`, sizeText(plugin.size)].filter(Boolean).join(' · ')
      ),
      h('footer', {}, ...actions(plugin))
    )

  function draw(): void {
    if (!plugins) {
      list.replaceChildren(
        problem
          ? h(
              'div',
              { class: 'library-problem' },
              h('p', {}, problem),
              button(faRotateRight, 'Try Again', () => load(true))
            )
          : h('p', { class: 'muted' }, fa(faSpinner, 'fa-spin'), ' Loading the plugins…')
      )
      return
    }
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
    const found = plugins.filter((p) => {
      const text = `${p.name} ${p.id} ${p.author} ${p.description}`.toLowerCase()
      return (!category.value || p.category === category.value) && words.every((word) => text.includes(word))
    })
    const groups = CATEGORIES.flatMap(({ id, title, about }) => {
      const cards = found.filter((p) => p.category === id).map(card)
      if (!cards.length) return []
      return [
        h(
          'section',
          {},
          h('h2', {}, title, h('span', { class: 'muted' }, about)),
          h('div', { class: 'library-grid' }, ...cards)
        )
      ]
    })
    list.replaceChildren(
      ...(groups.length
        ? groups
        : [h('p', { class: 'muted' }, plugins.length ? 'No plugin matches.' : 'No plugins yet.')])
    )
  }

  return {
    el: h('div', { class: 'plugin-library' }, h('div', { class: 'library-filter' }, search, category), list),
    plugins: () => plugins ?? [],
    load,
    draw
  }
}
