import { faDownload } from '@fortawesome/free-solid-svg-icons'
import { DOWNLOAD_PAGE, type UpdateInfo } from '@shared/updates'
import { errorMessage, h } from '../lib/dom'
import { openModal } from './modal'
import { toast } from './toast'

const megabytes = (bytes: number): string => `${Math.round(bytes / 1048576)} MB`

/**
 * When the app starts: says how the last update went, then looks for a newer version and asks whether to install it.
 * Without internet nothing is shown: the app works the same without updates.
 */
export async function offerUpdate(): Promise<void> {
  const last = await window.api.updates.finished()
  if (last?.error) toast(`Oath Forge ${last.version} could not be installed. ${last.error}`, 'error')
  else if (last) toast(`Oath Forge was updated to ${last.version}.`, 'success')
  try {
    const update = await window.api.updates.check()
    if (update) askToUpdate(update)
  } catch (err) {
    console.warn('Could not look for updates:', errorMessage(err))
  }
}

function askToUpdate(update: UpdateInfo): void {
  const body = h(
    'div',
    { class: 'update-body' },
    h('p', {}, `Oath Forge ${update.version} is out. You have ${update.current}.`),
    update.notes ? h('div', { class: 'update-notes' }, update.notes) : null,
    h(
      'p',
      { class: 'muted' },
      update.canInstall
        ? `Updating downloads ${megabytes(update.size)} and restarts Oath Forge. Your settings, plugins, exports and changed query sets are kept.`
        : 'Oath Forge can’t change the files in its own folder, so download the new version from the website.'
    )
  )
  openModal({
    title: 'Update Available',
    icon: faDownload,
    body,
    width: 520,
    buttons: [
      { label: 'Not Now', kind: 'ghost', onClick: () => {} },
      update.canInstall
        ? { label: 'Update and Restart', kind: 'primary', onClick: () => install(update) }
        : { label: 'Open the Website', kind: 'primary', onClick: () => void window.open(DOWNLOAD_PAGE) }
    ]
  })
}

/** Downloads with a progress bar. The app closes by itself when it is done. */
function install(update: UpdateInfo): void {
  const fill = h('div', { class: 'progress-fill' })
  const label = h('p', {}, 'Starting the download…')
  let running = true
  const stop = window.api.updates.onProgress(({ phase, done, total }) => {
    fill.style.width = `${(done / total) * 100}%`
    label.textContent =
      phase === 'download'
        ? `Downloading ${megabytes(done)} of ${megabytes(total)}…`
        : 'Unpacking. Oath Forge restarts in a moment…'
  })
  const cancel = (): void => {
    if (running) void window.api.updates.cancel()
  }
  const modal = openModal({
    title: `Updating to ${update.version}`,
    icon: faDownload,
    body: h('div', { class: 'update-body' }, label, h('div', { class: 'progress' }, fill)),
    width: 520,
    onCancel: cancel,
    buttons: [{ label: 'Cancel', kind: 'ghost', onClick: cancel }]
  })
  window.api.updates
    .install()
    .then(() => (label.textContent = 'Restarting…'))
    .catch((err) => {
      modal.close()
      const reason = errorMessage(err)
      if (reason === 'The update was cancelled.') toast(reason)
      else toast(`The update could not be installed. ${reason}`, 'error')
    })
    .finally(() => {
      running = false
      stop()
    })
}
