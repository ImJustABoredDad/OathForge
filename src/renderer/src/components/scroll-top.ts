import { faArrowUp } from '@fortawesome/free-solid-svg-icons'
import { h } from '../lib/dom'
import { fa } from '../lib/icons'

/** How far down (px) the list is scrolled before the button shows. */
const SHOW_AFTER = 480

/**
 * A "back to the top" button for a long scrolling list, to put in the list's footer. It is there but
 * invisible while the list is near the top (so the footer doesn't shift), and shows once it is scrolled down.
 */
export function scrollTopButton(scroller: HTMLElement): HTMLElement {
  const button = h(
    'button',
    { class: 'icon-btn small scroll-top', type: 'button', title: 'Back to the top' },
    fa(faArrowUp)
  )
  button.addEventListener('click', () => scroller.scrollTo({ top: 0, behavior: 'smooth' }))
  scroller.addEventListener('scroll', () => button.classList.toggle('shown', scroller.scrollTop > SHOW_AFTER), {
    passive: true
  })
  return button
}

/** `scrollTopButton` put at the end of `into` (the list's footer or toolbar). */
export function addScrollTop(scroller: HTMLElement, into: HTMLElement): void {
  into.append(scrollTopButton(scroller))
}
