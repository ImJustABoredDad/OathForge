import { faCircleCheck, faCircleXmark, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { h } from '../lib/dom'
import { fa } from '../lib/icons'

export type CalloutKind = 'warning' | 'error' | 'ok'

/** A coloured note with an icon: a warning, an error or an all-clear (styles/overlays.css). */
export function callout(kind: CalloutKind, ...text: (string | Node)[]): HTMLElement {
  return h(
    'div',
    { class: `callout ${kind}` },
    fa(kind === 'ok' ? faCircleCheck : kind === 'error' ? faCircleXmark : faTriangleExclamation),
    h('div', {}, h('p', {}, ...text))
  )
}
