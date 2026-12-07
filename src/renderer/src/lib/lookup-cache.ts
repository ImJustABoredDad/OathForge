import type { LookupKind, Resolved } from '@shared/lookups'
import { errorMessage } from './dom'

export interface LookupState extends Resolved {
  /** The data source isn't available (e.g. DBC folder not set). */
  unavailable?: string
  /** The lookup itself failed (e.g. database offline). */
  error?: string
}

type Waiters = Map<string, ((state: LookupState) => void)[]>

const cache = new Map<string, LookupState>()
const queue = new Map<LookupKind, Waiters>()
let timer: number | undefined

/**
 * Resolves an id to a name. Calls made in the same moment are sent to the main process
 * as one batch per kind; results are cached until invalidated.
 */
export function resolveLookup(kind: LookupKind, id: number | string): Promise<LookupState> {
  const key = `${kind}:${id}`
  const hit = cache.get(key)
  if (hit) return Promise.resolve(hit)
  return new Promise((resolve) => {
    const waiters = queue.get(kind) ?? new Map()
    queue.set(kind, waiters)
    const list = waiters.get(String(id)) ?? []
    list.push(resolve)
    waiters.set(String(id), list)
    timer ??= window.setTimeout(flush, 15)
  })
}

/** Forgets cached names, e.g. after a creature was renamed. */
export function invalidateLookups(kind?: LookupKind): void {
  if (!kind) return cache.clear()
  for (const key of cache.keys()) if (key.startsWith(`${kind}:`)) cache.delete(key)
}

async function flush(): Promise<void> {
  timer = undefined
  const batches = [...queue]
  queue.clear()
  await Promise.all(
    batches.map(async ([kind, waiters]) => {
      try {
        const response = await window.api.lookups.resolve(kind, [...waiters.keys()])
        for (const [id, list] of waiters) {
          const state: LookupState = { ...(response.results[id] ?? { label: null }), unavailable: response.unavailable }
          if (!response.unavailable) cache.set(`${kind}:${id}`, state)
          list.forEach((resolve) => resolve(state))
        }
      } catch (err) {
        const state: LookupState = { label: null, error: errorMessage(err) }
        for (const list of waiters.values()) list.forEach((resolve) => resolve(state))
      }
    })
  )
}
