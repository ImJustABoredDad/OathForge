import {
  faCircleCheck,
  faCircleXmark,
  faSpinner,
  faTable,
  faTriangleExclamation
} from '@fortawesome/free-solid-svg-icons'
import type { DbcJob } from '@shared/dbc-database'
import type { DbcPageSettings } from '@shared/settings'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
export { callout } from '../../components/callout'

/** Where a DBC tab draws: its body, and two slots in the page header. */
export interface DbcView {
  body: HTMLElement
  /** Next to the page title: status text. */
  status: HTMLElement
  /** Right side of the page header: the tab's buttons. */
  actions: HTMLElement
}

export { plural, sameFolder } from '@shared/text'

/** Saves part of the DBC page settings, keeping the rest. */
export async function saveDbcPageSettings(patch: Partial<DbcPageSettings>): Promise<void> {
  const current = (await window.api.settings.get()).dbcPage
  await window.api.settings.update('dbcPage', { ...current, ...patch })
}

/** The status text next to the page title: busy (with a spinner), empty, or an error. */
export function showBusy(status: HTMLElement, text: string): void {
  status.dataset.kind = 'busy'
  status.replaceChildren(fa(faSpinner, 'fa-spin'), text)
}

export function clearStatus(status: HTMLElement): void {
  status.dataset.kind = ''
  status.replaceChildren()
}

export function showError(status: HTMLElement, err: unknown): void {
  status.dataset.kind = 'error'
  status.replaceChildren(fa(faCircleXmark), errorMessage(err))
}

/** A tab's DBC job: the one running, or the last one that finished. */
export interface JobTracker {
  current(): DbcJob | null
  busy(): boolean
  /** Takes the job a status read reported (one may already be running when the tab opens). */
  adopt(job: DbcJob | null | undefined): void
  /** Starts a job; a refusal is shown in the status text. */
  start(call: () => Promise<DbcJob>): Promise<void>
  dispose(): void
}

/**
 * Follows the DBC jobs the main process reports. `progress` runs on every update of a running
 * job, `finished` once when it ends (the tab then reads its status again), `started` when this
 * tab starts one.
 */
export function trackJobs(handlers: {
  status: HTMLElement
  started: () => void
  progress: (job: DbcJob) => void
  finished: () => void
}): JobTracker {
  let job: DbcJob | null = null
  const stop = window.api.dbcDatabase.onJob((next) => {
    const finishedNow = next.finished && !(job?.finished ?? true)
    job = next
    if (finishedNow) handlers.finished()
    else handlers.progress(next)
  })
  return {
    current: () => job,
    busy: () => !!job && !job.finished,
    adopt: (reported) => {
      job = reported ?? job
    },
    async start(call) {
      try {
        job = await call()
        handlers.started()
      } catch (err) {
        showError(handlers.status, err)
      }
    },
    dispose: stop
  }
}

/** The panel that shows a DBC job: progress bar, state and log. Hidden until there is a job. */
export function createJobPanel(): { el: HTMLElement; update(job: DbcJob | null): void } {
  const title = h('h2', {})
  const state = h('span', { class: 'inline-status' })
  const fill = h('div', { class: 'progress-fill' })
  const progress = h('div', { class: 'progress' }, fill)
  const log = h('div', { class: 'job-log' })
  const el = h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-header' }, fa(faTable), title, h('span', { class: 'spacer' }), state),
    h('div', { class: 'panel-body job-body' }, progress, log)
  )
  el.hidden = true

  function update(job: DbcJob | null): void {
    el.hidden = !job
    if (!job) return
    title.textContent = job.title
    const pct = job.total ? Math.round((job.done / job.total) * 100) : job.finished ? 100 : 0
    fill.style.width = `${pct}%`
    progress.dataset.kind = job.error ? 'error' : job.finished ? 'done' : ''
    if (!job.finished) {
      state.dataset.kind = 'busy'
      state.replaceChildren(
        fa(faSpinner, 'fa-spin'),
        `${job.done.toLocaleString()} of ${job.total ? job.total.toLocaleString() : '…'}${job.current ? ` · ${job.current}` : ''}`
      )
    } else {
      const failed = job.error || job.log.some((l) => l.level === 'error')
      state.dataset.kind = failed ? 'error' : 'ok'
      state.replaceChildren(
        fa(failed ? faTriangleExclamation : faCircleCheck),
        failed ? 'Finished with errors' : 'Finished'
      )
    }
    const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 4
    log.replaceChildren(...job.log.map((l) => h('div', { class: `log-line ${l.level}` }, l.text)))
    if (atBottom) log.scrollTop = log.scrollHeight
  }

  return { el, update }
}
