import { DEFAULT_WEIGHTS, GEAR_SLOTS, validWeight, type GearWeights } from '@shared/item/gear-weights'
import { openModal } from '../../components/modal'
import { h } from '../../lib/dom'

export function editWeights(weights: GearWeights, apply: (next: GearWeights) => void) {
  const fields = GEAR_SLOTS.map(({ slot, label }) => {
    const input = h('input', { type: 'number', min: '0', step: '0.0001', required: true, value: String(weights[slot]) })
    return { slot, input, el: h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input) }
  })
  openModal({
    title: 'Edit weights',
    width: 440,
    body: h(
      'div',
      { class: 'form-stack' },
      h(
        'p',
        {},
        'Each multiplier applies to stats, armor and resistances. For example, 0.9 gives 90% of each value. Changes apply to this set and future sets.'
      ),
      h('div', { class: 'gear-weights' }, ...fields.map((f) => f.el))
    ),
    buttons: [
      {
        label: 'Restore defaults',
        kind: 'ghost',
        onClick: () => {
          for (const { slot, input } of fields) input.value = String(DEFAULT_WEIGHTS[slot])
          return false
        }
      },
      { label: 'Cancel', kind: 'ghost', onClick: () => {} },
      {
        label: 'Save weights',
        kind: 'primary',
        onClick: async () => {
          const next = { ...weights }
          for (const { slot, input } of fields) {
            if (!input.reportValidity()) return false
            if (!validWeight(input.valueAsNumber))
              throw new Error('Use nonnegative weights with up to four decimal places.')
            next[slot] = input.valueAsNumber
          }
          const saved = await window.api.settings.update('setMakerWeights', next)
          apply(saved.setMakerWeights)
        }
      }
    ]
  })
}
