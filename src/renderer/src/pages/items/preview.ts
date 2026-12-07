import type { ItemRecord } from '@shared/item/tables'
import type { ItemTooltipInfo } from '@shared/model'
import { buildItemTooltip } from '../../components/preview/item-tooltip'
import {
  modelViewSettings,
  PreviewPanel,
  saveModelViewSettings,
  type RecordPreview
} from '../../components/preview/preview-panel'
import { debounce, h } from '../../lib/dom'

/** Races that can wear armor in the preview (ChrRaces ids). */
const RACES: [number, string][] = [
  [1, 'Human'],
  [2, 'Orc'],
  [3, 'Dwarf'],
  [4, 'Night Elf'],
  [5, 'Undead'],
  [6, 'Tauren'],
  [7, 'Gnome'],
  [8, 'Troll'],
  [10, 'Blood Elf'],
  [11, 'Draenei']
]

/** Inventory types shown on a character (armor); the rest are shown alone. */
const WORN = new Set([1, 3, 4, 5, 6, 7, 8, 9, 10, 16, 19, 20])

const tooltipInfo = new Map<string, Promise<ItemTooltipInfo | null>>()

function loadTooltipInfo(record: ItemRecord): Promise<ItemTooltipInfo | null> {
  const t = record.template
  const spells = [1, 2, 3, 4, 5].map((i) => Number(t[`spellid_${i}`] ?? 0)).filter((id) => id > 0)
  const request = { displayId: Number(t.displayid ?? 0), spells, itemSet: Number(t.itemset ?? 0) }
  const key = JSON.stringify(request)
  let hit = tooltipInfo.get(key)
  if (!hit) {
    hit = window.api.client
      .itemTooltip(request)
      .then((r) => ('unavailable' in r ? null : r))
      .catch(() => null)
    tooltipInfo.set(key, hit)
    if (tooltipInfo.size > 100) tooltipInfo.delete(tooltipInfo.keys().next().value!)
  }
  return hit
}

export function createItemPreview(): RecordPreview<ItemRecord> {
  const panel = new PreviewPanel()
  const race = h(
    'select',
    { title: 'Race wearing the item' },
    ...RACES.map(([id, name]) => h('option', { value: String(id) }, name))
  )
  const gender = h(
    'select',
    { title: 'Body' },
    h('option', { value: '0' }, 'Male'),
    h('option', { value: '1' }, 'Female')
  )
  const wearer = h('span', { class: 'preview-extra' }, race, gender)
  panel.extraControls.append(wearer)
  let current: ItemRecord | null = null

  void modelViewSettings().then((s) => {
    race.value = String(s.race)
    gender.value = String(s.gender)
  })
  const onWearer = (): void => {
    void saveModelViewSettings({ race: Number(race.value), gender: Number(gender.value) })
    update()
  }
  race.addEventListener('change', onWearer)
  gender.addEventListener('change', onWearer)

  const update = debounce(() => {
    const record = current
    if (!record) {
      void panel.setTooltip(async () => null)
      void panel.setScene(null, async () => ({ unavailable: '' }), 'Open an item to see it here.')
      return
    }
    void panel.setTooltip(async () => buildItemTooltip(record.template, await loadTooltipInfo(record)))
    const displayId = Number(record.template.displayid ?? 0)
    const slot = Number(record.template.InventoryType ?? 0)
    const worn = WORN.has(slot)
    wearer.hidden = !worn
    const options = { race: Number(race.value), gender: Number(gender.value) }
    if (!displayId) return void panel.setScene(null, async () => ({ unavailable: '' }), 'No display id set.')
    void panel.setScene(`${displayId}:${slot}:${worn ? `${options.race}:${options.gender}` : ''}`, () =>
      window.api.client.itemScene(displayId, slot, options)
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
