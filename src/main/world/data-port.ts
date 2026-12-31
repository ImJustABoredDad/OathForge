import { ipcMain, MessageChannelMain } from 'electron'
import { IpcChannel } from '@shared/ipc'
import { errorText } from '@shared/text'
import type { MapObjects, ModelRef, WorldTextureRequest } from '@shared/world'
import { SPAWNS_AT_ONCE, type WorldDataCall, type WorldDataReply, type WorldDataRequest } from '@shared/world-data'
import type { MapObjectRepository } from './objects'
import type { WorldJob } from './loader'
import type { WorldService } from './service'
import type { WorldWorkers } from './workers'
import { breather } from '../breather'

/**
 * Answers the 3D view's requests for the world's files over message ports of each window (see shared/world-data.ts):
 * the files' contents come from the world process, only the spawns (from the database) from here.
 */
export function serveWorldData(world: WorldService, workers: WorldWorkers, mapObjects: MapObjectRepository): void {
  const jobs: Record<Exclude<WorldDataCall, 'objects'>, (...args: never[]) => WorldJob> = {
    tile: (mapId: number, x: number, y: number) => world.tileJob(Number(mapId), Number(x), Number(y)),
    model: (ref: ModelRef) => ({ kind: 'model', ref }),
    wmo: (path: string) => ({ kind: 'wmo', path: String(path) }),
    texture: (request: WorldTextureRequest) => ({ kind: 'texture', request }),
    liquid: (pattern: string) => ({ kind: 'liquid', pattern: String(pattern) })
  }
  ipcMain.on(IpcChannel.worldDataPort, (e) => {
    const { port1, port2 } = new MessageChannelMain()
    const reply = (message: WorldDataReply): void => port1.postMessage(message)
    const window = workers.addWindow(port1)

    /** A map's spawns, a part at a time. */
    const objects = async (id: number, mapId: number): Promise<void> => {
      const all: MapObjects = await mapObjects.load(mapId)
      const rest = breather()
      for (const list of ['creatures', 'gameObjects'] as const)
        for (let i = 0; i < all[list].length; i += SPAWNS_AT_ONCE) {
          reply({ id, spawns: { list, items: all[list].slice(i, i + SPAWNS_AT_ONCE) } })
          await rest()
        }
      reply({ id, result: { ...all, creatures: [], gameObjects: [] } satisfies MapObjects })
    }
    const answer = async ({ id, call, args }: WorldDataRequest): Promise<void> => {
      if (call === 'objects') return objects(id, Number(args[0]))
      if (!Object.hasOwn(jobs, call)) throw new Error(`There is no world data called ${String(call)}.`)
      const job = jobs[call] as (...args: unknown[]) => WorldJob
      return workers.runFor(window, id, job(...args))
    }
    port1.on('message', ({ data }) => {
      const request = data as WorldDataRequest
      answer(request).catch((err: unknown) => {
        // AbortError: the app stopped the work itself (closing, or another game version picked).
        if (!(err instanceof Error && err.name === 'AbortError'))
          console.error(`World data (${request.call}) failed:`, err)
        reply({ id: request.id, error: errorText(err) })
      })
    })
    port1.start()
    e.senderFrame?.postMessage(IpcChannel.worldDataPort, null, [port2])
  })
}
