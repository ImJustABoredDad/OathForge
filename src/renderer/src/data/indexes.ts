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

/**
 * The lists loaded when the app opens: one read-only SELECT each, with only the columns
 * the list shows (see CLAUDE.md).
 */
export const creatureIndex = createRecordIndex<CreatureListItem>(() => window.api.creatures.list())
export const itemIndex = createRecordIndex<ItemListItem>(() => window.api.items.list())

export function loadIndexes(): void {
  void creatureIndex.load()
  void itemIndex.load()
}

const lootIndexes = new Map<LootTableId, RecordIndex<LootListItem>>()

/** One list per loot table, loaded the first time that table is opened (not at startup). */
export function lootIndex(table: LootTableId): RecordIndex<LootListItem> {
  let index = lootIndexes.get(table)
  if (!index) {
    index = createRecordIndex<LootListItem>(() => window.api.loot.list(table))
    lootIndexes.set(table, index)
  }
  return index
}

/** gameobject_template, loaded the first time the Game Objects page is opened (not at startup). */
export const gameobjectIndex = createRecordIndex<GameObjectListItem>(() => window.api.gameobjects.list())

/** quest_template, loaded the first time the Quests page is opened (not at startup). */
export const questIndex = createRecordIndex<QuestListItem>(() => window.api.quests.list())

/** CharTitles.dbc in the DBC database (DBC page, Titles tab), loaded the first time the tab is opened. */
export const titleIndex = createRecordIndex<CharTitleListItem>(() => window.api.titles.list())

/** SkillLine.dbc in the DBC database (Skills page), loaded the first time the page is opened. */
export const professionIndex = createRecordIndex<ProfessionListItem>(() => window.api.professions.list())

/** Spell.dbc in the DBC database (Spells page), loaded the first time the page is opened. */
export const spellIndex = createRecordIndex<SpellListItem>(() => window.api.spells.list())

/** npc_text (Noteworthy page), loaded the first time its tab is opened. */
export const npcTextIndex = createRecordIndex<NpcTextListItem>(() => window.api.npcText.list())

/** npc_vendor (Noteworthy page), loaded the first time its tab is opened. */
export const vendorIndex = createRecordIndex<VendorListItem>(() => window.api.npcVendor.list())
