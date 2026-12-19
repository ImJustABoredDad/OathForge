import {
  faArrowDown19,
  faArrowDown91,
  faChevronLeft,
  faChevronRight,
  faCube,
  faDragon,
  faMagnifyingGlass,
  faSpinner
} from '@fortawesome/free-solid-svg-icons'
import type { TemplateListItem } from '@shared/world-edit'
import { debounce, errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { scrollTopButton } from '../scroll-top'
import { Thumbnails } from '../model-view/thumbnails'

export type SpawnKind = 'creature' | 'gameobject'

/** The drag data a tile carries: `${kind}:${entry}`. */
export const SPAWN_DRAG_TYPE = 'application/x-spawn-template'

/** Parses a drop's spawn data (null when the drag didn't come from the tray). */
export function readSpawnDrag(data: DataTransfer | null): { kind: SpawnKind; entry: number } | null {
  const raw = data?.getData(SPAWN_DRAG_TYPE)
  const m = raw ? /^(creature|gameobject):(\d+)$/.exec(raw) : null
  return m ? { kind: m[1] as SpawnKind, entry: Number(m[2]) } : null
}

const TABS: { kind: SpawnKind; label: string; icon: typeof faDragon }[] = [
  { kind: 'creature', label: 'Creatures', icon: faDragon },
  { kind: 'gameobject', label: 'Game Objects', icon: faCube }
]

/** Templates read per page (more come as the grid is scrolled down). */
const PAGE = 60

interface TabState {
  query: string
  items: TemplateListItem[]
  done: boolean
  loaded: boolean
}

/** Limits of the tray's width, px (the default fits 3 previews per row). */
export const MIN_WIDTH = 200
export const MAX_WIDTH = 760

/**
 * The entity tray, left of the view: creature and game object templates as model previews in
 * their own tabs, by entry (ascending or descending), searched by name or entry. Drag a tile
 * into the world to spawn it. Each tab is read the first time it's shown, a page at a time;
 * folded, the tray is a small button.
 */
export class SpawnPanel {
  readonly el: HTMLElement
  private kind: SpawnKind = 'creature'
  private descending = false
  private readonly state: Record<SpawnKind, TabState> = {
    creature: { query: '', items: [], done: false, loaded: false },
    gameobject: { query: '', items: [], done: false, loaded: false }
  }
  private readonly input: HTMLInputElement
  private readonly grid: HTMLElement
  private readonly more: HTMLElement
  private readonly status: HTMLElement
  private readonly sortBtn: HTMLButtonElement
  private readonly tabs: Map<SpawnKind, HTMLElement>
  private readonly thumbs = new Thumbnails()
  private readonly visible = new Set<Element>()
  private readonly tileObserver: IntersectionObserver
  private readonly moreObserver: IntersectionObserver
  private request = 0
  private loading = false

  constructor(
    open: boolean,
    private readonly onToggle: (open: boolean) => void,
    /** The tray's width while it's dragged wider or narrower (`final` when let go). */
    private readonly onResize: (width: number, final: boolean) => void = () => {}
  ) {
    this.input = h('input', {
      type: 'search',
      class: 'map-tray-search',
      placeholder: 'Search by name or entry…',
      spellcheck: 'false'
    })
    this.grid = h('div', { class: 'map-tray-grid' })
    this.more = h('div', { class: 'map-tray-more' })
    this.status = h('div', { class: 'map-tray-status muted' })
    this.sortBtn = h('button', { class: 'icon-btn' })
    this.sortBtn.addEventListener('click', () => this.setDescending(!this.descending))
    this.tabs = new Map(
      TABS.map(({ kind, label, icon }) => {
        const b = h('button', { class: 'map-tray-tab', title: label }, fa(icon), h('span', {}, label))
        b.addEventListener('click', () => this.showTab(kind))
        return [kind, b]
      })
    )
    const fold = h('button', { class: 'icon-btn map-tray-fold', title: 'Fold the entity tray' }, fa(faChevronLeft))
    fold.addEventListener('click', () => this.setOpen(false))
    const unfold = h(
      'button',
      { class: 'map-tray-unfold', title: 'Entity tray: drag creatures and game objects into the world' },
      fa(faChevronRight)
    )
    unfold.addEventListener('click', () => this.setOpen(true))
    const scroller = h('div', { class: 'map-tray-scroll' }, this.grid, this.more)

    this.el = h(
      'aside',
      { class: 'map-tray' },
      unfold,
      h(
        'div',
        { class: 'map-tray-inner panel' },
        this.resizeHandle(),
        h('div', { class: 'map-tray-head' }, ...this.tabs.values(), h('span', { class: 'spacer' }), fold),
        h(
          'div',
          { class: 'map-tray-find' },
          h('span', { class: 'map-tray-search-wrap' }, fa(faMagnifyingGlass, 'map-tray-find-icon'), this.input),
          this.sortBtn
        ),
        scroller,
        h(
          'div',
          { class: 'map-tray-foot muted' },
          this.status,
          h('span', {}, 'Drag into the world to spawn'),
          scrollTopButton(scroller)
        )
      )
    )

    this.tileObserver = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            this.visible.add(e.target)
            this.loadThumb(e.target as HTMLElement)
          } else this.visible.delete(e.target)
        }
      },
      { root: scroller, rootMargin: '120px 0px' }
    )
    this.moreObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void this.load(false)
      },
      { root: scroller, rootMargin: '200px 0px' }
    )
    this.moreObserver.observe(this.more)

    const search = debounce(() => void this.load(true), 250)
    this.input.addEventListener('input', () => {
      this.state[this.kind].query = this.input.value
      search()
    })
    this.el.classList.toggle('open', open)
    this.markTab()
    this.markSort()
    if (open) void this.load(true)
  }

  get open(): boolean {
    return this.el.classList.contains('open')
  }

  /** The strip on the tray's right edge: drag it to make the tray wider or narrower. */
  private resizeHandle(): HTMLElement {
    const handle = h('div', { class: 'map-tray-resize', title: 'Drag to make the tray wider or narrower' })
    handle.addEventListener('pointerdown', (down) => {
      if (down.button !== 0) return
      down.preventDefault()
      handle.setPointerCapture(down.pointerId)
      handle.classList.add('dragging')
      const startX = down.clientX
      const startWidth = handle.parentElement!.getBoundingClientRect().width
      const room = (this.el.parentElement?.clientWidth ?? 1200) - 160
      let width = startWidth
      const move = (e: PointerEvent): void => {
        width = Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, room, startWidth + e.clientX - startX)))
        this.onResize(width, false)
      }
      const up = (): void => {
        handle.classList.remove('dragging')
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', up)
        handle.removeEventListener('pointercancel', up)
        this.onResize(width, true)
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', up)
      handle.addEventListener('pointercancel', up)
    })
    return handle
  }

  setOpen(open: boolean): void {
    if (open === this.open) return
    this.el.classList.toggle('open', open)
    if (open && !this.state[this.kind].loaded) void this.load(true)
    this.onToggle(open)
  }

  dispose(): void {
    this.request++
    this.tileObserver.disconnect()
    this.moreObserver.disconnect()
    this.thumbs.dispose()
  }

  private showTab(kind: SpawnKind): void {
    if (kind === this.kind) return
    this.kind = kind
    this.input.value = this.state[kind].query
    this.markTab()
    const s = this.state[kind]
    if (s.loaded) this.render(true)
    else void this.load(true)
  }

  private setDescending(on: boolean): void {
    this.descending = on
    this.markSort()
    for (const s of Object.values(this.state)) s.loaded = false
    void this.load(true)
  }

  private markTab(): void {
    for (const [kind, b] of this.tabs) b.classList.toggle('active', kind === this.kind)
  }

  private markSort(): void {
    this.sortBtn.replaceChildren(fa(this.descending ? faArrowDown91 : faArrowDown19))
    this.sortBtn.title = this.descending
      ? 'By entry, highest first (click: lowest first)'
      : 'By entry, lowest first (click: highest first)'
  }

  /** Reads a page of the tab's templates: the first one again (`fresh`), else the next. */
  private async load(fresh: boolean): Promise<void> {
    const kind = this.kind
    const s = this.state[kind]
    if (!fresh && (this.loading || s.done || !s.loaded)) return
    const mine = ++this.request
    this.loading = true
    this.more.replaceChildren(fa(faSpinner, 'fa-spin'))
    try {
      const offset = fresh ? 0 : s.items.length
      const page = await window.api.world.templateList(kind, s.query, this.descending, offset, PAGE)
      if (mine !== this.request) return
      s.items = fresh ? page : [...s.items, ...page]
      s.done = page.length < PAGE
      s.loaded = true
      this.render(fresh, fresh ? 0 : offset)
    } catch (err) {
      if (mine === this.request) this.status.textContent = errorMessage(err)
    } finally {
      if (mine === this.request) {
        this.loading = false
        this.more.replaceChildren()
      }
    }
  }

  /** Shows the tab's tiles (from `from` on, appended; or all of them again). */
  private render(fresh: boolean, from = 0): void {
    const s = this.state[this.kind]
    if (fresh) {
      for (const tile of this.grid.children) this.tileObserver.unobserve(tile)
      this.visible.clear()
      this.grid.replaceChildren()
      this.grid.parentElement!.scrollTop = 0
    }
    const tiles = s.items.slice(from).map((item) => this.tile(this.kind, item))
    this.grid.append(...tiles)
    for (const tile of tiles) this.tileObserver.observe(tile)
    this.status.textContent = s.items.length ? `${s.items.length}${s.done ? '' : '+'} shown` : 'Nothing found'
  }

  private tile(kind: SpawnKind, item: TemplateListItem): HTMLElement {
    const name = item.name || '(no name)'
    const thumb = h('div', { class: 'map-tray-thumb' })
    const tile = h(
      'div',
      { class: 'map-tray-tile', draggable: 'true', title: `${name} (${item.entry}): drag into the world` },
      thumb,
      h('div', { class: 'map-tray-name' }, name),
      h('div', { class: 'map-tray-entry' }, String(item.entry))
    )
    tile.dataset.kind = kind
    tile.dataset.display = String(item.displayId)
    const cached = item.displayId ? this.thumbs.cached(kind, item.displayId) : null
    if (cached !== undefined) this.fillThumb(thumb, cached, kind)
    else tile.dataset.pending = '1'
    tile.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(SPAWN_DRAG_TYPE, `${kind}:${item.entry}`)
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copy'
        const img = thumb.querySelector('img')
        if (img) e.dataTransfer.setDragImage(img, 32, 32)
      }
      tile.classList.add('dragging')
    })
    tile.addEventListener('dragend', () => tile.classList.remove('dragging'))
    return tile
  }

  private loadThumb(tile: HTMLElement): void {
    if (!tile.dataset.pending || tile.dataset.loading) return
    const kind = tile.dataset.kind as SpawnKind
    const display = Number(tile.dataset.display)
    const thumb = tile.firstElementChild as HTMLElement
    tile.dataset.loading = '1'
    thumb.replaceChildren(fa(faSpinner, 'fa-spin'))
    void this.thumbs
      .get(kind, display, () => this.visible.has(tile) && tile.isConnected)
      .then((url) => {
        delete tile.dataset.loading
        if (url === undefined) {
          thumb.replaceChildren()
          // Came back on screen while it waited: ask again.
          if (this.visible.has(tile)) this.loadThumb(tile)
          return
        }
        delete tile.dataset.pending
        this.fillThumb(thumb, url, kind)
      })
  }

  private fillThumb(thumb: HTMLElement, url: string | null, kind: SpawnKind): void {
    thumb.replaceChildren(
      url
        ? h('img', { src: url, alt: '', draggable: 'false' })
        : h(
            'span',
            { class: 'map-tray-none', title: 'No model the client can show' },
            fa(kind === 'creature' ? faDragon : faCube)
          )
    )
  }
}
