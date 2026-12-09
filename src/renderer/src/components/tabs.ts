import type { IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { h } from '../lib/dom'
import { fa } from '../lib/icons'

export interface TabItem {
  id: string
  label: string
  icon?: IconDefinition
}

export interface Tabs {
  el: HTMLElement
  active(): string
  select(id: string): void
  /** Adds a tab at the end (nothing happens when it is there already). */
  add(item: TabItem): void
  /** Removes a tab (the first one is shown when it was the open one). */
  remove(id: string): void
  /** Dot on the tab: changed (amber) and/or has errors (red). */
  mark(id: string, state: { dirty: boolean; error: boolean }): void
}

export function createTabs(items: TabItem[], onSelect: (id: string) => void): Tabs {
  let current = items[0]?.id ?? ''
  const buttons = new Map<string, HTMLButtonElement>()
  const el = h('div', { class: 'tabs', role: 'tablist' })

  const addButton = (item: TabItem): void => {
    if (buttons.has(item.id)) return
    const btn = h(
      'button',
      { class: 'tab', role: 'tab' },
      item.icon ? fa(item.icon) : null,
      h('span', {}, item.label),
      h('span', { class: 'tab-mark' })
    )
    btn.addEventListener('click', () => {
      select(item.id)
      onSelect(item.id)
    })
    buttons.set(item.id, btn)
    el.append(btn)
  }
  items.forEach(addButton)

  function select(id: string): void {
    current = id
    buttons.forEach((btn, key) => btn.classList.toggle('active', key === id))
  }
  select(current)

  return {
    el,
    active: () => current,
    select,
    add: addButton,
    remove(id) {
      buttons.get(id)?.remove()
      buttons.delete(id)
      if (current === id) select([...buttons.keys()][0] ?? '')
    },
    mark(id, { dirty, error }) {
      const btn = buttons.get(id)
      btn?.classList.toggle('dirty', dirty)
      btn?.classList.toggle('has-error', error)
    }
  }
}
