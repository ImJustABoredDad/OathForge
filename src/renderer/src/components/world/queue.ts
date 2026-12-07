/**
 * Requests to the main process, a few at a time, nearest first. The worker threads behind
 * them take jobs in the order they arrive, so keeping this queue short and sorted is what
 * makes the ground under the camera load before the hills on the horizon.
 */
export class RequestQueue {
  private waiting: { priority: () => number; start: () => void }[] = []
  private running = 0

  constructor(private readonly limit: number) {}

  /** Runs `fn` when a slot is free; `priority` is read then (lower runs first), so it can follow the camera. */
  run<T>(priority: () => number, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        priority,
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
    while (this.running < this.limit && this.waiting.length) {
      let best = 0
      let bestPriority = Infinity
      for (let i = 0; i < this.waiting.length; i++) {
        const p = this.waiting[i]!.priority()
        if (p < bestPriority) {
          bestPriority = p
          best = i
        }
      }
      const [item] = this.waiting.splice(best, 1)
      item!.start()
    }
  }
}
