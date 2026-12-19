/** Escapes % _ and \ so text can be used inside a LIKE pattern. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => '\\' + c)
}

/**
 * A statement without a closing LIMIT (`LIMIT ?`, `LIMIT {limit}` or `LIMIT 50`). Searches and lists show every
 * row they find, and query files written by older versions still end in one.
 */
export function withoutLimit(text: string): string {
  return text.replace(/\s+LIMIT\s+(\?|\{limit\}|\d+)\s*;?\s*$/i, '')
}
