/**
 * Moving between pages from inside one (the Map page opening a creature in the Creatures
 * editor). The app frame registers how; pages call `navigate`.
 */

/** What a page is opened with: a record to open straight away. */
export interface PageArgs {
  entry?: number
  /** Anything else a page (or a plugin page) is opened with. */
  [key: string]: unknown
}

type Navigator = (pageId: string, args?: PageArgs) => void

let navigator: Navigator | null = null

export function setNavigator(fn: Navigator): void {
  navigator = fn
}

/** Opens a page (asking about unsaved changes first, as the sidebar does). */
export function navigate(pageId: string, args?: PageArgs): void {
  navigator?.(pageId, args)
}
