import type { Worker } from 'node:worker_threads'
import type { ServerData, ServerDataSettings } from '.'
import type { ServerDataMethod, ServerDataRequest, ServerDataResponse } from './worker'
import createWorker from './worker?nodeWorker'

interface Question {
  method: ServerDataMethod
  args: unknown[]
  resolve: (value: unknown) => void
  reject: (err: Error) => void
}

/** What takes a moment: the short questions go first. */
const LONG: ServerDataMethod[] = ['path', 'navmesh']

/**
 * ServerData in a thread of its own. A creature's path can take a second and more (it reads the navmesh tiles on the
 * way), and the main process passes on the mouse and the keyboard: done there, the camera kept flying after its key
 * was let go. The thread starts with the first question.
 */
export class ServerDataThread {
  private worker: Worker | null = null
  private readonly queue: Question[] = []
  private asked: Question | null = null

  constructor(private readonly settings: () => ServerDataSettings) {}

  /** ServerData's method of that name. */
  ask<M extends ServerDataMethod>(method: M, ...args: Parameters<ServerData[M]>): Promise<ReturnType<ServerData[M]>> {
    return new Promise((resolve, reject) => {
      this.queue.push({ method, args, resolve: resolve as (value: unknown) => void, reject })
      this.next()
    })
  }

  /** Ends the thread; the next question starts another one. */
  dispose(): void {
    const worker = this.worker
    this.worker = null
    void worker?.terminate()
    const err = new Error('The server data was closed.')
    err.name = 'AbortError' // not a failure: the log leaves it out
    this.asked?.reject(err)
    this.asked = null
    for (const q of this.queue.splice(0)) q.reject(err)
  }

  private next(): void {
    if (this.asked || !this.queue.length) return
    const short = this.queue.findIndex((q) => !LONG.includes(q.method))
    this.asked = this.queue.splice(Math.max(0, short), 1)[0]!
    const { method, args } = this.asked
    this.start().postMessage({ method, args, settings: this.settings() } satisfies ServerDataRequest)
  }

  private start(): Worker {
    if (this.worker) return this.worker
    const worker = createWorker({})
    this.worker = worker
    worker.on('message', (response: ServerDataResponse) => {
      if (this.worker !== worker) return
      if ('log' in response) return console[response.log === 'error' ? 'error' : 'warn'](response.text)
      const asked = this.asked
      this.asked = null
      if ('error' in response) {
        const err = new Error(response.error)
        if (response.stack) err.stack = response.stack // where it went wrong, not where it arrived
        asked?.reject(err)
      } else asked?.resolve(response.result)
      this.next()
    })
    const lost = (err: Error): void => {
      if (this.worker !== worker) return // ended on purpose, or its error came before its end
      this.worker = null
      console.error('The server data thread failed:', err)
      const asked = this.asked
      this.asked = null
      asked?.reject(err)
      this.next()
    }
    worker.on('error', lost)
    worker.on('exit', (code) => lost(new Error(`The server data thread ended by itself (exit code ${code}).`)))
    return worker
  }
}
