import { faArrowDownShortWide, faArrowDownWideShort, faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons'
import { LOOKUP_TITLES, type LookupKind, type LookupResult } from '@shared/lookups'
import { plural } from '@shared/text'
import { debounce, errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { openModal } from './modal'
import { scrollTopButton } from './scroll-top'
import { sharedThumbnails, type ThumbKind } from './model-view/thumbnails'
import { spellDescription } from './spell-description'
import { drawSpellIcon } from './spell-icon'

/** Lookups whose results are 3D models: each row shows a small picture of the model, drawn as the row scrolls into view. */
const MODEL_KINDS: Partial<Record<LookupKind, ThumbKind>> = {
  display: 'creature',
  itemDisplay: 'item',
  gameobjectDisplay: 'gameobject'
}

type SortKey = 'match' | 'id' | 'name' | 'detail'
interface Sorting {
  key: SortKey
  descending: boolean
}
/** The order last chosen for each kind, kept while the app runs. */
const remembered = new Map<LookupKind, Sorting>()

const SORT_LABELS: Record<SortKey, string> = { match: 'Best match', id: 'ID', name: 'Name', detail: 'Detail' }

export interface PickerOptions {
  /** Ids the list already has: their rows say so (they can still be picked again). */
  have?: (id: number | string) => boolean
  /** Word for the confirm button of the several-at-once picker: "Add 3 items". Default: "item". */
  noun?: string
}

/** Search dialog for a lookup kind. Resolves the chosen result, or null when cancelled. */
export async function openPicker(kind: LookupKind): Promise<LookupResult | null> {
  return (await pickFrom(kind, false, {}))?.[0] ?? null
}

/**
 * The same dialog for adding many at once: tick rows (click, Shift+click for a range, Space or Enter on the
 * highlighted row), "Select all shown" takes everything the filters leave, and a pasted list of ids
 * ("2488 2489 2490-2495") finds them all and ticks them. The ticks stay while you search and filter again.
 * Resolves what is ticked, or null when cancelled.
 */
export function openMultiPicker(kind: LookupKind, options: PickerOptions = {}): Promise<LookupResult[] | null> {
  return pickFrom(kind, true, options)
}

/** "2488 2489, 2490-2495" as a list of ids; null when the text isn't one (or is a single id). */
function idList(text: string): number[] | null {
  const t = text.trim()
  if (!/^[\d\s,;-]+$/.test(t) || !/[\s,;-]/.test(t)) return null
  const ids: number[] = []
  for (const part of t.split(/[\s,;]+/).filter(Boolean)) {
    const range = /^(\d+)-(\d+)$/.exec(part)
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])]
      if (b < a || b - a > 20000) return null
      for (let id = a; id <= b; id++) ids.push(id)
    } else if (/^\d+$/.test(part)) ids.push(Number(part))
    else return null
  }
  return ids.length > 1 ? [...new Set(ids)] : null
}

function pickFrom(kind: LookupKind, multiple: boolean, options: PickerOptions): Promise<LookupResult[] | null> {
  return new Promise((resolve) => {
    const input = h('input', {
      type: 'text',
      placeholder: multiple
        ? 'Search by name or id, or paste a list of ids (2488 2489 2490-2495)…'
        : 'Search by name or id…',
      spellcheck: 'false'
    })
    const list = h('div', { class: 'picker-list' })
    const status = h('div', { class: 'picker-status muted' })
    const toTop = scrollTopButton(list)
    /** What the search found, in the order it came. */
    let found: LookupResult[] = []
    /** found, narrowed and sorted: what the list shows. */
    let results: LookupResult[] = []
    let active = 0
    let request = 0
    /** Ticked rows (several-at-once), in the order they were ticked. */
    const selected = new Map<string, LookupResult>()
    let lastTicked = -1
    let sorting: Sorting = remembered.get(kind) ?? { key: 'match', descending: false }
    const modelKind = MODEL_KINDS[kind]
    const visible = new Set<Element>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            visible.add(e.target)
            loadPicture(e.target as HTMLElement)
          } else visible.delete(e.target)
        }
      },
      { root: list, rootMargin: '160px 0px' }
    )
    /** Rows drawn so far: all the results are there, drawn a screenful at a time so a search that finds everything stays quick. */
    let drawn = 0
    const CHUNK = 200

    // ── Sort and narrow ──────────────────────────────────────────────
    const sortButtons = (['match', 'id', 'name', 'detail'] as SortKey[]).map((key) => {
      const btn = h('button', { class: 'sort-btn', type: 'button' })
      btn.addEventListener('click', () => {
        sorting = { key, descending: sorting.key === key && key !== 'match' ? !sorting.descending : false }
        remembered.set(kind, sorting)
        refresh(false)
      })
      return { key, btn }
    })
    const narrow = h('input', { type: 'search', placeholder: 'Narrow these results…', spellcheck: 'false' })
    const from = h('input', { type: 'number', placeholder: 'ID from', min: '0' })
    const to = h('input', { type: 'number', placeholder: 'to', min: '0' })
    const idRange = h('span', { class: 'picker-range' }, from, to)
    // Filters by what the results are (items: type, subtype, slot), offered when the results have them.
    type Facet = 'type' | 'subtype' | 'slot'
    const facetNames: Record<Facet, string> = { type: 'Any type', subtype: 'Any subtype', slot: 'Any slot' }
    const facetBoxes = (['type', 'subtype', 'slot'] as Facet[]).map((facet) => {
      const select = h('select', { title: facetNames[facet].replace('Any ', 'Filter by ') })
      select.addEventListener('change', () => {
        if (facet === 'type') fillFacet('subtype')
        refresh(false)
      })
      return { facet, select }
    })
    const facetRow = h('div', { class: 'picker-facets' }, ...facetBoxes.map((b) => b.select))
    const facetOf = (r: LookupResult, facet: Facet): string | undefined => r.facets?.[facet]
    const chosen = (facet: Facet): string => facetBoxes.find((b) => b.facet === facet)!.select.value

    /** The choices of one drop-down: the values the results have (subtypes: of the chosen type). */
    function fillFacet(facet: Facet): void {
      const select = facetBoxes.find((b) => b.facet === facet)!.select
      const before = select.value
      const type = chosen('type')
      const values = new Set<string>()
      for (const r of found) {
        if (facet === 'subtype' && type && facetOf(r, 'type') !== type) continue
        const v = facetOf(r, facet)
        if (v) values.add(v)
      }
      const sorted = [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      select.replaceChildren(
        h('option', { value: '' }, facetNames[facet]),
        ...sorted.map((v) => h('option', { value: v }, v))
      )
      select.value = values.has(before) ? before : ''
      select.hidden = values.size < 2
    }
    const tools = h(
      'div',
      { class: 'picker-tools' },
      h('div', { class: 'sort-group' }, ...sortButtons.map((s) => s.btn)),
      h('div', { class: 'picker-narrow' }, narrow, idRange),
      facetRow
    )

    const confirm = h('button', { class: 'btn primary', type: 'button' })
    const selectAll = h(
      'button',
      { class: 'btn small', type: 'button', title: 'Tick every result the filters leave' },
      'Select all shown'
    )
    const clear = h('button', { class: 'btn small ghost', type: 'button' }, 'Clear')
    const bar = h('div', { class: 'picker-bar' }, status, toTop, ...(multiple ? [selectAll, clear, confirm] : []))
    confirm.addEventListener('click', () => done())
    selectAll.addEventListener('click', () => {
      for (const r of results) selected.set(String(r.id), r)
      syncTicks()
    })
    clear.addEventListener('click', () => {
      selected.clear()
      syncTicks()
    })

    const description = kind === 'spell' ? spellDescription() : null
    const modal = openModal({
      title: `Find ${LOOKUP_TITLES[kind].toLowerCase()}`,
      icon: faMagnifyingGlass,
      width: 560,
      body: h('div', { class: 'picker' }, input, tools, list, description?.el, bar),
      onCancel: () => {
        observer.disconnect()
        resolve(null)
      }
    })

    function choose(result: LookupResult): void {
      observer.disconnect()
      modal.close()
      resolve([result])
    }

    function done(): void {
      if (!selected.size) return
      observer.disconnect()
      modal.close()
      resolve([...selected.values()])
    }

    /** Ticks or unticks a row (Shift: every row between it and the last one ticked). */
    function toggle(index: number, range: boolean): void {
      const r = results[index]
      if (!r) return
      const on = !selected.has(String(r.id))
      const [from, to] =
        range && lastTicked >= 0 ? [Math.min(lastTicked, index), Math.max(lastTicked, index)] : [index, index]
      for (let i = from; i <= to; i++) {
        const item = results[i]!
        if (on) selected.set(String(item.id), item)
        else selected.delete(String(item.id))
      }
      lastTicked = index
      syncTicks()
    }

    /** Shows the ticks on the drawn rows and the count on the buttons. */
    function syncTicks(): void {
      list.querySelectorAll<HTMLElement>('.picker-row').forEach((row, i) => {
        const on = selected.has(String(results[i]?.id))
        row.classList.toggle('ticked', on)
        const box = row.querySelector('input')
        if (box) box.checked = on
      })
      const n = selected.size
      confirm.textContent = n ? `Add ${n.toLocaleString()} ${options.noun ?? 'selected'}` : 'Nothing selected'
      confirm.disabled = !n
      clear.disabled = !n
      selectAll.disabled = !results.length
    }

    /** found → results: narrowed by the text and the id range, then sorted. */
    function refresh(newResults = true): void {
      if (newResults) {
        fillFacet('type')
        fillFacet('subtype')
        fillFacet('slot')
      }
      facetRow.hidden = facetBoxes.every((b) => b.select.hidden)
      const hasDetail = found.some((r) => r.detail)
      const numeric = found.length > 0 && found.every((r) => typeof r.id === 'number')
      idRange.hidden = !numeric
      if (sorting.key === 'detail' && !hasDetail) sorting = { key: 'match', descending: false }
      for (const { key, btn } of sortButtons) {
        btn.hidden = key === 'detail' && !hasDetail
        const on = sorting.key === key
        btn.classList.toggle('active', on)
        btn.replaceChildren(
          ...(key === 'match' ? [] : [fa(on && sorting.descending ? faArrowDownWideShort : faArrowDownShortWide)]),
          SORT_LABELS[key]
        )
        btn.title = key === 'match' ? 'The order the search found them' : `Sort by ${SORT_LABELS[key].toLowerCase()}`
      }
      const text = narrow.value.trim().toLowerCase()
      const min = from.value === '' ? -Infinity : Number(from.value)
      const max = to.value === '' ? Infinity : Number(to.value)
      let view = found.filter((r) => {
        if (numeric && ((r.id as number) < min || (r.id as number) > max)) return false
        for (const { facet, select } of facetBoxes) if (select.value && facetOf(r, facet) !== select.value) return false
        return !text || `${r.id} ${r.label} ${r.detail ?? ''}`.toLowerCase().includes(text)
      })
      if (sorting.key !== 'match') {
        const sign = sorting.descending ? -1 : 1
        const by: Record<Exclude<SortKey, 'match'>, (a: LookupResult, b: LookupResult) => number> = {
          id: (a, b) =>
            typeof a.id === 'number' && typeof b.id === 'number'
              ? a.id - b.id
              : String(a.id).localeCompare(String(b.id), undefined, { numeric: true }),
          name: (a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }),
          detail: (a, b) => (a.detail ?? '').localeCompare(b.detail ?? '', undefined, { numeric: true })
        }
        view = [...view].sort((a, b) => sign * by[sorting.key as Exclude<SortKey, 'match'>](a, b))
      }
      results = view
      active = 0
      lastTicked = -1
      render()
      syncTicks()
      status.textContent = !found.length
        ? 'Nothing found.'
        : view.length === found.length
          ? plural(found.length, 'result')
          : `${view.length.toLocaleString()} of ${plural(found.length, 'result')}`
    }

    // ── Pictures ─────────────────────────────────────────────────────
    /** The row's picture box (a pick-many row starts with its checkbox). */
    const pictureOf = (row: HTMLElement): HTMLElement => row.querySelector<HTMLElement>('.picker-thumb, .picker-icon')!

    function setPicture(row: HTMLElement, url: string | null): void {
      row.dataset.drawn = '1'
      pictureOf(row).replaceChildren(
        url
          ? h('img', { src: url, alt: '', draggable: 'false' })
          : h('span', { class: 'picker-thumb-none', title: 'No model the client can show' }, '–')
      )
    }

    function loadPicture(row: HTMLElement): void {
      if (row.dataset.drawn || row.dataset.loading) return
      if (row.dataset.icon) {
        row.dataset.drawn = '1'
        const canvas = h('canvas', { width: '32', height: '32' })
        pictureOf(row).replaceChildren(canvas)
        void drawSpellIcon(canvas, { id: 0, name: '', path: row.dataset.icon })
        return
      }
      if (!modelKind) return
      row.dataset.loading = '1'
      void sharedThumbnails()
        .get(modelKind, Number(row.dataset.id), () => visible.has(row) && row.isConnected)
        .then((url) => {
          delete row.dataset.loading
          if (url === undefined) {
            // Left the screen while it waited: asked again when it comes back.
            if (visible.has(row) && row.isConnected) loadPicture(row)
            return
          }
          setPicture(row, url)
        })
    }

    function makeRow(r: LookupResult, i: number): HTMLElement {
      const picture = modelKind || r.icon
      const row = h(
        'div',
        { class: modelKind ? 'picker-row with-thumb' : picture ? 'picker-row with-icon' : 'picker-row' },
        multiple ? h('input', { type: 'checkbox', class: 'picker-check', tabindex: '-1' }) : null,
        picture ? h('span', { class: modelKind ? 'picker-thumb' : 'picker-icon' }) : null,
        h('span', { class: 'picker-id' }, String(r.id)),
        h('span', { class: 'picker-label' }, r.label || '(no name)'),
        r.detail ? h('span', { class: 'picker-detail' }, r.detail) : null,
        options.have?.(r.id) ? h('span', { class: 'picker-have', title: 'Already in the list' }, 'in list') : null
      )
      if (selected.has(String(r.id))) {
        row.classList.add('ticked')
        ;(row.querySelector('input') as HTMLInputElement | null)?.setAttribute('checked', '')
      }
      if (picture) {
        row.dataset.id = String(r.id)
        if (r.icon) row.dataset.icon = r.icon
        const cached = modelKind ? sharedThumbnails().cached(modelKind, Number(r.id)) : undefined
        if (cached !== undefined) setPicture(row, cached)
        observer.observe(row)
      }
      row.addEventListener('click', (e) => (multiple ? toggle(i, e.shiftKey) : choose(r)))
      row.addEventListener('mousemove', () => {
        if (active !== i) {
          active = i
          markActive(false)
        }
      })
      return row
    }

    /** Draws rows up to `upTo` (and at least the next chunk). */
    function drawMore(upTo: number): void {
      const end = Math.min(results.length, Math.max(upTo + 1, drawn + CHUNK))
      const rows: HTMLElement[] = []
      for (let i = drawn; i < end; i++) rows.push(makeRow(results[i], i))
      list.append(...rows)
      drawn = end
    }

    function markActive(scroll: boolean): void {
      for (const row of list.querySelectorAll('.picker-row.active')) row.classList.remove('active')
      description?.show(Number(results[active]?.id))
      const row = list.children[active]
      row?.classList.add('active')
      if (scroll) row?.scrollIntoView({ block: 'nearest' })
    }

    function render(): void {
      observer.disconnect()
      visible.clear()
      list.replaceChildren()
      drawn = 0
      drawMore(active)
      list.scrollTop = 0
      markActive(false)
    }

    list.addEventListener('scroll', () => {
      if (drawn < results.length && list.scrollTop + list.clientHeight > list.scrollHeight - 200) drawMore(drawn)
    })

    async function search(): Promise<void> {
      const mine = ++request
      status.textContent = 'Searching…'
      try {
        const ids = multiple ? idList(input.value) : null
        if (ids) {
          // A pasted list of ids: every one that exists is found and ticked.
          const named = await window.api.lookups.resolve(kind, ids)
          if (mine !== request) return
          found = ids.flatMap((id) => {
            const label = named.results[String(id)]?.label
            return label == null ? [] : [{ id, label }]
          })
          for (const r of found) selected.set(String(r.id), r)
          refresh()
          status.textContent = `${found.length.toLocaleString()} of ${plural(ids.length, 'id')} found${found.length < ids.length ? ` (${(ids.length - found.length).toLocaleString()} don't exist)` : ''}`
          return
        }
        const rows = await window.api.lookups.search(kind, input.value)
        if (mine !== request) return
        found = rows
        refresh()
      } catch (err) {
        if (mine !== request) return
        found = []
        refresh()
        status.textContent = errorMessage(err)
      }
    }

    input.addEventListener(
      'input',
      debounce(() => void search(), 200)
    )
    const narrowed = debounce(() => refresh(false), 150)
    for (const box of [narrow, from, to]) box.addEventListener('input', narrowed)
    const keys = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        active = Math.max(0, Math.min(results.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)))
        if (active >= drawn) drawMore(active)
        markActive(true)
      } else if (e.key === 'Enter' && results[active]) {
        e.preventDefault()
        e.stopPropagation()
        if (!multiple) choose(results[active])
        else if (e.ctrlKey || e.metaKey) done()
        else {
          toggle(active, false)
          active = Math.min(results.length - 1, active + 1)
          if (active >= drawn) drawMore(active)
          markActive(true)
        }
      }
    }
    for (const box of [input, narrow, from, to]) box.addEventListener('keydown', keys)
    syncTicks()
    void search()
    input.focus()
  })
}
