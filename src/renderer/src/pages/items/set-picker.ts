import { faLayerGroup } from '@fortawesome/free-solid-svg-icons'
import type { DisplaySet } from '@shared/model'
import { GEAR_SLOTS } from '@shared/item/set-maker'
import { gearPreview } from './gear-preview'
import { openModal } from '../../components/modal'
import { errorMessage, h } from '../../lib/dom'

/** A read-only search of the same appearances available to Set Viewer and plugins. */
export function pickAppearance(apply: (set: DisplaySet) => void): void {
  const search = h('input', {
    type: 'search',
    placeholder: 'Set name, color, Set Viewer ID, game set ID or item ID',
    'aria-label': 'Find an armor set'
  })
  const status = h('span', { class: 'muted' }, 'Loading armor sets...')
  const list = h('div', { class: 'gear-results' })
  const preview = gearPreview()
  let selected: DisplaySet | undefined
  function use() {
    if (!selected) throw new Error('Choose a set first.')
    apply(selected)
    preview.dispose()
  }
  const modal = openModal({
    title: 'Choose displays from Set Viewer',
    icon: faLayerGroup,
    width: 850,
    body: h('div', { class: 'form-stack' }, search, status, h('div', { class: 'gear-picker' }, list, preview.el)),
    onCancel: preview.dispose,
    buttons: [
      { label: 'Cancel', kind: 'ghost', onClick: preview.dispose },
      { label: 'Use set', kind: 'primary', onClick: use }
    ]
  })
  void window.api.displays
    .sets()
    .then(({ sets, warning }) => {
      if (!search.isConnected) return
      sets.sort((a, b) => a.name.localeCompare(b.name) || a.variant.localeCompare(b.variant))
      const filter = () => {
        const q = search.value.toLowerCase().trim()
        const matches = sets.filter(
          (s) =>
            !q ||
            String(s.entry) === q ||
            String(s.sourceSetId) === q ||
            (s.name + ' ' + s.variant).toLowerCase().includes(q) ||
            s.pieces.some((p) => p.name.toLowerCase().includes(q) || String(p.entry) === q || String(p.displayId) === q)
        )
        status.textContent = [matches.length + ' sets', warning].filter(Boolean).join(' / ')
        selected = undefined
        if (!matches.length) preview.show([])
        list.replaceChildren(
          ...matches.map((set) => {
            const count = GEAR_SLOTS.filter(({ slot }) => set.pieces.some((p) => p.slot === slot && p.displayId)).length
            const button = h(
              'button',
              { class: 'gear-result', type: 'button' },
              h(
                'span',
                {},
                h('strong', {}, set.name),
                h(
                  'small',
                  { class: 'muted' },
                  [set.variant, 'Set ' + set.entry, 'Game set ' + set.sourceSetId].filter(Boolean).join(' / ')
                )
              ),
              h('span', { class: 'chip' }, count + '/8')
            )
            const select = () => {
              list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false')
              button.setAttribute('aria-pressed', 'true')
              selected = set
              preview.show(set.pieces.filter((p) => p.slot !== 'back'))
            }
            button.onclick = button.onfocus = select
            button.ondblclick = () => {
              select()
              use()
              modal.close()
            }
            if (!selected) select()
            return button
          })
        )
        list.scrollTop = 0
      }
      search.oninput = filter
      filter()
    })
    .catch((err) => {
      status.textContent = errorMessage(err)
    })
}
