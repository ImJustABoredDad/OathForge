import { faCrown, faDownload } from '@fortawesome/free-solid-svg-icons'
import { ACCOUNT_PAGE } from '@shared/account'
import type { LibraryPlugin } from '@shared/plugin-store'
import { h } from '../lib/dom'
import { logIn } from './account'
import { openModal } from './modal'
import { toast } from './toast'

/** Says that a plugin is only for subscribers. `reason` is the website's. */
export async function subscribersOnly(reason: string): Promise<void> {
  const account = await window.api.account.get()
  openModal({
    title: 'Subscribers Only',
    icon: faCrown,
    width: 440,
    body: h('p', {}, reason),
    buttons: [
      { label: 'Close', kind: 'ghost', onClick: () => {} },
      account
        ? { label: 'Your Account on the Website', kind: 'primary', onClick: () => void window.open(ACCOUNT_PAGE) }
        : { label: 'Log In', kind: 'primary', onClick: logIn }
    ]
  })
}

/** Asks, then puts the website's version of a plugin in place. A plugin that is on starts again with it. */
export function askToUpdatePlugin(offer: LibraryPlugin, done: () => void): void {
  openModal({
    title: `Update ${offer.name}`,
    icon: faDownload,
    width: 520,
    body: h(
      'div',
      { class: 'update-body' },
      h('p', {}, `Version ${offer.version} is out. You have ${offer.installed ?? 'none'}.`),
      offer.notes ? h('div', { class: 'update-notes' }, offer.notes) : null,
      h(
        'p',
        { class: 'muted' },
        'Its settings and the files you added to its folder are kept. Changes you made to its own files are replaced.'
      )
    ),
    buttons: [
      { label: 'Not Now', kind: 'ghost', onClick: () => {} },
      {
        label: 'Update',
        kind: 'primary',
        onClick: async () => {
          await window.api.plugins.update(offer.id)
          toast(`${offer.name} was updated to ${offer.version}.`, 'success')
          done()
        }
      }
    ]
  })
}
