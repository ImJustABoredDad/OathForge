import type { RowDataPacket } from 'mysql2/promise'
import {
  LOOKUP_TITLES,
  SIGNED_KINDS,
  type ItemCard,
  type LookupKind,
  type LookupResult,
  type Resolved,
  type ResolveResponse
} from '@shared/lookups'
import type { ExtendedCostListItem } from '@shared/extended-cost/tables'
import type { ItemSetListItem } from '@shared/item/set-tables'
import { escapeLike, withoutLimit } from './database/sql'
import type { WorldDatabase } from './database/pool'
import { ClientDataUnavailable, type ClientData, type NamedMap } from './dbc/client-data'
import { sql } from './database/queries'
import { columnsOf } from './database/schema-cache'
import { plural } from '@shared/text'
import { itemFacets } from '@shared/item/facets'
import { GAMEOBJECT_TYPE_QUESTGIVER, NPC_FLAG_QUESTGIVER } from '@shared/quest/tables'

/** The columns the item pickers filter by (type, subtype, slot). */
const ITEM_TYPE_COLUMNS = '`class` AS itemClass, `subclass` AS itemSubclass, `InventoryType` AS itemSlot'

/** Kinds named by a column of a world table. */
const NAMED_TABLES: Partial<
  Record<LookupKind, { table: string; id: string; name: string; detail?: string; extra?: string }>
> = {
  creature: { table: 'creature_template', id: 'entry', name: 'name', detail: 'subname' },
  gameobject: { table: 'gameobject_template', id: 'entry', name: 'name' },
  item: { table: 'item_template', id: 'entry', name: 'name', extra: ITEM_TYPE_COLUMNS },
  lootItem: { table: 'item_template', id: 'entry', name: 'name', extra: ITEM_TYPE_COLUMNS },
  quest: { table: 'quest_template', id: 'ID', name: 'LogTitle' },
  questGiverCreature: { table: 'creature_template', id: 'entry', name: 'name', detail: 'subname' },
  questGiverObject: { table: 'gameobject_template', id: 'entry', name: 'name' },
  pageText: { table: 'page_text', id: 'ID', name: 'Text' },
  // Text is empty when there is only a female version (Text1).
  broadcastText: { table: 'broadcast_text', id: 'ID', name: "COALESCE(NULLIF(Text, ''), Text1)" },
  npcText: { table: 'npc_text', id: 'ID', name: "COALESCE(NULLIF(text0_0, ''), text0_1)" },
  creatureImmunities: { table: 'creature_immunities', id: 'ID', name: 'Comment' }
}

/** The table a kind is named by. AzerothCore's broadcast_text has MaleText and FemaleText for Text and Text1. */
function namedTable(kind: LookupKind): (typeof NAMED_TABLES)[LookupKind] {
  const named = NAMED_TABLES[kind]
  return kind === 'broadcastText' && columnsOf('broadcast_text')?.has('maletext')
    ? { ...named!, name: "COALESCE(NULLIF(MaleText, ''), FemaleText)" }
    : named
}

/** Kinds described by how many rows a world table has for the id. */
const COUNTED_TABLES: Partial<Record<LookupKind, { table: string; id: string; word: string }>> = {
  creatureLoot: { table: 'creature_loot_template', id: 'Entry', word: 'loot row' },
  pickpocketLoot: { table: 'pickpocketing_loot_template', id: 'Entry', word: 'loot row' },
  skinningLoot: { table: 'skinning_loot_template', id: 'Entry', word: 'loot row' },
  disenchantLoot: { table: 'disenchant_loot_template', id: 'Entry', word: 'loot row' },
  gameobjectLoot: { table: 'gameobject_loot_template', id: 'Entry', word: 'loot row' },
  randomEnchant: { table: 'item_enchantment_template', id: 'entry', word: 'enchantment' },
  waypointPath: { table: 'waypoint_data', id: 'id', word: 'point' },
  referenceLoot: { table: 'reference_loot_template', id: 'Entry', word: 'row' }
}

/** Kinds whose values are ScriptNames already used in a table. */
const SCRIPT_TABLES: Partial<Record<LookupKind, string>> = {
  scriptName: 'creature_template',
  itemScriptName: 'item_template',
  gameobjectScriptName: 'gameobject_template'
}

type DbcKind =
  | 'faction'
  | 'factionId'
  | 'display'
  | 'itemDisplay'
  | 'gameobjectDisplay'
  | 'spell'
  | 'emote'
  | 'itemSet'
  | 'skill'
  | 'map'
  | 'area'
  | 'enchant'
  | 'gemProperties'
  | 'totemCategory'
  | 'itemLimitCategory'
  | 'holiday'
  | 'questSort'
  | 'mailTemplate'
  | 'extendedCost'

/** Turns ids into names and finds ids by name, from the world database and the DBC files. */
export class Lookups {
  private readonly dbc: Record<DbcKind, () => NamedMap>

  constructor(
    private readonly db: WorldDatabase,
    private readonly client: ClientData,
    /** The DBC database's (editable) copies of ItemExtendedCost and ItemSet, used before the client files when imported. */
    private readonly importedCosts?: () => Promise<ExtendedCostListItem[]>,
    private readonly importedItemSets?: () => Promise<ItemSetListItem[]>
  ) {
    this.dbc = {
      faction: () => client.factionTemplates(),
      factionId: () => client.factions(),
      display: () => client.creatureDisplays(),
      itemDisplay: () => client.itemDisplays(),
      gameobjectDisplay: () => client.gameObjectDisplays(),
      spell: () => client.spells(),
      emote: () => client.emotes(),
      itemSet: () => client.itemSets(),
      skill: () => client.skills(),
      map: () => client.maps(),
      area: () => client.areas(),
      enchant: () => client.enchantments(),
      gemProperties: () => client.gemProperties(),
      totemCategory: () => client.totemCategories(),
      itemLimitCategory: () => client.itemLimitCategories(),
      holiday: () => client.holidays(),
      questSort: () => client.questSorts(),
      mailTemplate: () => client.mailTemplates(),
      extendedCost: () => client.extendedCosts()
    }
  }

  private async extendedCostMap(): Promise<NamedMap> {
    if (this.importedCosts) {
      try {
        const rows = await this.importedCosts()
        return new Map(rows.map((row) => [row.entry, { label: row.name, detail: row.detail || undefined }]))
      } catch {
        // Vendors can still use the installed DBC when the editable copy is unavailable.
      }
    }
    return this.dbc.extendedCost()
  }

  private async itemSetMap(): Promise<NamedMap> {
    if (this.importedItemSets) {
      try {
        const rows = await this.importedItemSets()
        return new Map(rows.map((row) => [row.entry, { label: row.name }]))
      } catch {
        // Use the installed DBC when the editable copy is unavailable.
      }
    }
    return this.dbc.itemSet()
  }

  async resolve(kind: LookupKind, rawIds: (number | string)[]): Promise<ResolveResponse> {
    const signed = SIGNED_KINDS.has(kind)
    const ids = [...new Set(rawIds.map(Number).filter((id) => Number.isInteger(id) && (signed ? id !== 0 : id > 0)))]
    const results: Record<string, Resolved> = {}
    if (ids.length === 0) return { results }
    for (const id of ids) results[id] = { label: null }

    try {
      if (kind === 'extendedCost' || kind === 'itemSet') {
        const map = await (kind === 'itemSet' ? this.itemSetMap() : this.extendedCostMap())
        for (const id of ids) {
          const cost = map.get(id)
          if (cost) results[id] = { label: cost.label + (cost.detail ? ' (' + cost.detail + ')' : '') }
        }
        return { results }
      }
      const named = namedTable(kind)
      const counted = COUNTED_TABLES[kind]
      if (kind === 'display') return await this.resolveCreatureDisplays(ids)
      if (kind === 'gossipMenu') await this.resolveGossipMenus(ids, results)
      else if (kind === 'questGiverCreature' || kind === 'questGiverObject')
        await this.resolveQuestGivers(kind, ids, results)
      else if (named) {
        const rows = await this.query(
          sql('lookup.resolve_names', { id: named.id, name: named.name, table: named.table }),
          [ids]
        )
        for (const row of rows) results[row.id] = { label: shorten(String(row.name ?? '')) || `#${row.id}` }
        if (kind === 'item') this.resolveClientItems(ids, results)
      } else if (counted) {
        for (const [id, n] of await this.counts(counted.table, counted.id, ids))
          results[id] = { label: plural(n, counted.word) }
      } else if (kind in this.dbc) {
        const map = this.dbc[kind as DbcKind]()
        for (const id of ids) {
          const entry = map.get(id)
          if (entry)
            results[id] = { label: kind === 'spell' && entry.detail ? `${entry.label} (${entry.detail})` : entry.label }
        }
      }
    } catch (err) {
      if (err instanceof ClientDataUnavailable) return { results: {}, unavailable: err.message }
      throw err
    }
    return { results }
  }

  async search(kind: LookupKind, rawQuery: string): Promise<LookupResult[]> {
    const q = rawQuery.trim()
    if (kind === 'itemSet') return searchMap(await this.itemSetMap(), q)
    if (kind === 'extendedCost') return searchMap(await this.extendedCostMap(), q)
    const isNumber = (SIGNED_KINDS.has(kind) ? /^-?\d+$/ : /^\d+$/).test(q)
    const like = `%${escapeLike(q)}%`

    const named = namedTable(kind)
    if (named) {
      const detail = (named.detail ? `, ${named.detail} AS detail` : '') + (named.extra ? `, ${named.extra}` : '')
      const rows = await this.query(
        withoutLimit(sql(isNumber ? 'lookup.search_names_or_id' : 'lookup.search_names', { ...named, detail })),
        isNumber ? [Number(q), like, Number(q), q] : [like, q]
      )
      const results: LookupResult[] = rows.map((r) => ({
        id: r.id,
        label: shorten(String(r.name ?? '')),
        detail: r.detail ?? undefined,
        facets: named.extra ? itemFacets(Number(r.itemClass), Number(r.itemSubclass), Number(r.itemSlot)) : undefined
      }))
      if (kind === 'item' && isNumber && !results.some((r) => r.id === Number(q))) {
        // An id typed in that only exists in the client (Item.dbc).
        const item = this.optional(() => this.client.items())?.get(Number(q))
        if (item) results.unshift({ id: Number(q), label: item.label, detail: item.detail })
      }
      return results
    }

    const script = SCRIPT_TABLES[kind]
    if (script) {
      const rows = await this.query(withoutLimit(sql('lookup.search_scripts', { script })), [like])
      return rows.map((r) => ({ id: r.ScriptName, label: r.ScriptName, detail: `Used ${plural(r.n, 'time')}` }))
    }

    if (kind === 'gossipMenu') {
      const rows = await this.query(withoutLimit(sql('lookup.search_gossip_menus')), [`${escapeLike(q)}%`, like])
      return rows.map((r) => ({ id: r.MenuID, label: r.text || `Menu ${r.MenuID}`, detail: plural(r.n, 'option') }))
    }

    const counted = COUNTED_TABLES[kind]
    if (counted && (kind === 'waypointPath' || kind === 'referenceLoot')) {
      // Searchable by id: ids starting with what was typed.
      const rows = await this.query(
        withoutLimit(sql('lookup.search_counted', { id: counted.id, table: counted.table })),
        [`${escapeLike(q)}%`]
      )
      return rows.map((r) => ({ id: r.id, label: `${LOOKUP_TITLES[kind]} ${r.id}`, detail: plural(r.n, counted.word) }))
    }

    if (kind in this.dbc) {
      const found = searchMap(this.dbc[kind as DbcKind](), q)
      if (kind === 'itemDisplay') await this.addItemTypes(found)
      return found
    }
    return []
  }

  // ── Special cases ────────────────────────────────────────────────

  /** Model name from the DBC files, plus a warning when creature_model_info has no row. */
  private async resolveCreatureDisplays(ids: number[]): Promise<ResolveResponse> {
    const results: Record<string, Resolved> = {}
    const inModelInfo = new Set((await this.query(sql('lookup.creature_displays'), [ids])).map((r) => Number(r.id)))
    let unavailable: string | undefined
    let names: NamedMap | null = null
    try {
      names = this.client.creatureDisplays()
    } catch (err) {
      if (!(err instanceof ClientDataUnavailable)) throw err
      unavailable = err.message
    }
    for (const id of ids) {
      const name = names?.get(id)
      const known = !!name || inModelInfo.has(id)
      results[id] = {
        label: name ? name.label : known ? `Display ${id}` : null,
        warning: known && !inModelInfo.has(id) ? 'Not in creature_model_info: the server will reject it' : undefined
      }
    }
    return { results, unavailable }
  }

  /** Names, with a warning when the creature or game object can't give or take quests. */
  private async resolveQuestGivers(
    kind: 'questGiverCreature' | 'questGiverObject',
    ids: number[],
    results: Record<string, Resolved>
  ): Promise<void> {
    const creature = kind === 'questGiverCreature'
    const rows = await this.query(sql(creature ? 'lookup.quest_giver_creatures' : 'lookup.quest_giver_objects'), [ids])
    for (const row of rows) {
      const ok = creature
        ? (Number(row.npcflag) & NPC_FLAG_QUESTGIVER) !== 0
        : Number(row.type) === GAMEOBJECT_TYPE_QUESTGIVER
      results[row.id] = {
        label: shorten(String(row.name ?? '')) || `#${row.id}`,
        warning: ok
          ? undefined
          : creature
            ? 'No Quest giver NPC flag (npcflag 0x2): it won’t offer or take quests'
            : 'Not of type Quest giver (2): it won’t offer or take quests'
      }
    }
  }

  private async resolveGossipMenus(ids: number[], results: Record<string, Resolved>): Promise<void> {
    const texts = await this.counts('gossip_menu', 'MenuID', ids)
    const options = await this.counts('gossip_menu_option', 'MenuID', ids)
    for (const id of ids) {
      const t = texts.get(id) ?? 0
      const o = options.get(id) ?? 0
      if (t || o) results[id] = { label: `${plural(t, 'text')}, ${plural(o, 'option')}` }
    }
  }

  /** Most creature weapons exist only in the client (Item.dbc), which has no names. */
  private resolveClientItems(ids: number[], results: Record<string, Resolved>): void {
    const missing = ids.filter((id) => !results[id]?.label)
    if (!missing.length) return
    const items = this.optional(() => this.client.items())
    for (const id of missing) {
      const item = items?.get(id)
      if (item) results[id] = { label: `${item.label} · client-only, no name` }
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────

  /** A DBC map, or null when the DBC folder isn't available. */
  private optional(load: () => NamedMap): NamedMap | null {
    try {
      return load()
    } catch (err) {
      if (err instanceof ClientDataUnavailable) return null
      throw err
    }
  }

  /** Name, quality, icon and slot of items in item_template, in the order asked; ids it doesn't have are left out. */
  async items(rawIds: number[]): Promise<ItemCard[]> {
    const ids = [...new Set(rawIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))]
    if (!ids.length) return []
    const rows = await this.query(sql('lookup.item_cards'), [ids])
    const icons = this.optional(() => this.client.itemDisplays())
    const byId = new Map(
      rows.map((row): [number, ItemCard] => {
        // itemDisplays() names a display by its model when it has no icon.
        const display = icons?.get(Number(row.displayid))
        const icon = display && display.label !== 'No icon' && display.label !== display.detail ? display.label : null
        return [
          Number(row.id),
          {
            id: Number(row.id),
            name: String(row.name ?? ''),
            quality: Number(row.Quality ?? 1),
            icon: icon ? `Interface\\Icons\\${icon}.blp` : null,
            inventoryType: Number(row.InventoryType ?? 0),
            itemLevel: Number(row.ItemLevel ?? 0),
            itemSet: Number(row.itemset ?? 0)
          }
        ]
      })
    )
    return ids.flatMap((id) => byId.get(id) ?? [])
  }

  private async query(text: string, params: unknown[]): Promise<RowDataPacket[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(text, params)
    return rows
  }

  /** Gives item displays the type of the items that use them (the one most items share, when it differs). */
  private async addItemTypes(results: LookupResult[]): Promise<void> {
    const best = new Map<number, { n: number; row: RowDataPacket }>()
    let rows: RowDataPacket[]
    try {
      rows = await this.query(sql('lookup.item_display_types'), [])
    } catch {
      return // The displays are still listed, just not by type.
    }
    for (const row of rows) {
      const id = Number(row.id)
      const n = Number(row.n)
      if (n > (best.get(id)?.n ?? 0)) best.set(id, { n, row })
    }
    for (const result of results) {
      const row = best.get(Number(result.id))?.row
      if (row) result.facets = itemFacets(Number(row.class), Number(row.subclass), Number(row.slot))
    }
  }

  private async counts(table: string, column: string, ids: number[]): Promise<Map<number, number>> {
    const rows = await this.query(sql('lookup.count_uses', { column, table }), [ids])
    return new Map(rows.map((r) => [Number(r.id), Number(r.n)]))
  }
}

/** Exact id first, then names containing the query (or ids starting with it). */
function searchMap(map: NamedMap, q: string): LookupResult[] {
  const needle = q.toLowerCase()
  const isNumber = /^\d+$/.test(q)
  const results: LookupResult[] = []
  const exact = isNumber ? map.get(Number(q)) : undefined
  if (exact) results.push({ id: Number(q), label: exact.label, detail: exact.detail, icon: exact.icon })
  for (const [id, entry] of map) {
    if (exact && id === Number(q)) continue
    if (!needle || entry.label.toLowerCase().includes(needle) || (isNumber && String(id).startsWith(q)))
      results.push({ id, label: entry.label, detail: entry.detail, icon: entry.icon })
  }
  return results
}

/** First line of long text (page_text), cut to fit a label. */
function shorten(text: string): string {
  const line = text.split(/\r?\n/)[0] ?? ''
  return line.length > 80 ? `${line.slice(0, 77)}…` : line
}
