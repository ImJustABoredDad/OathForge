import { availableParallelism } from 'node:os'
import type { Worker } from 'node:worker_threads'
import createWorker from './worker?nodeWorker'
import type { WorldJob, WorldJobResult } from './loader'
import type { WorkerRequest, WorkerResponse } from './worker'
import type { EngineModuleRef } from '../engine-modules'

/**
 * A few worker threads that read and parse world files (worker.ts). Jobs go to the first
 * free worker, in the order they were asked for; the Map page decides that order (nearest
 * first) and how many it asks for at once. Workers start on the first job.
 */
interface Slot {
  worker: Worker
  /** Id of the job it is running; 0 when free. */
  job: number
}

export class WorldWorkers {
  private workers: Slot[] = []
  private queue: { request: WorkerRequest; resolve: (v: WorldJobResult) => void; reject: (e: Error) => void }[] = []
  private pending = new Map<number, { resolve: (v: WorldJobResult) => void; reject: (e: Error) => void }>()
  private nextId = 1

  constructor(
    private readonly clientPath: () => string,
    /** The plugins' engine modules the workers install (read at each job, so a change reaches them). */
    private readonly engineModules: () => EngineModuleRef[] = () => []
  ) {}

  run(job: WorldJob): Promise<WorldJobResult> {
    this.start()
    return new Promise((resolve, reject) => {
      this.queue.push({ request: { id: this.nextId++, job, clientPath: this.clientPath(), engineModules: this.engineModules() }, resolve, reject })
      this.dispatch()
    })
  }

  close(): void {
    for (const w of this.workers) void w.worker.terminate()
    this.workers = []
    for (const p of this.pending.values()) p.reject(new Error('The world workers were closed.'))
    for (const q of this.queue) q.reject(new Error('The world workers were closed.'))
    this.pending.clear()
    this.queue = []
  }

  private start(): void {
    if (this.workers.length) return
    const count = Math.max(2, Math.min(4, availableParallelism() - 2))
    for (let i = 0; i < count; i++) {
      const slot: Slot = { worker: createWorker({}), job: 0 }
      slot.worker.on('message', (response: WorkerResponse) => {
        slot.job = 0
        const p = this.pending.get(response.id)
        this.pending.delete(response.id)
        if (p) {
          if ('error' in response) p.reject(new Error(response.error))
          else p.resolve(response.result as WorldJobResult)
        }
        this.dispatch()
      })
      slot.worker.on('error', (err) => {
        // A crashed worker: fail what it was doing and replace it.
        console.error('World worker failed:', err)
        const index = this.workers.indexOf(slot)
        if (index >= 0) this.workers.splice(index, 1)
        const p = this.pending.get(slot.job)
        this.pending.delete(slot.job)
        p?.reject(err)
        if (!this.workers.length) this.start()
        else this.dispatch()
      })
      this.workers.push(slot)
    }
  }

  private dispatch(): void {
    for (const slot of this.workers) {
      if (slot.job) continue
      const next = this.queue.shift()
      if (!next) return
      slot.job = next.request.id
      this.pending.set(next.request.id, { resolve: next.resolve, reject: next.reject })
      slot.worker.postMessage(next.request)
    }
  }
}
