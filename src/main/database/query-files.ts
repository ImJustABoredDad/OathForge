import { APP_QUERY_OWNER, APP_QUERY_PREFIXES, CORE_PLUGIN_META, coreOwnerOf, usedByCore } from '@shared/core-plugins'
import { BUILT_IN_QUERIES, BUILT_IN_SET, type QueryName } from './queries/trinitycore-335'
import { AZEROTHCORE_QUERIES, AZEROTHCORE_SET } from './queries/azerothcore'

/**
 * The query set files the app ships: one folder per core plugin (and one for the app's own statements),
 * each holding that plugin's statements as the TrinityCore 3.3.5 set and as the AzerothCore 3.3.5 set. No Electron here, so the build can
 * run it to put the folder next to the exe (scripts/package.mjs) and the app can write it when it is missing.
 */

/** The default set's file name (without .sql) in every folder. */
export const DEFAULT_SET_ID = BUILT_IN_SET.id
export const DEFAULT_SET_NAME = BUILT_IN_SET.name

/** Every statement the app runs: the ones every server has, and the ones only one of them needs. */
export type StatementName = QueryName | keyof typeof AZEROTHCORE_QUERIES

/** The sets the app ships, whole, by file name (without .sql). TrinityCore's is what any other set falls back to. */
export const SHIPPED_SETS: Record<string, { name: string; queries: Readonly<Record<string, string>> }> = {
  [DEFAULT_SET_ID]: { name: DEFAULT_SET_NAME, queries: BUILT_IN_QUERIES },
  [AZEROTHCORE_SET.id]: { name: AZEROTHCORE_SET.name, queries: { ...BUILT_IN_QUERIES, ...AZEROTHCORE_QUERIES } }
}

/** Whether `name` is a statement the app runs, for any server. */
export const isStatement = (name: string): boolean =>
  Object.hasOwn(BUILT_IN_QUERIES, name) || Object.hasOwn(AZEROTHCORE_QUERIES, name)

/** Every folder of the queries folder: the app, then each core plugin that runs SQL. */
export const QUERY_OWNERS: string[] = [
  APP_QUERY_OWNER,
  ...Object.keys(CORE_PLUGIN_META).filter((id) => CORE_PLUGIN_META[id]!.prefixes.length)
]

/** Whether the statement is one of the app's own (the connection test, name lookups, schema read, recorder). */
export function isAppStatement(name: string): boolean {
  return coreOwnerOf(name) === null && APP_QUERY_PREFIXES.some((p) => name.startsWith(p))
}

/** Whether `owner` (a core plugin id, or 'app') runs the statement: owned or shared. */
export function ownerUses(owner: string, name: string): boolean {
  return owner === APP_QUERY_OWNER ? isAppStatement(name) : usedByCore(owner, name)
}

/** The statements of one owner in a shipped set, from the text the app ships with. */
export function statementsOf(owner: string, set: string = DEFAULT_SET_ID): Record<string, string> {
  return Object.fromEntries(Object.entries(SHIPPED_SETS[set]!.queries).filter(([name]) => ownerUses(owner, name)))
}

/** A query set as a file: a header, then each statement after its name line. */
export function formatQuerySet(title: string, queries: Record<string, string>): string {
  const header = [
    `-- Oath Forge query set: ${title}`,
    '--',
    "-- The SQL this part of the app runs, by name. Change it for your server's schema; keep the",
    '-- names and the parameters: each ? is filled in order, "SET ?" with the row\'s columns, and',
    '-- {tokens} by the app (column lists and such). Statements left out of this file are taken',
    '-- from the text the app ships with, so a set for another server may hold only the ones that',
    '-- differ. Saved changes are used right away. The Game Version on the Settings page decides the set.',
    ''
  ]
  const body = Object.entries(queries).map(([name, sql]) => `-- name: ${name}\n${sql};\n`)
  return header.join('\n') + '\n' + body.join('\n')
}

/** The shipped files, by path inside the queries folder: "creatures/trinitycore-3.3.5.sql". */
export function defaultQueryFiles(): Record<string, string> {
  const files: Record<string, string> = {}
  for (const owner of QUERY_OWNERS) {
    const title = owner === APP_QUERY_OWNER ? 'the app' : (CORE_PLUGIN_META[owner]?.name ?? owner)
    for (const [id, set] of Object.entries(SHIPPED_SETS)) {
      const own = statementsOf(owner, id)
      if (Object.keys(own).length) files[`${owner}/${id}.sql`] = formatQuerySet(`${set.name}: ${title}`, own)
    }
  }
  return files
}
