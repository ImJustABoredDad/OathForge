import type { M2Model, TextureData } from '@shared/model'
import { CHUNK_SIZE, TILE_SIZE, ZEROPOINT } from '@shared/world'
import type { MapArea, MapAreas, MapZone } from '@shared/world-edit'
import type {
  LiquidFrames,
  LightBand,
  LightParamsData,
  MapLight,
  ModelRef,
  MapListItem,
  TerrainTile,
  WorldMapInfo,
  WorldTextureRequest,
  WorldWmo
} from '@shared/world'
import { ClientFilesUnavailable } from '../client/client-files'
import type { ClientFilesLike } from '../engine'
import type { ModelService } from '../client/models'
import { readWdt, WDT_BIG_ALPHA } from './wdt'
import type { WorldWorkers } from './workers'

/**
 * The Map page's calls: the list of maps, a map's WDT, lighting and names (main process,
 * from the DBC files), and its tiles, models, WMOs and textures (worker threads). Only reads.
 */

export type Unavailable = { unavailable: string }

/** Light.dbc's default light, used when a map has no global light of its own. */
const DEFAULT_LIGHT = 1
/** The colours the bands fall back on when a light has none: LightIntBand index → 0xRRGGBB. */
const FALLBACK_COLORS: Record<number, number> = {
  0: 0x998766, // diffuse
  1: 0x698299, // ambient
  2: 0x336bbd,
  3: 0x5c8fd1,
  4: 0x80a8db,
  5: 0x9ebde0,
  6: 0xb3c7db,
  7: 0xb3c7db, // fog
  14: 0x1a405a,
  15: 0x0d2645,
  16: 0x294d52,
  17: 0x1a3847
}

/** When the DBC files have no light at all: one constant set of bands. */
const FALLBACK_LIGHT: LightParamsData = {
  bands: Array.from({ length: 18 }, (_, b) => ({ times: [0], values: [FALLBACK_COLORS[b] ?? 0] })),
  riverShallowAlpha: 0.5,
  riverDeepAlpha: 0.85,
  oceanShallowAlpha: 0.6,
  oceanDeepAlpha: 0.95,
  skybox: null
}

/** Tiles per area-scan job. */
const AREA_BATCH = 24

export class WorldService {
  private open = new Map<number, { directory: string; bigAlpha: boolean; tiles: Uint8Array }>()
  private areaCache = new Map<string, Promise<MapAreas>>()

  constructor(
    private readonly files: ClientFilesLike,
    private readonly models: ModelService,
    private readonly workers: WorldWorkers
  ) {}

  /** Map.dbc records with a WDT in the archives, by id. */
  maps(): MapListItem[] | Unavailable {
    return this.guard(() => {
      const dbc = this.models.dbc('Map.dbc')
      const out: MapListItem[] = []
      for (let r = 0; r < dbc.records; r++) {
        const directory = dbc.string(r, 1)
        if (!directory || !this.files.has(`World\\Maps\\${directory}\\${directory}.wdt`)) continue
        out.push({
          id: dbc.uint(r, 0),
          directory,
          instanceType: dbc.uint(r, 2),
          name: dbc.localized(r, 5) || directory
        })
      }
      return out.sort((a, b) => a.id - b.id)
    })
  }

  /** A map's WDT (which tiles exist), lights (as bands over the day), area names and liquid kinds. */
  map(id: number): WorldMapInfo | Unavailable {
    return this.guard(() => {
      const maps = this.models.dbc('Map.dbc')
      const row = this.models.row('Map.dbc', id)
      if (row === undefined) return { unavailable: `Map ${id} is not in Map.dbc.` }
      const directory = maps.string(row, 1)
      const data = this.files.read(`World\\Maps\\${directory}\\${directory}.wdt`)
      if (!data)
        return { unavailable: `World\\Maps\\${directory}\\${directory}.wdt was not found in the client's archives.` }
      const wdt = readWdt(data)
      this.open.set(id, { directory, bigAlpha: !!(wdt.flags & WDT_BIG_ALPHA), tiles: wdt.tiles })
      let tileCount = 0
      for (const t of wdt.tiles) tileCount += t
      return {
        id,
        name: maps.localized(row, 5) || directory,
        directory,
        flags: wdt.flags,
        tiles: wdt.tiles,
        tileCount,
        wmo: wdt.wmo,
        ...this.lights(id),
        areas: this.areaNames(),
        ...this.liquidTypes()
      }
    })
  }

  /**
   * The zones and areas on a map's terrain (opened with map() first): every ADT's chunk area ids
   * are read (in the workers, a batch of tiles per job), and each area gets the chunk nearest
   * its middle as the spot to fly to. Kept per map until the client or DBC folder changes.
   */
  areas(mapId: number): Promise<MapAreas> {
    const map = this.open.get(mapId)
    if (!map) return Promise.reject(new Error(`Map ${mapId} is not open.`))
    const key = `${mapId}|${map.directory}|${this.models.dbcPathKey()}`
    let found = this.areaCache.get(key)
    if (!found) {
      found = this.scanAreas(map.directory, map.tiles).catch((err) => {
        this.areaCache.delete(key)
        throw err
      })
      this.areaCache.set(key, found)
    }
    return found
  }

  private async scanAreas(directory: string, tileFlags: Uint8Array): Promise<MapAreas> {
    const tiles: number[] = []
    for (let i = 0; i < 4096; i++) if (tileFlags[i]) tiles.push(i)
    const batches: number[][] = []
    for (let i = 0; i < tiles.length; i += AREA_BATCH) batches.push(tiles.slice(i, i + AREA_BATCH))
    const results = await Promise.all(
      batches.map((batch) => this.workers.run({ kind: 'areas', directory, tiles: batch }) as Promise<Uint32Array>)
    )

    // AreaTable.dbc: id → parent (0 for a zone) and name.
    const parent = new Map<number, number>()
    const names = new Map<number, string>()
    try {
      const dbc = this.models.dbc('AreaTable.dbc')
      for (let r = 0; r < dbc.records; r++) {
        parent.set(dbc.uint(r, 0), dbc.uint(r, 2))
        names.set(dbc.uint(r, 0), dbc.localized(r, 11))
      }
    } catch {
      // Without names the areas are shown by id.
    }
    /** An area and the areas it is inside, up to its zone. */
    const chain = (id: number): number[] => {
      const out: number[] = []
      for (let a = id, depth = 0; a && depth < 8; a = parent.get(a) ?? 0, depth++) {
        if (out.includes(a)) break
        out.push(a)
      }
      return out
    }

    // Every chunk counts for its area and the areas around it.
    interface Acc {
      sx: number
      sz: number
      n: number
      chunks: number[]
    }
    const acc = new Map<number, Acc>()
    const chainOf = new Map<number, number[]>()
    const chunkX = (tile: number, c: number): number =>
      (tile % 64) * TILE_SIZE + ((c % 16) + 0.5) * CHUNK_SIZE - ZEROPOINT
    const chunkZ = (tile: number, c: number): number =>
      Math.floor(tile / 64) * TILE_SIZE + (Math.floor(c / 16) + 0.5) * CHUNK_SIZE - ZEROPOINT
    batches.forEach((batch, b) => {
      const ids = results[b]!
      batch.forEach((tile, t) => {
        for (let c = 0; c < 256; c++) {
          const id = ids[t * 256 + c]!
          if (!id) continue
          let ancestors = chainOf.get(id)
          if (!ancestors) chainOf.set(id, (ancestors = chain(id)))
          const x = chunkX(tile, c)
          const z = chunkZ(tile, c)
          for (const a of ancestors) {
            let entry = acc.get(a)
            if (!entry) acc.set(a, (entry = { sx: 0, sz: 0, n: 0, chunks: [] }))
            entry.sx += x
            entry.sz += z
            entry.n++
            entry.chunks.push(tile * 256 + c)
          }
        }
      })
    })

    const areaOf = (id: number): MapArea => {
      const entry = acc.get(id)!
      const mx = entry.sx / entry.n
      const mz = entry.sz / entry.n
      // The chunk nearest the middle (the middle itself may be outside a crescent-shaped area).
      let best = entry.chunks[0]!
      let bestD = Infinity
      for (const packed of entry.chunks) {
        const d = (chunkX(packed >> 8, packed & 255) - mx) ** 2 + (chunkZ(packed >> 8, packed & 255) - mz) ** 2
        if (d < bestD) {
          bestD = d
          best = packed
        }
      }
      return {
        id,
        name: names.get(id) || `Area ${id}`,
        x: chunkX(best >> 8, best & 255),
        z: chunkZ(best >> 8, best & 255),
        chunks: entry.n
      }
    }
    const zones = new Map<number, MapZone>()
    const zoneOf: Record<number, number> = {}
    for (const id of acc.keys()) {
      const ancestors = chain(id)
      const zone = ancestors[ancestors.length - 1]!
      zoneOf[id] = zone
      if (!zones.has(zone)) zones.set(zone, { ...areaOf(zone), areas: [] })
      if (zone !== id) zones.get(zone)!.areas.push(areaOf(id))
    }
    const byName = (a: MapArea, b: MapArea): number => a.name.localeCompare(b.name)
    for (const z of zones.values()) z.areas.sort(byName)
    return { zones: [...zones.values()].sort(byName), zoneOf }
  }

  async tile(mapId: number, x: number, y: number): Promise<TerrainTile | null> {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    return (await this.workers.run({
      kind: 'tile',
      directory: map.directory,
      x,
      y,
      bigAlpha: map.bigAlpha
    })) as TerrainTile | null
  }

  async model(ref: ModelRef): Promise<M2Model> {
    return (await this.workers.run({ kind: 'model', ref })) as M2Model
  }

  async wmo(path: string): Promise<WorldWmo> {
    return (await this.workers.run({ kind: 'wmo', path })) as WorldWmo
  }

  async texture(request: WorldTextureRequest): Promise<TextureData | null> {
    return (await this.workers.run({ kind: 'texture', request })) as TextureData | null
  }

  // ── DBC data ─────────────────────────────────────────────────────

  /** Every area: copies of maps (custom ones too) use the areas of the map they were made from. */
  private areaNames(): Record<number, string> {
    const out: Record<number, string> = {}
    try {
      const dbc = this.models.dbc('AreaTable.dbc')
      for (let r = 0; r < dbc.records; r++) {
        out[dbc.uint(r, 0)] = dbc.localized(r, 11)
      }
    } catch {
      // Names are only for the status bar.
    }
    return out
  }

  /** LiquidType.dbc: id → 0 water, 1 ocean, 2 magma, 3 slime (its sound bank field). */
  /**
   * LiquidType.dbc: id → kind (its sound bank field: 0 water, 1 ocean, 2 magma, 3 slime, as
   * TrinityCore's GetLiquidFlags reads it) and the frame pattern of its first texture.
   */
  private liquidTypes(): { liquidKinds: Record<number, number>; liquidTextures: Record<number, string> } {
    const liquidKinds: Record<number, number> = {}
    const liquidTextures: Record<number, string> = {}
    try {
      const dbc = this.models.dbc('LiquidType.dbc')
      for (let r = 0; r < dbc.records; r++) {
        const id = dbc.uint(r, 0)
        liquidKinds[id] = dbc.uint(r, 3)
        const pattern = dbc.string(r, 15)
        if (pattern) liquidTextures[id] = pattern
      }
    } catch {
      // Without it everything is drawn as water.
    }
    return { liquidKinds, liquidTextures }
  }

  /** The model of a LightSkybox.dbc record (its name, as .m2), or null. */
  private skyboxPath(id: number): string | null {
    try {
      const row = this.models.row('LightSkybox.dbc', id)
      if (row === undefined) return null
      const name = this.models.dbc('LightSkybox.dbc').string(row, 1)
      return name ? name.replace(/.(mdx|mdl)$/i, '.m2') : null
    } catch {
      return null
    }
  }

  /** Every frame of an animated liquid texture (see LiquidType.dbc's texture pattern). */
  async liquidFrames(pattern: string): Promise<LiquidFrames | null> {
    return (await this.workers.run({ kind: 'liquid', pattern })) as LiquidFrames | null
  }

  /**
   * The map's lights in clear weather: the global one (Light.dbc at 0,0,0, or light 1 when the
   * map has none) and the local ones, which the view blends in by distance. The colours are sent
   * as bands over the day (not sampled here) so the view can show any time of day.
   */
  private lights(mapId: number): Pick<WorldMapInfo, 'lightParams' | 'globalLight' | 'lights'> {
    const lightParams: Record<number, LightParamsData> = { 0: FALLBACK_LIGHT }
    const use = (id: number): number | null => {
      if (lightParams[id]) return id
      const data = this.lightParams(id)
      if (!data) return null
      lightParams[id] = data
      return id
    }
    try {
      const light = this.models.dbc('Light.dbc')
      let global: number | null = null
      const local: MapLight[] = []
      for (let r = 0; r < light.records; r++) {
        if (light.uint(r, 1) !== mapId) continue
        const [x, y, z] = [light.float(r, 2), light.float(r, 3), light.float(r, 4)]
        const params = use(light.uint(r, 7))
        if (params === null) continue
        if (x === 0 && y === 0 && z === 0) {
          global ??= params
          continue
        }
        // Stored ×36 in Noggit's coordinates (x, height, z).
        local.push({
          position: [x / 36 - ZEROPOINT, y / 36, z / 36 - ZEROPOINT],
          inner: light.float(r, 5) / 36,
          outer: light.float(r, 6) / 36,
          params
        })
      }
      if (global === null) {
        const row = this.models.row('Light.dbc', DEFAULT_LIGHT)
        global = (row !== undefined ? use(light.uint(row, 7)) : null) ?? 0
      }
      return { lightParams, globalLight: global, lights: local }
    } catch {
      return { lightParams, globalLight: 0, lights: [] }
    }
  }

  /** One LightParams record: its 18 LightIntBand rows (the fallback's where a band is missing) and water alphas. */
  private lightParams(params: number): LightParamsData | null {
    const ints = this.models.dbc('LightIntBand.dbc')
    if (this.models.row('LightIntBand.dbc', params * 18 - 17) === undefined) return null
    const bands = Array.from({ length: 18 }, (_, band): LightBand => {
      const r = this.models.row('LightIntBand.dbc', params * 18 - 17 + band)
      const count = r === undefined ? 0 : Math.min(16, ints.uint(r, 1))
      if (r === undefined || count === 0) {
        // No fog band: the horizon's colour is the fog.
        const c = FALLBACK_COLORS[band === 7 ? 6 : band] ?? 0
        return { times: [0], values: [c] }
      }
      const times: number[] = []
      const values: number[] = []
      for (let i = 0; i < count; i++) {
        times.push(ints.uint(r, 2 + i))
        values.push(ints.uint(r, 18 + i))
      }
      return { times, values }
    })
    const lp = this.models.row('LightParams.dbc', params)
    const lpDbc = this.models.dbc('LightParams.dbc')
    const alpha = (field: number, def: number): number => (lp === undefined ? def : lpDbc.float(lp, field))
    const f = FALLBACK_LIGHT
    return {
      bands,
      riverShallowAlpha: alpha(4, f.riverShallowAlpha),
      riverDeepAlpha: alpha(5, f.riverDeepAlpha),
      oceanShallowAlpha: alpha(6, f.oceanShallowAlpha),
      oceanDeepAlpha: alpha(7, f.oceanDeepAlpha),
      skybox: this.skyboxPath(lp === undefined ? 0 : lpDbc.uint(lp, 2))
    }
  }

  private guard<T>(build: () => T | Unavailable): T | Unavailable {
    try {
      return build()
    } catch (err) {
      if (err instanceof ClientFilesUnavailable) return { unavailable: err.message }
      throw err
    }
  }
}
