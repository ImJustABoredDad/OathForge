import { h } from '../../lib/dom'

/**
 * Edit mode's browsers (textures, models and WMOs): a long list of client files with a picture on each row, like the
 * record lists' thumbnails. Only the rows in view are made; a row keeps its picture while it stays in view, so the
 * pictures (drawn one at a time) aren't asked for again on every scroll.
 */

export const ASSET_ROW = 52

export interface AssetListOptions {
  /** Fills a row's picture slot; `shown` says whether the row is still on screen. */
  thumb(path: string, slot: HTMLElement, shown: () => boolean): void
  name(path: string): string
  /** The second line (the folder). */
  sub(path: string): string
  /** A short tag before the name (M2, WMO). */
  badge?(path: string): string
  active(path: string): boolean
  pick(path: string): void
  /** Rows can be dragged out (into the view) carrying their path as this data type. */
  dragType?: string
  /** Double-click (place it, use it…). */
  open?(path: string): void
  /** The rows' height in px (the usual one when left out; the CSS of `rowClass` must agree) and a class for them. */
  rowHeight?: number
  rowClass?: string
  /** Cards side by side in a row (1 when left out). */
  columns?: number
  /** A row's tooltip (its path when left out). */
  title?(path: string): string
}

export interface AssetList {
  el: HTMLElement
  /** `keep`: stays where it is scrolled to (the same list with a few more or fewer), else goes to the top. */
  setItems(paths: string[], keep?: boolean): void
  /** Marks the active row again (after a pick elsewhere). */
  refresh(): void
  /** Scrolls the active row into view. */
  reveal(): void
}

export function createAssetList(options: AssetListOptions): AssetList {
  const rowHeight = options.rowHeight ?? ASSET_ROW
  const columns = options.columns ?? 1
  const topOf = (i: number): number => Math.floor(i / columns) * rowHeight
  const spacer = h('div', { class: 'list-spacer' })
  const el = h('div', { class: 'asset-list' }, spacer)
  let items: string[] = []
  const rows = new Map<number, HTMLElement>()

  function makeRow(i: number): HTMLElement {
    const path = items[i]!
    const slot = h('span', { class: 'list-thumb' })
    const badge = options.badge?.(path)
    const row = h(
      'button',
      {
        type: 'button',
        class: `list-row asset-row ${options.rowClass ?? ''}`.trim(),
        title: options.title?.(path) ?? path,
        tabindex: '-1'
      },
      slot,
      h(
        'span',
        { class: 'list-main' },
        h(
          'span',
          { class: 'list-name' },
          badge ? h('span', { class: 'asset-badge' }, badge) : null,
          options.name(path)
        ),
        h('span', { class: 'list-sub' }, options.sub(path))
      )
    )
    row.style.top = `${topOf(i)}px`
    if (columns > 1) {
      row.style.left = `${((i % columns) / columns) * 100}%`
      row.style.width = `${100 / columns}%`
    }
    row.dataset.path = path
    row.classList.toggle('active', options.active(path))
    row.addEventListener('click', () => options.pick(path))
    if (options.open) row.addEventListener('dblclick', () => options.open!(path))
    if (options.dragType) {
      row.draggable = true
      row.addEventListener('dragstart', (e) => {
        if (!e.dataTransfer) return
        e.dataTransfer.setData(options.dragType!, path)
        e.dataTransfer.effectAllowed = 'copy'
        const picture = slot.querySelector('img, canvas')
        if (picture) e.dataTransfer.setDragImage(picture, 22, 22)
        row.classList.add('dragging')
      })
      row.addEventListener('dragend', () => row.classList.remove('dragging'))
    }
    options.thumb(path, slot, () => row.isConnected)
    return row
  }

  function draw(): void {
    const height = el.clientHeight || 400
    const first = Math.max(0, Math.floor(el.scrollTop / rowHeight) - 3) * columns
    const last = Math.min(items.length, (Math.ceil((el.scrollTop + height) / rowHeight) + 3) * columns)
    for (const [i, row] of rows)
      if (i < first || i >= last) {
        row.remove()
        rows.delete(i)
      }
    for (let i = first; i < last; i++) {
      if (rows.has(i)) continue
      const row = makeRow(i)
      rows.set(i, row)
      el.append(row)
    }
  }
  el.addEventListener('scroll', draw)
  // The list is made hidden (another tool): draw once it has a size.
  new ResizeObserver(() => draw()).observe(el)

  return {
    el,
    setItems(paths, keep = false) {
      items = paths
      for (const row of rows.values()) row.remove()
      rows.clear()
      spacer.style.height = `${Math.ceil(items.length / columns) * rowHeight}px`
      if (!keep) el.scrollTop = 0
      draw()
    },
    refresh() {
      for (const row of rows.values()) row.classList.toggle('active', options.active(row.dataset.path!))
    },
    reveal() {
      const i = items.findIndex((p) => options.active(p))
      if (i < 0) return
      const top = topOf(i)
      if (top < el.scrollTop || top + rowHeight > el.scrollTop + el.clientHeight)
        el.scrollTop = top - el.clientHeight / 2 + rowHeight / 2
    }
  }
}

/** A file's folder for a list's second line: the last few folders, the start dropped ("…\\BootyBay\\PassiveDoodads"). */
export function folderOf(path: string, parts = 3): string {
  const folders = path.split(/[\\/]/).slice(0, -1)
  if (/^world$/i.test(folders[0] ?? '')) folders.shift()
  const shown = folders.slice(-parts).join('\\')
  return folders.length > parts ? `…\\${shown}` : shown
}

/** Tabs over a list (All, Models, WMOs…): buttons in a row, one pressed. */
export function assetTabs<T extends string>(
  tabs: { id: T; label: string; title?: string }[],
  current: () => T,
  set: (id: T) => void
): { el: HTMLElement; refresh(): void } {
  const buttons = tabs.map((t) => {
    const b = h('button', { type: 'button', class: 'asset-tab', title: t.title ?? t.label }, t.label)
    b.addEventListener('click', () => {
      set(t.id)
      refresh()
    })
    return { t, b }
  })
  function refresh(): void {
    for (const { t, b } of buttons) b.classList.toggle('active', t.id === current())
  }
  refresh()
  return { el: h('div', { class: 'asset-tabs' }, ...buttons.map((x) => x.b)), refresh }
}
