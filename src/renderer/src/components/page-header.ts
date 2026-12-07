import type { IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { h } from '../lib/dom'
import { fa } from '../lib/icons'

type Child = Node | string | null | undefined | false

/**
 * The bar at the top of every page: icon, title, then the page's own controls (put a
 * h('span', { class: 'spacer' }) between the left and right groups). The app frame adds the
 * plugins' 'page.header' slot at the right end once the page has drawn (main.ts).
 */
export function pageHeader(icon: IconDefinition, title: string, ...children: Child[]): HTMLElement {
  return h('header', { class: 'page-header' }, fa(icon), h('h1', {}, title), ...children)
}
