import type { ProfessionRecord, RecipeInfo, SkillTier } from '@shared/profession/tables'

/**
 * What the Professions page has read besides the open record: the spells' crafting columns and the
 * skill tiers. Kept for the life of the page; nothing in it is written.
 */
export interface ProfessionState {
  /** Spell id → what it makes and needs, for the spells asked about that are in the database. */
  info: Map<number, RecipeInfo>
  /** Spell ids read (found or not): only set once the answer is in, so “not found” is never guessed early. */
  loaded: Set<number>
  /** Spell ids asked about, answered or not yet. */
  asked: Set<number>
  tiers: SkillTier[]
  /** Reads the spells not asked about yet. */
  load(ids: number[]): Promise<void>
}

export function createState(): ProfessionState {
  /** The read in progress: a caller that finds nothing new to ask waits for it, so what it draws is complete. */
  let reading: Promise<void> = Promise.resolve()
  const state: ProfessionState = {
    info: new Map(),
    loaded: new Set(),
    asked: new Set(),
    tiers: [],
    async load(ids) {
      const wanted = [...new Set(ids)].filter((id) => id > 0 && !state.asked.has(id))
      if (!wanted.length) return reading.catch(() => {})
      // Mark as asked first: the same spells asked for again while this is in flight aren't read twice.
      for (const id of wanted) state.asked.add(id)
      const read = (async (): Promise<void> => {
        try {
          for (const info of await window.api.professions.recipeInfo(wanted)) state.info.set(info.id, info)
          for (const id of wanted) state.loaded.add(id)
        } catch (err) {
          for (const id of wanted) state.asked.delete(id)
          throw err
        }
      })()
      reading = Promise.all([reading.catch(() => {}), read.catch(() => {})]).then(() => undefined)
      return read
    }
  }
  void window.api.professions
    .tiers()
    .then((tiers) => (state.tiers = tiers))
    .catch(() => {})
  return state
}

/** A spell as the record has it: the database's, with the changes waiting to be saved on top; undefined when it has none. */
export function shownSpell(state: ProfessionState, record: ProfessionRecord, id: number): RecipeInfo | undefined {
  const base = state.info.get(id)
  const pending = record.spells.find((s) => s.id === id)
  if (!pending) return base
  if (pending.template > 0) {
    // A new spell is its template with the changes on top.
    const donor = state.info.get(pending.template)
    const extra = { ...donor?.extra, ...pending.extra }
    return {
      ...pending,
      extra,
      creates: true,
      effects: [24],
      description: donor?.description ?? '',
      icon: extra.spell_icon_id ?? 0,
      crafting: donor?.crafting ?? false
    }
  }
  if (!base) return undefined
  const extra = { ...base.extra, ...pending.extra }
  return {
    ...base,
    name: pending.name || base.name,
    item: base.creates ? pending.item : base.item,
    count: base.creates ? pending.count : base.count,
    reagents: pending.reagents,
    extra,
    icon: extra.spell_icon_id ?? base.icon
  }
}
