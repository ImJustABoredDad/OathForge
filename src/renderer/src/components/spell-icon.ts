import { faImage } from '@fortawesome/free-solid-svg-icons'
import { asNumber } from '@shared/schema'
import type { SpellIconItem } from '@shared/spell/tables'
import { h } from '../lib/dom'
import { loadTexture } from './model-view/viewer'
import { openModal, type Modal } from './modal'

let icons: Promise<SpellIconItem[]> | null = null
/** SpellIcon id → texture path, once the list is in. */
let iconPaths: Map<number, string> | null = null
/** Item id → the path of its icon (null: it has none). */
const itemPaths = new Map<number, string | null>()
/** Items asked about together: a screenful of rows is one query. */
let itemsAsked: { ids: Set<number>; done: Promise<void> } | null = null

/** Decoded icons by path, so a row drawn again shows its icon at once instead of flashing. */
const pictures = new Map<string, HTMLCanvasElement>()
const MAX_PICTURES = 1500
/** How long a row must stay on screen before its icon is read (ms): a fast scroll doesn't read them all. */
const SETTLE = 60

/** Every SpellIcon.dbc row, read once; empty when the table isn't imported. */
export function spellIcons(): Promise<SpellIconItem[]> {
  icons ??= window.api.spells.icons().catch(() => [])
  return icons
}

/** Forgets the list (after the DBC database was imported again). */
export function resetSpellIcons(): void {
  icons = null
  iconPaths = null
  itemPaths.clear()
}

/** Reads the icons of items asked about within a few milliseconds of each other. */
function readItemPaths(id: number): Promise<void> {
  if (!itemsAsked) {
    const ids = new Set<number>()
    const done = new Promise((resolve) => setTimeout(resolve, 20)).then(async () => {
      itemsAsked = null
      try {
        const cards = new Map((await window.api.lookups.items([...ids])).map((card) => [card.id, card.icon]))
        for (const item of ids) itemPaths.set(item, cards.get(item) ?? null)
      } catch {
        // No world database: the spells keep the icon Spell.dbc gives them, and it is asked again next time.
      }
    })
    itemsAsked = { ids, done }
  }
  itemsAsked.ids.add(id)
  return itemsAsked.done
}

/** The texture of a spell's icon as the game shows it, when what it takes to tell has been read; undefined before. */
function pathNow(icon: number, item: number): string | undefined {
  if (item > 0) {
    const made = itemPaths.get(item)
    if (made === undefined) return undefined
    if (made) return made
  }
  if (!iconPaths) return undefined
  const path = iconPaths.get(icon)
  return path ? `${path}.blp` : ''
}

async function readPath(icon: number, item: number): Promise<string> {
  await Promise.all([
    spellIcons().then((all) => (iconPaths ??= new Map(all.map((i) => [i.id, i.path])))),
    item > 0 && !itemPaths.has(item) ? readItemPaths(item) : null
  ])
  return pathNow(icon, item) ?? pathNow(icon, 0) ?? ''
}

function paint(canvas: HTMLCanvasElement, picture: HTMLCanvasElement | undefined): void {
  const g = canvas.getContext('2d')
  if (!g) return
  g.clearRect(0, 0, canvas.width, canvas.height)
  if (!picture) return
  g.imageSmoothingQuality = 'high'
  g.drawImage(picture, 0, 0, canvas.width, canvas.height)
}

/** The decoded texture; undefined when the client files don't have it. */
async function readPicture(path: string): Promise<HTMLCanvasElement | undefined> {
  const hit = pictures.get(path)
  if (hit) return hit
  const data = await loadTexture(path)
  if (!data) return undefined
  const picture = document.createElement('canvas')
  picture.width = data.width
  picture.height = data.height
  picture.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data.rgba), data.width, data.height), 0, 0)
  pictures.set(path, picture)
  while (pictures.size > MAX_PICTURES) pictures.delete(pictures.keys().next().value!)
  return picture
}

/** Draws an icon's texture on a canvas, scaled to fit; blank when the client files don't have it. */
export async function drawSpellIcon(canvas: HTMLCanvasElement, icon: SpellIconItem | undefined): Promise<void> {
  paint(canvas, undefined)
  if (icon?.path) paint(canvas, await readPicture(`${icon.path}.blp`))
}

/**
 * A small picture of the icon with that SpellIcon id. `item` is the item a crafting spell makes: the game shows
 * that item's icon for it, whatever Spell.dbc says. An icon read before is drawn right away; `whileShown`
 * (rows of a long list) reads a new one only if the row is still on screen a moment later.
 */
export function spellIconImage(id: number, size = 32, item = 0, whileShown = false): HTMLCanvasElement {
  const canvas = h('canvas', { class: 'spell-icon-small', width: String(size), height: String(size) })
  if (!(id > 0)) return canvas
  const known = pathNow(id, item)
  const ready = known === undefined ? undefined : pictures.get(known)
  if (known === '' || ready) {
    paint(canvas, ready)
    return canvas
  }
  const read = async (): Promise<void> => {
    if (whileShown && !canvas.isConnected) return
    const path = await readPath(id, item)
    if (path && (!whileShown || canvas.isConnected)) paint(canvas, await readPicture(path))
  }
  if (whileShown) setTimeout(() => void read(), SETTLE)
  else void read()
  return canvas
}

/** Every icon as a picture to click, with a filter box; the pictures are drawn as they scroll into view. */
export function spellIconPicker(
  items: SpellIconItem[],
  current: () => number,
  onPick: (id: number) => void
): { el: HTMLElement; refresh(): void } {
  const filter = h('input', { type: 'search', placeholder: 'Filter icons by name or ID…', spellcheck: 'false' })
  const grid = h('div', { class: 'spell-icon-grid' })
  const info = h('div', { class: 'muted' })
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      observer.unobserve(entry.target)
      const canvas = entry.target as HTMLCanvasElement
      void drawSpellIcon(
        canvas,
        items.find((i) => i.id === Number(canvas.dataset.id))
      )
    }
  })

  const draw = (): void => {
    observer.disconnect()
    const q = filter.value.trim().toLowerCase()
    const rows = items.filter((i) => !q || i.name.toLowerCase().includes(q) || String(i.id).startsWith(q))
    grid.replaceChildren(
      ...rows.map((icon) => {
        const canvas = h('canvas', { width: '40', height: '40' })
        canvas.dataset.id = String(icon.id)
        observer.observe(canvas)
        const cell = h(
          'button',
          {
            class: `spell-icon-cell${asNumber(current()) === icon.id ? ' active' : ''}`,
            title: `${icon.id}: ${icon.name}`,
            type: 'button'
          },
          canvas
        )
        cell.addEventListener('click', () => onPick(icon.id))
        return cell
      })
    )
    info.textContent = items.length
      ? `${rows.length.toLocaleString()} icons`
      : 'There is no SpellIcon table in the DBC database: import SpellIcon.dbc on the DBC page.'
  }
  filter.addEventListener('input', draw)
  draw()
  return {
    el: h('div', { class: 'spell-icon-body' }, h('div', { class: 'spell-icon-bar' }, filter, info), grid),
    refresh: draw
  }
}

/** A dialog to pick an icon; resolves its SpellIcon id, or null when cancelled. */
export async function pickSpellIcon(current: number): Promise<number | null> {
  const items = await spellIcons()
  return new Promise((resolve) => {
    let handle: Modal | undefined
    const picker = spellIconPicker(
      items,
      () => current,
      (id) => {
        resolve(id)
        handle?.close()
      }
    )
    handle = openModal({
      title: 'Pick an Icon',
      icon: faImage,
      width: 760,
      body: picker.el,
      onCancel: () => resolve(null),
      buttons: [{ label: 'Cancel', kind: 'ghost', onClick: () => resolve(null) }]
    })
  })
}
