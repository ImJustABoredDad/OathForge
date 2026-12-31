import type { SidebarSettings } from '@shared/settings'
import { errorMessage } from '../lib/dom'
import { toast } from '../components/toast'

/**
 * The order the user dragged the sidebar's groups and pages into, kept in settings.json (which updates leave alone).
 * Ids stay in it while their page is gone (a plugin that is off), and one it doesn't know (a new tool) goes behind the
 * page it follows in the app's own order.
 */
let saved: SidebarSettings = { groups: [], pages: [] }
let changed: () => void = () => {}

/** `order`, with what is only in `ids` put behind the one it follows there. */
function fill(ids: string[], order: string[]): string[] {
  const result = [...order]
  ids.forEach((id, i) => {
    if (!result.includes(id)) result.splice(i ? result.indexOf(ids[i - 1]!) + 1 : 0, 0, id)
  })
  return result
}

/** `items` in the user's order. */
export function inMenuOrder<T>(list: keyof SidebarSettings, items: T[], idOf: (item: T) => string): T[] {
  const byId = new Map(items.map((item) => [idOf(item), item]))
  return fill(
    [...byId.keys()],
    saved[list].filter((id) => byId.has(id))
  ).map((id) => byId.get(id)!)
}

/** Reads the saved order. `redraw` is called when it is there, and at each reset. */
export async function loadMenuOrder(redraw: () => void): Promise<void> {
  changed = redraw
  const { groups, pages } = (await window.api.settings.get()).sidebar
  // The file can be edited by hand.
  const ids = (value: unknown): string[] =>
    Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string'))] : []
  saved = { groups: ids(groups), pages: ids(pages) }
  redraw()
}

/** Keeps the order some of the list's ids (one group's pages) were put in; the others stay where they are. */
export function keepMenuOrder(list: keyof SidebarSettings, order: string[]): void {
  const all = [...saved[list], ...order.filter((id) => !saved[list].includes(id))]
  let next = 0
  void save({ ...saved, [list]: all.map((id) => (order.includes(id) ? order[next++]! : id)) })
}

/** Back to the app's own order. */
export async function resetMenuOrder(): Promise<void> {
  await save({ groups: [], pages: [] })
  changed()
}

async function save(order: SidebarSettings): Promise<void> {
  saved = order
  try {
    await window.api.settings.update('sidebar', order)
  } catch (err) {
    toast(`The menu order could not be saved: ${errorMessage(err)}`, 'error')
  }
}

/**
 * Lets the user drag these buttons (siblings) into another order, or move the focused one with Alt and the arrow keys.
 * `done` gets the ids in their new order; `undo` draws the old one again when a drag is given up.
 */
export function makeSortable(
  buttons: Map<string, HTMLElement>,
  isRow: () => boolean,
  done: (order: string[]) => void,
  undo: () => void
): void {
  let dragged: HTMLElement | null = null
  let before = ''
  let dropped = false
  const order = (): string[] =>
    [...buttons]
      .sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .map(([id]) => id)

  // Letting go between two buttons, or under the last one, counts too.
  const allow = (e: DragEvent): void => {
    e.preventDefault()
    e.dataTransfer!.dropEffect = 'move'
  }
  const drop = (e: DragEvent): void => {
    e.preventDefault()
    dropped = true
  }

  for (const btn of buttons.values()) {
    let parent: HTMLElement | null = null
    btn.draggable = true
    btn.addEventListener('dragstart', (e) => {
      dragged = btn
      dropped = false
      before = order().join()
      parent = btn.parentElement
      parent?.addEventListener('dragenter', allow)
      parent?.addEventListener('dragover', allow)
      parent?.addEventListener('drop', drop)
      e.dataTransfer!.effectAllowed = 'move'
      e.dataTransfer!.setData('application/x-oathforge-menu', '')
      // After the browser has taken its picture of the button.
      requestAnimationFrame(() => btn.classList.add('dragging'))
    })
    btn.addEventListener('dragover', (e) => {
      if (!dragged || dragged === btn) return // something else, or a button of another list
      const box = btn.getBoundingClientRect()
      const past = isRow() ? e.clientX > box.left + box.width / 2 : e.clientY > box.top + box.height / 2
      if (past ? btn.nextElementSibling !== dragged : btn.previousElementSibling !== dragged)
        btn[past ? 'after' : 'before'](dragged)
    })
    btn.addEventListener('dragend', () => {
      btn.classList.remove('dragging')
      dragged = null
      parent?.removeEventListener('dragenter', allow)
      parent?.removeEventListener('dragover', allow)
      parent?.removeEventListener('drop', drop)
      const now = order()
      if (now.join() === before) return
      if (dropped) done(now)
      else undo()
    })
    btn.addEventListener('keydown', (e) => {
      const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
      if (!step || !e.altKey) return
      e.preventDefault()
      const now = order()
      const other = buttons.get(now[now.findIndex((id) => buttons.get(id) === btn) + step] ?? '')
      if (!other) return
      other[step > 0 ? 'after' : 'before'](btn)
      btn.focus()
      done(order())
    })
  }
}
