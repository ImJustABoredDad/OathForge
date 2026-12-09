import type { PluginManifest } from './plugin-api'

/** A folder in the plugins folder, as the Plugins page lists it. */
export interface PluginInfo {
  /** The folder's name (the plugin's id when its manifest is right). */
  id: string
  folder: string
  enabled: boolean
  /** null when plugin.json is missing or wrong (see error). */
  manifest: PluginManifest | null
  error: string | null
  /** A core plugin: one of the app's own tools, built in. It has no folder and is on unless turned off. */
  core?: boolean
}

/** The main process's part of a plugin check: plugin.json, the files and their syntax. */
export interface PluginFileCheck {
  errors: string[]
  warnings: string[]
}

/** Opens a plugin's view, or an app page, in a window of its own. */
export interface PluginWindowRequest {
  plugin?: string
  view?: string
  page?: string
  title?: string
  width?: number
  height?: number
  args?: Record<string, unknown>
}

/** Values for the {tokens} of a named statement. */
export type QueryTokens = Record<string, string | number>

/**
 * plugin:query: one statement, or several in a transaction. Raw SQL, or (named) the names of
 * statements in the plugin's query set, each with its own tokens.
 */
export interface PluginQueryRequest {
  statements: [query: string, params?: unknown[], tokens?: QueryTokens][]
  /** The statements are names in the query set of `plugin`, not SQL. */
  named?: boolean
  plugin?: string
  database?: 'world' | 'dbc'
  /** One statement: its result alone; else an array of results. */
  transaction: boolean
}

/**
 * What "New plugin" starts from: an editor page of its own in the sidebar (`editor`), the same
 * opening in a window of its own (`window`), or additions to one of the app's editors (`extend`).
 */
export type PluginTemplate = { kind: 'editor' } | { kind: 'window' } | { kind: 'extend'; page: ExtendTarget }

/** The editor pages a new "extend" plugin can start on, each with its own example. */
export const EXTEND_TARGETS = [
  { page: 'items', title: 'Items', noun: 'item' },
  { page: 'creatures', title: 'Creatures', noun: 'creature' },
  { page: 'gameobjects', title: 'Game Objects', noun: 'game object' },
  { page: 'quests', title: 'Quests', noun: 'quest' },
  { page: 'loot', title: 'Loot', noun: 'loot entry' },
  { page: 'titles', title: 'Titles', noun: 'title' },
  { page: 'other', title: 'Noteworthy (NPC Text)', noun: 'text' }
] as const
export type ExtendTarget = (typeof EXTEND_TARGETS)[number]['page']
