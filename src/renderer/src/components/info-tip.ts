import { faCircleInfo } from '@fortawesome/free-solid-svg-icons'
import { h } from '../lib/dom'
import { fa } from '../lib/icons'
import { openModal } from './modal'

/** The one tooltip box on screen (shared by every info icon), created on first use. */
let tipBox: HTMLElement | null = null

function showTip(anchor: HTMLElement, text: string): void {
  tipBox ??= document.body.appendChild(h('div', { class: 'info-tip-box', role: 'tooltip' }))
  tipBox.textContent = text
  tipBox.hidden = false
  const a = anchor.getBoundingClientRect()
  const box = tipBox.getBoundingClientRect()
  const margin = 8
  let left = a.left + a.width / 2 - box.width / 2
  left = Math.max(margin, Math.min(left, window.innerWidth - box.width - margin))
  // Below the icon, or above it when there's no room below.
  let top = a.bottom + 6
  if (top + box.height > window.innerHeight - margin) top = Math.max(margin, a.top - box.height - 6)
  tipBox.style.left = `${left}px`
  tipBox.style.top = `${top}px`
}

function hideTip(): void {
  if (tipBox) tipBox.hidden = true
}

/**
 * A small (i) icon for a description that would take too much room on screen: hovering shows the
 * text as a tooltip, clicking opens it in a dialog that's easier to read. `text` may hold several
 * paragraphs separated by blank lines.
 */
export function infoTip(title: string, text: string): HTMLButtonElement {
  const btn = h('button', { type: 'button', class: 'info-tip', 'aria-label': `About ${title}` }, fa(faCircleInfo))
  btn.addEventListener('mouseenter', () => showTip(btn, text))
  btn.addEventListener('focus', () => showTip(btn, text))
  btn.addEventListener('mouseleave', hideTip)
  btn.addEventListener('blur', hideTip)
  btn.addEventListener('click', (e) => {
    // Inside a <label> a click would also toggle or focus its control.
    e.preventDefault()
    e.stopPropagation()
    hideTip()
    openModal({
      title,
      icon: faCircleInfo,
      width: 520,
      body: h('div', { class: 'info-tip-text' }, ...text.split(/\n\s*\n/).map((p) => h('p', {}, p.trim()))),
      buttons: [{ label: 'Close', kind: 'primary', onClick: () => undefined }]
    })
  })
  return btn
}
