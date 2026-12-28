/**
 * App updates. The website's admin panel publishes a release: the app's ZIP in parts, and latest.json, which names
 * them (functions/admin.js of the site writes it). The app reads latest.json when it starts (main/updates/service.ts).
 */

/** The website a release is downloaded from by hand. */
export const DOWNLOAD_PAGE = 'https://oathforge.steede.app/download.html'

/** The website's folder with latest.json and the parts it names. */
export const RELEASES_URL = 'https://oathforge.steede.app/.steede/storage/releases/'

export interface ReleasePart {
  /** Path inside the releases folder. */
  key: string
  size: number
  sha256: string
}

/** latest.json, checked. */
export interface Release {
  version: string
  notes: string
  size: number
  parts: ReleasePart[]
}

/** A newer version than the one running. */
export interface UpdateInfo {
  current: string
  version: string
  notes: string
  /** Bytes to download. */
  size: number
  /** False when the app can't replace its own files (a folder it may not write to): download it by hand. */
  canInstall: boolean
}

export interface UpdateProgress {
  phase: 'download' | 'unpack'
  /** Bytes downloaded, of `total`. */
  done: number
  total: number
}

/** How the last update went (known on the start after it). */
export interface UpdateResult {
  version: string
  /** Why it could not be installed; the old version was put back. Not set: it worked. */
  error?: string
  /** The folder with the old files, when some of them could not be put back. */
  kept?: string
}

const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/

/** Whether version `a` is higher than `b` (major.minor.patch). */
export function isNewerVersion(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)) as [number[], number[]]
  const at = x.findIndex((n, i) => n !== y[i])
  return at >= 0 && x[at]! > y[at]!
}

/** Reads latest.json. It comes from the internet: anything unexpected in it is an error. */
export function parseRelease(value: unknown): Release {
  const bad = (what: string): never => {
    throw new Error(`The website's update information has no usable ${what}.`)
  }
  const { version, notes, size, parts } = (value ?? {}) as Record<string, unknown>
  if (typeof version !== 'string' || !VERSION.test(version)) return bad('version')
  if (!Array.isArray(parts) || !parts.length || parts.length > 100) return bad('list of files')
  const checked = parts.map((part): ReleasePart => {
    const { key, size: bytes, sha256 } = (part ?? {}) as Record<string, unknown>
    if (typeof key !== 'string' || !/^[a-z0-9]{8,32}\/part-\d{3}$/.test(key)) return bad('file name')
    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return bad('checksum')
    if (!Number.isSafeInteger(bytes) || (bytes as number) <= 0 || (bytes as number) > 1e8) return bad('file size')
    return { key, size: bytes as number, sha256 }
  })
  if (checked.reduce((sum, p) => sum + p.size, 0) !== size) return bad('size')
  return { version, notes: typeof notes === 'string' ? notes.slice(0, 5000) : '', size: size as number, parts: checked }
}
