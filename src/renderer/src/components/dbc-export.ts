import { faCircleCheck, faCircleXmark, faFileExport, faSpinner } from '@fortawesome/free-solid-svg-icons'
import type { DbcJob } from '@shared/dbc-database'
import { errorMessage, h } from '../lib/dom'
import { noteShown } from '../lib/log'
import { fa } from '../lib/icons'
import { confirmModal } from './modal'

export interface DbcExportOptions {
  /** The DBC database tables to export (`chartitles`…). */
  tables: string[]
  /** The files they become (`CharTitles.dbc`…), for the button and the messages. */
  files: string[]
  /** What the export is of, for the dialog: "title", "profession". */
  noun: string
  /** True while the open record has changes that the export won't include (it writes what is saved). */
  isDirty(): boolean
  /** Skip tables unchanged since their last export (big files such as Spell.dbc). */
  onlyChanged?: boolean
}

/**
 * The Export button for a page that edits DBC database tables: writes just those tables' files to
 * the export folder, with a status next to it. Put `actions` in the page header; call `dispose`
 * when the page closes.
 */
export function dbcExport(o: DbcExportOptions): { actions: HTMLElement[]; dispose(): void } {
  const list = o.files.join(', ')
  const status = h('span', { class: 'inline-status' })
  const button = h(
    'button',
    { class: 'btn', title: `Write only ${list} to the export folder` },
    fa(faFileExport),
    o.files.length === 1 ? `Export ${o.files[0]}` : 'Export DBC files'
  )
  let exporting = false

  const setStatus = (kind: '' | 'busy' | 'ok' | 'error', text: string): void => {
    if (kind === 'error') noteShown(text)
    status.dataset.kind = kind
    status.replaceChildren(
      ...(kind
        ? [
            fa(
              kind === 'busy' ? faSpinner : kind === 'ok' ? faCircleCheck : faCircleXmark,
              kind === 'busy' ? 'fa-spin' : ''
            )
          ]
        : []),
      text
    )
  }

  const finished = (job: DbcJob): void => {
    exporting = false
    button.disabled = false
    const failed = job.error || job.log.find((l) => l.level === 'error')?.text
    if (failed) setStatus('error', typeof failed === 'string' ? failed : 'Export failed.')
    else
      void window.api
        .exportFolders()
        .then((f) =>
          setStatus('ok', o.onlyChanged ? `Exported what changed to ${f.dbc}` : `Exported to ${f.dbc}: ${list}`)
        )
  }

  const stopListening = window.api.dbcDatabase.onJob((job) => {
    if (exporting && job.kind === 'export' && job.finished) finished(job)
  })

  button.addEventListener('click', async () => {
    if (o.isDirty()) {
      const ok = await confirmModal({
        title: `Export ${list}`,
        icon: faFileExport,
        message: `The open ${o.noun} has unsaved changes. The export writes what is saved in the database, without them.`,
        confirmLabel: 'Export Anyway'
      })
      if (!ok) return
    }
    exporting = true
    button.disabled = true
    setStatus('busy', `Exporting ${list}…`)
    try {
      const job = await window.api.dbcDatabase.export({ tables: o.tables, onlyChanged: o.onlyChanged ?? false })
      if (job.finished) finished(job)
    } catch (err) {
      exporting = false
      button.disabled = false
      setStatus('error', errorMessage(err))
    }
  })

  return { actions: [status, button], dispose: stopListening }
}
