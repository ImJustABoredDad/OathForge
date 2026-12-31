import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ClientFiles } from '../client/client-files'
import { engineOwners } from '../engine'
import { noteProblem } from '../problems'
import type { WorldWorkers } from './workers'

/** Tiles read per worker job: few, so a map tile the view asks for never waits long behind them. */
const BATCH = 4
/** Area ids per tile: one for each chunk. */
const CHUNKS = 256
const FORMAT = 1

interface CacheHeader {
  format: number
  /** The client's archives as they were when the ids were read. */
  client: string
  tiles: number[]
}

/** Whether somebody is waiting for the ids; turned on, the jobs still queued stop giving way to others. */
export interface Haste {
  urgent: boolean
}

/**
 * The area id of every chunk of a map, which only its ADTs have: hundreds of files, seconds of work. The client's own
 * are kept in a file per map (in `cacheFolder`) and read back until the client's archives change; the edited copies
 * in the Maps export folder are few and are always read again.
 */
export class AreaIds {
  constructor(
    private readonly workers: WorldWorkers,
    private readonly clientPath: () => string,
    private readonly workFolder: () => string,
    private readonly cacheFolder: () => string
  ) {}

  /** The edited ADTs of a map: tile index → a mark that changes when the file does. */
  private edited(directory: string): Map<number, string> {
    const out = new Map<number, string>()
    const folder = this.workFolder()
    if (!folder) return out
    const dir = join(folder, 'World', 'Maps', directory)
    try {
      const prefix = `${directory}_`.toLowerCase()
      for (const name of readdirSync(dir)) {
        if (!name.toLowerCase().startsWith(prefix)) continue
        const at = /^(\d+)_(\d+)\.adt$/i.exec(name.slice(prefix.length))
        if (!at) continue
        const stat = statSync(join(dir, name))
        out.set(Number(at[2]) * 64 + Number(at[1]), `${stat.size}:${stat.mtimeMs}`)
      }
    } catch (err) {
      noteProblem(`The edited tiles of ${directory}`, err)
    }
    return out
  }

  /** The client's files as they are now; null when a plugin reads them (what it reads can't be told), so nothing is kept. */
  private client(directory: string): string | null {
    const owners = engineOwners()
    if (owners['client.files']?.length || owners['world.run']?.length) return null
    try {
      return ClientFiles.fingerprint(this.clientPath(), `World\\Maps\\${directory}\\`)
    } catch (err) {
      noteProblem('The client’s archives', err)
      return null
    }
  }

  /** Changes whenever the ids of the map could have. */
  mark(directory: string): string {
    const edited = [...this.edited(directory)].map(([tile, mark]) => `${tile}=${mark}`).join()
    return `${this.client(directory) ?? this.clientPath()}|${edited}`
  }

  private file(directory: string): string {
    const name = createHash('sha1').update(`${this.clientPath()}|${directory}`.toLowerCase()).digest('hex')
    return join(this.cacheFolder(), `${name}.areas`)
  }

  private readCache(directory: string, client: string): Map<number, Uint32Array> {
    const out = new Map<number, Uint32Array>()
    try {
      const data = readFileSync(this.file(directory))
      const end = data.indexOf(10)
      const header = JSON.parse(data.toString('utf8', 0, end)) as CacheHeader
      if (header.format !== FORMAT || header.client !== client) return out
      const body = data.subarray(end + 1)
      if (body.length !== header.tiles.length * CHUNKS * 4) return out
      const ids = new Uint32Array(header.tiles.length * CHUNKS)
      new Uint8Array(ids.buffer).set(body)
      header.tiles.forEach((tile, i) => out.set(tile, ids.subarray(i * CHUNKS, (i + 1) * CHUNKS)))
    } catch (err) {
      noteProblem(`The kept zones of ${directory}`, err)
      out.clear()
    }
    return out
  }

  private async writeCache(directory: string, client: string, ids: Map<number, Uint32Array>): Promise<void> {
    try {
      const header: CacheHeader = { format: FORMAT, client, tiles: [...ids.keys()] }
      const file = this.file(directory)
      await mkdir(this.cacheFolder(), { recursive: true })
      const parts = [...ids.values()].map((a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
      await writeFile(`${file}.new`, Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`), ...parts]))
      await rename(`${file}.new`, file)
    } catch (err) {
      // They are read from the ADTs again next time.
      noteProblem(`Keeping the zones of ${directory}`, err)
    }
  }

  /** The ids of `tiles` (256 each, chunkY * 16 + chunkX), by tile index. */
  async read(directory: string, tiles: number[], haste: Haste): Promise<Map<number, Uint32Array>> {
    const client = this.client(directory)
    const edited = this.edited(directory)
    const kept = client === null ? new Map<number, Uint32Array>() : this.readCache(directory, client)
    const out = new Map<number, Uint32Array>()
    const missing: number[] = []
    for (const tile of tiles) {
      const ids = edited.has(tile) ? undefined : kept.get(tile)
      if (ids) out.set(tile, ids)
      else missing.push(tile)
    }
    const jobs: Promise<void>[] = []
    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH)
      const job = { kind: 'areas' as const, directory, tiles: batch, workFolder: this.workFolder() }
      jobs.push(
        this.workers.run(job, haste).then((result) => {
          const ids = result as Uint32Array
          batch.forEach((tile, t) => out.set(tile, ids.subarray(t * CHUNKS, (t + 1) * CHUNKS)))
        })
      )
    }
    await Promise.all(jobs)
    const fresh = missing.filter((tile) => !edited.has(tile))
    // Not when the client's files or an edited tile changed meanwhile: what was read may be of either.
    if (client !== null && fresh.length && this.client(directory) === client) {
      const now = this.edited(directory)
      for (const tile of fresh) if (!now.has(tile)) kept.set(tile, out.get(tile)!)
      void this.writeCache(directory, client, kept)
    }
    return out
  }
}
