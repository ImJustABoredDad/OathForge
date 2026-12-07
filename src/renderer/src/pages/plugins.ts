import {
  faArrowsRotate,
  faBug,
  faCircleCheck,
  faCircleXmark,
  faClipboardCheck,
  faFileCode,
  faFileExport,
  faFolderOpen,
  faPenToSquare,
  faPlus,
  faPuzzlePiece,
  faRotateRight,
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
import { infoTip } from '../components/info-tip'
import { plural } from '@shared/text'
import type { PluginQuerySetGroup } from '@shared/queries'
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
    const states = pluginStates()
    const running = states.filter((s) => s.status === 'active').length
    status.textContent = states.length ? `${states.length} found, ${running} running` : ''
    list.replaceChildren(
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
    void fillQuerySets(list)
  }

  const checkAll = async (): Promise<void> => {
    await Promise.all(pluginStates().map((s) => checkPlugin(s.info.id)))
  }

  const stop = watchPlugins(draw)
  draw()
  void loadPlugins().then(checkAll)
  return { dispose: stop }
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
        if (on && !(await confirmEnable(m?.name ?? id))) {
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
      h('strong', {}, m?.name ?? id),
      m ? h('span', { class: 'muted' }, `v${m.version}${m.author ? ` · ${m.author}` : ''} · ${id}`) : null,
      h('span', { class: 'spacer' }),
      h('span', { class: `chip plugin-status ${state.status}` }, STATUS_TEXT[state.status]),
      button(faClipboardCheck, 'Check', () => checkPlugin(id)),
      button(faRotateRight, 'Reload', () => reloadPlugin(id)),
      button(faFileCode, 'Update Types', async () => {
        await window.api.plugins.writeTypes(id)
        toast('core.d.ts and the types folder were written again.', 'success')
      }),
      button(faFolderOpen, 'Folder', () => window.api.plugins.openFolder(id)),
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
      h('div', { class: 'plugin-query-sets', 'data-plugin': id }),
      log
    )
  )
}

/** Fills each card's query set row for the plugins that ship query sets (none: the card shows no row). */
async function fillQuerySets(list: HTMLElement): Promise<void> {
  let groups: PluginQuerySetGroup[] = []
  try {
    groups = await window.api.plugins.querySets()
  } catch {
    return
  }
  for (const group of groups) {
    const slot = [...list.querySelectorAll<HTMLElement>('.plugin-query-sets')].find(
      (el) => el.dataset.plugin === group.pluginId
    )
    slot?.replaceChildren(...querySetRow(group, () => void fillQuerySets(list)))
  }
}

/** One plugin's query set: pick the set it runs its SQL from (kept at once), copy the default to edit. */
function querySetRow(group: PluginQuerySetGroup, redraw: () => void): HTMLElement[] {
  const fallback = group.sets.find((x) => x.isDefault)?.id ?? group.sets[0]!.id
  const select = h(
    'select',
    { 'aria-label': 'Query set' },
    ...group.sets.map((x) =>
      h(
        'option',
        { value: x.id },
        x.name +
          (x.isDefault ? ' (default)' : '') +
          (x.error ? ' (can’t be used)' : ` · ${plural(x.statements, 'statement')}`)
      )
    )
  )
  select.value = group.selected
  const note = h('span', { class: 'muted' })
  const showProblem = (): void => {
    const problem = group.sets.find((x) => x.id === select.value)?.error
    note.textContent = problem ? `${problem} The default set is used.` : ''
  }
  showProblem()
  select.addEventListener('change', async () => {
    try {
      const current = (await window.api.settings.get()).pluginQueries
      const selected = { ...current.selected }
      // The default set is the absence of a choice, so the file stays free of it.
      if (select.value === fallback) delete selected[group.pluginId]
      else selected[group.pluginId] = select.value
      await window.api.settings.update('pluginQueries', { selected })
      showProblem()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  })
  const copy = h(
    'button',
    {
      class: 'btn',
      title:
        'Writes a copy of the default set to custom.sql in the plugin’s queries folder, to change for another server'
    },
    fa(faFileExport),
    'Make a Copy to Edit'
  )
  copy.addEventListener('click', async () => {
    try {
      const file = await window.api.plugins.copyQuerySet(group.pluginId)
      toast(`Written to ${file}. Pick it in the list to use it.`, 'success')
      void window.api.plugins.openQueryFolder(group.pluginId)
      redraw()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  })
  const folder = h(
    'button',
    { class: 'btn', title: 'Open the plugin’s queries folder' },
    fa(faFolderOpen),
    'Query Folder'
  )
  folder.addEventListener('click', () => void window.api.plugins.openQueryFolder(group.pluginId))
  return [
    h('label', {}, 'Query set', select),
    copy,
    folder,
    infoTip(
      'Query sets',
      'The SQL this plugin runs, one file per server. The default set is written for TrinityCore 3.3.5.\n\nFor another server, make a copy, change the statements that differ and pick the copy: a statement it leaves out is taken from the default set. Saved changes to a set file are used right away.'
    ),
    note
  ]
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
        'Makes a folder in the plugins folder with plugin.json, plugin.js (a working example to change), the API types and a README, turns it on and opens the folder. Saving plugin.js reloads it.'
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
