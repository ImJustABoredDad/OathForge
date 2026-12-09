import {
  faArrowsRotate,
  faBug,
  faCircleCheck,
  faCircleXmark,
  faClipboardCheck,
  faFileCode,
  faFolderOpen,
  faPenToSquare,
  faPlus,
  faPuzzlePiece,
  faRotateRight,
  faStar,
  faSpinner,
  faTable,
  faTriangleExclamation,
  faWindowRestore
} from '@fortawesome/free-solid-svg-icons'
import { openModal } from '../components/modal'
import { pageHeader } from '../components/page-header'
import { toast } from '../components/toast'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import {
  checkPlugin,
  loadPlugins,
  pluginStates,
  reloadPlugin,
  setPluginEnabled,
  watchPlugins,
  type PluginState
} from '../plugins/loader'
import { EXTEND_TARGETS, type ExtendTarget, type PluginTemplate } from '@shared/plugins'
import type { PageInstance } from '.'

const STATUS_TEXT: Record<PluginState['status'], string> = {
  off: 'Off',
  loading: 'Starting…',
  active: 'Running',
  error: 'Failed'
}

type ButtonMaker = (icon: typeof faPlus, label: string, onClick: () => Promise<unknown>, kind?: string) => HTMLElement

/**
 * The Plugins page: every plugin in the plugins folder, with its check (will it load, and what
 * it adds), turned on and off (with a warning the first times), reloaded, created.
 */
export function renderPlugins(root: HTMLElement): PageInstance {
  const list = h('div', { class: 'plugin-list' })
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

  root.replaceChildren(
    pageHeader(
      faPuzzlePiece,
      'Plugins',
      status,
      h('span', { class: 'spacer' }),
      button(faBug, 'DevTools', () => window.api.plugins.devTools()),
      button(faFolderOpen, 'Open Plugins Folder', () => window.api.plugins.openFolder()),
      button(faArrowsRotate, 'Look for plugins', async () => {
        await loadPlugins()
        await checkAll()
      }),
      button(faPlus, 'New Plugin', async () => newPlugin(), 'primary')
    ),
    h(
      'div',
      { class: 'page-body plugins-page' },
      h(
        'p',
        { class: 'callout' },
        fa(faTriangleExclamation),
        ' Plugins run inside the app with full access, databases included. Only turn on plugins you trust. ',
        'A plugin is a folder with a plugin.json and a script; "New Plugin" makes one to start from. ',
        'Saving a file of a plugin reloads it.'
      ),
      list
    )
  )

  const draw = (): void => {
    const all = pluginStates()
    const core = all.filter((s) => s.info.core)
    const states = all.filter((s) => !s.info.core)
    const running = all.filter((s) => s.status === 'active').length
    status.textContent = all.length ? `${all.length} found, ${running} running` : ''
    list.replaceChildren(
      coreSection(core, button),
      ...(states.length
        ? states.map((s) => card(s, button))
        : [
            h(
              'p',
              { class: 'muted' },
              'No plugins yet. Press "New Plugin" to make one, or put one in the plugins folder.'
            )
          ])
    )
  }

  const checkAll = async (): Promise<void> => {
    await Promise.all(pluginStates().map((s) => checkPlugin(s.info.id)))
  }

  const stop = watchPlugins(draw)
  draw()
  void loadPlugins().then(checkAll)
  return { dispose: stop }
}

const CORE_OPEN_KEY = 'oathforge.corePluginsOpen'

/** The core plugins (the app's own tools) in a section of their own that folds; each is a card like any plugin's. */
function coreSection(states: PluginState[], button: ButtonMaker): HTMLElement {
  let open = true
  try {
    open = localStorage.getItem(CORE_OPEN_KEY) !== 'closed'
  } catch {
    // No storage: open.
  }
  const running = states.filter((s) => s.status === 'active').length
  const details = h(
    'details',
    { class: 'core-plugins' },
    h(
      'summary',
      {},
      fa(faStar, 'core-star'),
      h('strong', {}, ' Core plugins'),
      h('span', { class: 'muted' }, ` · ${running} of ${states.length} on · the app's own tools: turn one off and its page goes. Their query sets and settings are on the Settings page`)
    ),
    h('div', { class: 'plugin-list' }, ...states.map((s) => card(s, button)))
  )
  details.open = open
  details.addEventListener('toggle', () => {
    try {
      localStorage.setItem(CORE_OPEN_KEY, details.open ? 'open' : 'closed')
    } catch {
      // Not remembered.
    }
  })
  return details
}

function card(state: PluginState, button: ButtonMaker): HTMLElement {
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
        if (on && !info.core && !(await confirmEnable(m?.name ?? id))) {
          toggle.checked = false
          return
        }
        await setPluginEnabled(id, on)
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
      m ? h('span', { class: 'muted' }, `${info.core ? m.version : `v${m.version}`}${m.author ? ` · ${m.author}` : ''} · ${id}`) : null,
      h('span', { class: 'spacer' }),
      h('span', { class: `chip plugin-status ${state.status}` }, STATUS_TEXT[state.status]),
      button(faClipboardCheck, 'Check', () => checkPlugin(id)),
      button(faRotateRight, 'Reload', () => reloadPlugin(id)),
      ...(info.core
        ? []
        : [
            button(faFileCode, 'Update Types', async () => {
              await window.api.plugins.writeTypes(id)
              toast('core.d.ts and the types folder were written again.', 'success')
            }),
            button(faFolderOpen, 'Folder', () => window.api.plugins.openFolder(id))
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
function newPlugin(): void {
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
          if (!(await confirmEnable(name.value.trim()))) return
          await setPluginEnabled(id, true)
          void window.api.plugins.openFolder(id)
        }
      }
    ]
  })
  setTimeout(() => name.focus())
}
