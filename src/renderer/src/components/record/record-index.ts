import { errorMessage } from '../../lib/dom'

/** What every list row has. */
export interface ListItem {
  entry: number
  name: string
}

/**
 * Every row of one list (creatures, items…), loaded once and kept in memory.
 * Saves, creates and deletes update it in place; load(true) fetches it again.
 */
export interface RecordIndex<L extends ListItem> {
  items(): readonly L[]
  error(): string | null
  isLoading(): boolean
  load(force?: boolean): Promise<void>
  upsert(item: L): void
  remove(entry: number): void
  removeMany?(entries: ReadonlySet<number>): void
  /** Called whenever the rows or the loading state change. Returns an unsubscribe function. */
  subscribe(listener: () => void): () => void
}

export function createRecordIndex<L extends ListItem>(fetch: () => Promise<L[]>): RecordIndex<L> {
  let items: L[] = []
  let loaded = false
  let loading: Promise<void> | null = null
  let error: string | null = null
  const listeners = new Set<() => void>()
  const notify = (): void => listeners.forEach((listener) => listener())

  return {
    items: () => items,
    error: () => error,
    isLoading: () => loading !== null,
    load(force = false) {
      if (loading) return loading
      if (loaded && !force) return Promise.resolve()
      loading = fetch()
        .then((rows) => {
          items = rows
          loaded = true
          error = null
        })
        .catch((err: unknown) => {
          error = errorMessage(err)
        })
        .finally(() => {
          loading = null
          notify()
        })
      notify()
      return loading
    },
    upsert(item) {
      const index = items.findIndex((i) => i.entry === item.entry)
      items = index >= 0 ? items.map((i, n) => (n === index ? item : i)) : [...items, item]
      notify()
    },
    remove(entry) {
      items = items.filter((i) => i.entry !== entry)
      notify()
    },
    removeMany(entries) {
      items = items.filter((i) => !entries.has(i.entry))
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
