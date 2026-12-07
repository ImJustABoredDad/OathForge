import { faMagnifyingGlass } from '@fortawesome/free-solid-svg-icons'
import { LOOKUP_TITLES, type LookupKind, type LookupResult } from '@shared/lookups'
import { debounce, errorMessage, h } from '../lib/dom'
import { openModal } from './modal'

/** Search dialog for a lookup kind. Resolves the chosen result, or null when cancelled. */
export function openPicker(kind: LookupKind): Promise<LookupResult | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', placeholder: 'Search by name or id…', spellcheck: 'false' })
    const list = h('div', { class: 'picker-list' })
    const status = h('div', { class: 'picker-status muted' })
    let results: LookupResult[] = []
    let active = 0
    let request = 0

    const modal = openModal({
      title: `Find ${LOOKUP_TITLES[kind].toLowerCase()}`,
      icon: faMagnifyingGlass,
      width: 560,
      body: h('div', { class: 'picker' }, input, list, status),
      onCancel: () => resolve(null)
    })

    function choose(result: LookupResult): void {
      modal.close()
      resolve(result)
    }

    function render(): void {
      list.replaceChildren(
        ...results.map((r, i) => {
          const row = h(
            'div',
            { class: `picker-row${i === active ? ' active' : ''}` },
            h('span', { class: 'picker-id' }, String(r.id)),
            h('span', { class: 'picker-label' }, r.label || '(no name)'),
            r.detail ? h('span', { class: 'picker-detail' }, r.detail) : null
          )
          row.addEventListener('click', () => choose(r))
          row.addEventListener('mousemove', () => {
            if (active !== i) {
              active = i
              render()
            }
          })
          return row
        })
      )
      list.children[active]?.scrollIntoView({ block: 'nearest' })
    }

    async function search(): Promise<void> {
      const mine = ++request
      status.textContent = 'Searching…'
      try {
        const found = await window.api.lookups.search(kind, input.value)
        if (mine !== request) return
        results = found
        active = 0
        render()
        status.textContent =
          found.length === 0 ? 'Nothing found.' : found.length >= 100 ? 'Showing the first 100 results.' : ''
      } catch (err) {
        if (mine !== request) return
        results = []
        render()
        status.textContent = errorMessage(err)
      }
    }

    input.addEventListener(
      'input',
      debounce(() => void search(), 200)
    )
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        active = Math.max(0, Math.min(results.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)))
        render()
      } else if (e.key === 'Enter' && results[active]) {
        e.preventDefault()
        e.stopPropagation()
        choose(results[active])
      }
    })
    void search()
    input.focus()
  })
}
