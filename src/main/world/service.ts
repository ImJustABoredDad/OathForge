import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { M2Model, TextureData } from '@shared/model'
import { CHUNK_SIZE, TILE_SIZE, ZEROPOINT } from '@shared/world'
import type {
  LightColorBand,
  LightRecord,
  MapArea,
  MapAreas,
  MapLightsData,
  MapLightsEdit,
  MapZone,
  MinimapInfo,
  MinimapTile,
  NewMapInfo,
  NewMapOptions,
  NewMapResult,
  TerrainEdit,
  TerrainSaveResult
} from '@shared/world-edit'
import { encodeBlpDxt1 } from '../client/blp-write'
import { minimapKey, parseTrs } from '../client/minimap-trs'
import { definitionForFile } from '../dbc/definitions'
import { buildDbc, parseDbc, type DbcRow } from '../dbc/codec'
import { DbcFile } from '../dbc/reader'
import { readAdt } from './adt'
import {
  addWdtTiles,
  buildFlatAdt,
  buildWdl,
  buildWdt,
  buildWmoWdt,
  MAP_DIRECTORY,
  wdlBlockOf,
  withWdlBlocks,
  wmoBounds
} from './new-map'
import { patchTerrain } from './adt-write'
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
import { readWdt, withWdtFlags, WDT_BIG_ALPHA, WDT_VERTEX_COLORS, WDT_WMO_ONLY } from './wdt'
import type { WorldWorkers } from './workers'

/**
 * The Map page's calls: the list of maps, a map's WDT, lighting and names (main process,
 * from the DBC files), and its tiles, models, WMOs and textures (worker threads). Reads, except
 * saveTerrain (edit mode), which writes ADT files to the Maps export folder and nowhere else.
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

/** Writes each file whole to a temporary name and moves it into place: a failed write leaves the old file as it was. */
function writeAll(files: { path: string; data: Buffer }[]): void {
  for (const file of files) {
    mkdirSync(dirname(file.path), { recursive: true })
    const temporary = `${file.path}.saving`
    writeFileSync(temporary, file.data)
    renameSync(temporary, file.path)
  }
}

const samePath = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** Tiles per area-scan job. */
const AREA_BATCH = 24

/** The light editor's files. */
type LightFile = 'Light.dbc' | 'LightIntBand.dbc' | 'LightParams.dbc' | 'LightFloatBand.dbc'

export class WorldService {
  private open = new Map<number, { directory: string; bigAlpha: boolean; tiles: Uint8Array }>()
  private areaCache = new Map<string, Promise<MapAreas>>()
  /** Per map: the next placement uniqueId to hand out (above every one in its ADTs and every one handed out). */
  private uniqueIds = new Map<string, Promise<{ next: number }>>()

  constructor(
    private readonly files: ClientFilesLike,
    private readonly models: ModelService,
    private readonly workers: WorldWorkers,
    /** The Maps export folder: edited ADTs are written here, and read from here first. */
    private readonly workFolder: () => string = () => '',
    /** The DBC export folder: the new-map wizard writes Map.dbc here, and maps listed only there are shown too. */
    private readonly dbcExportFolder: () => string = () => ''
  ) {}

  /** The exported Map.dbc (the new-map wizard's), kept while the file stays the same. */
  private exportedMaps: { path: string; time: number; dbc: DbcFile } | null = null

  /**
   * Map.dbc's records by id: the DBC folder's (or the client's), and the ones only the exported Map.dbc has (maps
   * made with the new-map wizard, before that file is put in the DBC folder).
   */
  private mapRows(): Map<number, { directory: string; instanceType: number; name: string }> {
    const rows = new Map<number, { directory: string; instanceType: number; name: string }>()
    const add = (dbc: DbcFile): void => {
      for (let r = 0; r < dbc.records; r++) {
        const id = dbc.uint(r, 0)
        if (rows.has(id)) continue
        const directory = dbc.string(r, 1)
        rows.set(id, { directory, instanceType: dbc.uint(r, 2), name: dbc.localized(r, 5) || directory })
      }
    }
    add(this.models.dbc('Map.dbc'))
    const exported = this.exportedMapDbc()
    if (exported) add(exported)
    return rows
  }

  private exportedMapDbc(): DbcFile | null {
    const folder = this.dbcExportFolder()
    if (!folder) return null
    const path = join(folder, 'Map.dbc')
    try {
      const time = statSync(path).mtimeMs
      if (this.exportedMaps?.path !== path || this.exportedMaps.time !== time)
        this.exportedMaps = { path, time, dbc: DbcFile.open(path) }
      return this.exportedMaps.dbc
    } catch {
      return null
    }
  }

  /** Whether a map's WDT is in the client or the Maps export folder. */
  private hasWdt(directory: string): boolean {
    const folder = this.workFolder()
    if (folder && existsSync(join(folder, 'World', 'Maps', directory, `${directory}.wdt`))) return true
    return this.files.has(`World\\Maps\\${directory}\\${directory}.wdt`)
  }

  /** Map.dbc records with a WDT in the archives, by id. */
  maps(): MapListItem[] | Unavailable {
    return this.guard(() => {
      const out: MapListItem[] = []
      for (const [id, row] of this.mapRows()) {
        if (row.directory && this.hasWdt(row.directory)) out.push({ id, ...row })
      }
      return out.sort((a, b) => a.id - b.id)
    })
  }

  /** A map's WDT (which tiles exist), lights (as bands over the day), area names and liquid kinds. */
  map(id: number): WorldMapInfo | Unavailable {
    return this.guard(() => {
      const row = this.mapRows().get(id)
      if (row === undefined) return { unavailable: `Map ${id} is not in Map.dbc.` }
      const directory = row.directory
      const data = this.wdtFile(directory)
      if (!data)
        return { unavailable: `World\\Maps\\${directory}\\${directory}.wdt was not found in the client's archives.` }
      const wdt = readWdt(data)
      this.open.set(id, { directory, bigAlpha: !!(wdt.flags & WDT_BIG_ALPHA), tiles: wdt.tiles })
      let tileCount = 0
      for (const t of wdt.tiles) tileCount += t
      return {
        id,
        name: row.name,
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
      batches.map(
        (batch) =>
          this.workers.run({
            kind: 'areas',
            directory,
            tiles: batch,
            workFolder: this.workFolder()
          }) as Promise<Uint32Array>
      )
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
      bigAlpha: map.bigAlpha,
      workFolder: this.workFolder()
    })) as TerrainTile | null
  }

  /**
   * Edit mode's Save: each edited tile is the ADT it was read from (the edited copy from an earlier save, else the
   * client's) with its heights and normals replaced (adt-write.ts), written under the Maps export folder as
   * World\Maps\<map>\<map>_x_y.adt. The client's own files are never written to. Each file is written whole to a
   * temporary name and moved into place, so a failed save leaves the earlier copy as it was.
   */
  saveTerrain(mapId: number, tiles: TerrainEdit[]): TerrainSaveResult {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    const folder = this.workFolder()
    if (!folder) throw new Error('There is no Maps export folder.')
    const written: { path: string; data: Buffer; shown: string }[] = []
    /** The far-terrain heights (WDL) of the tiles whose ground moved. */
    const wdlBlocks = new Map<number, Buffer>()
    for (const edit of tiles) {
      if (!map.tiles[edit.y * 64 + edit.x]) throw new Error(`Tile ${edit.x}_${edit.y} is not part of this map.`)
      const name = `${map.directory}_${edit.x}_${edit.y}.adt`
      const path = join(folder, 'World', 'Maps', map.directory, name)
      const source = existsSync(path) ? readFileSync(path) : this.files.read(`World\\Maps\\${map.directory}\\${name}`)
      if (!source) throw new Error(`${name} was not found in the client's archives.`)
      const before = readAdt(source, edit.x, edit.y, { bigAlpha: map.bigAlpha }).heights
      if (edit.heights.some((h, i) => Math.abs(h - before[i]!) > 0.001))
        wdlBlocks.set(edit.y * 64 + edit.x, wdlBlockOf(edit.heights))
      written.push({
        path,
        data: patchTerrain(source, edit, { bigAlpha: map.bigAlpha }),
        shown: `World\\Maps\\${map.directory}\\${name}`
      })
    }
    // The client only draws vertex colours on maps whose WDT says it has them (MPHD flag 0x2): a copy of the WDT
    // with the flag on goes next to the tiles.
    if (tiles.some((t) => t.colors?.length)) {
      const wdt = this.wdtFile(map.directory)
      if (!wdt) throw new Error(`${map.directory}.wdt was not found in the client's archives.`)
      const flagged = withWdtFlags(wdt, WDT_VERTEX_COLORS)
      if (flagged)
        written.push({
          path: join(folder, 'World', 'Maps', map.directory, `${map.directory}.wdt`),
          data: flagged,
          shown: `World\\Maps\\${map.directory}\\${map.directory}.wdt`
        })
    }
    // The client draws the WDL's heights beyond the loaded tiles: the moved tiles' blocks follow the ground.
    if (wdlBlocks.size) {
      const wdlName = `${map.directory}.wdl`
      const wdlPath = join(folder, 'World', 'Maps', map.directory, wdlName)
      const wdl = existsSync(wdlPath)
        ? readFileSync(wdlPath)
        : this.files.read(`World\\Maps\\${map.directory}\\${wdlName}`)
      if (wdl)
        written.push({
          path: wdlPath,
          data: withWdlBlocks(wdl, wdlBlocks),
          shown: `World\\Maps\\${map.directory}\\${wdlName}`
        })
    }
    // Everything is patched before anything is written: a bad tile stops the save with nothing changed.
    writeAll(written)
    return { folder, files: written.map((f) => f.shown) }
  }

  // ── New maps and tiles ───────────────────────────────────────────

  /** What the new-map wizard starts from: the next free id, the directories in use and where the files go. */
  newMapInfo(): NewMapInfo {
    const rows = this.mapRows()
    const directories = new Set([...rows.values()].map((r) => r.directory.toLowerCase()))
    const folder = this.workFolder()
    const dbcFolder = this.dbcExportFolder()
    const source = this.models.dbcPathKey()
    let textures: string[] = []
    try {
      textures = this.terrainTextures()
    } catch {
      textures = []
    }
    const preferred = textures.find((t) => /\\ElwynnGrassBase\.blp$/i.test(t))
    return {
      nextId: Math.max(0, ...rows.keys()) + 1,
      directories: [...directories],
      mapsFolder: folder,
      dbcFolder,
      dbcIsSource: !!source && !!dbcFolder && samePath(source, dbcFolder),
      defaultTexture: preferred ?? textures[0] ?? ''
    }
  }

  /**
   * The new-map wizard's Create: flat ADTs for the chosen tiles, the WDT and WDL under the Maps export folder, and
   * Map.dbc with the new row in the DBC export folder (the exported copy, else the DBC folder's, else the client's,
   * plus the row). Nothing is written until every file is built. The map can be opened at once: the Map page lists
   * the exported Map.dbc's maps too.
   */
  createMap(options: NewMapOptions): NewMapResult {
    const folder = this.workFolder()
    if (!folder) throw new Error('There is no Maps export folder.')
    const dbcFolder = this.dbcExportFolder()
    if (!dbcFolder) throw new Error('There is no DBC export folder.')
    const info = this.newMapInfo()
    if (info.dbcIsSource && !options.writeDbcFolder)
      throw new Error(`The DBC export folder is the DBC folder (${dbcFolder}): confirm writing Map.dbc there.`)
    const id = options.id
    if (!Number.isInteger(id) || id < 1 || id > 65535)
      throw new Error('The map id must be a whole number from 1 to 65535.')
    const rows = this.mapRows()
    if (rows.has(id)) throw new Error(`Map ${id} is already in Map.dbc.`)
    const directory = options.directory.trim()
    if (!MAP_DIRECTORY.test(directory))
      throw new Error('The folder name takes letters, digits and _ (up to 64), starting with a letter.')
    if (info.directories.includes(directory.toLowerCase()) || this.hasWdt(directory))
      throw new Error(`There is already a map called ${directory}.`)
    const name = options.name.trim()
    if (!name || name.length > 100) throw new Error('The map needs a name (up to 100 characters).')
    if (!Number.isInteger(options.instanceType) || options.instanceType < 0 || options.instanceType > 4)
      throw new Error('Unknown instance type.')
    const wmo = options.wmo?.trim()
    const dir = join(folder, 'World', 'Maps', directory)
    const files: { path: string; data: Buffer; shown: string }[] = []
    if (wmo) {
      // One WMO, no terrain: the WDT alone places it.
      if (!/\.wmo$/i.test(wmo) || /_\d{3}\.wmo$/i.test(wmo))
        throw new Error('Pick a root .wmo file (not one of its _000 groups).')
      const root = this.files.has(wmo) ? this.files.read(wmo) : null
      if (!root) throw new Error(`${wmo} is not in the client's archives.`)
      const bounds = wmoBounds(root)
      if (!bounds) throw new Error(`${wmo} is not a root WMO (it has no MOHD).`)
      files.push({
        path: join(dir, `${directory}.wdt`),
        data: buildWmoWdt(wmo, bounds),
        shown: `World\\Maps\\${directory}\\${directory}.wdt`
      })
      const dbcPath = join(dbcFolder, 'Map.dbc')
      const mapDbc = this.mapDbcWith({ ...options, id, directory, name })
      writeAll(files)
      writeAll([{ path: dbcPath, data: mapDbc }])
      if (info.dbcIsSource) this.models.forgetDbc('Map.dbc')
      return { id, files: [...files.map((f) => f.shown), 'DBFilesClient\\Map.dbc'], folder, dbcPath }
    }
    const tiles = this.checkTiles(options.tiles)
    this.checkTexture(options.texture)

    for (const t of tiles) {
      const file = `${directory}_${t % 64}_${Math.floor(t / 64)}.adt`
      const data = buildFlatAdt(t % 64, Math.floor(t / 64), { height: options.height, texture: options.texture })
      files.push({ path: join(dir, file), data, shown: `World\\Maps\\${directory}\\${file}` })
    }
    files.push({
      path: join(dir, `${directory}.wdt`),
      data: buildWdt(tiles),
      shown: `World\\Maps\\${directory}\\${directory}.wdt`
    })
    files.push({
      path: join(dir, `${directory}.wdl`),
      data: buildWdl(tiles, options.height),
      shown: `World\\Maps\\${directory}\\${directory}.wdl`
    })
    const dbcPath = join(dbcFolder, 'Map.dbc')
    const mapDbc = this.mapDbcWith({ ...options, id, directory, name })
    writeAll(files)
    writeAll([{ path: dbcPath, data: mapDbc }])
    if (info.dbcIsSource) this.models.forgetDbc('Map.dbc')
    return { id, files: [...files.map((f) => f.shown), 'DBFilesClient\\Map.dbc'], folder, dbcPath }
  }

  /**
   * Edit mode's Add tiles: flat ADTs where an opened map has none, with copies of its WDT (the tiles marked) and WDL
   * (flat heights added) in the Maps export folder. Tiles the map has are left alone.
   */
  addTiles(mapId: number, tileList: number[], height: number, texture: string): NewMapResult {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    const folder = this.workFolder()
    if (!folder) throw new Error('There is no Maps export folder.')
    const wdt = this.wdtFile(map.directory)
    if (!wdt) throw new Error(`${map.directory}.wdt was not found.`)
    if (readWdt(wdt).flags & WDT_WMO_ONLY) throw new Error('This map is a single WMO; it has no terrain tiles.')
    const tiles = this.checkTiles(tileList).filter((t) => !map.tiles[t])
    if (!tiles.length) throw new Error('Those tiles are on the map already.')
    this.checkTexture(texture)
    const dir = join(folder, 'World', 'Maps', map.directory)
    const files: { path: string; data: Buffer; shown: string }[] = []
    for (const t of tiles) {
      const file = `${map.directory}_${t % 64}_${Math.floor(t / 64)}.adt`
      // A file the WDT doesn't list but the folder has (left from earlier work) is not written over.
      if (existsSync(join(dir, file)))
        throw new Error(`${file} is in the Maps export folder already: move it away first.`)
      files.push({
        path: join(dir, file),
        data: buildFlatAdt(t % 64, Math.floor(t / 64), { height, texture }),
        shown: `World\\Maps\\${map.directory}\\${file}`
      })
    }
    const wdlName = `${map.directory}.wdl`
    const wdlEdited = join(dir, wdlName)
    const oldWdl = existsSync(wdlEdited)
      ? readFileSync(wdlEdited)
      : this.files.read(`World\\Maps\\${map.directory}\\${wdlName}`)
    files.push({
      path: join(dir, `${map.directory}.wdt`),
      data: addWdtTiles(wdt, tiles),
      shown: `World\\Maps\\${map.directory}\\${map.directory}.wdt`
    })
    files.push({
      path: wdlEdited,
      data: buildWdl(tiles, height, oldWdl),
      shown: `World\\Maps\\${map.directory}\\${wdlName}`
    })
    writeAll(files)
    for (const t of tiles) map.tiles[t] = 1
    for (const key of [...this.areaCache.keys()]) if (key.startsWith(`${mapId}|`)) this.areaCache.delete(key)
    return { id: mapId, files: files.map((f) => f.shown), folder }
  }

  // ── Minimap ──────────────────────────────────────────────────────

  /** What the minimap tool offers for an opened map: its tiles and the ones edited (saved in the Maps export folder). */
  minimapInfo(mapId: number): MinimapInfo {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    const folder = this.workFolder()
    const tiles: number[] = []
    for (let i = 0; i < 4096; i++) if (map.tiles[i]) tiles.push(i)
    const edited: number[] = []
    const dir = folder ? join(folder, 'World', 'Maps', map.directory) : ''
    let names: string[] = []
    try {
      names = dir ? readdirSync(dir) : []
    } catch {
      names = []
    }
    const pattern = new RegExp(`^${map.directory}_(\\d+)_(\\d+)\\.adt$`, 'i')
    for (const name of names) {
      const m = pattern.exec(name)
      if (m) edited.push(Number(m[2]) * 64 + Number(m[1]))
    }
    return { tiles, edited: edited.filter((t) => map.tiles[t]).sort((a, b) => a - b), folder }
  }

  /**
   * The minimap tool's Save: each tile's picture (256 × 256 RGBA, north up) as a DXT1 BLP named by its MD5, the way
   * the client's own are, under Textures\Minimap in the Maps export folder, and md5translate.trs (the export's copy,
   * else the client's) with the tiles pointing at them. A picture of the tile made before by this tool and no longer
   * listed is removed.
   */
  saveMinimap(mapId: number, tiles: MinimapTile[]): TerrainSaveResult {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    const folder = this.workFolder()
    if (!folder) throw new Error('There is no Maps export folder.')
    const minimap = join(folder, 'Textures', 'Minimap')
    const trsPath = join(minimap, 'md5translate.trs')
    const source = existsSync(trsPath) ? readFileSync(trsPath) : this.files.read('textures\\Minimap\\md5translate.trs')
    const trs = parseTrs(source ? source.toString('latin1') : '')
    const written: { path: string; data: Buffer; shown: string }[] = []
    const replaced = new Set<string>()
    for (const tile of tiles) {
      if (
        !Number.isInteger(tile.x) ||
        !Number.isInteger(tile.y) ||
        tile.x < 0 ||
        tile.x > 63 ||
        tile.y < 0 ||
        tile.y > 63
      )
        throw new Error('Minimap tiles go from 0 to 63.')
      if (!map.tiles[tile.y * 64 + tile.x]) throw new Error(`Tile ${tile.x}_${tile.y} is not part of this map.`)
      if (tile.size !== 256 || tile.rgba.length !== 256 * 256 * 4)
        throw new Error('A minimap tile is 256 × 256 pixels.')
      const blp = encodeBlpDxt1(tile.rgba, 256, 256)
      const name = `${createHash('md5').update(blp).digest('hex')}.blp`
      const key = minimapKey(map.directory, tile.x, tile.y)
      const old = trs.set(map.directory, key, name)
      if (old && old.toLowerCase() !== name) replaced.add(old.toLowerCase())
      written.push({ path: join(minimap, name), data: blp, shown: `Textures\\Minimap\\${name}` })
    }
    written.push({
      path: trsPath,
      data: Buffer.from(trs.text(), 'latin1'),
      shown: 'Textures\\Minimap\\md5translate.trs'
    })
    writeAll(written)
    // Pictures this tool wrote earlier that nothing points at any more (the client's own are never in this folder).
    const used = trs.values()
    for (const old of replaced) {
      const path = join(minimap, old)
      if (!used.has(old) && existsSync(path)) rmSync(path)
    }
    return { folder, files: written.map((f) => f.shown) }
  }

  private checkTiles(tiles: number[]): number[] {
    if (!Array.isArray(tiles) || !tiles.length) throw new Error('Pick at least one tile.')
    const set = new Set<number>()
    for (const t of tiles) {
      if (!Number.isInteger(t) || t < 0 || t > 4095) throw new Error(`There is no tile number ${t}.`)
      set.add(t)
    }
    return [...set].sort((a, b) => a - b)
  }

  private checkTexture(texture: string): void {
    if (!/^tileset\\.+\.blp$/i.test(texture.trim()))
      throw new Error('The ground texture must be a Tileset\\…\\*.blp file.')
    if (!this.files.has(texture.trim())) throw new Error(`${texture} is not in the client's archives.`)
  }

  /**
   * Map.dbc with one more row: a copy of a map of the same kind (Eastern Kingdoms for a world map), so its loading
   * screen, flags and expansion are ones the client knows, with the id, folder, type and name set and the rest
   * (zone, descriptions, corpse spot) cleared.
   */
  private mapDbcWith(o: { id: number; directory: string; name: string; instanceType: number }): Buffer {
    const def = definitionForFile('Map.dbc')
    if (!def) throw new Error('There is no Map.dbc layout.')
    const exported = join(this.dbcExportFolder(), 'Map.dbc')
    const source = existsSync(exported) ? readFileSync(exported) : this.models.dbcData('Map.dbc')
    if (!source) throw new Error('Map.dbc was found neither in the DBC folder nor in the client’s archives.')
    const rows = parseDbc(source, def).rows
    const col = (name: string): number => {
      const i = def.columns.findIndex((c) => c.name === name)
      if (i < 0) throw new Error(`Map.dbc has no ${name} column.`)
      return i
    }
    const idCol = col('id')
    const typeCol = col('instance_type')
    const template =
      (o.instanceType === 0 ? rows.find((r) => r[idCol] === 0) : undefined) ??
      rows.find((r) => r[typeCol] === o.instanceType) ??
      rows[0]
    if (!template) throw new Error('Map.dbc has no rows to copy.')
    const row: DbcRow = [...template]
    row[idCol] = o.id
    row[col('directory')] = o.directory
    row[typeCol] = o.instanceType
    def.columns.forEach((c, i) => {
      if (c.type !== 'string') return
      if (c.name.startsWith('name_')) row[i] = c.name === 'name_enus' || template[i] ? o.name : ''
      else if (c.name.startsWith('desc_')) row[i] = ''
    })
    row[col('area_table_id')] = 0
    row[col('pvp')] = 0
    row[col('corpse_map_id')] = -1
    row[col('corpse_x')] = 0
    row[col('corpse_y')] = 0
    row[col('time_override')] = -1
    if (o.instanceType === 0) row[col('max_players')] = 0
    const out = [...rows.filter((r) => r[idCol] !== o.id), row].sort((a, b) => Number(a[idCol]) - Number(b[idCol]))
    return buildDbc(def, out)
  }

  async model(ref: ModelRef): Promise<M2Model> {
    return (await this.workers.run({ kind: 'model', ref })) as M2Model
  }

  async wmo(path: string): Promise<WorldWmo> {
    return (await this.workers.run({ kind: 'wmo', path })) as WorldWmo
  }

  /**
   * The terrain textures the client has (World\\Tileset\\…, without the specular and height companions), as paths from
   * the archives' file lists: what edit mode's texture brush can paint. Empty when the archives have no listfile.
   */
  terrainTextures(): string[] {
    try {
      return (this.files.list?.('Tileset\\') ?? [])
        .filter((name) => /\.blp$/i.test(name) && !/_[sh]\.blp$/i.test(name))
        .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }))
    } catch (err) {
      if (err instanceof ClientFilesUnavailable) return []
      throw err
    }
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
  private liquidTypes(): Pick<WorldMapInfo, 'liquidKinds' | 'liquidTextures' | 'liquidNames' | 'liquidFormats'> {
    const liquidKinds: Record<number, number> = {}
    const liquidTextures: Record<number, string> = {}
    const liquidNames: Record<number, string> = {}
    const liquidFormats: Record<number, number> = {}
    const materials = new Map<number, number>()
    try {
      // LiquidMaterial.dbc: id, LVF (the vertex format MH2O stores for liquids of that material).
      const dbc = this.models.dbc('LiquidMaterial.dbc')
      for (let r = 0; r < dbc.records; r++) materials.set(dbc.uint(r, 0), dbc.uint(r, 1))
    } catch {
      // Without it water and ocean get their usual formats below.
    }
    try {
      const dbc = this.models.dbc('LiquidType.dbc')
      for (let r = 0; r < dbc.records; r++) {
        const id = dbc.uint(r, 0)
        const kind = dbc.uint(r, 3)
        liquidKinds[id] = kind
        liquidNames[id] = dbc.string(r, 1)
        const pattern = dbc.string(r, 15)
        if (pattern) liquidTextures[id] = pattern
        // Ocean is stored as depths only in the client's own tiles (whatever its material says); the rest as their
        // material says (water heights and depths, magma and slime heights and texture coordinates).
        liquidFormats[id] = kind === 1 ? 2 : (materials.get(dbc.uint(r, 14)) ?? 0)
      }
    } catch {
      // Without it everything is drawn as water.
    }
    return { liquidKinds, liquidTextures, liquidNames, liquidFormats }
  }

  /**
   * uniqueIds for `count` new placed models or WMOs on an opened map: above every uniqueId in its ADTs (the edited
   * copies first, else the client's; read once per map) and every one handed out before. The client and the server's
   * extractors tell placements apart by them, so they must not repeat on a map.
   */
  async newUniqueIds(mapId: number, count: number): Promise<number[]> {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    if (!Number.isInteger(count) || count < 0 || count > 100000) throw new Error('Ask for 0 to 100000 ids.')
    let scan = this.uniqueIds.get(map.directory)
    if (!scan) {
      const tiles: number[] = []
      for (let i = 0; i < 4096; i++) if (map.tiles[i]) tiles.push(i)
      const batches: number[][] = []
      for (let i = 0; i < tiles.length; i += AREA_BATCH) batches.push(tiles.slice(i, i + AREA_BATCH))
      const directory = map.directory
      scan = Promise.all(
        batches.map(
          (batch) =>
            this.workers.run({
              kind: 'uniqueIds',
              directory,
              tiles: batch,
              workFolder: this.workFolder()
            }) as Promise<number>
        )
      ).then((highest) => ({ next: Math.max(0, ...highest) + 1 }))
      this.uniqueIds.set(directory, scan)
      scan.catch(() => this.uniqueIds.delete(directory))
    }
    const state = await scan
    const ids = Array.from({ length: count }, (_, i) => state.next + i)
    state.next += count
    return ids
  }

  /**
   * The models and WMOs the client has under World\\ (from the archives' file lists; the WMOs' group files left
   * out), for edit mode's object tool. Empty when the archives have no listfile.
   */
  modelFiles(): string[] {
    try {
      return (this.files.list?.('World\\') ?? [])
        .filter((name) => /\.m2$/i.test(name) || (/\.wmo$/i.test(name) && !/_\d{3}\.wmo$/i.test(name)))
        .sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' }))
    } catch (err) {
      if (err instanceof ClientFilesUnavailable) return []
      throw err
    }
  }

  /** A map's WDT: the copy in the Maps export folder (edit mode turned a flag on) when there is one, else the client's. */
  private wdtFile(directory: string): Buffer | null {
    const folder = this.workFolder()
    const edited = folder ? join(folder, 'World', 'Maps', directory, `${directory}.wdt`) : ''
    if (edited && existsSync(edited)) return readFileSync(edited)
    return this.files.read(`World\\Maps\\${directory}\\${directory}.wdt`)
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
      const light = this.lightTable('Light.dbc').dbc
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
        const row = this.lightTable('Light.dbc').row(DEFAULT_LIGHT)
        global = (row !== undefined ? use(light.uint(row, 7)) : null) ?? 0
      }
      return { lightParams, globalLight: global, lights: local }
    } catch {
      return { lightParams, globalLight: 0, lights: [] }
    }
  }

  /** One LightParams record: its 18 LightIntBand rows (the fallback's where a band is missing) and water alphas. */
  private lightParams(params: number): LightParamsData | null {
    const table = this.lightTable('LightIntBand.dbc')
    const ints = table.dbc
    if (table.row(params * 18 - 17) === undefined) return null
    const bands = Array.from({ length: 18 }, (_, band): LightBand => {
      const r = table.row(params * 18 - 17 + band)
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
    const lpTable = this.lightTable('LightParams.dbc')
    const lp = lpTable.row(params)
    const lpDbc = lpTable.dbc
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

  // ── Light editor ─────────────────────────────────────────────────

  /** Exported light tables (the light editor's), kept while the file stays the same. */
  private readonly exportedLights = new Map<string, { time: number; dbc: DbcFile; rows: Map<number, number> }>()

  /** Light.dbc or LightIntBand.dbc: the DBC export folder's copy when there is one (the light editor's), else the app's. */
  private lightTable(file: LightFile): {
    dbc: DbcFile
    row: (id: number) => number | undefined
  } {
    const folder = this.dbcExportFolder()
    const path = folder ? join(folder, file) : ''
    try {
      if (path && existsSync(path)) {
        const time = statSync(path).mtimeMs
        let cached = this.exportedLights.get(path)
        if (!cached || cached.time !== time) {
          const dbc = DbcFile.open(path)
          const rows = new Map<number, number>()
          for (let r = 0; r < dbc.records; r++) rows.set(dbc.uint(r, 0), r)
          cached = { time, dbc, rows }
          this.exportedLights.set(path, cached)
        }
        const { dbc, rows } = cached
        return { dbc, row: (id) => rows.get(id) }
      }
    } catch {
      // A broken export copy: the app's own.
    }
    return { dbc: this.models.dbc(file), row: (id) => this.models.row(file, id) }
  }

  /** A light table's rows (the export copy, else the DBC folder's or the client's) and its layout. */
  private lightRows(file: LightFile): {
    rows: DbcRow[]
    def: NonNullable<ReturnType<typeof definitionForFile>>
  } {
    const def = definitionForFile(file)
    if (!def) throw new Error(`There is no ${file} layout.`)
    const exported = join(this.dbcExportFolder(), file)
    const source = this.dbcExportFolder() && existsSync(exported) ? readFileSync(exported) : this.models.dbcData(file)
    if (!source) throw new Error(`${file} was found neither in the DBC folder nor in the client’s archives.`)
    return { rows: parseDbc(source, def).rows, def }
  }

  /** A map's Light.dbc records and the colour bands of the LightParams they use, for the light editor. */
  mapLights(mapId: number): MapLightsData {
    const { rows } = this.lightRows('Light.dbc')
    const lights: LightRecord[] = []
    const used = new Set<number>()
    for (const r of rows) {
      if (Number(r[1]) !== mapId) continue
      const [x, y, z] = [Number(r[2]), Number(r[3]), Number(r[4])]
      const global = x === 0 && y === 0 && z === 0
      const params = Array.from({ length: 8 }, (_, i) => Number(r[7 + i]) || 0)
      if (params[0]) used.add(params[0])
      lights.push({
        id: Number(r[0]),
        global,
        position: global ? [0, 0, 0] : [x / 36 - ZEROPOINT, y / 36, z / 36 - ZEROPOINT],
        inner: Number(r[5]) / 36,
        outer: Number(r[6]) / 36,
        params
      })
    }
    const bands: Record<number, LightColorBand[]> = {}
    const ints = this.lightRows('LightIntBand.dbc').rows
    const byId = new Map(ints.map((r) => [Number(r[0]), r]))
    for (const params of used) {
      const list: LightColorBand[] = []
      for (let b = 0; b < 18; b++) {
        const r = byId.get(params * 18 - 17 + b)
        const count = r ? Math.min(16, Number(r[1]) || 0) : 0
        list.push({
          times: Array.from({ length: count }, (_, i) => Number(r![2 + i]) || 0),
          colors: Array.from({ length: count }, (_, i) => (Number(r![18 + i]) || 0) >>> 0)
        })
      }
      bands[params] = list
    }
    const dbcFolder = this.dbcExportFolder()
    const source = this.models.dbcPathKey()
    let nextParams = Math.max(0, ...ints.map((r) => Math.ceil(Number(r[0]) / 18))) + 1
    try {
      nextParams = Math.max(nextParams, ...this.lightRows('LightParams.dbc').rows.map((r) => Number(r[0]) + 1))
    } catch {
      // No LightParams.dbc to look in: the bands' ids are enough.
    }
    return {
      lights,
      bands,
      dbcFolder,
      dbcIsSource: !!source && !!dbcFolder && samePath(source, dbcFolder),
      nextParams
    }
  }

  /**
   * The light editor's Save: Light.dbc with the map's lights as given (new ones get the next free ids, ones left out
   * are deleted) and LightIntBand.dbc with the given bands, both written to the DBC export folder.
   */
  saveLights(mapId: number, edit: MapLightsEdit): { files: string[]; ids: number[] } {
    const dbcFolder = this.dbcExportFolder()
    if (!dbcFolder) throw new Error('There is no DBC export folder.')
    const info = this.mapLights(mapId)
    if (info.dbcIsSource && !edit.writeDbcFolder)
      throw new Error(`The DBC export folder is the DBC folder (${dbcFolder}): confirm writing the light files there.`)
    const finite = (v: unknown, what: string): number => {
      const n = Number(v)
      if (!Number.isFinite(n)) throw new Error(`${what} must be a number.`)
      return n
    }
    const light = this.lightRows('Light.dbc')
    const others = light.rows.filter((r) => Number(r[1]) !== mapId)
    const mine = new Map(light.rows.filter((r) => Number(r[1]) === mapId).map((r) => [Number(r[0]), r]))
    let next = Math.max(0, ...light.rows.map((r) => Number(r[0]))) + 1
    const ids: number[] = []
    const out: DbcRow[] = []
    for (const l of edit.lights) {
      const id = l.id > 0 && !others.some((r) => Number(r[0]) === l.id) ? l.id : next++
      ids.push(id)
      const row: DbcRow = mine.get(id)?.slice() ?? Array.from({ length: light.def.columns.length }, () => 0)
      row[0] = id
      row[1] = mapId
      if (l.global) {
        row[2] = row[3] = row[4] = 0
      } else {
        const [x, y, z] = l.position.map((v, i) => finite(v, `Light ${id}'s position`) + (i === 1 ? 0 : ZEROPOINT))
        row[2] = x! * 36
        row[3] = y! * 36
        row[4] = z! * 36
      }
      row[5] = Math.max(0, finite(l.inner, `Light ${id}'s inner radius`)) * 36
      row[6] = Math.max(Number(row[5]) / 36, finite(l.outer, `Light ${id}'s outer radius`)) * 36
      for (let i = 0; i < 8; i++) row[7 + i] = Math.max(0, Math.round(Number(l.params[i]) || 0))
      out.push(row)
    }
    const lightFile = buildDbc(
      light.def,
      [...others, ...out].sort((a, b) => Number(a[0]) - Number(b[0]))
    )

    const ints = this.lightRows('LightIntBand.dbc')
    const byId = new Map(ints.rows.map((r) => [Number(r[0]), r]))
    for (const [key, list] of Object.entries(edit.bands)) {
      const params = Number(key)
      if (!Number.isInteger(params) || params < 1) continue
      list.slice(0, 18).forEach((band, b) => {
        const id = params * 18 - 17 + b
        const keys = band.times
          .map(
            (t, i) =>
              [
                Math.max(0, Math.min(2879, Math.round(finite(t, 'A band time')))),
                (Number(band.colors[i]) || 0) >>> 0
              ] as const
          )
          .sort((x, y) => x[0] - y[0])
          .slice(0, 16)
        const row: DbcRow = Array.from({ length: ints.def.columns.length }, () => 0)
        row[0] = id
        row[1] = keys.length
        keys.forEach(([t, c], i) => {
          row[2 + i] = t
          row[18 + i] = c
        })
        byId.set(id, row)
      })
    }
    const bandFile = buildDbc(
      ints.def,
      [...byId.values()].sort((a, b) => Number(a[0]) - Number(b[0]))
    )
    const files: { path: string; data: Buffer; name: LightFile }[] = [
      { path: join(dbcFolder, 'Light.dbc'), data: lightFile, name: 'Light.dbc' },
      { path: join(dbcFolder, 'LightIntBand.dbc'), data: bandFile, name: 'LightIntBand.dbc' }
    ]
    // Lights given their own colours: copy the LightParams record and its six LightFloatBand rows to the new id.
    const used = new Set(edit.lights.map((l) => Math.round(Number(l.params[0]) || 0)))
    const copies = Object.entries(edit.copies ?? {})
      .map(([to, from]) => [Number(to), Number(from)] as const)
      .filter(([to, from]) => Number.isInteger(to) && to > 0 && Number.isInteger(from) && from > 0 && used.has(to))
    if (copies.length) {
      const params = this.lightRows('LightParams.dbc')
      const floats = this.lightRows('LightFloatBand.dbc')
      const paramsById = new Map(params.rows.map((r) => [Number(r[0]), r]))
      const floatsById = new Map(floats.rows.map((r) => [Number(r[0]), r]))
      for (const [to, from] of copies) {
        if (paramsById.has(to)) continue
        const source = paramsById.get(from)
        const row: DbcRow = source?.slice() ?? Array.from({ length: params.def.columns.length }, () => 0)
        row[0] = to
        paramsById.set(to, row)
        for (let b = 0; b < 6; b++) {
          const was = floatsById.get(from * 6 - 5 + b)
          const copy: DbcRow = was?.slice() ?? Array.from({ length: floats.def.columns.length }, () => 0)
          copy[0] = to * 6 - 5 + b
          floatsById.set(to * 6 - 5 + b, copy)
        }
      }
      const sorted = (m: Map<number, DbcRow>): DbcRow[] => [...m.values()].sort((a, b) => Number(a[0]) - Number(b[0]))
      files.push(
        {
          path: join(dbcFolder, 'LightParams.dbc'),
          data: buildDbc(params.def, sorted(paramsById)),
          name: 'LightParams.dbc'
        },
        {
          path: join(dbcFolder, 'LightFloatBand.dbc'),
          data: buildDbc(floats.def, sorted(floatsById)),
          name: 'LightFloatBand.dbc'
        }
      )
    }
    writeAll(files.map(({ path, data }) => ({ path, data })))
    if (info.dbcIsSource) for (const f of files) this.models.forgetDbc(f.name)
    return { files: files.map((f) => `DBFilesClient\\${f.name}`), ids }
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
