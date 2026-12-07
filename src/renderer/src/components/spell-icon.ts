import { faImage } from '@fortawesome/free-solid-svg-icons'
import { asNumber } from '@shared/schema'
import type { SpellIconItem } from '@shared/spell/tables'
import { h } from '../lib/dom'
import { loadTexture } from './model-view/viewer'
import { openModal, type Modal } from './modal'

let icons: Promise<SpellIconItem[]> | null = null

/** Every SpellIcon.dbc row, read once; empty when the table isn't imported. */
export function spellIcons(): Promise<SpellIconItem[]> {
  icons ??= window.api.spells.icons().catch(() => [])
  return icons
}

/** Forgets the list (after the DBC database was imported again). */
export function resetSpellIcons(): void {
  icons = null
}

/** Draws an icon's texture on a canvas, scaled to fit; blank when the client files don't have it. */
export async function drawSpellIcon(canvas: HTMLCanvasElement, icon: SpellIconItem | undefined): Promise<void> {
  const g = canvas.getContext('2d')
  if (!g) return
  g.clearRect(0, 0, canvas.width, canvas.height)
  if (!icon?.path) return
  const data = await loadTexture(`${icon.path}.blp`)
  if (!data) return
  const source = document.createElement('canvas')
  source.width = data.width
  source.height = data.height
  source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data.rgba), data.width, data.height), 0, 0)
  g.clearRect(0, 0, canvas.width, canvas.height)
  g.drawImage(source, 0, 0, canvas.width, canvas.height)
}

/** A small picture of the icon with that SpellIcon id, drawn when the list is read. */
export function spellIconImage(id: number, size = 32): HTMLCanvasElement {
  const canvas = h('canvas', { class: 'spell-icon-small', width: String(size), height: String(size) })
  if (id > 0)
    void spellIcons().then((all) =>
      drawSpellIcon(
        canvas,
        all.find((i) => i.id === id)
      )
    )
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
      ...rows.slice(0, 600).map((icon) => {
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
      ? rows.length > 600
        ? `Showing 600 of ${rows.length.toLocaleString()} icons: filter to narrow them.`
        : `${rows.length.toLocaleString()} icons`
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
