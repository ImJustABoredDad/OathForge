/**
 * The columns each database table really has, read once when a connection pool opens
 * (information_schema, read-only). The table definitions in src/shared describe TrinityCore 3.3.5;
 * another server (a later client, a fork) has more or fewer columns. Writes follow what the
 * database has (rows.ts): a column the definition lists but the table lacks is left out, and a
 * column the table has but the definition doesn't know travels with the record unchanged, so
 * saving never fails or drops a value because a column differs.
 */

/** Table name (lower case) → its column names, per database pool. */
const sources = new Map<string, Map<string, Set<string>>>()

export function setSchema(source: string, columns: Map<string, Set<string>> | null): void {
  if (columns) sources.set(source, columns)
  else sources.delete(source)
}

/** The columns of `table` as the database has them; undefined when they aren't known (the definition is used as is). */
export function columnsOf(table: string): Set<string> | undefined {
  const name = table.toLowerCase()
  for (const columns of sources.values()) {
    const found = columns.get(name)
    if (found) return found
  }
  return undefined
}

/** Builds the map from `information_schema.COLUMNS` rows (TABLE_NAME, COLUMN_NAME). */
export function schemaFromRows(rows: { TABLE_NAME: string; COLUMN_NAME: string }[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  for (const { TABLE_NAME, COLUMN_NAME } of rows) {
    const key = TABLE_NAME.toLowerCase()
    let set = map.get(key)
    if (!set) map.set(key, (set = new Set()))
    set.add(COLUMN_NAME.toLowerCase())
  }
  return map
}
