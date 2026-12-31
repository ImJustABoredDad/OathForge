import type { CreatureListItem } from '@shared/creature/tables'
import type { GameObjectListItem } from '@shared/gameobject/tables'
import type { ItemListItem } from '@shared/item/tables'
import type { LootListItem, LootTableId } from '@shared/loot/tables'
import type { NpcTextListItem } from '@shared/npc-text/tables'
import type { VendorListItem } from '@shared/npc-vendor/tables'
import type { CharTitleListItem } from '@shared/title/tables'
import type { ProfessionListItem } from '@shared/profession/tables'
import type { SpellListItem } from '@shared/spell/tables'
import type { QuestListItem } from '@shared/quest/tables'
import { createRecordIndex, type RecordIndex } from '../components/record/record-index'
import { provider } from '../plugins/providers'

/** The lists the app keeps in memory, by name, and what a row of each holds. */
export interface IndexRows {
  creatures: CreatureListItem
  items: ItemListItem
  gameobjects: GameObjectListItem
  quests: QuestListItem
  titles: CharTitleListItem
  professions: ProfessionListItem
  spells: SpellListItem
  npcText: NpcTextListItem
  vendors: VendorListItem
}
export type IndexName = keyof IndexRows
export const INDEX_NAMES: IndexName[] = [
  'creatures',
  'items',
  'gameobjects',
  'quests',
  'titles',
  'professions',
  'spells',
  'npcText',
  'vendors'
]

/** The rows of a list, by the quick way (see Api.listText). */
export async function rowsOf<L>(name: Parameters<typeof window.api.listText>[0], kind?: string): Promise<L[]> {
  return JSON.parse(await window.api.listText(name, kind)) as L[]
}

const sources: { [K in IndexName]: () => Promise<IndexRows[K][]> } = {
  creatures: () => rowsOf('creatures'),
  items: () => rowsOf('items'),
  gameobjects: () => rowsOf('gameobjects'),
  quests: () => rowsOf('quests'),
  titles: () => rowsOf('titles'),
  professions: () => rowsOf('professions'),
  spells: () => rowsOf('spells'),
  npcText: () => rowsOf('npcText'),
  vendors: () => rowsOf('npcVendor')
}
const made = new Map<string, RecordIndex<never>>()

/** The built-in list of a table: one read-only SELECT of just the columns the list shows, loaded on first use. */
export function defaultIndex<K extends IndexName>(name: K): RecordIndex<IndexRows[K]> {
  let index = made.get(name)
  if (!index) {
    index = createRecordIndex(sources[name] as never) as RecordIndex<never>
    made.set(name, index)
  }
  return index as unknown as RecordIndex<IndexRows[K]>
}

/**
 * The list of a table, whichever tool needs it. It comes through the 'recordIndex' provider, so a
 * plugin can replace where a list comes from (another database, another version) for everyone at once.
 */
export const indexOf = <K extends IndexName>(name: K): RecordIndex<IndexRows[K]> => provider('recordIndex')(name)

const lootIndexes = new Map<LootTableId, RecordIndex<LootListItem>>()

/** One list per loot table, loaded the first time that table is opened (not at startup). */
export function lootIndex(table: LootTableId): RecordIndex<LootListItem> {
  let index = lootIndexes.get(table)
  if (!index) {
    index = createRecordIndex<LootListItem>(() => rowsOf('loot', table))
    lootIndexes.set(table, index)
  }
  return index
}

/** The lists read when the app opens (creatures and items: what other tools name ids with). */
export function loadIndexes(): void {
  void indexOf('creatures').load()
  void indexOf('items').load()
}
