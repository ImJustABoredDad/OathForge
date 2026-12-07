import { faCircle, faCircleCheck, faFolderOpen, faStop, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import type { RecordingState } from '@shared/recording'
import { plural } from '@shared/text'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { openModal } from './modal'
import { toast } from './toast'

/**
 * The Record button at the right of every page header: records the SQL that changes the world
 * database (Save, New, Delete… on any page, plugins included) until it's pressed again, then
 * writes it to a session_<date>_<time> folder in the sessions folder (Settings → MySQL).
 */

let state: RecordingState = { recording: false, startedAt: null, statements: 0 }
const buttons = new Set<HTMLButtonElement>()
let ticker = 0

void window.api.recording.state().then(apply)
window.api.recording.onChange(apply)

function apply(next: RecordingState): void {
  state = next
  clearInterval(ticker)
  if (state.recording) ticker = window.setInterval(drawAll, 1000)
  drawAll()
}

function drawAll(): void {
  for (const b of buttons) {
    if (!b.isConnected) buttons.delete(b)
    else draw(b)
  }
}

function elapsed(): string {
  const s = Math.max(0, Math.floor((Date.now() - (state.startedAt ?? Date.now())) / 1000))
  const p = (n: number): string => String(n).padStart(2, '0')
  return s >= 3600
    ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`
    : `${Math.floor(s / 60)}:${p(s % 60)}`
}

function draw(b: HTMLButtonElement): void {
  b.classList.toggle('recording', state.recording)
  if (state.recording) {
    b.replaceChildren(fa(faStop), `Stop · ${elapsed()} · ${plural(state.statements, 'change')}`)
    b.title = 'Recording every change to the world database. Click to stop and write the session folder.'
  } else {
    b.replaceChildren(fa(faCircle, 'record-dot'), 'Record')
    b.title =
      'Record the SQL of every change you make (Save, New, Delete… on any page) until you stop; ' +
      'stopping writes it as .sql files to a new session folder, ready to share.'
  }
}

/** Whether a session is being recorded now. */
export function isRecording(): boolean {
  return state.recording
}

/** Stops recording and writes the session; shows where it went. */
export async function stopRecording(): Promise<void> {
  const result = await window.api.recording.stop()
  if (!result.folder) {
    toast('Recording stopped. Nothing was changed while recording, so no files were written.', 'info')
    return
  }
  const folder = result.folder
  openModal({
    title: 'Session Saved',
    icon: faCircleCheck,
    width: 520,
    body: h(
      'div',
      { class: 'form-col' },
      h('p', {}, `${plural(result.statements, 'statement')} written to ${result.files.join(', ')} in:`),
      h('pre', { class: 'record-folder' }, folder)
    ),
    buttons: [
      {
        label: 'Open Folder',
        icon: faFolderOpen,
        kind: 'ghost',
        onClick: () => window.api.recording.openFolder(folder)
      },
      { label: 'OK', kind: 'primary', onClick: () => {} }
    ]
  })
}

/** A Record / Stop button (every page header gets one). */
export function recordButton(): HTMLButtonElement {
  const b = h('button', { class: 'btn record-btn' })
  b.addEventListener('click', async () => {
    b.disabled = true
    try {
      if (state.recording) await stopRecording()
      else await window.api.recording.start()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      b.disabled = false
    }
  })
  buttons.add(b)
  draw(b)
  return b
}

/**
 * Closing the app while recording: asks to stop first (Stop and close writes the session, then
 * closes). Resolves true when the window may close.
 */
export function confirmCloseWhileRecording(): Promise<boolean> {
  return new Promise((resolve) => {
    openModal({
      title: 'A session is being recorded',
      icon: faTriangleExclamation,
      width: 480,
      body: h(
        'p',
        {},
        `Recording has run for ${elapsed()} and holds ${plural(state.statements, 'change')}. `,
        'Stop it first, so the session is written to its folder; closing now would lose it.'
      ),
      onCancel: () => resolve(false),
      buttons: [
        { label: 'Keep Recording', kind: 'ghost', onClick: () => resolve(false) },
        {
          label: 'Stop, Save and Close',
          icon: faStop,
          kind: 'primary',
          onClick: async () => {
            // Written before the window closes (a failure keeps the dialog open with the error).
            await window.api.recording.stop()
            resolve(true)
          }
        }
      ]
    })
  })
}
