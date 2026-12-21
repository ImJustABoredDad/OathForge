/**
 * The core plugins (the app's own tools): their names, the SQL each one owns, and which main-process
 * channels belong to it. Both processes read this: the renderer lists the plugins, the main process
 * picks each one's query set and refuses the calls of a plugin that is turned off.
 */
export interface CorePluginMeta {
  name: string
  /**
   * A statement belongs to the plugin whose prefix its name starts with ("creature.list" → creatures). None: the
   * plugin runs no SQL, so it has no query set.
   */
  prefixes: string[]
  /**
   * Statements it runs but doesn't own: they follow its query set when it runs them (the generic table
   * statements of the single-table editors, the quest givers' lookups). Its set file holds them too.
   */
  shared?: string[]
}

export const CORE_PLUGIN_META: Record<string, CorePluginMeta> = {
  editor: { name: 'Editor', prefixes: ['map.'] },
  dbc: { name: 'DBC', prefixes: ['dbc.'] },
  spells: { name: 'Spells', prefixes: ['spell.'], shared: ['table.'] },
  skills: { name: 'Skills', prefixes: ['profession.'] },
  'client-noteworthy': { name: 'Client Noteworthy', prefixes: ['item_set.', 'extended_cost.'], shared: ['table.'] },
  maps: { name: 'Maps', prefixes: [] },
  titles: { name: 'Titles', prefixes: ['title.'], shared: ['table.'] },
  items: { name: 'Items', prefixes: ['item.'], shared: ['table.'] },
  creatures: { name: 'Creatures', prefixes: ['creature.', 'giver.'], shared: ['quest.insert_row'] },
  gameobjects: { name: 'Game Objects', prefixes: ['gameobject.'], shared: ['giver.', 'quest.insert_row'] },
  quests: { name: 'Quests', prefixes: ['quest.'], shared: ['lookup.quest_giver_'] },
  loot: { name: 'Loot', prefixes: ['loot.'] },
  noteworthy: { name: 'Noteworthy', prefixes: ['npc_text.', 'npc_vendor.'], shared: ['table.'] },
  'smart-ai': { name: 'Smart AI', prefixes: ['smart-ai.'] },
  'display-ids': { name: 'Viewer', prefixes: ['display.'] }
}

/** Kept for code that only needs the owned prefixes. */
export const CORE_QUERY_PREFIXES: Record<string, string[]> = Object.fromEntries(
  Object.entries(CORE_PLUGIN_META).map(([id, m]) => [id, m.prefixes])
)

/**
 * The app's own statements: the connection test, the name lookups every editor's fields use, the schema read
 * and the recorder. They have no tool to belong to, so they are the app's own, 'app' on the Plugins page: it
 * picks their query set like a core plugin picks its own.
 */
export const APP_QUERY_OWNER = 'app'
export const APP_QUERY_PREFIXES = ['lookup.', 'connection.', 'schema.', 'recorder.']

/** The core plugin that owns the statement `name`, or null (the app's own). */
export function coreOwnerOf(name: string): string | null {
  for (const [id, m] of Object.entries(CORE_PLUGIN_META)) if (m.prefixes.some((p) => name.startsWith(p))) return id
  return null
}

/** Whether the statement is one the plugin runs (owned or shared): what its query set file holds. */
export function usedByCore(id: string, name: string): boolean {
  const m = CORE_PLUGIN_META[id]
  return !!m && [...m.prefixes, ...(m.shared ?? [])].some((p) => name.startsWith(p))
}
