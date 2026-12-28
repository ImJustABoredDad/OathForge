import { errorText } from '@shared/text'
import { noteCaught } from './log'

type Child = Node | string | null | undefined | false

/** Builds an element: h('div', { class: 'x' }, 'text', child). False/null attributes and children are skipped. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue
    el.setAttribute(key, value === true ? '' : value)
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    el.append(child)
  }
  return el
}

/** A readable message from anything thrown, without Electron's "Error invoking remote method" prefix. The error goes in the log. */
export function errorMessage(err: unknown): string {
  noteCaught(err)
  return errorText(err).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

/** Calls `fn` once `ms` have passed without another call. */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let timer: number | undefined
  return (...args: A) => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => fn(...args), ms)
  }
}
