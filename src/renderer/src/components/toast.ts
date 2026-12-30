import { h } from '../lib/dom'
import { noteShown } from '../lib/log'

let stack: HTMLElement | null = null

/** A short message in the bottom right corner that goes away by itself (or on a click). `seconds`: how long it stays. */
export function toast(
  message: string,
  kind: 'info' | 'success' | 'error' = 'info',
  seconds = kind === 'error' ? 8 : 4
): void {
  if (kind === 'error') noteShown(message)
  if (!stack?.isConnected) {
    stack = h('div', { class: 'toast-stack' })
    document.body.append(stack)
  }
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, message)
  const remove = (): void => el.remove()
  el.addEventListener('click', remove)
  stack.append(el)
  setTimeout(remove, seconds * 1000)
}
