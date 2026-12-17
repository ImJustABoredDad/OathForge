/** Order determines the entry offsets. */
export const GEAR_SLOTS = [
  { slot: 'head', label: 'Helm', inventory: 1, weight: 0.9 },
  { slot: 'shoulders', label: 'Shoulders', inventory: 3, weight: 0.9 },
  { slot: 'chest', label: 'Chest', inventory: 5, weight: 1 },
  { slot: 'wrists', label: 'Wrists', inventory: 9, weight: 0.6 },
  { slot: 'hands', label: 'Hands', inventory: 10, weight: 0.9 },
  { slot: 'waist', label: 'Belt', inventory: 6, weight: 0.7 },
  { slot: 'legs', label: 'Legs', inventory: 7, weight: 1 },
  { slot: 'feet', label: 'Boots', inventory: 8, weight: 0.7 }
] as const

export type GearSlot = (typeof GEAR_SLOTS)[number]['slot']
export type GearWeights = Record<GearSlot, number>
export const DEFAULT_WEIGHTS = Object.fromEntries(GEAR_SLOTS.map(({ slot, weight }) => [slot, weight])) as GearWeights

export function validWeight(n: number): boolean {
  return n >= 0 && Number.isSafeInteger(Math.round(n * 10000)) && Math.round(n * 10000) / 10000 === n
}
