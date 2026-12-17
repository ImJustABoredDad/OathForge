import { faCopy, faEye } from '@fortawesome/free-solid-svg-icons'
import { INVENTORY_TYPE } from '@shared/item/enums'
import type { DisplaySet, SetPiece } from '@shared/model'
import { iconCanvas } from '../../components/preview/item-tooltip'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'

const slots = new Map(INVENTORY_TYPE.map((s) => [s.value, s.label]))
const slotName = (piece: SetPiece): string => slots.get(piece.inventoryType) ?? 'Unknown slot'
export const WORN = new Set([1, 3, 4, 5, 6, 7, 8, 9, 10, 16, 19, 20])

export function matchesSet(set: DisplaySet, q: string): boolean {
  return (
    String(set.sourceSetId) === q ||
    set.pieces.some(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        slotName(p).toLowerCase().includes(q) ||
        String(p.entry).startsWith(q) ||
        (p.displayId > 0 && String(p.displayId).startsWith(q))
    )
  )
}

export function showSet(
  info: HTMLElement,
  set: DisplaySet,
  copy: (text: string, description: string) => void,
  openDisplay: (id: number) => void
): void {
  const table = h(
    'button',
    { class: 'btn small', title: 'Copy the pieces with their slots, names and IDs' },
    fa(faCopy),
    'Copy table'
  )
  table.onclick = () =>
    copy(
      [
        'Slot\tName\tItem ID\tDisplay ID',
        ...set.pieces.map((p) => [slotName(p), p.name, p.entry, p.displayId || ''].join('\t'))
      ].join('\n'),
      'set table'
    )
  const setId = h(
    'button',
    { class: 'btn small', title: 'Copy Oath Forge Set Viewer ID for core.services.displays.getSet()' },
    'Set ' + set.entry,
    fa(faCopy)
  )
  setId.onclick = () => copy(String(set.entry), 'set ID ' + set.entry)
  const source = h(
    'button',
    { class: 'btn small ghost', title: 'Copy the original game set ID' },
    'Game set ' + set.sourceSetId,
    fa(faCopy)
  )
  source.onclick = () => copy(String(set.sourceSetId), 'game set ID ' + set.sourceSetId)
  const head = h(
    'div',
    { class: 'set-head' },
    h('div', { class: 'display-info-title' }, set.name),
    set.variant && h('div', { class: 'muted' }, set.variant),
    h('div', { class: 'set-actions' }, setId, source, table)
  )
  const rows = h('div', { class: 'set-rows' })
  info.replaceChildren(head, rows)
  info.scrollTop = 0
  for (const p of set.pieces) {
    const row = h('div', { class: 'set-piece' })
    rows.append(row)
    const icon = h('span', { class: 'set-icon' })
    if (p.icon)
      void iconCanvas(p.icon, 32)
        .then((canvas) => icon.replaceChildren(canvas))
        .catch(() => {})
    const item = h('button', { class: 'btn small ghost', title: 'Copy item ID' }, 'Item ' + p.entry)
    item.onclick = () => copy(String(p.entry), 'item ID ' + p.entry)
    const display = h(
      'button',
      { class: 'btn small set-display', title: 'Copy display ID', disabled: !p.displayId },
      p.displayId ? 'Display ' + p.displayId : 'No display',
      p.displayId ? fa(faCopy) : null
    )
    display.onclick = () => copy(String(p.displayId), 'display ID ' + p.displayId)
    const open = h(
      'button',
      {
        class: 'btn small ghost',
        title: 'Open in Item Displays',
        'aria-label': 'Inspect ' + p.name,
        disabled: !p.displayId
      },
      fa(faEye)
    )
    open.onclick = () => openDisplay(p.displayId)
    row.replaceChildren(
      icon,
      h(
        'div',
        { class: 'set-description' },
        h('div', { class: p.quality !== undefined ? 'quality-' + p.quality : '' }, p.name),
        h('div', { class: 'muted' }, [slotName(p), p.level ? 'Item level ' + p.level : ''].filter(Boolean).join(' / '))
      ),
      h('div', { class: 'set-actions' }, display, item, open)
    )
  }
}
