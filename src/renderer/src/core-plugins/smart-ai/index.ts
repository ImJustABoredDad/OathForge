import type { Dispose } from '@shared/plugin-api'
import { APP_VERSION } from '../../../../app-version'
import type { PageDef } from '../../pages'
import { createPluginApi } from '../../plugins/api'
import { h } from '../../lib/dom'
import { navigate } from '../../lib/navigation'
import { currentVersion } from '../../plugins/versions'
import { createSmartAiEditor } from './editor.js'
import { useServer } from './smart-meta.js'

const id = 'smart-ai'
const pageId = 'smart-ai.scripts'
let renderEditor: PageDef['render'] | undefined

export const renderSmartAi: PageDef['render'] = (root, args) => renderEditor?.(root, args)

export function activateSmartAi(): Dispose {
  const disposers: Dispose[] = []
  const stops: Dispose[] = []
  const manifest = {
    id,
    name: 'Smart AI',
    version: 'built in',
    description: 'Edit and validate SmartAI scripts.',
    author: 'Oath Forge',
    main: '',
    minAppVersion: APP_VERSION
  }
  const api = createPluginApi({
    manifest,
    base: import.meta.url,
    mode: 'live',
    track(dispose) {
      disposers.push(dispose)
      return dispose
    },
    added: [],
    report: { errors: [], warnings: [] },
    log: (line) => console.info(line),
    onStop: (stop) => stops.push(stop)
  })
  const dispose = () => {
    renderEditor = undefined
    for (const stop of stops.reverse()) stop()
    for (const remove of disposers.reverse()) remove()
  }
  try {
    // Changing the game version reloads the window, so one look is enough.
    useServer(currentVersion())
    renderEditor = createSmartAiEditor(api)
    // The map editor's selection panel: open the selected spawn's script, or start one.
    api.ui.addToSlot('map.selection', (root, selection) => {
      const type = selection.kind === 'creature' ? 0 : 1
      const noun = selection.kind === 'creature' ? 'creature' : 'game object'
      const { entry, guid } = selection
      const button = h(
        'button',
        { type: 'button', class: 'btn small', disabled: true, title: 'Looking for a SmartAI script…' },
        api.ui.icon('bolt'),
        'Smart AI…'
      )
      root.append(button)

      const hasScript = async (owner: number): Promise<boolean> => {
        const rows = (await api.database.queries.run('smart-ai.scripts.exists', [type, owner])) as {
          n: number | string
        }[]
        return Number(rows[0]?.n) > 0
      }
      void (async () => {
        try {
          // The server runs a spawn's own script (negative guid) instead of its template's.
          const spawnScript = guid > 0 && (await hasScript(-guid))
          const exists = spawnScript || (await hasScript(entry))
          button.replaceChildren(api.ui.icon('bolt'), exists ? 'Open Smart AI Script' : 'Create Smart AI Script')
          button.title = spawnScript
            ? `Open the script of this spawn (guid ${guid})`
            : exists
              ? `Open the script of this ${noun}'s template (${entry})`
              : `This ${noun} has no SmartAI script. Start one for its template (${entry}).`
          button.onclick = () =>
            navigate(pageId, { type, entry: spawnScript ? -guid : entry, createIfMissing: !exists })
          button.disabled = false
        } catch {
          button.replaceChildren(api.ui.icon('bolt'), 'Smart AI unavailable')
          button.title = `Couldn't read smart_scripts for this ${noun}.`
        }
      })()
    })
    for (const [page, type, owner] of [
      ['creatures', 0, 'creature'],
      ['gameobjects', 1, 'game object']
    ] as const) {
      api.editors.addButton(page, {
        label: 'Smart AI',
        icon: 'bolt',
        title: `Open this ${owner}'s SmartAI script`,
        onClick: (editor) => navigate(pageId, { type, entry: editor.entry })
      })
    }
  } catch (error) {
    dispose()
    throw error
  }
  return dispose
}
