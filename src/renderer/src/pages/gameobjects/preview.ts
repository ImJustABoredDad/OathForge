import type { GameObjectRecord } from '@shared/gameobject/tables'

/** What the preview reads; chest plugin records have it too. */
type Previewed = Pick<GameObjectRecord, 'template' | 'addon'>
import { PreviewPanel, type RecordPreview } from '../../components/preview/preview-panel'
import { debounce, h } from '../../lib/dom'
import { typeLabel } from './layout'

const LOCKED = 0x2

/** A small tooltip like the client's: name, type, "Locked", cast bar text. */
function buildTooltip(record: Previewed): HTMLElement {
  const t = record.template
  const flags = Number(record.addon?.flags ?? 0)
  const lines: HTMLElement[] = [h('div', { class: 'tt-line tt-name' }, String(t.name || '(no name)'))]
  lines.push(h('div', { class: 'tt-line tt-grey' }, `${typeLabel(t.type)} · type ${String(t.type)}`))
  if (flags & LOCKED) lines.push(h('div', { class: 'tt-line' }, 'Locked'))
  if (t.castBarCaption) lines.push(h('div', { class: 'tt-line tt-yellow' }, `Cast bar: ${String(t.castBarCaption)}`))
  const gold = Number(record.addon?.maxgold ?? 0)
  if (gold > 0) {
    const min = Number(record.addon?.mingold ?? 0)
    lines.push(h('div', { class: 'tt-line tt-small tt-grey' }, `Money: ${min}–${gold} copper`))
  }
  return h('div', { class: 'tooltip-wrap' }, h('div', { class: 'wow-tooltip' }, ...lines))
}

export function createGameObjectPreview(): RecordPreview<Previewed> {
  // Objects fill the view edge to edge at a snug fit; start a bit further out.
  const panel = new PreviewPanel({ zoomOut: 1.4 })
  let current: Previewed | null = null

  const update = debounce(() => {
    const record = current
    if (!record) {
      void panel.setTooltip(async () => null)
      void panel.setScene(null, async () => ({ unavailable: '' }), 'Open a game object to see it here.')
      return
    }
    void panel.setTooltip(async () => buildTooltip(record))
    const displayId = Number(record.template.displayId ?? 0)
    if (!displayId) return void panel.setScene(null, async () => ({ unavailable: '' }), 'No display set.')
    void panel.setScene(`go:${displayId}`, () =>
      window.api.displays.scene('gameobject', displayId, { race: 1, gender: 0 })
    )
  }, 200)

  return {
    el: panel.el,
    show(record) {
      current = record
      update()
    },
    dispose: () => panel.dispose()
  }
}
