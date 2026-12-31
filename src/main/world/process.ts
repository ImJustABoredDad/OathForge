import type { MessagePortMain } from 'electron'
import type { LogLevel } from '@shared/logs'
import { errorText } from '@shared/text'
import type { TerrainTile } from '@shared/world'
import type { WorldDataReply } from '@shared/world-data'
import type { EngineModuleRef } from '../engine-modules'
import type { Haste } from './area-ids'
import type { WorldJob, WorldJobResult } from './loader'
import { WorldThreads } from './threads'

/**
 * The world process: runs the threads that read the client's files, and posts what a window's 3D view asked for straight
 * to that window. A map tile is 7 MB, and posting it copies it: in the main process, which passes on the mouse and the
 * keyboard and answers everything else, that made the whole app stutter while a map streamed in.
 *
 * Runs in a utility process (workers.ts starts it and tells it what to do), so nothing here may import electron.
 */

/** What the main process says. */
export type ToWorldProcess =
  | {
      type: 'run'
      id: number
      job: WorldJob
      clientPath: string
      engineModules: EngineModuleRef[]
      /** Nobody waits for it yet: it gives way to the others until 'hurry'. */
      background?: boolean
      /** The window that gets the result, and the id it asked with. Without: the result comes back to the main process. */
      to?: { window: number; id: number }
    }
  | { type: 'hurry'; ids: number[] }
  /** A window's port comes along. */
  | { type: 'window'; window: number }

/** What it answers. A result that went to a window is only said to be done. */
export type FromWorldProcess =
  | { id: number; result?: WorldJobResult }
  | { id: number; error: string; name: string; stack?: string }
  | { log: LogLevel; plugin: string; text: string }

const main = process.parentPort
const tell = (message: FromWorldProcess): void => main.postMessage(message)

const threads = new WorldThreads((plugin, log, text) => tell({ log, plugin, text }))
const windows = new Map<number, MessagePortMain>()
const waiting = new Map<number, Haste>()

/** Leaves out what the view makes itself (terrain.ts): a quarter of a tile. */
function slim(tile: TerrainTile | null): void {
  if (!tile) return
  tile.uvs = new Float32Array(0)
  tile.layers = new Uint16Array(0)
  if (!tile.holes.some(Boolean)) tile.indices = new Uint32Array(0)
}

async function run({
  id,
  job,
  clientPath,
  engineModules,
  background,
  to
}: ToWorldProcess & { type: 'run' }): Promise<void> {
  const haste: Haste | undefined = background ? { urgent: false } : undefined
  if (haste) waiting.set(id, haste)
  try {
    const result = await threads.run(job, clientPath, engineModules, haste)
    if (!to) return tell({ id, result })
    if (job.kind === 'tile') slim(result as TerrainTile | null)
    windows.get(to.window)?.postMessage({ id: to.id, result } satisfies WorldDataReply)
    tell({ id })
  } catch (err) {
    const { name = 'Error', stack } = err instanceof Error ? err : {}
    tell({ id, error: errorText(err), name, stack })
  } finally {
    waiting.delete(id)
  }
}

main.on('message', ({ data, ports }) => {
  const message = data as ToWorldProcess
  switch (message.type) {
    case 'run':
      return void run(message)
    case 'hurry':
      for (const id of message.ids) {
        const haste = waiting.get(id)
        if (haste) haste.urgent = true
      }
      return threads.hurry()
    case 'window': {
      const port = ports[0]
      if (!port) return
      windows.set(message.window, port)
      port.on('close', () => windows.delete(message.window))
      return port.start()
    }
  }
})
