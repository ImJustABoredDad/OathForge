import type { SettingsStore } from './settings/store'

/** A service with something to free when it is let go (connections it opened itself). */
interface Disposable {
  dispose?(): void
}

/** A service that is built when first used and can be let go again. */
export type Lazy<T> = T & { release(): void }

/**
 * `factory()` runs on the first call and not before, so a tool nobody uses never builds its repository, caches
 * or connections. release() drops the instance (and its dispose(), if it has one); the next call builds it afresh.
 */
export function lazy<T extends object>(factory: () => T): Lazy<T> {
  let instance: (T & Disposable) | null = null
  const get = (): T & Disposable => (instance ??= factory())
  return new Proxy({} as Lazy<T>, {
    get(_target, prop) {
      if (prop === 'release')
        return () => {
          const old = instance
          instance = null
          old?.dispose?.()
        }
      const real = get()
      const value = Reflect.get(real, prop, real) as unknown
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(real) : value
    },
    has: (_t, prop) => prop in get()
  })
}

/**
 * The main-process side of the core plugins. A tool's services are lazy (above), and turning its plugin off
 * lets them go: repositories, caches, worker threads. Its IPC channels stay registered, because
 * core.services is the same call for every plugin (a plugin that replaces a tool needs them), but nothing of
 * the tool is resident until something calls it again. Which plugins are on is `plugins.coreDisabled` in
 * settings.json; sync() reads it after every settings change.
 */
export class CoreBackends {
  private off: Set<string>
  private readonly releasers = new Map<string, (() => void)[]>()

  constructor(private readonly settings: SettingsStore) {
    this.off = new Set(settings.section('plugins').coreDisabled)
  }

  /** What to let go of when plugin `id` is turned off. */
  onStop(id: string, ...free: (Lazy<object> | (() => void))[]): void {
    const list = this.releasers.get(id) ?? []
    for (const f of free) list.push(typeof f === 'function' ? f : () => f.release())
    this.releasers.set(id, list)
  }

  /** Reads which plugins are off now and lets go of what those that just went off held. */
  sync(): void {
    const now = new Set(this.settings.section('plugins').coreDisabled)
    for (const id of now) {
      if (this.off.has(id)) continue
      for (const release of this.releasers.get(id) ?? []) {
        try {
          release()
        } catch (err) {
          console.error(`Core plugin ${id}: letting go failed`, err)
        }
      }
    }
    this.off = now
  }
}
