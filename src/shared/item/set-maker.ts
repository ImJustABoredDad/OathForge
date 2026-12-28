import { defaultRow, validateRow, type Row } from '../schema'
import { BONDING, CLASS_MASK, QUALITY, SOCKET_COLOR, STAT_TYPE } from './enums'
import { itemTemplate, NEW_ITEM_OVERRIDES } from './tables'

import { GEAR_SLOTS, DEFAULT_WEIGHTS, validWeight, type GearSlot, type GearWeights } from './gear-weights'
export { GEAR_SLOTS, type GearSlot } from './gear-weights'

export const SCHOOLS = ['holy', 'fire', 'nature', 'frost', 'shadow', 'arcane'] as const

export interface GearSetDraft {
  weights?: GearWeights
  allowableClass?: number
  bonding?: number
  name: string
  firstEntry: number
  subclass: number
  quality: number
  itemLevel: number
  requiredLevel: number
  robe: boolean
  armor: number
  resistances: Record<(typeof SCHOOLS)[number], number>
  stats: { type: number; value: number }[]
  sockets: number[]
  socketBonus: number
  pieces: Record<GearSlot, { suffix: string; displayId: number }>
}

// Scale decimal weights before multiplication so half points round away from zero.
function weighted(value: number, weight: number): number {
  const magnitude = Math.round((Math.abs(value) * Math.round(weight * 10000)) / 10000)
  return magnitude > 0 && value < 0 ? -magnitude : magnitude
}

const playableClasses = CLASS_MASK.reduce((mask, option) => mask | Number(option.value), 0)

export function validGearClasses(mask: number): boolean {
  return (
    mask === -1 || (Number.isInteger(mask) && mask > 0 && mask <= playableClasses && (mask & ~playableClasses) === 0)
  )
}

/** Build and validate all eight rows before opening a write transaction. */
export function gearRows(draft: GearSetDraft): Row[] {
  if (draft.allowableClass !== undefined && !validGearClasses(draft.allowableClass))
    throw new Error('Choose at least one playable class or All classes.')
  if (draft.bonding !== undefined && !BONDING.some((o) => o.value === draft.bonding))
    throw new Error('Choose a valid binding.')
  const name = draft.name.trim()
  if (!name) throw new Error('Enter a set name.')
  if (!Number.isSafeInteger(draft.firstEntry) || draft.firstEntry < 1 || draft.firstEntry > 4294967295 - 7)
    throw new Error('Choose a positive first entry with room for eight items.')
  if (![1, 2, 3, 4].includes(draft.subclass) || !QUALITY.some((q) => q.value === draft.quality))
    throw new Error('Choose an armor type and quality.')
  if (
    draft.stats.length !== 10 ||
    !draft.stats.every((s) => Number.isInteger(s.value) && STAT_TYPE.some((o) => o.value === s.type))
  )
    throw new Error('Use ten valid stat slots with whole-number values.')
  if (
    draft.sockets.length !== 3 ||
    !draft.sockets.every((c) => SOCKET_COLOR.some((o) => o.value === c)) ||
    draft.socketBonus < 0
  )
    throw new Error('Check the socket colors and bonus ID.')
  if (![draft.armor, ...SCHOOLS.map((s) => draft.resistances[s])].every(Number.isInteger))
    throw new Error('Armor and resistances must be whole numbers.')
  return GEAR_SLOTS.map(({ label }, i) => {
    const row = gearRow(draft, i)
    const error = Object.values(validateRow(itemTemplate, row))[0]
    if (error) throw new Error(label + ' - ' + error)
    return row
  })
}

/** The tooltip can render one piece even while the rest of the draft is incomplete. */
export function gearRow(draft: GearSetDraft, i: number): Row {
  const { slot, label, inventory } = GEAR_SLOTS[i]!
  const weight = (draft.weights ?? DEFAULT_WEIGHTS)[slot]
  if (!validWeight(weight)) throw new Error('Check the weight for ' + label + '.')
  const piece = draft.pieces[slot]
  if (!Number.isInteger(piece.displayId) || piece.displayId < 0)
    throw new Error('Check the display ID for ' + label + '.')
  const row: Row = {
    ...defaultRow(itemTemplate),
    ...NEW_ITEM_OVERRIDES,
    entry: draft.firstEntry + i,
    name: [draft.name.trim(), piece.suffix.trim()].filter(Boolean).join(' '),
    class: 4,
    subclass: draft.subclass,
    Quality: draft.quality,
    AllowableClass: draft.allowableClass ?? -1,
    bonding: draft.bonding ?? 0,
    ItemLevel: draft.itemLevel,
    RequiredLevel: draft.requiredLevel,
    InventoryType: slot === 'chest' && draft.robe ? 20 : inventory,
    displayid: piece.displayId,
    armor: weighted(draft.armor, weight),
    socketBonus: draft.socketBonus
  }
  // AzerothCore counts the used stats itself.
  if ('StatsCount' in row) row.StatsCount = 10
  for (const school of SCHOOLS) row[school + '_res'] = weighted(draft.resistances[school], weight)
  draft.stats.forEach(({ type, value }, j) => {
    row['stat_type' + (j + 1)] = type
    row['stat_value' + (j + 1)] = weighted(value, weight)
  })
  draft.sockets.forEach((color, j) => {
    row['socketColor_' + (j + 1)] = color
  })
  return row
}
