import type { ItemModifierDef, ItemSeriesDef, ButtonDef, ValidationResult, Dispose, ListRow, SlotContexts, SlotName, TabDef } from '@shared/plugin-api'
import type { PageDef } from '../pages'

/**
 * What plugins have added to the app: pages, views, slot fillers, page-open handlers, event
 * listeners and record editor extensions. The app reads from here (sidebar, main.ts, the slots
 * in pages, record-page.ts); the plugin API (api.ts) writes to it on each plugin's behalf and
 * removes it all again when the plugin stops.
 */

type SlotRender<S extends SlotName> = (box: HTMLElement, context: SlotContexts[S]) => void | Dispose
type PageOpenHandler = (root: HTMLElement, pageId: string) => void | Dispose

/** What plugins add to a record editor page, each item with the plugin that added it. */
export interface RecordExtensions {
  modifiers: ItemModifierDef[]
  series: ItemSeriesDef[]
  tabs: TabDef[]
  buttons: ButtonDef[]
  checks: ((record: any) => ValidationResult)[]
  beforeSave: ((record: any) => unknown)[]
  afterSave: ((record: any) => unknown)[]
  listColumns: ((row: ListRow) => string | null | undefined)[]
}
export type ExtensionKind = keyof RecordExtensions
export interface Owned<T> {
  plugin: string
  value: T
}

const pluginPages: PageDef[] = []
const views = new Map<string, { title: string; render: PageDef['render'] }>()
const slotRenders = new Map<SlotName, Set<SlotRender<SlotName>>>()
const pageOpenHandlers = new Map<string, Set<PageOpenHandler>>()
const listeners = new Map<string, Set<(data: unknown) => void>>()
const changeListeners = new Set<() => void>()
const extensions = new Map<string, { [K in ExtensionKind]: Owned<RecordExtensions[K][number]>[] }>()

/** Removes `item` from `set` (the Dispose handed back to the plugin). */
const remover =
  <T>(set: Set<T>, item: T): Dispose =>
  () =>
    void set.delete(item)

export function pluginPageDefs(): readonly PageDef[] {
  return pluginPages
}

/** Called when a plugin page is added or removed (the sidebar draws itself again). */
export function onPagesChanged(fn: () => void): Dispose {
  changeListeners.add(fn)
  return remover(changeListeners, fn)
}

export function addPage(page: PageDef): Dispose {
  if (pluginPages.some((p) => p.id === page.id)) throw new Error(`A page "${page.id}" is already registered.`)
  pluginPages.push(page)
  changeListeners.forEach((fn) => fn())
  return () => {
    const i = pluginPages.indexOf(page)
    if (i < 0) return
    pluginPages.splice(i, 1)
    changeListeners.forEach((fn) => fn())
  }
}

/** `key`: "<plugin>/<view>". */
export function addView(key: string, title: string, render: PageDef['render']): Dispose {
  if (views.has(key)) throw new Error(`A view "${key}" is already registered.`)
  views.set(key, { title, render })
  return () => void views.delete(key)
}

export function findView(key: string): { title: string; render: PageDef['render'] } | undefined {
  return views.get(key)
}

export function addSlotRender<S extends SlotName>(slot: S, render: SlotRender<S>): Dispose {
  let set = slotRenders.get(slot)
  if (!set) slotRenders.set(slot, (set = new Set()))
  set.add(render as SlotRender<SlotName>)
  return remover(set, render as SlotRender<SlotName>)
}

export function addPageOpenHandler(pageId: string, handler: PageOpenHandler): Dispose {
  let set = pageOpenHandlers.get(pageId)
  if (!set) pageOpenHandlers.set(pageId, (set = new Set()))
  set.add(handler)
  return remover(set, handler)
}

// ── Record editor extensions ──────────────────────────────────────────

export function addExtension<K extends ExtensionKind>(
  pageId: string,
  kind: K,
  plugin: string,
  value: RecordExtensions[K][number]
): Dispose {
  let page = extensions.get(pageId)
  if (!page) {
    page = { modifiers: [], series: [], tabs: [], buttons: [], checks: [], beforeSave: [], afterSave: [], listColumns: [] }
    extensions.set(pageId, page)
  }
  const list = page[kind] as Owned<RecordExtensions[K][number]>[]
  const item = { plugin, value }
  list.push(item)
  return () => {
    const i = list.indexOf(item)
    if (i >= 0) list.splice(i, 1)
  }
}

/** What plugins added to a record page, read when the page opens. */
export function extensionsOf(pageId: string): { [K in ExtensionKind]: Owned<RecordExtensions[K][number]>[] } {
  const page = extensions.get(pageId)
  return {
    modifiers: [...(page?.modifiers ?? [])],
    series: [...(page?.series ?? [])],
    tabs: [...(page?.tabs ?? [])],
    buttons: [...(page?.buttons ?? [])],
    checks: [...(page?.checks ?? [])],
    beforeSave: [...(page?.beforeSave ?? [])],
    afterSave: [...(page?.afterSave ?? [])],
    listColumns: [...(page?.listColumns ?? [])]
  }
}

// ── Slots ─────────────────────────────────────────────────────────────

/** Cleanups of filled slots, by owner key: filling the same owner again cleans up the last fill. */
const slotCleanups = new Map<string, Dispose[]>()

/**
 * A box filled by every plugin that adds to `slot`. Empty (and hidden) when none does.
 * `owner` names the place it's shown in (pass the same one when the place is drawn again);
 * clearSlots() cleans up every fill when the page closes.
 */
export function fillSlot<S extends SlotName>(slot: S, context: SlotContexts[S], owner: string = slot): HTMLElement {
  cleanSlot(owner)
  const box = document.createElement('div')
  box.className = `plugin-slot plugin-slot-${slot.replace('.', '-')}`
  const cleanups: Dispose[] = []
  for (const render of slotRenders.get(slot) ?? []) {
    const part = document.createElement('div')
    part.className = 'plugin-slot-part'
    box.append(part)
    guard(`slot ${slot}`, () => {
      const cleanup = render(part, context)
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    })
  }
  box.hidden = box.childElementCount === 0
  slotCleanups.set(owner, cleanups)
  return box
}

function cleanSlot(owner: string): void {
  slotCleanups.get(owner)?.forEach((fn) => guard('slot cleanup', fn))
  slotCleanups.delete(owner)
}

/** Cleans up every filled slot except `keep` (the app frame's own, such as the sidebar). */
export function clearSlots(keep: string[] = []): void {
  for (const owner of [...slotCleanups.keys()]) if (!keep.includes(owner)) cleanSlot(owner)
}

// ── Pages opening ─────────────────────────────────────────────────────

let currentPageId = ''

/** The page that is open (or being drawn). */
export function currentPage(): string {
  return currentPageId
}

/** Called before a page draws, so it (and plugins' hooks on it) know which page it is. */
export function setCurrentPage(pageId: string): void {
  currentPageId = pageId
}

/** After a page has drawn: runs the handlers for it and for '*'; returns their cleanups. */
export function pageOpened(pageId: string, root: HTMLElement): Dispose[] {
  currentPageId = pageId
  const cleanups: Dispose[] = []
  for (const key of [pageId, '*']) {
    for (const handler of pageOpenHandlers.get(key) ?? []) {
      guard(`page ${pageId}`, () => {
        const cleanup = handler(root, pageId)
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      })
    }
  }
  emitLocal('page:open', { pageId })
  return cleanups
}

// ── Events ────────────────────────────────────────────────────────────

export function addListener(event: string, handler: (data: unknown) => void): Dispose {
  let set = listeners.get(event)
  if (!set) listeners.set(event, (set = new Set()))
  set.add(handler)
  return remover(set, handler)
}

/** Delivers an event in this window only. */
export function emitLocal(event: string, data?: unknown): void {
  for (const handler of listeners.get(event) ?? []) guard(`event ${event}`, () => handler(data))
}

/** Delivers an event in every window (the main process sends it back to this one too). */
export function emit(event: string, data?: unknown): void {
  void window.api.plugins.emit(event, data).catch((err) => console.error(`Event ${event}:`, err))
}

// Events sent from any window arrive here.
window.api.plugins.onEvent((event, data) => emitLocal(event, data))

/** A plugin's mistake never breaks the app: it's logged and the app carries on. */
export function guard(where: string, fn: () => void): void {
  try {
    fn()
  } catch (err) {
    console.error(`Plugin error (${where}):`, err)
  }
}
