import { faBug } from '@fortawesome/free-solid-svg-icons'
import { BUG_LIMITS } from '@shared/bugs'
import { errorMessage, h } from '../lib/dom'
import { openModal } from './modal'
import { toast } from './toast'

/** What was typed and not sent, for when the window is opened again. */
const draft = { title: '', details: '', contact: '' }

/** Report a Bug: goes to the website (main/bugs.ts). `places`: the pages it can be about, `current` the open one. */
export async function reportBug(places: string[], current: string): Promise<void> {
  const [account, about, log] = await Promise.all([
    window.api.account.get(),
    window.api.bugs.about(),
    window.api.bugs.log()
  ])
  const field = (label: string, input: HTMLElement): HTMLElement =>
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input)
  const keep = <T extends HTMLInputElement | HTMLTextAreaElement>(key: keyof typeof draft, input: T): T => {
    input.value = draft[key]
    input.addEventListener('input', () => (draft[key] = input.value))
    return input
  }
  const title = keep(
    'title',
    h('input', { type: 'text', maxlength: String(BUG_LIMITS.title), placeholder: 'Saving a quest shows an error' })
  )
  const details = keep(
    'details',
    h('textarea', {
      rows: '7',
      maxlength: String(BUG_LIMITS.details),
      placeholder: 'What did you do, what happened, and what should have happened?'
    })
  )
  const contact = keep(
    'contact',
    h('input', { type: 'text', maxlength: String(BUG_LIMITS.contact), placeholder: 'Email or Discord name' })
  )
  const place = h(
    'select',
    {},
    h('option', { value: '' }, 'Somewhere else'),
    ...[...new Set(places)].map((name) => h('option', { value: name }, name))
  )
  place.value = places.includes(current) ? current : ''
  const withLog = h('input', { type: 'checkbox' })
  withLog.checked = !!log

  openModal({
    title: 'Report a Bug',
    icon: faBug,
    width: 560,
    body: h(
      'div',
      { class: 'form-stack' },
      field('What went wrong', title),
      field('Where', place),
      field('Details', details),
      account ? null : field('How to reach you (optional)', contact),
      log
        ? h(
            'div',
            { class: 'bug-log' },
            h('label', { class: 'check' }, withLog, h('span', {}, 'Send the end of the app’s log')),
            h('details', {}, h('summary', {}, 'Show the log'), h('pre', { tabindex: '0' }, log))
          )
        : null,
      h(
        'p',
        { class: 'field-note' },
        `Sent to the Oath Forge website ${account ? `as ${account.name}` : 'without an account'}, with your versions: Oath Forge ${about.version}, ${about.system}.`
      )
    ),
    buttons: [
      { label: 'Cancel', kind: 'ghost', onClick: () => {} },
      {
        label: 'Send Report',
        kind: 'primary',
        onClick: async () => {
          for (const [input, problem] of [
            [title, 'Say in a few words what went wrong.'],
            [details, 'Describe what happened.']
          ] as const) {
            if (input.value.trim()) continue
            input.focus()
            throw new Error(problem)
          }
          await window.api.bugs.send({
            title: title.value,
            details: details.value,
            place: place.value.slice(0, BUG_LIMITS.place),
            contact: account ? '' : contact.value,
            log: withLog.checked ? log : ''
          })
          draft.title = draft.details = ''
          toast('Your report was sent. Thank you!', 'success')
        }
      }
    ]
  })
}

/** Opens the window from a button; says why when it can't. */
export const openBugReport = (places: string[], current: string): void =>
  void reportBug(places, current).catch((err) => toast(errorMessage(err), 'error'))
