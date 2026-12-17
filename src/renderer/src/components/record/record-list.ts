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
import type { ListSortSettings } from '@shared/settings'
import { debounce, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { ListItem, RecordIndex } from './record-index'

/** Height of one row in px; must match .list-row in list.css. */
const ROW_HEIGHT = 40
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
  /** Settings section that stores the sort order (none: the sort isn't remembered). */
  settingsKey?:
    | 'creatureList'
    | 'itemList'
    | 'lootList'
    | 'questList'
    | 'npcTextList'
    | 'vendorList'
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
  row: (item: L) => RowView
}

export interface RecordList<L extends ListItem = ListItem> {
  el: HTMLElement
  setActive(entry: number | null): void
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
  onSelect: (entry: number) => void
): RecordList<L> {
  const { index, sorts } = config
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
  const reloadBtn = h('button', { class: 'icon-btn small', title: 'Reload the list from the database' }, fa(faRotate))
  const spacer = h('div', { class: 'list-spacer' })
  const layer = h('div', { class: 'list-layer' })
  const viewport = h('div', { class: 'list-rows' }, spacer, layer)
  const footer = h('div', { class: 'list-footer muted' })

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
    viewport,
    footer
  )

  // ── Filtering and sorting ────────────────────────────────────────
  function rebuild(): void {
    const q = query.trim().toLowerCase()
    const extra = config.extraFilter
    const all = extra ? index.items().filter(extra) : index.items()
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
    if (error) footer.textContent = error
    else if (loading && total === 0) footer.textContent = `Loading ${config.plural}…`
    else if (query.trim())
      footer.textContent = `${view.length.toLocaleString()} of ${total.toLocaleString()} ${config.plural}`
    else footer.textContent = `${total.toLocaleString()} ${config.plural}`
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
    for (let i = first; i < last; i++) rows.push(renderRow(view[i]!))
    layer.replaceChildren(...rows)
  }

  function renderRow(item: L): HTMLElement {
    const v = config.row(item)
    const el = h(
      'button',
      { class: `list-row${item.entry === active ? ' active' : ''}`, tabindex: '-1' },
      h('span', { class: 'list-entry' }, String(item.entry)),
      h(
        'span',
        { class: 'list-main' },
        h('span', { class: `list-name ${v.nameClass ?? ''}` }, v.name || '(no name)'),
        v.sub ? h('span', { class: 'list-sub' }, v.sub) : null
      ),
      h('span', { class: 'list-meta' }, ...v.meta.map((m) => h('span', { class: m.className }, m.text)))
    )
    el.addEventListener('click', () => onSelect(item.entry))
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
  input.addEventListener(
    'input',
    debounce(() => {
      query = input.value
      viewport.scrollTop = 0
      rebuild()
    }, 120)
  )

  // Arrow keys in the filter box move through the list; Enter opens the highlighted or first match.
  input.addEventListener('keydown', (e) => {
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
  const unsubscribe = index.subscribe(rebuild)

  const settingsKey = config.settingsKey
  if (settingsKey)
    void window.api.settings.get().then((s) => {
      const saved = s[settingsKey]
      if (sorts.some((d) => d.key === saved.sortBy)) {
        sort = saved
        rebuild()
      }
    })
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
    visible: () => view,
    refilter: rebuild,
    dispose() {
      unsubscribe()
      resize.disconnect()
    }
  }
}
