/** A query set: the built-in one, or a .sql file in the queries folder next to the exe (see QueryCatalog). */
export interface QuerySetInfo {
  /** What Settings stores (mysql.querySet): the file's name without .sql, or the built-in set's id. */
  id: string
  name: string
  /** The file, or null for the built-in set. */
  file: string | null
  /** How many statements the file has (the others come from the built-in set). */
  overrides: number
  /** The set in use. */
  active: boolean
  /** Why the file can't be used (the built-in statements are used instead). */
  error: string | null
}

/**
 * A query set a plugin ships: a .sql file in the plugin's queries folder, in the same format as
 * the app's own sets (`-- name: <name>` before each statement; an optional `-- set: <title>` line
 * names it). The plugin's default set says which statements exist; another set (for another
 * server) only needs the ones that differ.
 */
export interface PluginQuerySet {
  /** The file's name without .sql: what Settings stores. */
  id: string
  /** The `-- set:` title, or the id. */
  name: string
  file: string
  /** How many statements the file has. */
  statements: number
  /** Whether this is the plugin's default set (the one the plugin was written for). */
  isDefault: boolean
  /** Why the set can't be used (the default set's statements are used instead). */
  error: string | null
}

/** One plugin's query sets, for Settings. */
export interface PluginQuerySetGroup {
  pluginId: string
  pluginName: string
  /** The set in use: the one picked in Settings, or the default. */
  selected: string
  sets: PluginQuerySet[]
}
