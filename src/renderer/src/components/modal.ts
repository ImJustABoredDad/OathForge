import { faXmark, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { noteShown } from '../lib/log'

export interface ModalButton {
  label: string
  kind?: 'primary' | 'danger' | 'ghost'
  icon?: IconDefinition
  /** Return false to keep the modal open (e.g. invalid input). Errors are shown in the modal. */
  onClick: () => void | boolean | Promise<void | boolean>
}

export interface ModalOptions {
  title: string
  icon?: IconDefinition
  body: Node
  buttons?: ModalButton[]
  /** Called when closed with Escape, the × button or a click outside. */
  onCancel?: () => void
  width?: number
  /** Added to the overlay's classes, for a window that sits somewhere else or looks different. */
  className?: string
  /** Shown on the left of the footer, across from the buttons (e.g. a "Don't ask again" box). */
  footerStart?: Node
}

export interface Modal {
  close(): void
  setError(message: string | null): void
}

/**
 * Shows a modal dialog. Escape cancels; Enter inside an input clicks the primary button (not in one with
 * `data-own-enter`, like the search over a list in it).
 */
export function openModal(options: ModalOptions): Modal {
  const error = h('div', { class: 'modal-error' })
  error.hidden = true

  const closeBtn = h('button', { class: 'icon-btn', title: 'Close' }, fa(faXmark))
  const buttons = (options.buttons ?? []).map((b) => {
    const btn = h('button', { class: `btn ${b.kind ?? ''}` }, b.icon ? fa(b.icon) : null, b.label)
    btn.addEventListener('click', async () => {
      setBusy(true)
      try {
        const keepOpen = (await b.onClick()) === false
        if (!keepOpen) close()
      } catch (err) {
        setError(errorMessage(err))
      } finally {
        setBusy(false)
      }
    })
    return { def: b, el: btn }
  })

  const dialog = h(
    'div',
    { class: 'modal', role: 'dialog' },
    h(
      'header',
      { class: 'modal-header' },
      options.icon ? fa(options.icon) : null,
      h('h2', {}, options.title),
      h('span', { class: 'spacer' }),
      closeBtn
    ),
    h('div', { class: 'modal-body' }, options.body, error),
    buttons.length || options.footerStart
      ? h(
          'footer',
          { class: 'modal-footer' },
          options.footerStart ? h('div', { class: 'modal-footer-start' }, options.footerStart) : null,
          ...buttons.map((b) => b.el)
        )
      : null
  )
  if (options.width) dialog.style.width = `${options.width}px`
  const overlay = h('div', { class: `modal-overlay ${options.className ?? ''}`.trim() }, dialog)

  function setBusy(busy: boolean): void {
    buttons.forEach((b) => (b.el.disabled = busy))
  }

  function setError(message: string | null): void {
    if (message) noteShown(message)
    error.hidden = !message
    error.textContent = message ?? ''
  }

  const cancel = (): void => {
    close()
    options.onCancel?.()
  }

  function onKey(e: KeyboardEvent): void {
    // A dialog opened from this one (an info icon's) has the keys until it closes.
    if (overlay !== [...document.querySelectorAll('.modal-overlay')].at(-1)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      cancel()
    } else if (
      e.key === 'Enter' &&
      e.target instanceof HTMLInputElement &&
      e.target.type !== 'checkbox' &&
      e.target.dataset.ownEnter === undefined
    ) {
      const primary = buttons.find((b) => b.def.kind === 'primary' || b.def.kind === 'danger')
      if (primary && !primary.el.disabled) {
        e.preventDefault()
        primary.el.click()
      }
    }
  }

  function close(): void {
    overlay.remove()
    document.removeEventListener('keydown', onKey, true)
  }

  closeBtn.addEventListener('click', cancel)
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) cancel()
  })
  document.addEventListener('keydown', onKey, true)
  document.body.append(overlay)
  ;(dialog.querySelector('input, select, textarea') as HTMLElement | null)?.focus()

  return { close, setError }
}

/** Asks a yes/no question. Resolves true when confirmed. */
export function confirmModal(opts: {
  title: string
  message: Node | string
  confirmLabel: string
  danger?: boolean
  icon?: IconDefinition
}): Promise<boolean> {
  return new Promise((resolve) => {
    openModal({
      title: opts.title,
      icon: opts.icon,
      body: typeof opts.message === 'string' ? h('p', {}, opts.message) : opts.message,
      onCancel: () => resolve(false),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve(false) },
        { label: opts.confirmLabel, kind: opts.danger ? 'danger' : 'primary', onClick: () => resolve(true) }
      ]
    })
  })
}

export type UnsavedChoice = 'save' | 'discard' | 'cancel'

/** "You have unsaved changes" with Save / Discard / Cancel. */
export function unsavedChangesModal(what: string): Promise<UnsavedChoice> {
  return new Promise((resolve) => {
    openModal({
      title: 'Unsaved Changes',
      body: h('p', {}, `${what} has unsaved changes.`),
      onCancel: () => resolve('cancel'),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve('cancel') },
        { label: 'Discard', onClick: () => resolve('discard') },
        { label: 'Save', kind: 'primary', onClick: () => resolve('save') }
      ]
    })
  })
}
