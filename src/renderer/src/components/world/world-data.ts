import type { MapObjects } from '@shared/world'
import {
  WORLD_DATA_PORT,
  WORLD_DATA_WANTED,
  type WorldDataCall,
  type WorldDataCalls,
  type WorldDataReply,
  type WorldDataRequest
} from '@shared/world-data'

/**
 * The world's files for the 3D view: the same calls as window.api.world, answered over a port and a worker of their own
 * (see shared/world-data.ts), so nothing large is copied on the thread that draws. When that can't be set up,
 * window.api answers.
 */

/** The port has to be there within this time (ms). */
const PORT_TIMEOUT = 5000

interface Waiting {
  resolve(value: unknown): void
  reject(err: Error): void
  /** The spawns that came in so far ('objects'). */
  spawns: Pick<MapObjects, 'creatures' | 'gameObjects'>
}

/** What the worker passes on. */
type Answer = Exclude<WorldDataReply, { results: true }>

const waiting = new Map<number, Waiting>()
let lastId = 0
let connection: Promise<Worker | null> | null = null

/** The preload script asks the main process for a port and passes it on. */
function askForPort(): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', listen)
      reject(new Error('The main process sent no port.'))
    }, PORT_TIMEOUT)
    const listen = (e: MessageEvent): void => {
      if (e.source !== window || e.data !== WORLD_DATA_PORT || !e.ports[0]) return
      window.clearTimeout(timer)
      window.removeEventListener('message', listen)
      resolve(e.ports[0])
    }
    window.addEventListener('message', listen)
    window.postMessage(WORLD_DATA_WANTED, '*')
  })
}

async function connect(): Promise<Worker | null> {
  try {
    const port = await askForPort()
    const worker = new Worker(new URL('./world-data.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<Answer>) => answer(e.data)
    worker.onerror = (e) => {
      console.error('The world data worker failed; the next request starts another one:', e.message)
      worker.terminate()
      connection = null
      for (const w of waiting.values()) w.reject(new Error('The world data worker failed.'))
      waiting.clear()
    }
    worker.postMessage(port, [port])
    return worker
  } catch (err) {
    console.warn('World data goes through window.api, which is slower:', err)
    return null
  }
}

function answer(reply: Answer): void {
  const request = waiting.get(reply.id)
  if (!request) return
  if ('spawns' in reply) {
    const list = request.spawns[reply.spawns.list]
    for (const o of reply.spawns.items) list.push(o)
    return
  }
  waiting.delete(reply.id)
  if ('error' in reply) request.reject(new Error(reply.error))
  else request.resolve(reply.result)
}

async function call(name: WorldDataCall, ...args: unknown[]): Promise<unknown> {
  const worker = await (connection ??= connect())
  if (!worker) return (window.api.world[name] as (...args: unknown[]) => Promise<unknown>)(...args)
  const id = ++lastId
  const spawns: Waiting['spawns'] = { creatures: [], gameObjects: [] }
  const result = await new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, spawns })
    worker.postMessage({ id, call: name, args } satisfies WorldDataRequest)
  })
  return name === 'objects' ? { ...(result as MapObjects), ...spawns } : result
}

export const worldData = {
  tile: (mapId, x, y) => call('tile', mapId, x, y),
  model: (ref) => call('model', ref),
  wmo: (path) => call('wmo', path),
  texture: (request) => call('texture', request),
  liquid: (pattern) => call('liquid', pattern),
  objects: (mapId) => call('objects', mapId)
} as WorldDataCalls
