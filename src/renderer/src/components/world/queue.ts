/** Requests are sorted again (the camera moved on) at most this often: there can be thousands. */
const SORT_MS = 150

interface Waiting {
  priority: () => number
  /** The priority when it was last sorted. */
  at: number
  start: () => void
}

/**
 * Requests to the main process, a few at a time, nearest first. The worker threads behind
 * them take jobs in the order they arrive, so keeping this queue short and sorted is what
 * makes the ground under the camera load before the hills on the horizon.
 */
export class RequestQueue {
  /** Sorted, the next one last. */
  private waiting: Waiting[] = []
  private sorted = 0
  private running = 0

  constructor(private readonly limit: number) {}

  /** Runs `fn` when a slot is free; `priority` is read then (lower runs first), so it can follow the camera. */
  run<T>(priority: () => number, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.insert({
        priority,
        at: priority(),
        start: () => {
          this.running++
          fn()
            .then(resolve, reject)
            .finally(() => {
              this.running--
              this.next()
            })
        }
      })
      this.next()
    })
  }

  /** Requests that haven't started yet. */
  get pending(): number {
    return this.waiting.length
  }

  get busy(): number {
    return this.running
  }

  /** Drops requests that haven't started; they never settle. */
  clear(): void {
    this.waiting = []
  }

  private next(): void {
    if (this.running >= this.limit || !this.waiting.length) return
    const now = performance.now()
    if (now - this.sorted > SORT_MS) {
      this.sorted = now
      for (const item of this.waiting) item.at = item.priority()
      this.waiting.sort((a, b) => b.at - a.at)
    }
    while (this.running < this.limit && this.waiting.length) this.waiting.pop()!.start()
  }

  private insert(item: Waiting): void {
    let low = 0
    let high = this.waiting.length
    // After the ones that run later; of equals, the first in runs first.
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.waiting[middle]!.at > item.at) low = middle + 1
      else high = middle
    }
    this.waiting.splice(low, 0, item)
  }
}
