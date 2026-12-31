import { availableParallelism } from 'node:os'
import type { Worker } from 'node:worker_threads'
import createWorker from './worker?nodeWorker'
import type { WorldJob, WorldJobResult } from './loader'
import type { WorkerRequest, WorkerResponse } from './worker'
import type { EngineModuleRef } from '../engine-modules'
import type { LogLevel } from '@shared/logs'
import type { Haste } from './area-ids'

/** Workers that jobs nobody waits for may use at once; the others stay free for the map being looked at. */
const BACKGROUND_WORKERS = 2

/**
 * A few worker threads that read and parse world files (worker.ts). Jobs go to the first
 * free worker, in the order they were asked for; the Map page decides that order (nearest
 * first) and how many it asks for at once. Workers start on the first job. They belong to the world process
 * (process.ts), not to the main one.
 */
interface Slot {
  worker: Worker
  /** Id of the job it is running; 0 when free. */
  job: number
  /** The job gives way to others (its haste isn't urgent). */
  background: boolean
}

export class WorldThreads {
  private workers: Slot[] = []
  private queue: {
    request: WorkerRequest
    haste?: Haste
    resolve: (v: WorldJobResult) => void
    reject: (e: Error) => void
  }[] = []
  private pending = new Map<number, { resolve: (v: WorldJobResult) => void; reject: (e: Error) => void }>()
  private nextId = 1

  constructor(private readonly log: (plugin: string, level: LogLevel, text: string) => void) {}

  /** `haste`: the job waits until nothing else does, for as long as it isn't urgent (call hurry() when that changes). */
  run(
    job: WorldJob,
    clientPath: string,
    /** The plugins' engine modules the worker installs first. */
    engineModules: EngineModuleRef[],
    haste?: Haste
  ): Promise<WorldJobResult> {
    this.start()
    return new Promise((resolve, reject) => {
      this.queue.push({
        request: { id: this.nextId++, job, clientPath, engineModules },
        haste,
        resolve,
        reject
      })
      this.dispatch()
    })
  }

  /** A queued job's haste became urgent: it may start now. */
  hurry(): void {
    this.dispatch()
  }

  /** Starts the workers that are missing: all of them at first, later in place of one that crashed. */
  private start(): void {
    const count = Math.max(2, Math.min(6, availableParallelism() - 2))
    while (this.workers.length < count) {
      const slot: Slot = { worker: createWorker({}), job: 0, background: false }
      slot.worker.on('message', (response: WorkerResponse) => {
        if ('log' in response) return this.log(response.plugin, response.log, response.text)
        slot.job = 0
        const p = this.pending.get(response.id)
        this.pending.delete(response.id)
        if (p) {
          if ('error' in response) {
            const err = new Error(response.error)
            if (response.stack) err.stack = response.stack // where it went wrong, not where it arrived
            p.reject(err)
          } else p.resolve(response.result as WorldJobResult)
        }
        this.dispatch()
      })
      slot.worker.on('error', (err) => this.lost(slot, err))
      slot.worker.on('exit', (code) =>
        this.lost(slot, new Error(`A world worker ended by itself (exit code ${code}).`))
      )
      this.workers.push(slot)
    }
  }

  /** A crashed worker: what it was doing fails, and another takes its place once there is work for it. */
  private lost(slot: Slot, err: Error): void {
    const index = this.workers.indexOf(slot)
    if (index < 0) return // its error came before its end
    this.workers.splice(index, 1)
    console.error('World worker failed:', err)
    const p = this.pending.get(slot.job)
    this.pending.delete(slot.job)
    p?.reject(err)
    if (!this.queue.length) return
    this.start()
    this.dispatch()
  }

  private dispatch(): void {
    for (const slot of this.workers) {
      if (slot.job) continue
      let at = this.queue.findIndex((q) => !q.haste || q.haste.urgent)
      if (at < 0) {
        if (this.workers.filter((w) => w.job && w.background).length >= BACKGROUND_WORKERS) return
        at = 0
      }
      const next = this.queue.splice(at, 1)[0]
      if (!next) return
      slot.job = next.request.id
      slot.background = !!next.haste && !next.haste.urgent
      this.pending.set(next.request.id, { resolve: next.resolve, reject: next.reject })
      slot.worker.postMessage(next.request)
    }
  }
}
