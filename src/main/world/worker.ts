import { parentPort } from 'node:worker_threads'
import { WorldLoader, type WorldJob } from './loader'
import { errorText } from '@shared/text'
import { engine, setEngineDefault } from '../engine'
import { installEngineModules, type EngineModuleRef } from '../engine-modules'

/**
 * A world worker thread: runs WorldLoader jobs (ADT tiles, models, WMOs, textures) posted by
 * WorldWorkers and posts the results back, handing over their buffers instead of copying.
 */

export interface WorkerRequest {
  id: number
  job: WorldJob
  clientPath: string
  /** The plugins' engine modules this worker must have installed (it reinstalls when they change). */
  engineModules: EngineModuleRef[]
}

export type WorkerResponse = { id: number; result: unknown } | { id: number; error: string }

const loader = new WorldLoader()
setEngineDefault('world.run', (job, clientPath) => loader.run(job, clientPath))

let installedKey = ''
let uninstall: (() => void) | null = null
/** Makes this worker's engine match the plugins that are on: their modules replace the readers here too. */
async function installModules(modules: EngineModuleRef[]): Promise<void> {
  const key = JSON.stringify(modules)
  if (key === installedKey) return
  uninstall?.()
  uninstall = null
  installedKey = key
  loader.reset()
  if (modules.length) uninstall = await installEngineModules(modules)
}

let ready: Promise<void> = Promise.resolve()

parentPort!.on('message', async (request: WorkerRequest) => {
  try {
    // One install at a time: jobs that arrive while the modules load wait for them.
    ready = ready.then(() => installModules(request.engineModules ?? []))
    await ready
    const result = engine('world.run')(request.job, request.clientPath)
    parentPort!.postMessage({ id: request.id, result } satisfies WorkerResponse, buffersOf(result))
  } catch (err) {
    parentPort!.postMessage({ id: request.id, error: errorText(err) } satisfies WorkerResponse)
  }
})

/** Every ArrayBuffer the result owns outright (views on a shared or pooled buffer are copied instead). */
function buffersOf(value: unknown, out = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) {
    const buffer = value.buffer
    if (buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === buffer.byteLength)
      out.add(buffer)
  } else if (Array.isArray(value)) {
    for (const v of value) if (v && typeof v === 'object') buffersOf(v, out)
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) if (v && typeof v === 'object') buffersOf(v, out)
  }
  return [...out]
}
