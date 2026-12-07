/** Small text helpers used by both processes. */

/** The message of an error, or of whatever else was thrown. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** "1 row", "3 rows", "1,204 entries". */
export function plural(n: number, one: string, many = one + 's'): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`
}

/** True when two paths name the same folder (Windows paths are case-insensitive). */
export function sameFolder(a: string, b: string): boolean {
  const norm = (p: string): string => p.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  return !!a && norm(a) === norm(b)
}

/** The last part of a path, either slash. */
export function baseName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

/** A model's file name without folder or extension (Creature\Wolf\Wolf.m2 → Wolf). */
export function modelName(path: string): string {
  return baseName(path).replace(/\.(m2|mdx|mdl)$/i, '')
}
