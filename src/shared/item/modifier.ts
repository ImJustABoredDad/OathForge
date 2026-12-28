import { fieldOf, validateValue, type Row } from '../schema'
import { itemTemplate } from './tables'

const slots = Array.from({ length: 10 }, (_, i) => i + 1)
const editable = new Set([...slots.map((i) => 'stat_value' + i), 'dmg_min1', 'dmg_max1'])
const columns = ['entry', 'name', 'Quality', 'StatsCount', ...slots.map((i) => 'stat_type' + i), ...editable]
/** The columns read for a change; the ones this game version's items don't have (StatsCount) are left out. */
export const modifierColumns = (): string[] => columns.filter((c) => itemTemplate.fields.some((f) => f.column === c))
export interface ItemPatch {
  before: Row
  changes: Record<string, number>
}

// Both the preview and the transaction enforce the same limits.
export function validatePatch({ before, changes }: ItemPatch): void {
  for (const [column, value] of Object.entries(changes)) {
    if (!editable.has(column) || typeof value !== 'number') throw new Error('Unsupported item change: ' + column)
    const error = validateValue(fieldOf(itemTemplate, column), value)
    if (error) throw new Error(error)
  }
  if ('dmg_min1' in changes || 'dmg_max1' in changes) {
    const min = changes.dmg_min1 ?? Number(before.dmg_min1)
    const max = changes.dmg_max1 ?? Number(before.dmg_max1)
    if (min < 0 || max < 0 || min > max)
      throw new Error('Damage must be nonnegative and minimum cannot exceed maximum.')
  }
}
