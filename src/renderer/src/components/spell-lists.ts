import { CAST_TIMES, DURATIONS, FOCUS_OBJECTS, RADII, RANGES, fillOptions, type SpellLists } from '@shared/spell/tables'

const EMPTY: SpellLists = {
  castTimes: [],
  durations: [],
  ranges: [],
  radii: [],
  focusObjects: [],
  durationMs: {},
  radiusYards: {},
  rangeYards: {}
}

let loaded: Promise<SpellLists> | null = null

/**
 * The small tables behind the spell dropdowns and the description tags (cast times, durations,
 * ranges, radii, focus objects), read once and put in the shared option lists the spell fields
 * use. Empty lists when the tables aren't imported yet.
 */
export function loadSpellLists(): Promise<SpellLists> {
  loaded ??= window.api.spells
    .lists()
    .catch(() => EMPTY)
    .then((lists) => {
      fillOptions(CAST_TIMES, lists.castTimes)
      fillOptions(DURATIONS, lists.durations)
      fillOptions(RANGES, lists.ranges)
      fillOptions(RADII, lists.radii)
      fillOptions(FOCUS_OBJECTS, lists.focusObjects)
      return lists
    })
  return loaded
}

/** Reads them again (after the DBC database was imported). */
export function resetSpellLists(): void {
  loaded = null
}
