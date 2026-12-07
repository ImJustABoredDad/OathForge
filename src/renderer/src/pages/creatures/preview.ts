import type { CreatureRecord } from '@shared/creature/tables'
import type { CreatureTooltipInfo } from '@shared/model'
import { buildCreatureTooltip } from '../../components/preview/creature-tooltip'
import { PreviewPanel, type RecordPreview } from '../../components/preview/preview-panel'
import { debounce, h } from '../../lib/dom'

const reactions = new Map<number, Promise<CreatureTooltipInfo | null>>()

function loadReaction(faction: number): Promise<CreatureTooltipInfo | null> {
  let hit = reactions.get(faction)
  if (!hit) {
    hit = window.api.client.creatureTooltip(faction).catch(() => null)
    reactions.set(faction, hit)
  }
  return hit
}

export function createCreaturePreview(): RecordPreview<CreatureRecord> {
  const panel = new PreviewPanel()
  const modelSelect = h('select', { title: 'Which of the creature’s models (modelid1–4)' })
  const equipSelect = h('select', { title: 'Equipment set (creature_equip_template ID)' })
  panel.extraControls.append(modelSelect, equipSelect)
  let current: CreatureRecord | null = null

  modelSelect.addEventListener('change', () => update())
  equipSelect.addEventListener('change', () => update())

  /** Replaces a select's options, keeping the chosen value when it's still there. */
  function fill(select: HTMLSelectElement, options: [string, string][]): void {
    const previous = select.value
    select.replaceChildren(...options.map(([value, label]) => h('option', { value }, label)))
    if (options.some(([value]) => value === previous)) select.value = previous
    select.hidden = options.length < 2
  }

  const update = debounce(() => {
    const record = current
    if (!record) {
      void panel.setTooltip(async () => null)
      void panel.setScene(null, async () => ({ unavailable: '' }), 'Open a creature to see it here.')
      return
    }
    const t = record.template
    void panel.setTooltip(async () => buildCreatureTooltip(t, await loadReaction(Number(t.faction ?? 0))))

    const models = [1, 2, 3, 4].map((i) => [i, Number(t[`modelid${i}`] ?? 0)] as const).filter(([, id]) => id > 0)
    fill(
      modelSelect,
      models.map(([i, id]) => [String(id), `Model ${i} (${id})`])
    )
    fill(equipSelect, [
      ['0', 'No equipment'],
      ...record.equipment.map((e, i): [string, string] => [String(i + 1), `Equipment ${e.ID ?? i + 1}`])
    ])
    if (record.equipment.length && equipSelect.value === '0' && !equipSelect.dataset.touched) equipSelect.value = '1'
    equipSelect.hidden = record.equipment.length === 0

    const displayId = Number(modelSelect.value || 0)
    if (!displayId) return void panel.setScene(null, async () => ({ unavailable: '' }), 'No model set (modelid1–4).')
    const set = record.equipment[Number(equipSelect.value) - 1]
    const equipment = set ? [1, 2, 3].map((i) => Number(set[`ItemID${i}`] ?? 0)) : []
    void panel.setScene(`${displayId}:${equipment.join(',')}`, () =>
      window.api.client.creatureScene(displayId, equipment)
    )
  }, 200)
  equipSelect.addEventListener('change', () => (equipSelect.dataset.touched = '1'))

  return {
    el: panel.el,
    show(record) {
      if (current && record && current.template.entry !== record.template.entry) delete equipSelect.dataset.touched
      current = record
      update()
    },
    dispose: () => panel.dispose()
  }
}
