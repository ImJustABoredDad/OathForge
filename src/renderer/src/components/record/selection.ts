import { h } from '../../lib/dom'

// Selection follows stable record keys, including scripts that share an ID across source types.
export function createSelection<L, K extends number | string>(
  key: (row: L) => K,
  activeKey: () => K | null,
  renderRows: () => void,
  onSelection: (rows: L[] | null) => void,
  allRows?: () => readonly L[]
) {
  let view: readonly L[] = []
  let selecting = !!allRows
  let anchor: K | null = null
  const marked = new Set<K>()
  const toggle = h(
    'button',
    { class: 'btn ghost list-select', title: 'Select multiple records for deletion' },
    'Select'
  )
  const all = h('input', { type: 'checkbox' })
  const count = h('strong', {})
  const clear = h('button', { class: 'btn ghost' }, 'Clear')
  const bar = h(
    'div',
    { class: 'list-selection' },
    h(
      'label',
      { class: 'check', title: 'Select every matching record, including rows off screen' },
      all,
      'All results'
    ),
    h('span', { class: 'spacer' }),
    count,
    clear
  )
  bar.hidden = !selecting

  function syncSelection(): void {
    const rows = marked.size ? (allRows?.() ?? view).filter((row) => marked.has(key(row))) : []
    if (rows.length !== marked.size) {
      marked.clear()
      for (const row of rows) marked.add(key(row))
    }
    const visibleCount =
      allRows && marked.size ? view.reduce((n, row) => n + Number(marked.has(key(row))), 0) : rows.length
    all.checked = view.length > 0 && visibleCount === view.length
    all.indeterminate = visibleCount > 0 && !all.checked
    all.disabled = !view.length
    clear.disabled = !rows.length
    const hidden = rows.length - visibleCount
    count.textContent = rows.length.toLocaleString() + ' selected' + (hidden ? ' (' + hidden + ' hidden)' : '')
    onSelection(selecting ? rows : null)
  }

  function setSelecting(enabled: boolean, redraw = true): void {
    selecting = enabled
    toggle.textContent = enabled ? 'Done' : 'Select'
    toggle.title = enabled ? 'Clear selection and return to editing' : 'Select multiple records for deletion'
    bar.hidden = !enabled
    marked.clear()
    anchor = null
    if (redraw) {
      syncSelection()
      renderRows()
    }
  }

  function mark(item: L, range: boolean): void {
    const from = range && anchor !== null ? view.findIndex((row) => key(row) === anchor) : -1
    if (from >= 0) {
      const to = view.indexOf(item)
      for (let i = Math.min(from, to); i <= Math.max(from, to); i++) marked.add(key(view[i]!))
    } else {
      if (marked.has(key(item))) marked.delete(key(item))
      else marked.add(key(item))
      anchor = key(item)
    }
    syncSelection()
    renderRows()
  }
  toggle.addEventListener('click', () => setSelecting(!selecting))
  clear.addEventListener('click', () => setSelecting(true))
  all.addEventListener('change', () => {
    anchor = null
    for (const row of view) {
      if (all.checked) marked.add(key(row))
      else marked.delete(key(row))
    }
    syncSelection()
    renderRows()
  })

  function bind(el: HTMLButtonElement, item: L, onOpen: () => void) {
    if (selecting) {
      const checked = marked.has(key(item))
      el.classList.toggle('active', checked)
      el.setAttribute('aria-pressed', String(checked))
      el.title = 'Click to select or clear. Shift-click to select a range.'
      el.prepend(h('span', { class: 'list-mark', 'aria-hidden': 'true' }, checked ? '\u2713' : ''))
    }
    el.addEventListener('click', (e) => {
      if (selecting || e.ctrlKey || e.shiftKey) {
        const active = activeKey()
        if (!selecting && active !== null && view.some((row) => key(row) === active)) {
          setSelecting(true, false)
          anchor = active
          if (active !== key(item)) marked.add(active)
        }
        if (!selecting) setSelecting(true, false)
        mark(item, e.shiftKey)
      } else onOpen()
    })
  }
  return {
    toggle,
    bar,
    bind,
    enabled: () => selecting,
    end: () => setSelecting(!!allRows),
    update(rows: readonly L[]) {
      view = rows
      if (selecting) {
        if (anchor !== null && !view.some((row) => key(row) === anchor)) anchor = null
        syncSelection()
      }
    }
  }
}
