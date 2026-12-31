import {
  faArrowsRotate,
  faBug,
  faCircleCheck,
  faCircleXmark,
  faDownload,
  faClipboardCheck,
  faFileCode,
  faFolderOpen,
  faPenToSquare,
  faPlus,
  faPuzzlePiece,
  faRotateRight,
  faStar,
  faStore,
  faSpinner,
  faTable,
  faTrash,
  faTriangleExclamation,
  faWindowRestore
} from '@fortawesome/free-solid-svg-icons'
import { openModal } from '../components/modal'
import { mayTurnOn } from '../components/old-plugins'
import { askToUninstallPlugin, askToUpdatePlugin, subscribersOnly } from '../components/plugin-store'
import { pageHeader } from '../components/page-header'
import { createTabs } from '../components/tabs'
import { toast } from '../components/toast'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import type { PageArgs } from '../lib/navigation'
import {
  checkPlugin,
  loadPlugins,
  pluginStates,
  reloadPlugin,
  setPluginEnabled,
  SubscribersOnly,
  watchPlugins,
  type PluginState
} from '../plugins/loader'
import { EXTEND_TARGETS, type ExtendTarget, type PluginTemplate } from '@shared/plugins'
import type { LibraryPlugin } from '@shared/plugin-store'
import type { PageInstance } from '.'
import { pluginLibrary } from './plugin-library'

const STATUS_TEXT: Record<PluginState['status'], string> = {
  off: 'Off',
  held: 'Waiting for You',
  loading: 'Starting…',
  active: 'Running',
  error: 'Failed'
}

export type ButtonMaker = (
  icon: typeof faPlus,
  label: string,
  onClick: () => Promise<unknown>,
  kind?: string
) => HTMLElement

const TABS = [
  { id: 'library', label: 'Library', icon: faStore },
  { id: 'default', label: 'Default Plugins', icon: faStar },
  { id: 'installed', label: 'Installed Plugins', icon: faPuzzlePiece }
] as const
type TabId = (typeof TABS)[number]['id']
/** The tab that was open last. */
const TAB_KEY = 'oathforge.pluginsTab'

/**
 * The Plugins page, in three tabs. Library: the website's plugins, to install. Default Plugins: the app's own tools (the
 * core plugins). Installed Plugins: the plugins folder. The last two show each plugin with its check (will it load, and
 * what it adds), turned on and off (with a warning the first times) and reloaded.
 */
export function renderPlugins(root: HTMLElement, args?: PageArgs): PageInstance {
  const status = h('span', { class: 'muted' })

  const button: ButtonMaker = (icon, label, onClick, kind = '') => {
    const btn = h('button', { class: `btn ${kind}` }, fa(icon), label)
    btn.addEventListener('click', async () => {
      btn.disabled = true
      try {
        await onClick()
      } catch (err) {
        toast(errorMessage(err), 'error')
      } finally {
        btn.disabled = false
      }
    })
    return btn
  }

  const defaults = h('div', { class: 'plugin-list' })
  const installed = h('div', { class: 'plugin-list' })
  const library = pluginLibrary(
    button,
    async (id, name) => void (await turnOn(id, name)),
    () => draw()
  )
  const panes: Record<TabId, HTMLElement[]> = {
    library: [library.el],
    default: [
      h(
        'p',
        { class: 'muted plugins-intro' },
        "The app's own tools. Turn one off and its page goes. Their query sets and settings are on the Settings page."
      ),
      defaults
    ],
    installed: [
      h(
        'p',
        { class: 'callout' },
        fa(faTriangleExclamation),
        ' Plugins run inside the app with full access, databases included. Only turn on plugins you trust. ',
        'A plugin is a folder with a plugin.json and a script; "New Plugin" makes one to start from. ',
        'Saving a file of a plugin reloads it.'
      ),
      installed
    ]
  }

  const body = h('div', { class: 'page-body plugins-page' })
  let open: TabId = 'library'
  const tabs = createTabs([...TABS], (id) => show(id as TabId))
  const show = (id: TabId): void => {
    open = id
    tabs.select(id)
    localStorage.setItem(TAB_KEY, id)
    body.replaceChildren(...panes[id])
    body.scrollTo(0, 0)
    draw()
  }

  root.replaceChildren(
    pageHeader(
      faPuzzlePiece,
      'Plugins',
      status,
      h('span', { class: 'spacer' }),
      button(faBug, 'DevTools', () => window.api.plugins.devTools()),
      button(faFolderOpen, 'Open Plugins Folder', () => window.api.plugins.openFolder()),
      button(faArrowsRotate, 'Refresh', async () => {
        await loadPlugins()
        await Promise.all([checkAll(), library.load(true)])
      }),
      button(faPlus, 'New Plugin', async () => newPlugin(() => show('installed')), 'primary')
    ),
    tabs.el,
    body
  )

  const draw = (): void => {
    const all = pluginStates()
    const core = all.filter((s) => s.info.core)
    const own = all.filter((s) => !s.info.core)
    const running = (states: PluginState[]): number => states.filter((s) => s.status === 'active').length
    const updates = library.plugins().filter((p) => p.newer && !p.needsApp)
    tabs.mark('installed', { dirty: updates.length > 0, error: own.some((s) => s.status === 'error') })
    if (open === 'library') {
      const count = library.plugins().length
      status.textContent = count ? `${count} on the website` : ''
      library.draw()
    } else if (open === 'default') {
      status.textContent = `${running(core)} of ${core.length} on`
      defaults.replaceChildren(...core.map((s) => card(s, button)))
    } else {
      status.textContent = own.length ? `${own.length} installed, ${running(own)} running` : ''
      installed.replaceChildren(
        ...(own.length
          ? own.map((s) => card(s, button, updateButton(updates.find((p) => p.id === s.info.id))))
          : [
              h(
                'div',
                { class: 'plugins-none' },
                h('p', { class: 'muted' }, 'No plugins installed yet. Get one from the library, or make your own.'),
                button(faStore, 'Open the Library', async () => show('library'))
              )
            ])
      )
    }
  }

  const updateButton = (plugin?: LibraryPlugin): HTMLElement | null =>
    plugin
      ? button(
          faDownload,
          `Update to ${plugin.version}`,
          async () => askToUpdatePlugin(plugin, () => void library.load()),
          'primary'
        )
      : null

  const checkAll = async (): Promise<void> => {
    await Promise.all(pluginStates().map((s) => checkPlugin(s.info.id)))
  }

  // A plugin installed, updated or removed (also by hand, in the folder): the library compares again.
  const versions = (): string =>
    pluginStates()
      .map((s) => `${s.info.id}:${s.info.manifest?.version}`)
      .join()
  let known = versions()
  const stop = watchPlugins(() => {
    if (known !== (known = versions())) void library.load()
    draw()
  })
  show(TABS.find((t) => t.id === (args?.tab ?? localStorage.getItem(TAB_KEY)))?.id ?? 'library')
  void loadPlugins().then(checkAll)
  void library.load()
  return { dispose: stop }
}

/** Asks and turns a plugin on. False when it stays off; why is shown. */
async function turnOn(id: string, name: string): Promise<boolean> {
  try {
    const refused = await window.api.plugins.refusal(id)
    if (refused) throw new SubscribersOnly(refused)
    if (!(await confirmEnable(name)) || !(await mayTurnOn(id))) return false
    await setPluginEnabled(id, true)
    return true
  } catch (err) {
    if (err instanceof SubscribersOnly) void subscribersOnly(err.message)
    else showProblems(name, errorMessage(err))
    return false
  }
}

function card(state: PluginState, button: ButtonMaker, update: HTMLElement | null = null): HTMLElement {
  const { info } = state
  const m = info.manifest
  const id = info.id
  const toggle = h('input', { type: 'checkbox', class: 'switch', role: 'switch' })
  toggle.checked = info.enabled
  toggle.disabled = !m
  toggle.addEventListener('change', () => {
    const on = toggle.checked
    toggle.disabled = true
    void (async () => {
      try {
        if (on && !info.core) toggle.checked = await turnOn(id, m?.name ?? id)
        else await setPluginEnabled(id, on)
      } catch (err) {
        toggle.checked = !on
        showProblems(m?.name ?? id, errorMessage(err))
      } finally {
        toggle.disabled = false
      }
    })()
  })

  const log = state.log.length
    ? h(
        'details',
        { class: 'plugin-log' },
        h('summary', {}, `Log (${state.log.length})`),
        h('pre', {}, state.log.join('\n'))
      )
    : null

  return h(
    'section',
    { class: `panel plugin-card ${state.status}` },
    h(
      'header',
      { class: 'panel-header' },
      info.core ? fa(faStar, 'core-star') : null,
      h('strong', {}, m?.name ?? id),
      m
        ? h(
            'span',
            { class: 'muted' },
            `${info.core ? m.version : `v${m.version}`}${m.author ? ` · ${m.author}` : ''} · ${id}`
          )
        : null,
      h('span', { class: 'spacer' }),
      h('span', { class: `chip plugin-status ${state.status}` }, STATUS_TEXT[state.status]),
      update,
      button(faClipboardCheck, 'Check', () => checkPlugin(id)),
      button(faRotateRight, 'Reload', () => reloadPlugin(id)),
      ...(info.core
        ? []
        : [
            button(faFileCode, 'Update Types', async () => {
              await window.api.plugins.writeTypes(id)
              toast('core.d.ts and the types folder were written again.', 'success')
            }),
            button(faFolderOpen, 'Folder', () => window.api.plugins.openFolder(id)),
            button(faTrash, 'Uninstall', async () => askToUninstallPlugin(id, m?.name ?? id), 'danger-text')
          ]),
      h(
        'label',
        { class: 'plugin-toggle', title: info.enabled ? 'On: click to turn it off' : 'Off: click to turn it on' },
        toggle
      )
    ),
    h(
      'div',
      { class: 'panel-body plugin-body' },
      m?.description ? h('p', {}, m.description) : null,
      state.status === 'error' && state.error ? h('p', { class: 'plugin-error' }, state.error) : null,
      !m && info.error ? h('p', { class: 'plugin-error' }, info.error) : null,
      checkView(state),
      log
    )
  )
}

/** The last check: ready / warnings / won't load, the problems, and what the plugin adds. */
function checkView(state: PluginState): HTMLElement | null {
  if (state.checking && !state.check)
    return h('div', { class: 'plugin-check muted' }, fa(faSpinner, 'fa-spin'), ' Checking…')
  const check = state.check
  if (!check) return null
  const verdict = check.errors.length
    ? h('div', { class: 'plugin-verdict error' }, fa(faCircleXmark), " Won't load")
    : check.warnings.length
      ? h('div', { class: 'plugin-verdict warn' }, fa(faTriangleExclamation), ' Loads, with warnings')
      : h('div', { class: 'plugin-verdict ok' }, fa(faCircleCheck), ' Ready')
  const added = state.status === 'active' && state.added.length ? state.added : check.added
  return h(
    'div',
    { class: 'plugin-check' },
    verdict,
    ...check.errors.map((e) => h('pre', { class: 'plugin-problem error' }, e)),
    ...check.warnings.map((w) => h('pre', { class: 'plugin-problem warn' }, w)),
    check.stoppedAt
      ? h(
          'p',
          { class: 'muted' },
          `The check stopped at ${check.stoppedAt.replace(" isn't run during a check", '')}, called at the top level of the script. `,
          'Everything before it is checked; move data calls into callbacks to check the rest.'
        )
      : null,
    added.length ? h('p', { class: 'plugin-adds muted' }, `Adds: ${added.join(' · ')}`) : null
  )
}

/** The warning before turning a plugin on, until "Don't ask again". Resolves true to go ahead. */
async function confirmEnable(name: string): Promise<boolean> {
  const settings = await window.api.settings.get()
  if (!settings.plugins.warnOnEnable) return true
  const dontAsk = h('input', { type: 'checkbox' })
  return new Promise((resolve) => {
    openModal({
      title: `Turn on "${name}"?`,
      icon: faTriangleExclamation,
      width: 460,
      body: h(
        'p',
        {},
        'Plugins run with full access to Oath Forge and your databases: they can read, change and delete anything. Only turn on plugins you trust.'
      ),
      footerStart: h('label', { class: 'check muted' }, dontAsk, h('span', {}, "Don't ask again")),
      onCancel: () => resolve(false),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve(false) },
        {
          label: 'Turn On',
          kind: 'primary',
          onClick: async () => {
            if (dontAsk.checked) {
              const current = await window.api.settings.get()
              await window.api.settings.update('plugins', { ...current.plugins, warnOnEnable: false })
            }
            resolve(true)
          }
        }
      ]
    })
  })
}

function showProblems(name: string, message: string): void {
  openModal({
    title: `"${name}" can't be turned on`,
    icon: faCircleXmark,
    width: 560,
    body: h('pre', { class: 'plugin-problem error' }, message),
    buttons: [{ label: 'OK', kind: 'primary', onClick: () => {} }]
  })
}

/** The three kinds of plugin "New Plugin" starts from. */
const KINDS = [
  {
    kind: 'editor',
    icon: faTable,
    title: 'Editor Page',
    text: 'A page of its own under Plugins, like Items or Creatures: a list, tabs, New, Duplicate, Delete and Save. Starts as an editor for page_text (book pages).'
  },
  {
    kind: 'window',
    icon: faWindowRestore,
    title: 'Editor in Its Own Window',
    text: 'The same editor page, but its sidebar item opens it in a separate window, so it can sit beside the app.'
  },
  {
    kind: 'extend',
    icon: faPenToSquare,
    title: 'Add to an Existing Tool',
    text: 'Adds a tab, a header button, a check, a before-save hook and a list column to one of the app’s editors (Items, Creatures, Quests…), with an example made for it.'
  }
] as const

/** Asks for a name and a kind, and makes a plugin from that template (turned on). */
function newPlugin(made: () => void): void {
  const name = h('input', { type: 'text', placeholder: 'My tool' })
  const target = h('select', {}, ...EXTEND_TARGETS.map((t) => h('option', { value: t.page }, t.title)))
  const targetRow = h('label', { class: 'new-plugin-target' }, 'The tool it adds to', target)
  let kind: (typeof KINDS)[number]['kind'] = 'editor'
  const cards = KINDS.map((k) => {
    const radio = h('input', { type: 'radio', name: 'plugin-kind', value: k.kind })
    radio.checked = k.kind === kind
    const card = h(
      'label',
      { class: 'new-plugin-kind' },
      radio,
      fa(k.icon),
      h('div', {}, h('strong', {}, k.title), h('p', { class: 'muted' }, k.text))
    )
    radio.addEventListener('change', () => {
      kind = k.kind
      targetRow.hidden = kind !== 'extend'
      cards.forEach((c) => c.classList.toggle('selected', c === card))
    })
    return card
  })
  cards[0]!.classList.add('selected')
  targetRow.hidden = true

  openModal({
    title: 'New Plugin',
    icon: faPlus,
    width: 560,
    body: h(
      'div',
      { class: 'form-col' },
      h('label', {}, 'Name', name),
      h('div', { class: 'new-plugin-kinds' }, ...cards),
      targetRow,
      h(
        'p',
        { class: 'muted' },
        'Makes a folder in the plugins folder with plugin.json, plugin.js (a working example to change), and the API types, turns it on and opens the folder. Saving plugin.js reloads it.'
      )
    ),
    buttons: [
      { label: 'Cancel', kind: 'ghost', onClick: () => {} },
      {
        label: 'Create',
        kind: 'primary',
        onClick: async () => {
          if (!name.value.trim()) throw new Error('Give it a name.')
          const template: PluginTemplate = kind === 'extend' ? { kind, page: target.value as ExtendTarget } : { kind }
          const id = await window.api.plugins.create(name.value, template)
          await loadPlugins()
          made()
          if (!(await confirmEnable(name.value.trim()))) return
          await setPluginEnabled(id, true)
          void window.api.plugins.openFolder(id)
        }
      }
    ]
  })
  setTimeout(() => name.focus())
}
