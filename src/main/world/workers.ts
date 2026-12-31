import { MessageChannelMain, utilityProcess, type MessagePortMain, type UtilityProcess } from 'electron'
import { join } from 'node:path'
import type { WorldDataReply } from '@shared/world-data'
import type { EngineModuleRef } from '../engine-modules'
import { logPlugin } from '../logs'
import type { Haste } from './area-ids'
import type { WorldJob, WorldJobResult } from './loader'
import type { FromWorldProcess, ToWorldProcess } from './process'

interface Pending {
  haste?: Haste
  /** The world process knows it is urgent (or it always was). */
  urgent: boolean
  resolve: (v: WorldJobResult) => void
  reject: (e: Error) => void
}

function aborted(): Error {
  const err = new Error('The world workers were closed.')
  err.name = 'AbortError' // not a failure: the log leaves it out
  return err
}

/**
 * Reads and parses world files outside the main process: jobs go to the world process (process.ts), whose threads do
 * them in the order they were asked for. It starts with the first job, and again after a crash with the next one.
 */
export class WorldWorkers {
  private child: UtilityProcess | null = null
  private readonly pending = new Map<number, Pending>()
  /** The windows with a 3D view, by number: the port each asks over, on which it also gets the world process's. */
  private readonly windows = new Map<number, MessagePortMain>()
  private nextId = 1

  constructor(
    private readonly clientPath: () => string,
    /** The plugins' engine modules the workers install (read at each job, so a change reaches them). */
    private readonly engineModules: () => EngineModuleRef[] = () => []
  ) {}

  /** `haste`: the job waits until nothing else does, for as long as it isn't urgent (call hurry() when that changes). */
  run(job: WorldJob, haste?: Haste): Promise<WorldJobResult> {
    return this.send(job, haste)
  }

  /** Runs a job whose result goes from the world process to a window (see addWindow), as the answer to its request `id`. */
  async runFor(window: number, id: number, job: WorldJob): Promise<void> {
    await this.send(job, undefined, { window, id })
  }

  /** A window that wants results sent to it; `port` is the one it asks over. Returns its number for runFor(). */
  addWindow(port: MessagePortMain): number {
    const window = this.nextId++
    this.windows.set(window, port)
    port.on('close', () => this.windows.delete(window))
    if (this.child) this.introduce(this.child, window, port)
    return window
  }

  /** A queued job's haste became urgent: it may start now. */
  hurry(): void {
    const ids: number[] = []
    for (const [id, p] of this.pending) {
      if (p.urgent || !p.haste?.urgent) continue
      p.urgent = true
      ids.push(id)
    }
    if (ids.length) this.child?.postMessage({ type: 'hurry', ids } satisfies ToWorldProcess)
  }

  /** Ends the world process, with its threads and the files they hold open; the next job starts another one. */
  close(): void {
    const child = this.child
    this.child = null
    child?.kill()
    this.fail(aborted())
  }

  private send(job: WorldJob, haste?: Haste, to?: { window: number; id: number }): Promise<WorldJobResult> {
    return new Promise((resolve, reject) => {
      const child = this.start()
      const id = this.nextId++
      const background = !!haste && !haste.urgent
      this.pending.set(id, { haste, urgent: !background, resolve, reject })
      const clientPath = this.clientPath()
      const engineModules = this.engineModules()
      child.postMessage({ type: 'run', id, job, clientPath, engineModules, background, to } satisfies ToWorldProcess)
    })
  }

  private start(): UtilityProcess {
    if (this.child) return this.child
    const child = utilityProcess.fork(join(__dirname, 'world-process.js'), [], { serviceName: 'Oath Forge World' })
    this.child = child
    child.on('message', (message: FromWorldProcess) => {
      if ('log' in message) return logPlugin(message.plugin, message.log, [message.text])
      const p = this.pending.get(message.id)
      this.pending.delete(message.id)
      if (!p) return
      if (!('error' in message)) return p.resolve(message.result ?? null)
      const err = new Error(message.error)
      err.name = message.name
      if (message.stack) err.stack = message.stack // where it went wrong, not where it arrived
      p.reject(err)
    })
    child.on('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      const err = new Error(`The world process ended by itself (exit code ${code}).`)
      console.error(err.message)
      this.fail(err)
    })
    for (const [window, port] of this.windows) this.introduce(child, window, port)
    return child
  }

  /** Gives the world process and a window a port to each other. */
  private introduce(child: UtilityProcess, window: number, port: MessagePortMain): void {
    const { port1, port2 } = new MessageChannelMain()
    child.postMessage({ type: 'window', window } satisfies ToWorldProcess, [port1])
    port.postMessage({ results: true } satisfies WorldDataReply, [port2])
  }

  private fail(err: Error): void {
    const all = [...this.pending.values()]
    this.pending.clear()
    for (const p of all) p.reject(err)
  }
}
