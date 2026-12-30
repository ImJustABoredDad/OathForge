/**
 * The plugins the website offers (functions/plugins.js of the site): what the app knows about them. The main process
 * does the talking (main/plugins/store.ts).
 */

export type PluginCategory = 'free' | 'subscription' | 'third-party'

/** A plugin on the website. */
export interface CatalogPlugin {
  id: string
  name: string
  category: PluginCategory
  description: string
  author: string
  version: string
  /** What's new in it. */
  notes: string
  minAppVersion: string
  /** Its upload, in `pieces` pieces. */
  release: string
  pieces: number
  size: number
  sha256: string
}

/** A plugin of the website, next to what is installed. */
export interface LibraryPlugin {
  id: string
  name: string
  category: PluginCategory
  description: string
  author: string
  /** The version in the plugins folder; null when it isn't installed. */
  installed: string | null
  /** The website's version. */
  version: string
  notes: string
  /** The size of the download in bytes. */
  size: number
  /** Whether it is installed and the website's is an update. */
  newer: boolean
  /** The Oath Forge series ("0.6") the website's needs, when this app is too old for it. */
  needsApp: string | null
}

/** An installed plugin the website offers too. */
export interface PluginOffer extends LibraryPlugin {
  installed: string
}

/** Why a plugin may not be turned on. */
export interface PluginRefusal {
  id: string
  reason: string
}

const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/

/** Reads the website's list. It comes from the internet: an entry with anything unexpected in it is left out. */
export function parseCatalog(value: unknown): CatalogPlugin[] {
  const { plugins } = (value ?? {}) as Record<string, unknown>
  if (!Array.isArray(plugins)) throw new Error('The website’s list of plugins could not be read.')
  return plugins.flatMap((entry): CatalogPlugin[] => {
    const p = (entry ?? {}) as Record<string, unknown>
    const whole = (n: unknown, most: number): n is number =>
      Number.isInteger(n) && (n as number) > 0 && (n as number) <= most
    const match = (text: unknown, pattern: RegExp): text is string => typeof text === 'string' && pattern.test(text)
    if (
      !match(p.id, /^[a-z0-9][a-z0-9-]{0,62}$/) ||
      typeof p.name !== 'string' ||
      !match(p.category, /^(free|subscription|third-party)$/) ||
      !match(p.version, VERSION) ||
      !match(p.min_app, VERSION) ||
      !match(p.release, /^[a-z0-9]{8,32}$/) ||
      !match(p.sha256, /^[a-f0-9]{64}$/) ||
      !whole(p.pieces, 40) ||
      !whole(p.size, 25_000_000)
    )
      return []
    return [
      {
        id: p.id,
        name: p.name.slice(0, 100),
        category: p.category as PluginCategory,
        description: typeof p.description === 'string' ? p.description.slice(0, 1000) : '',
        author: typeof p.author === 'string' ? p.author.slice(0, 60) : '',
        version: p.version,
        notes: typeof p.notes === 'string' ? p.notes.slice(0, 2000) : '',
        minAppVersion: p.min_app,
        release: p.release,
        pieces: p.pieces,
        size: p.size,
        sha256: p.sha256
      }
    ]
  })
}
