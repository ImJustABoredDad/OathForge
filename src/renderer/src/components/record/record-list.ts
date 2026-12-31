import { createSelection } from './selection'
import {
  faArrowDown19,
  faArrowDown91,
  faArrowDownAZ,
  faArrowDownShortWide,
  faArrowDownWideShort,
  faArrowDownZA,
  faMagnifyingGlass,
  faRotate,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import type { Facets } from '@shared/item/facets'
import type { ListSortSettings } from '@shared/settings'
import { debounce, h } from '../../lib/dom'
import { scrollTopButton } from '../scroll-top'
import { sharedThumbnails, type ThumbKind } from '../model-view/thumbnails'
import { fa } from '../../lib/icons'
import type { ListItem, RecordIndex } from './record-index'

/** Height of one row in px; must match .list-row in list.css. Lists with pictures use `rowHeight`. */
const DEFAULT_ROW_HEIGHT = 40
/** Extra rows drawn above and below the visible ones, so fast scrolling doesn't flash. */
const OVERSCAN = 8

export interface SortDef<L> {
  key: string
  label: string
  ascending: IconDefinition
  descending: IconDefinition
  compare: (a: L, b: L) => number
}

/** What a row shows. */
export interface RowView {
  name: string
  /** Extra class on the name, e.g. item quality colour. */
  nameClass?: string
  sub?: string | null
  /** Right-hand column, top to bottom. */
  meta: { text: string; className?: string }[]
}

export interface RecordListConfig<L extends ListItem> {
  index: RecordIndex<L>
  /** Keep checkboxes visible and retain selections across searches. */
  multiSelect?: boolean
  /** Settings section that stores the sort order (none: the sort isn't remembered). */
  settingsKey?:
    | 'creatureList'
    | 'itemList'
    | 'itemSetList'
    | 'lootList'
    | 'questList'
    | 'npcTextList'
    | 'vendorList'
    | 'extendedCostList'
    | 'titleList'
    | 'professionList'
    | 'spellList'
    | 'displayList'
    | 'setList'
    | 'gameobjectList'
  /** Plural noun for the footer, e.g. "creatures". */
  plural: string
  placeholder: string
  sorts: SortDef<L>[]
  /** Text filter; `q` is lower case and trimmed. Digits also match entries starting with them. */
  matches: (item: L, q: string) => boolean
  /** Another filter the page keeps (dropdowns above the list); call `refilter()` when it changes. */
  extraFilter?: (item: L) => boolean
  /** What each row is, by name: the list then offers type, subtype and slot drop-downs (items). */
  facets?: (item: L) => Facets
  /** A picture of the item's 3D model at the left of its row, drawn as the row scrolls into view (the list then uses a taller row); null: nothing to draw. */
  thumbnail?: (item: L) => { kind: ThumbKind; id: number } | null
  /** A small icon in front of the row's name, made each time the row is drawn (so it must come from a cache). */
  icon?: (item: L) => HTMLElement
  row: (item: L) => RowView
}

export interface RecordList<L extends ListItem = ListItem> {
  el: HTMLElement
  setActive(entry: number | null): void
  endSelection(): void
  focusSearch(): void
  /** The rows that pass the filter, in list order. */
  visible(): readonly L[]
  /** Applies the filter again (the page's `extraFilter` changed). */
  refilter(): void
  dispose(): void
}

export const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** Sort by entry (or ID): every list has it. */
export function entrySort<L extends ListItem>(label = 'Entry'): SortDef<L> {
  return {
    key: 'entry',
    label,
    ascending: faArrowDown19,
    descending: faArrowDown91,
    compare: (a, b) => a.entry - b.entry
  }
}

/** Sort by name, A to Z; equal names by entry. */
export function nameSort<L extends ListItem & { name: string }>(label = 'Name'): SortDef<L> {
  return {
    key: 'name',
    label,
    ascending: faArrowDownAZ,
    descending: faArrowDownZA,
    compare: (a, b) => collator.compare(a.name, b.name) || a.entry - b.entry
  }
}

/** Sort by an amount (level, rows, menus…), low to high; equal amounts by entry. */
export function amountSort<L extends ListItem>(key: string, label: string, value: (item: L) => number): SortDef<L> {
  return {
    key,
    label,
    ascending: faArrowDownShortWide,
    descending: faArrowDownWideShort,
    compare: (a, b) => value(a) - value(b) || a.entry - b.entry
  }
}

/**
 * Every record on the left of an editor page: filtered and sorted in memory, and only the
 * visible rows are drawn, so tens of thousands of rows stay fast.
 */
export function createRecordList<L extends ListItem>(
  config: RecordListConfig<L>,
  onSelect: (entry: number) => void,
  onSelection?: (rows: L[] | null) => void
): RecordList<L> {
  const { index, sorts } = config
  const ROW_HEIGHT = config.thumbnail ? 52 : DEFAULT_ROW_HEIGHT
  let query = ''
  let sort: ListSortSettings = { sortBy: sorts[0]!.key, descending: false }
  let view: L[] = []
  let active: number | null = null

  // ── Elements ─────────────────────────────────────────────────────
  const input = h('input', { type: 'search', placeholder: config.placeholder, spellcheck: 'false' })
  const sortButtons = sorts.map((def) => {
    const btn = h('button', { class: 'sort-btn' })
    btn.addEventListener('click', () =>
      setSort({ sortBy: def.key, descending: sort.sortBy === def.key ? !sort.descending : false })
    )
    return { def, btn }
  })
  // Type, subtype and slot: the values the rows have, picked from drop-downs.
  type Facet = keyof Facets
  const facetOf = config.facets
  const facetNames: Record<Facet, string> = { type: 'Any type', subtype: 'Any subtype', slot: 'Any slot' }
  const facetBoxes = (['type', 'subtype', 'slot'] as Facet[]).map((facet) => {
    const select = h('select', { title: facetNames[facet].replace('Any ', 'Filter by ') })
    select.addEventListener('change', () => {
      if (facet === 'type') fillFacet('subtype')
      rebuild()
    })
    return { facet, select }
  })
  const facetRow = h('div', { class: 'list-facets' }, ...facetBoxes.map((b) => b.select))
  facetRow.hidden = true
  const reloadBtn = h('button', { class: 'icon-btn small', title: 'Reload the list from the database' }, fa(faRotate))
  const spacer = h('div', { class: 'list-spacer' })
  const layer = h('div', { class: 'list-layer' })
  const viewport = h('div', { class: 'list-rows' }, spacer, layer)
  const footerText = h('span', {})
  const footer = h('div', { class: 'list-footer muted' }, footerText, scrollTopButton(viewport))

  const el = h(
    'aside',
    { class: 'list panel' },
    h('div', { class: 'list-search' }, fa(faMagnifyingGlass), input),
    h(
      'div',
      { class: 'list-sort' },
      h('div', { class: 'sort-group' }, ...sortButtons.map((s) => s.btn)),
      h('span', { class: 'spacer' }),
      reloadBtn
    ),
    facetRow,
    viewport,
    footer
  )

  const selection = onSelection
    ? createSelection<L, number>(
        (row) => row.entry,
        () => active,
        renderRows,
        onSelection,
        config.multiSelect ? () => index.items() : undefined
      )
    : null
  if (selection) {
    if (!config.multiSelect) input.after(selection.toggle)
    viewport.before(selection.bar)
  }
  const chosen = (facet: Facet): string => facetBoxes.find((b) => b.facet === facet)!.select.value

  /** The choices of one drop-down: the values the rows have (subtypes: of the chosen type). */
  function fillFacet(facet: Facet): void {
    if (!facetOf) return
    const select = facetBoxes.find((b) => b.facet === facet)!.select
    const before = select.value
    const type = chosen('type')
    const values = new Set<string>()
    for (const item of index.items()) {
      const facets = facetOf(item)
      if (facet === 'subtype' && type && facets.type !== type) continue
      const v = facets[facet]
      if (v) values.add(v)
    }
    select.replaceChildren(
      h('option', { value: '' }, facetNames[facet]),
      ...[...values].sort(collator.compare).map((v) => h('option', { value: v }, v))
    )
    select.value = values.has(before) ? before : ''
    select.hidden = values.size < 2
  }

  /** Called when the rows change: the drop-downs offer what the rows have now. */
  function fillFacets(): void {
    if (!facetOf) return
    for (const f of ['type', 'subtype', 'slot'] as Facet[]) fillFacet(f)
    facetRow.hidden = facetBoxes.every((b) => b.select.hidden)
  }

  // ── Filtering and sorting ────────────────────────────────────────
  function rebuild(): void {
    const q = query.trim().toLowerCase()
    const extra = config.extraFilter
    let all = extra ? index.items().filter(extra) : index.items()
    if (facetOf && facetBoxes.some((b) => b.select.value)) {
      const wanted = facetBoxes.filter((b) => b.select.value)
      all = all.filter((item) => {
        const facets = facetOf(item)
        return wanted.every((b) => facets[b.facet] === b.select.value)
      })
    }
    const isNumber = /^\d+$/.test(q)
    const rows = q
      ? all.filter((item) => (isNumber && String(item.entry).startsWith(q)) || config.matches(item, q))
      : [...all]
    const compare = (sorts.find((s) => s.key === sort.sortBy) ?? sorts[0]!).compare
    rows.sort(sort.descending ? (a, b) => compare(b, a) : compare)
    // Typing an exact entry puts that record first, whatever the sort.
    const exact = isNumber ? rows.findIndex((item) => item.entry === Number(q)) : -1
    if (exact > 0) rows.unshift(...rows.splice(exact, 1))
    view = rows
    selection?.update(view)
    spacer.style.height = `${view.length * ROW_HEIGHT}px`
    renderSortButtons()
    renderFooter()
    renderRows()
  }

  function setSort(next: ListSortSettings): void {
    sort = next
    rebuild()
    scrollToActive()
    if (config.settingsKey) void window.api.settings.update(config.settingsKey, sort).catch(() => {})
  }

  // ── Rendering ────────────────────────────────────────────────────
  function renderSortButtons(): void {
    for (const { def, btn } of sortButtons) {
      const on = sort.sortBy === def.key
      const descending = on && sort.descending
      btn.classList.toggle('active', on)
      btn.replaceChildren(fa(descending ? def.descending : def.ascending), def.label)
      btn.title = on
        ? `Sorted by ${def.label.toLowerCase()}, ${descending ? 'descending' : 'ascending'}. Click to reverse.`
        : `Sort by ${def.label.toLowerCase()}`
    }
  }

  function renderFooter(): void {
    const total = index.items().length
    const loading = index.isLoading()
    const error = index.error()
    reloadBtn.classList.toggle('spinning', loading)
    if (error) footerText.textContent = error
    else if (loading && total === 0) footerText.textContent = `Loading ${config.plural}…`
    else if (query.trim())
      footerText.textContent = `${view.length.toLocaleString()} of ${total.toLocaleString()} ${config.plural}`
    else footerText.textContent = `${total.toLocaleString()} ${config.plural}`
  }

  let frame = 0
  function scheduleRows(): void {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0
        renderRows()
      })
  }

  /** Draws only the rows inside (or near) the visible part of the list. */
  function renderRows(): void {
    const first = Math.max(0, Math.floor(viewport.scrollTop / ROW_HEIGHT) - OVERSCAN)
    const last = Math.min(view.length, Math.ceil((viewport.scrollTop + viewport.clientHeight) / ROW_HEIGHT) + OVERSCAN)
    layer.style.transform = `translateY(${first * ROW_HEIGHT}px)`
    const rows: HTMLElement[] = []
    shownThumbs.clear()
    for (let i = first; i < last; i++) rows.push(renderRow(view[i]!))
    layer.replaceChildren(...rows)
  }

  /** The picture slots of the rows drawn now, by picture: the ones a finished drawing is put into. */
  const shownThumbs = new Map<string, HTMLElement>()

  function fillThumb(slot: HTMLElement, url: string | null): void {
    slot.replaceChildren(
      url
        ? h('img', { src: url, alt: '', draggable: 'false' })
        : h('span', { class: 'list-thumb-none', title: 'No model the client can show' }, '–')
    )
  }

  /** The row's picture: the one already drawn, or asked for (the newest rows first, off-screen ones skipped). */
  function thumbSlot(item: L): HTMLElement | null {
    if (!config.thumbnail) return null
    const wanted = config.thumbnail(item)
    const slot = h('span', { class: 'list-thumb' })
    if (!wanted) {
      fillThumb(slot, null)
      return slot
    }
    const key = `${wanted.kind}:${wanted.id}`
    const thumbs = sharedThumbnails()
    const cached = thumbs.cached(wanted.kind, wanted.id)
    if (cached !== undefined) {
      fillThumb(slot, cached)
      return slot
    }
    shownThumbs.set(key, slot)
    const ask = (): void => {
      void thumbs
        .get(wanted.kind, wanted.id, () => shownThumbs.has(key))
        .then((url) => {
          if (url === undefined) {
            // Scrolled away while it waited: asked again if the row is on screen again.
            if (shownThumbs.has(key)) ask()
            return
          }
          const current = shownThumbs.get(key)
          if (current) fillThumb(current, url)
        })
    }
    ask()
    return slot
  }

  function renderRow(item: L): HTMLElement {
    const v = config.row(item)
    const el = h(
      'button',
      { class: `list-row${item.entry === active ? ' active' : ''}`, tabindex: '-1', style: `height:${ROW_HEIGHT}px` },
      thumbSlot(item),
      h('span', { class: 'list-entry' }, String(item.entry)),
      config.icon?.(item) ?? null,
      h(
        'span',
        { class: 'list-main' },
        h('span', { class: `list-name ${v.nameClass ?? ''}` }, v.name || '(no name)'),
        v.sub ? h('span', { class: 'list-sub' }, v.sub) : null
      ),
      h('span', { class: 'list-meta' }, ...v.meta.map((m) => h('span', { class: m.className }, m.text)))
    )

    const open = () => onSelect(item.entry)
    if (selection) selection.bind(el, item, open)
    else el.addEventListener('click', open)
    return el
  }

  function scrollToActive(): void {
    const position = view.findIndex((item) => item.entry === active)
    if (position < 0) return
    const top = position * ROW_HEIGHT
    if (top < viewport.scrollTop) viewport.scrollTop = top
    else if (top + ROW_HEIGHT > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = top + ROW_HEIGHT - viewport.clientHeight
    renderRows()
  }

  // ── Events ───────────────────────────────────────────────────────
  function applySearch(): void {
    if (query === input.value) return
    query = input.value
    viewport.scrollTop = 0
    rebuild()
  }
  const delayedSearch = debounce(applySearch, 60)
  selection?.toggle.addEventListener('click', applySearch)
  input.addEventListener('input', () => {
    if (selection?.enabled()) applySearch()
    else delayedSearch()
  })

  // Arrow keys in the filter box move through the list; Enter opens the highlighted or first match.
  input.addEventListener('keydown', (e) => {
    if (selection?.enabled()) return
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return
    if (view.length === 0) return
    e.preventDefault()
    const position = view.findIndex((item) => item.entry === active)
    let next: number
    if (e.key === 'Enter' || position < 0) next = Math.max(0, position)
    else next = Math.max(0, Math.min(view.length - 1, position + (e.key === 'ArrowDown' ? 1 : -1)))
    onSelect(view[next]!.entry)
  })

  viewport.addEventListener('scroll', scheduleRows, { passive: true })
  const resize = new ResizeObserver(scheduleRows)
  resize.observe(viewport)
  reloadBtn.addEventListener('click', () => void index.load(true))
  const unsubscribe = index.subscribe(() => {
    fillFacets()
    rebuild()
  })

  const settingsKey = config.settingsKey
  if (settingsKey)
    void window.api.settings.get().then((s) => {
      const saved = s[settingsKey]
      if (sorts.some((d) => d.key === saved.sortBy)) {
        sort = saved
        rebuild()
      }
    })
  fillFacets()
  rebuild()
  void index.load()

  return {
    el,
    setActive(entry) {
      active = entry
      scrollToActive()
    },
    focusSearch() {
      input.focus()
      input.select()
    },
    endSelection: () => selection?.end(),
    visible: () => view,
    refilter: rebuild,
    dispose() {
      unsubscribe()
      resize.disconnect()
    }
  }
}
