import { faClockRotateLeft } from '@fortawesome/free-solid-svg-icons'
import type { PluginOffer } from '@shared/plugin-store'
import { APP_VERSION, oldPluginKey, olderSeries } from '../../../app-version'
import { errorMessage, h } from '../lib/dom'
import { loadPlugins, pluginStates, setPluginEnabled, waitsForUser, watchHeld } from '../plugins/loader'
import { openModal, type ModalButton } from './modal'
import { toast } from './toast'

/**
 * Plugins made for an older Oath Forge wait until the user says what to do with them: update (when the website has a
 * newer version), run anyway, or stay off. The loader holds them (loader.ts); this asks. And the plugins that update
 * by themselves, when the user ticked that box.
 */

/** A plugin the user is asked about. */
interface OldPlugin {
  id: string
  name: string
  version: string
  /** The series it was made for: "0.5". */
  series: string
  /** The website's newer version of it, when there is one for this app. */
  offer: PluginOffer | null
}

type Answer = 'update' | 'run' | 'off'

/** Done when the updates that run by themselves are: a plugin they bring up to date needs no question. */
let updating: Promise<void> = Promise.resolve()
let asking = false

/** Asks about each plugin that waits, now and later (one put in the folder by hand). The main window calls it once. */
export function askAboutOldPlugins(): void {
  watchHeld(() => void askHeld())
}

async function askHeld(): Promise<void> {
  if (asking) return // it looks again when it is answered
  asking = true
  try {
    for (;;) {
      await updating
      const ids = pluginStates()
        .filter((s) => s.status === 'held')
        .map((s) => s.info.id)
      if (!ids.length) return
      await ask(await describe(ids))
    }
  } catch (err) {
    toast(errorMessage(err), 'error')
  } finally {
    asking = false
  }
}

/** Before a plugin is turned on: asks if it is an old one. False when it stays off. */
export async function mayTurnOn(id: string): Promise<boolean> {
  const info = pluginStates().find((s) => s.info.id === id)?.info
  if (!info || !(await waitsForUser(info))) return true
  return (await ask(await describe([id]))).get(id) !== 'off'
}

/** Installs the website's newer versions of the installed plugins, if the user ticked that box. */
export function updatePluginsByThemselves(): Promise<void> {
  updating = (async () => {
    if (!(await window.api.settings.get()).pluginUpdates.auto) return
    const done: string[] = []
    for (const offer of (await window.api.plugins.offers(true)).filter((o) => o.newer && !o.needsApp)) {
      try {
        await window.api.plugins.update(offer.id)
        done.push(`${offer.name} to ${offer.version}`)
      } catch (err) {
        console.warn(`The plugin ${offer.id} could not be updated by itself:`, errorMessage(err))
      }
    }
    if (!done.length) return
    await loadPlugins()
    toast(`Updated ${done.join(', ')}.`, 'success')
  })().catch((err) => console.warn('Could not look for plugin updates:', errorMessage(err)))
  return updating
}

async function describe(ids: string[]): Promise<OldPlugin[]> {
  let offers: PluginOffer[] = []
  try {
    offers = await window.api.plugins.offers()
  } catch (err) {
    console.warn('Could not look for plugin updates:', errorMessage(err)) // without internet it can still be run
  }
  return pluginStates().flatMap(({ info: { id, manifest } }) =>
    manifest && ids.includes(id)
      ? [
          {
            id,
            name: manifest.name,
            version: manifest.version,
            series: olderSeries(manifest.minAppVersion) ?? '',
            offer: offers.find((o) => o.id === id && o.newer && !o.needsApp) ?? null
          }
        ]
      : []
  )
}

/** Remembers that this version of the plugin may run in this Oath Forge. */
async function allow(id: string, version: string): Promise<void> {
  const { plugins } = await window.api.settings.get()
  const others = plugins.runOld.filter((key) => !key.startsWith(`${id}@`))
  await window.api.settings.update('plugins', { ...plugins, runOld: [...others, oldPluginKey(id, version)] })
}

async function carryOut(plugin: OldPlugin, answer: Answer): Promise<void> {
  if (answer === 'update' && plugin.offer) {
    await window.api.plugins.update(plugin.id)
    // The website's newest may be made for an older app as well: they have just agreed to it.
    await allow(plugin.id, plugin.offer.version)
    toast(`${plugin.name} was updated to ${plugin.offer.version}.`, 'success')
  } else if (answer === 'run') await allow(plugin.id, plugin.version)
  else if (pluginStates().find((s) => s.info.id === plugin.id)?.info.enabled) await setPluginEnabled(plugin.id, false)
}

/** One question for all of them. Resolves with what was done with each. */
function ask(plugins: OldPlugin[]): Promise<Map<string, Answer>> {
  const answers = new Map<string, Answer>()
  if (!plugins.length) return Promise.resolve(answers)
  return new Promise((resolve) => {
    const dontAsk = h('input', { type: 'checkbox' })
    const finish = async (choose: (plugin: OldPlugin) => Answer, remember: boolean): Promise<void> => {
      const failed: string[] = []
      for (const plugin of plugins) {
        if (answers.has(plugin.id)) continue // done before another one failed
        try {
          const answer = choose(plugin)
          await carryOut(plugin, answer)
          answers.set(plugin.id, answer)
        } catch (err) {
          failed.push(`${plugin.name}: ${errorMessage(err)}`)
        }
      }
      if (remember && dontAsk.checked) {
        const { pluginUpdates } = await window.api.settings.get()
        await window.api.settings.update('pluginUpdates', { ...pluginUpdates, askOld: false })
      }
      await loadPlugins()
      if (failed.length) throw new Error(failed.join('\n')) // the question stays open
      resolve(answers)
    }
    const cancel = (): Promise<void> => finish(() => 'off', false)

    const one = plugins.length === 1 ? plugins[0]! : null
    const choices = new Map<string, HTMLSelectElement>()
    const body = h('div', { class: 'update-body' })
    const buttons: ModalButton[] = [{ label: 'Cancel', kind: 'ghost', onClick: cancel }]
    if (one) {
      body.append(
        h(
          'p',
          {},
          `${one.name} ${one.version} was made for Oath Forge ${one.series}, and you have ${APP_VERSION}. It may have issues.`
        ),
        h(
          'p',
          { class: 'muted' },
          one.offer
            ? `Version ${one.offer.version} is available. Please update it if you can: your settings and saved data are kept.`
            : 'There is no newer version on our website right now. You can run it anyway, or leave it off.'
        )
      )
      buttons.push({
        label: 'Run Anyway',
        kind: one.offer ? undefined : 'primary',
        onClick: () => finish(() => 'run', true)
      })
      if (one.offer) buttons.push({ label: 'Update', kind: 'primary', onClick: () => finish(() => 'update', true) })
    } else {
      body.append(
        h(
          'p',
          {},
          `These plugins were made for an older Oath Forge than yours (${APP_VERSION}). They may have issues. Please update the ones you can: your settings and saved data are kept.`
        ),
        h(
          'div',
          { class: 'old-plugins' },
          ...plugins.map((p) => {
            const select = h(
              'select',
              { 'aria-label': `What to do with ${p.name}` },
              p.offer ? h('option', { value: 'update' }, `Update to ${p.offer.version}`) : null,
              h('option', { value: 'run' }, 'Run anyway'),
              h('option', { value: 'off' }, 'Turn off')
            )
            choices.set(p.id, select)
            return h(
              'label',
              { class: 'old-plugin' },
              h('span', {}, h('strong', {}, p.name), h('span', { class: 'muted' }, ` ${p.version}, for ${p.series}`)),
              select
            )
          })
        )
      )
      buttons.push({
        label: 'Continue',
        kind: 'primary',
        onClick: () => finish((p) => choices.get(p.id)!.value as Answer, true)
      })
    }

    openModal({
      title: one ? `${one.name} Is for an Older Oath Forge` : 'Plugins for an Older Oath Forge',
      icon: faClockRotateLeft,
      width: 540,
      body,
      footerStart: h('label', { class: 'check muted' }, dontAsk, h('span', {}, "Don't ask again")),
      onCancel: () =>
        void cancel().catch((err) => {
          toast(errorMessage(err), 'error')
          resolve(answers)
        }),
      buttons
    })
  })
}
