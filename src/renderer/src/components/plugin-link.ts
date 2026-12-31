import { faDownload } from '@fortawesome/free-solid-svg-icons'
import type { LibraryPlugin } from '@shared/plugin-store'
import { errorMessage, h } from '../lib/dom'
import { navigate } from '../lib/navigation'
import { openModal } from './modal'
import { askToUpdatePlugin, installPlugin } from './plugin-store'
import { toast } from './toast'

const openLibrary = (): void => navigate('plugins', { tab: 'library' })

/** One question at a time, however often a website opens the link. */
let asking = false

/** The website's Install button opened the app: asks, then installs that plugin. Call at startup and at each link. */
export async function followPluginLink(): Promise<void> {
  const id = await window.api.plugins.linked()
  if (!id || asking) return
  asking = true
  try {
    const plugin = (await window.api.plugins.library(true)).find((p) => p.id === id)
    if (!plugin) toast('The website doesn’t offer that plugin.', 'error')
    else if (plugin.needsApp && (plugin.installed === null || plugin.newer))
      toast(`${plugin.name} ${plugin.version} needs Oath Forge ${plugin.needsApp}. Update the app first.`, 'error')
    else if (plugin.installed === null) await ask(plugin)
    else if (plugin.newer) askToUpdatePlugin(plugin, openLibrary)
    else {
      toast(`${plugin.name} is already installed.`, 'info')
      openLibrary()
    }
  } catch (err) {
    toast(errorMessage(err), 'error')
  } finally {
    asking = false
  }
}

/** Resolves when the question is answered (and the plugin installed). */
function ask(plugin: LibraryPlugin): Promise<void> {
  return new Promise((resolve) => {
    openModal({
      title: `Install ${plugin.name}?`,
      icon: faDownload,
      width: 480,
      body: h(
        'div',
        { class: 'update-body' },
        h('p', {}, plugin.description),
        h(
          'p',
          { class: 'muted' },
          [
            `Version ${plugin.version}`,
            plugin.author && `By ${plugin.author}`,
            plugin.category === 'third-party' && 'Third party, not made by Oath Forge'
          ]
            .filter(Boolean)
            .join(' · ')
        ),
        h('p', { class: 'muted' }, 'It is downloaded from the Oath Forge website and stays off until you turn it on.')
      ),
      onCancel: resolve,
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve() },
        {
          label: 'Install',
          kind: 'primary',
          onClick: async () => {
            if (await installPlugin(plugin)) openLibrary()
            resolve()
          }
        }
      ]
    })
  })
}
