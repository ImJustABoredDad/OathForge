import { debounce, h } from '../lib/dom'
import { loadTooltipInfo } from './preview/item-preview'

/** The same localized, expanded spell text used in an item's in-game tooltip. */
export function spellDescription() {
  const el = h('div', { class: 'spell-description', role: 'status' })
  el.hidden = true
  let current = 0
  const load = debounce(async (id: number) => {
    if (!el.isConnected || id !== current) return
    const info = await loadTooltipInfo({ template: { spellid_1: id } })
    if (!el.isConnected || id !== current) return
    const spell = info?.spells[id]
    el.replaceChildren(
      h('strong', {}, spell?.name || 'Spell ' + id),
      h(
        'span',
        {},
        spell?.text || (spell ? 'No description for this spell.' : 'Description unavailable in the client spell data.')
      )
    )
  }, 100)
  return {
    el,
    show(id: number) {
      const next = Number.isSafeInteger(id) && id > 0 ? id : 0
      if (current === next) return
      current = next
      el.hidden = !next
      el.textContent = next ? 'Loading spell description...' : ''
      if (next) load(next)
    }
  }
}
