import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { M2Model, TextureData } from '@shared/model'
import { errorText } from '@shared/text'
import { CHUNK_SIZE, TILE_SIZE, ZEROPOINT } from '@shared/world'
import type {
  LightColorBand,
  LightRecord,
  MapArea,
  MapAreas,
  LightPreset,
  MapLightsData,
  MapLightsEdit,
  SkyModel,
  MapZone,
  MinimapInfo,
  MinimapTile,
  NewMapInfo,
  NewMapOptions,
  MapDbcResult,
  NewMapResult,
  TerrainEdit,
  TerrainSaveResult
} from '@shared/world-edit'
import { encodeBlpDxt1 } from '../client/blp-write'
import { matteSpecular, specularPath } from '../client/blp-specular'
import { minimapKey, parseTrs } from '../client/minimap-trs'
import { definitionForFile, type DbcDefinition } from '../dbc/definitions'
import { buildDbc, parseDbc, type DbcRow } from '../dbc/codec'
import { DbcFile } from '../dbc/reader'
import { readAdt } from './adt'
import { readChunks } from './chunks'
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
import { noteProblem } from '../problems'
import { patchTerrain } from './adt-write'
import type {
  LiquidFrames,
  LightBand,
  LightParamsData,
  MapLight,
  ModelRef,
  MapListItem,
  GroundEffect,
  TerrainTile,
  WorldMapInfo,
  WorldTextureRequest,
  WorldWmo
} from '@shared/world'
import { LIGHT_PRESETS } from '@shared/light-presets'
import { ClientFilesUnavailable } from '../client/client-files'
import type { ClientFilesLike } from '../engine'
import type { ModelService } from '../client/models'
import { readWdt, withWdtFlags, WDT_BIG_ALPHA, WDT_VERTEX_COLORS, WDT_WMO_ONLY } from './wdt'
import { breather } from '../breather'
import type { AreaIds, Haste } from './area-ids'
import type { WorldWorkers } from './workers'
import type { WorldJob } from './loader'

/** Where the client keeps the models of the ground effects. */
const DETAIL_FOLDER = 'World\\NoDXT\\Detail\\'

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
  for (const file of files) writeWhole(file)
}

function writeWhole(file: { path: string; data: Buffer }): void {
  mkdirSync(dirname(file.path), { recursive: true })
  const temporary = `${file.path}.saving`
  writeFileSync(temporary, file.data)
  renameSync(temporary, file.path)
}

/** writeAll for what can be hundreds of files: the rest of the app gets its turn in between. */
async function writeMany(files: { path: string; data: Buffer }[]): Promise<void> {
  const rest = breather()
  for (const file of files) {
    await rest()
    writeWhole(file)
  }
}

const samePath = (a: string, b: string): boolean => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** Tiles per area-scan job. */
const AREA_BATCH = 24

/** The light editor's files. */
type LightFile = 'Light.dbc' | 'LightIntBand.dbc' | 'LightParams.dbc' | 'LightFloatBand.dbc' | 'LightSkybox.dbc'

/** Where the client keeps its sky models. */
const SKY_FOLDER = 'Environments\\Stars\\'
/** A sky model's name as an .m2 path (LightSkybox.dbc has them as .mdx). */
const skyFile = (name: string): string => name.replace(/\.(mdx|mdl)$/i, '.m2')
/** Light.dbc's params slots a map's sky is read from: clear weather and storms (the others are underwater, death…). */
const SKY_SLOTS = [0, 2]

export class WorldService {
  private open = new Map<number, { directory: string; bigAlpha: boolean; tiles: Uint8Array }>()
  private areaCache = new Map<string, { mark: string; haste: Haste; found: Promise<MapAreas> }>()
  /** Per map: the next placement uniqueId to hand out (above every one in its ADTs and every one handed out). */
  private uniqueIds = new Map<string, Promise<{ next: number }>>()

  constructor(
    private readonly files: ClientFilesLike,
    private readonly models: ModelService,
    private readonly workers: WorldWorkers,
    /** The Maps export folder: edited ADTs are written here, and read from here first. */
    private readonly workFolder: () => string = () => '',
    /** The DBC export folder: the new-map wizard writes Map.dbc here, and maps listed only there are shown too. */
    private readonly dbcExportFolder: () => string = () => '',
    /** Takes a deleted map's exported files away (the app sends them to the Recycle Bin). */
    private readonly discard: (path: string) => Promise<void> = async (path) => rmSync(path, { recursive: true }),
    private readonly areaIds: AreaIds
  ) {}

  /** The exported Map.dbc (the new-map wizard's), kept while the file stays the same. */
  private exportedMaps: { path: string; time: number; dbc: DbcFile } | null = null

  /**
   * Map.dbc's records by id: the exported Map.dbc's when there is one (maps made, renamed and deleted here are
   * written there), else the DBC folder's (or the client's).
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
    add(this.exportedMapDbc() ?? this.models.dbc('Map.dbc'))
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
    } catch (err) {
      noteProblem(path, err)
      return null
    }
  }

  /** Whether the Maps export folder has any file of a map. */
  private hasExports(directory: string): boolean {
    const folder = this.workFolder()
    try {
      return !!folder && readdirSync(join(folder, 'World', 'Maps', directory)).length > 0
    } catch (err) {
      noteProblem(`The exported files of ${directory}`, err)
      return false
    }
  }

  private hasExportedWdt(directory: string): boolean {
    const folder = this.workFolder()
    return !!folder && existsSync(join(folder, 'World', 'Maps', directory, `${directory}.wdt`))
  }

  /** Whether a map's WDT is in the client or the Maps export folder. */
  private hasWdt(directory: string): boolean {
    return this.hasExportedWdt(directory) || this.files.has(`World\\Maps\\${directory}\\${directory}.wdt`)
  }

  /** Map.dbc records with a WDT in the archives, by id. */
  maps(): MapListItem[] | Unavailable {
    return this.guard(() => {
      const out: MapListItem[] = []
      for (const [id, row] of this.mapRows()) {
        if (row.directory && this.hasWdt(row.directory))
          out.push({ id, ...row, exported: this.hasExports(row.directory) })
      }
      return out.sort((a, b) => a.id - b.id)
    })
  }

  /**
   * Maps that Map.dbc no longer has (deleted here) but the DBC folder's or the client's own Map.dbc does: the ones
   * restoreMap can bring back.
   */
  deletedMaps(): MapListItem[] {
    const def = definitionForFile('Map.dbc')
    if (!def) return []
    const rows = this.mapRows()
    const [id, directory, type, name] = ['id', 'directory', 'instance_type', 'name_enus'].map((c) =>
      def.columns.findIndex((x) => x.name === c)
    ) as [number, number, number, number]
    return [...this.originalMapRows()]
      .filter(([key, r]) => !rows.has(key) && this.hasWdt(String(r[directory])))
      .map(([, r]) => ({
        id: Number(r[id]),
        directory: String(r[directory]),
        instanceType: Number(r[type]),
        name: String(r[name]) || String(r[directory]),
        exported: this.hasExports(String(r[directory]))
      }))
      .sort((a, b) => a.id - b.id)
  }

  /** Map.dbc's rows by id as they were before this app wrote one: the DBC folder's, and the client's for the rest. */
  private originalMapRows(): Map<number, DbcRow> {
    const def = definitionForFile('Map.dbc')!
    const idCol = def.columns.findIndex((c) => c.name === 'id')
    const out = new Map<number, DbcRow>()
    for (const data of [this.models.dbcData('Map.dbc'), this.files.read('DBFilesClient\\Map.dbc')]) {
      if (!data) continue
      for (const row of parseDbc(data, def).rows) if (!out.has(Number(row[idCol]))) out.set(Number(row[idCol]), row)
    }
    return out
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
   * are read (kept between runs: area-ids.ts), and each area gets the chunk nearest its middle as the spot to
   * fly to. Kept per map until the client, the DBC folder or an edited tile changes. `background`: nobody waits
   * for them yet, so everything else goes first; asked for again without it, they hurry.
   */
  areas(mapId: number, background = false): Promise<MapAreas> {
    const map = this.open.get(mapId)
    if (!map) return Promise.reject(new Error(`Map ${mapId} is not open.`))
    const key = `${mapId}|${map.directory}|${this.models.dbcPathKey()}`
    const mark = this.areaIds.mark(map.directory)
    const known = this.areaCache.get(key)
    if (known?.mark === mark) {
      if (!background && !known.haste.urgent) {
        known.haste.urgent = true
        this.workers.hurry()
      }
      return known.found
    }
    const haste: Haste = { urgent: !background }
    const found = this.scanAreas(map.directory, map.tiles, haste).catch((err) => {
      if (this.areaCache.get(key)?.found === found) this.areaCache.delete(key)
      throw err
    })
    this.areaCache.set(key, { mark, haste, found })
    return found
  }

  private async scanAreas(directory: string, tileFlags: Uint8Array, haste: Haste): Promise<MapAreas> {
    const tiles: number[] = []
    for (let i = 0; i < 4096; i++) if (tileFlags[i]) tiles.push(i)
    const idsOf = await this.areaIds.read(directory, tiles, haste)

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
    for (const tile of tiles) {
      const ids = idsOf.get(tile)!
      for (let c = 0; c < 256; c++) {
        const id = ids[c]!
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
    }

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

  private writing: Promise<unknown> = Promise.resolve()
  /**
   * One save at a time: they pause to let the rest of the app have its turn (breather.ts), and what they read (the
   * WDT, Map.dbc, the minimap's list) must still be so when they write.
   */
  private alone<T>(save: () => Promise<T>): Promise<T> {
    const done = this.writing.then(save)
    this.writing = done.catch(() => undefined) // its caller has the error
    return done
  }

  async tile(mapId: number, x: number, y: number): Promise<TerrainTile | null> {
    return (await this.workers.run(this.tileJob(mapId, x, y))) as TerrainTile | null
  }

  tileJob(mapId: number, x: number, y: number): WorldJob {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    return {
      kind: 'tile',
      directory: map.directory,
      x,
      y,
      bigAlpha: map.bigAlpha,
      workFolder: this.workFolder()
    }
  }

  /**
   * Edit mode's Save: each edited tile is the ADT it was read from (the edited copy from an earlier save, else the
   * client's) with its heights and normals replaced (adt-write.ts), written under the Maps export folder as
   * World\Maps\<map>\<map>_x_y.adt. The client's own files are never written to. Each file is written whole to a
   * temporary name and moved into place, so a failed save leaves the earlier copy as it was.
   */
  saveTerrain(mapId: number, tiles: TerrainEdit[]): Promise<TerrainSaveResult> {
    return this.alone(() => this.writeTerrain(mapId, tiles))
  }

  private async writeTerrain(mapId: number, tiles: TerrainEdit[]): Promise<TerrainSaveResult> {
    const map = this.open.get(mapId)
    if (!map) throw new Error(`Map ${mapId} is not open.`)
    const folder = this.workFolder()
    if (!folder) throw new Error('There is no Maps export folder.')
    const written: { path: string; data: Buffer; shown: string }[] = []
    /** The far-terrain heights (WDL) of the tiles whose ground moved. */
    const wdlBlocks = new Map<number, Buffer>()
    const rest = breather()
    for (const edit of tiles) {
      await rest()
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
    written.push(...(await this.missingSpecular(written)))
    // Everything is patched before anything is written: a bad tile stops the save with nothing changed.
    await writeMany(written)
    return { folder, files: written.map((f) => f.shown) }
  }

  // ── New maps and tiles ───────────────────────────────────────────

  /** What the new-map wizard starts from: the next free id, the directories in use and where the files go. */
  async newMapInfo(): Promise<NewMapInfo> {
    const textures = await this.terrainTextures()
    const preferred = textures.find((t) => /\\ElwynnGrassBase\.blp$/i.test(t))
    return { ...this.newMapPlaces(), defaultTexture: preferred ?? textures[0] ?? '' }
  }

  private newMapPlaces(): Omit<NewMapInfo, 'defaultTexture'> {
    const rows = this.mapRows()
    const directories = new Set([...rows.values()].map((r) => r.directory.toLowerCase()))
    const folder = this.workFolder()
    const dbcFolder = this.dbcExportFolder()
    const source = this.models.dbcPathKey()
    return {
      nextId: Math.max(0, ...rows.keys()) + 1,
      directories: [...directories],
      mapsFolder: folder,
      dbcFolder,
      dbcIsSource: !!source && !!dbcFolder && samePath(source, dbcFolder)
    }
  }

  /**
   * The new-map wizard's Create: flat ADTs for the chosen tiles, the WDT and WDL under the Maps export folder, and
   * Map.dbc with the new row in the DBC export folder (the exported copy, else the DBC folder's, else the client's,
   * plus the row). Nothing is written until every file is built. The map can be opened at once: the Map page lists
   * the exported Map.dbc's maps too.
   */
  createMap(options: NewMapOptions): Promise<NewMapResult> {
    return this.alone(() => this.buildMap(options))
  }

  private async buildMap(options: NewMapOptions): Promise<NewMapResult> {
    const folder = this.workFolder()
    if (!folder) throw new Error('There is no Maps export folder.')
    const dbcFolder = this.dbcExportFolder()
    if (!dbcFolder) throw new Error('There is no DBC export folder.')
    const info = this.newMapPlaces()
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

    const rest = breather()
    for (const t of tiles) {
      await rest()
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
    files.push(...(await this.missingSpecular(files)))
    const dbcPath = join(dbcFolder, 'Map.dbc')
    this.mapDbcWith({ ...options, id, directory, name }) // what is wrong with it shows before anything is written
    await writeMany(files)
    // Made now: a map may have been renamed or deleted meanwhile.
    writeAll([{ path: dbcPath, data: this.mapDbcWith({ ...options, id, directory, name }) }])
    if (info.dbcIsSource) this.models.forgetDbc('Map.dbc')
    return { id, files: [...files.map((f) => f.shown), 'DBFilesClient\\Map.dbc'], folder, dbcPath }
  }

  /** Gives a map (any map) another name: the one players see, in Map.dbc in the DBC export folder. */
  renameMap(id: number, name: string, writeDbcFolder = false): MapDbcResult {
    const text = String(name).trim()
    if (!text || text.length > 100) throw new Error('The map needs a name (up to 100 characters).')
    return this.changeMapDbc(writeDbcFolder, (rows, col) => {
      const row = rows.find((r) => r[col('id')] === id)
      if (!row) throw new Error(`Map ${id} is not in Map.dbc.`)
      this.nameMapRow(row, row, text)
      return rows
    })
  }

  /**
   * Deletes a map (any map): its row goes from Map.dbc in the DBC export folder, and its files in the Maps export
   * folder go to the Recycle Bin (kept when another map uses the same folder). The client's files and the world
   * database are left alone. A map the DBC folder or the client has can be brought back with restoreMap.
   */
  async deleteMap(id: number, writeDbcFolder = false): Promise<MapDbcResult> {
    const maps = this.mapRows()
    const map = maps.get(id)
    if (!map) throw new Error(`Map ${id} is not in Map.dbc.`)
    if (maps.size === 1) throw new Error('This is the only map left: Map.dbc needs one.')
    const result = this.changeMapDbc(writeDbcFolder, (rows, col) => rows.filter((r) => r[col('id')] !== id))
    this.open.delete(id)
    for (const key of [...this.areaCache.keys()]) if (key.startsWith(`${id}|`)) this.areaCache.delete(key)
    const shared = [...maps].some(
      ([other, m]) => other !== id && m.directory.toLowerCase() === map.directory.toLowerCase()
    )
    // The folder comes from a file: only a plain name inside the export folder is ever removed.
    const plain = /^[^\\/:*?"<>|]+$/.test(map.directory) && !/^\.+$/.test(map.directory.trim())
    if (!shared && plain && this.hasExports(map.directory)) {
      const dir = join(this.workFolder(), 'World', 'Maps', map.directory)
      try {
        await this.discard(dir)
      } catch (err) {
        throw new Error(`The map is out of Map.dbc, but its files couldn’t be removed from ${dir}: ${errorText(err)}`)
      }
      result.removed = dir
    }
    return result
  }

  /** Puts a deleted map's row back in Map.dbc in the DBC export folder, as the DBC folder or the client has it. */
  restoreMap(id: number, writeDbcFolder = false): MapDbcResult {
    const original = this.originalMapRows().get(id)
    if (!original) throw new Error(`Neither the DBC folder nor the client has map ${id}.`)
    return this.changeMapDbc(writeDbcFolder, (rows, col) => {
      if (rows.some((r) => r[col('id')] === id)) throw new Error(`Map ${id} is already in Map.dbc.`)
      return [...rows, original].sort((a, b) => Number(a[col('id')]) - Number(b[col('id')]))
    })
  }

  /** Writes Map.dbc in the DBC export folder with `change` made to its rows (see mapDbcRows for what it starts from). */
  private changeMapDbc(
    writeDbcFolder: boolean,
    change: (rows: DbcRow[], col: (name: string) => number) => DbcRow[]
  ): MapDbcResult {
    const folder = this.dbcExportFolder()
    if (!folder) throw new Error('There is no DBC export folder.')
    const source = this.models.dbcPathKey()
    const isSource = !!source && samePath(source, folder)
    if (isSource && !writeDbcFolder)
      throw new Error(`The DBC export folder is the DBC folder (${folder}): confirm writing Map.dbc there.`)
    const { def, rows, col } = this.mapDbcRows()
    const dbcPath = join(folder, 'Map.dbc')
    writeAll([{ path: dbcPath, data: buildDbc(def, change(rows, col)) }])
    if (isSource) this.models.forgetDbc('Map.dbc')
    return { dbcPath }
  }

  /**
   * Edit mode's Add tiles: flat ADTs where an opened map has none, with copies of its WDT (the tiles marked) and WDL
   * (flat heights added) in the Maps export folder. Tiles the map has are left alone.
   */
  addTiles(mapId: number, tileList: number[], height: number, texture: string): Promise<NewMapResult> {
    return this.alone(() => this.buildTiles(mapId, tileList, height, texture))
  }

  private async buildTiles(mapId: number, tileList: number[], height: number, texture: string): Promise<NewMapResult> {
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
    const rest = breather()
    for (const t of tiles) {
      await rest()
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
    files.push(...(await this.missingSpecular(files)))
    await writeMany(files)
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
    } catch (err) {
      noteProblem(dir, err)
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
  saveMinimap(mapId: number, tiles: MinimapTile[]): Promise<TerrainSaveResult> {
    return this.alone(() => this.writeMinimap(mapId, tiles))
  }

  private async writeMinimap(mapId: number, tiles: MinimapTile[]): Promise<TerrainSaveResult> {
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
    const rest = breather()
    for (const tile of tiles) {
      await rest()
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
    await writeMany(written)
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

  /**
   * The specular companions (<texture>_s.blp) the textures of these ADTs lack: the client shows ground painted with
   * such a texture bright green when specular lighting is on (blp-specular.ts). Ones made earlier are kept.
   */
  private async missingSpecular(
    files: { path: string; data: Buffer }[]
  ): Promise<{ path: string; data: Buffer; shown: string }[]> {
    const textures = new Map<string, string>()
    const rest = breather()
    for (const file of files) {
      await rest()
      if (!/\.adt$/i.test(file.path)) continue
      const mtex = readChunks(file.data).find((c) => c.id === 'MTEX')
      if (!mtex) continue
      for (const name of file.data.toString('latin1', mtex.start, mtex.start + mtex.size).split('\0'))
        if (/^tileset\\/i.test(name) && !name.split('\\').includes('..')) textures.set(name.toLowerCase(), name)
    }
    const out: { path: string; data: Buffer; shown: string }[] = []
    for (const name of textures.values()) {
      const shown = specularPath(name)
      if (!shown || this.files.has(shown)) continue
      const path = join(this.workFolder(), ...shown.split('\\'))
      const texture = existsSync(path) ? null : this.files.read(name)
      const data = texture && matteSpecular(texture)
      if (data) out.push({ path, data, shown })
    }
    return out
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
    const { def, rows, col } = this.mapDbcRows()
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
      if (c.type === 'string' && c.name.startsWith('desc_')) row[i] = ''
    })
    this.nameMapRow(row, template, o.name)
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

  /** Writes a map's name into a Map.dbc row, in English and every language `filled` has a name in. */
  private nameMapRow(row: DbcRow, filled: DbcRow, name: string): void {
    definitionForFile('Map.dbc')!.columns.forEach((c, i) => {
      if (c.type === 'string' && c.name.startsWith('name_')) row[i] = c.name === 'name_enus' || filled[i] ? name : ''
    })
  }

  /** The rows a changed Map.dbc starts from: the exported copy's, else the DBC folder's, else the client's. */
  private mapDbcRows(): { def: DbcDefinition; rows: DbcRow[]; col: (name: string) => number } {
    const def = definitionForFile('Map.dbc')
    if (!def) throw new Error('There is no Map.dbc layout.')
    const exported = join(this.dbcExportFolder(), 'Map.dbc')
    const source = existsSync(exported) ? readFileSync(exported) : this.models.dbcData('Map.dbc')
    if (!source) throw new Error('Map.dbc was found neither in the DBC folder nor in the client’s archives.')
    const col = (name: string): number => {
      const i = def.columns.findIndex((c) => c.name === name)
      if (i < 0) throw new Error(`Map.dbc has no ${name} column.`)
      return i
    }
    return { def, rows: parseDbc(source, def).rows, col }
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
  terrainTextures(): Promise<string[]> {
    return this.listed('Tileset\\', 'textures')
  }

  /** Names from the archives' file lists: going through them takes a tenth of a second or more, so a worker does. */
  private listed(prefix: string, only?: 'textures' | 'models'): Promise<string[]> {
    return this.workers.run({ kind: 'list', prefix, only }) as Promise<string[]>
  }

  /**
   * The ground effects the client can scatter (GroundEffectTexture.dbc, its models from GroundEffectDoodad.dbc). Most
   * rows of the original file have no models at all and many are copies of another, so the empty ones are left out and
   * the ones that scatter the same are one entry. Models the client hasn't got are left out too.
   */
  async groundEffects(): Promise<GroundEffect[]> {
    const files = await this.listed(DETAIL_FOLDER)
    const have = new Set(files.map((f) => f.toLowerCase()))
    const models = new Map<number, string>()
    const doodads = this.models.dbc('GroundEffectDoodad.dbc')
    for (let r = 0; r < doodads.records; r++) {
      const name = doodads.string(r, 1).replace(/\.(mdl|mdx|m2)$/i, '')
      const path = `${DETAIL_FOLDER}${name}.m2`
      if (name && (!have.size || have.has(path.toLowerCase()))) models.set(doodads.uint(r, 0), path)
    }
    const found = new Map<string, GroundEffect>()
    const table = this.models.dbc('GroundEffectTexture.dbc')
    for (let r = 0; r < table.records; r++) {
      const effect: GroundEffect = {
        id: table.uint(r, 0),
        ids: [table.uint(r, 0)],
        doodads: [],
        density: table.uint(r, 9),
        sound: table.uint(r, 10)
      }
      for (let i = 0; i < 4; i++) {
        const path = models.get(table.uint(r, 1 + i))
        const weight = table.uint(r, 5 + i)
        if (!path || !weight) continue
        const same = effect.doodads.find((d) => d.path === path)
        if (same) same.weight += weight
        else effect.doodads.push({ path, weight })
      }
      if (!effect.density || !effect.doodads.length) continue
      const key = JSON.stringify([effect.doodads, effect.density, effect.sound])
      const same = found.get(key)
      if (same) same.ids.push(effect.id)
      else found.set(key, effect)
    }
    return [...found.values()]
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
        // Ocean at sea level (0) is stored as depths only in the client's own tiles, whatever its material says (at
        // any other height it is written with heights: liquid.ts, withHeights); the rest as their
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
  modelFiles(): Promise<string[]> {
    return this.listed('World\\', 'models')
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
      return this.skyModel(id)?.path ?? null
    } catch (err) {
      noteProblem(`Skybox ${id}`, err)
      return null
    }
  }

  /** A LightSkybox.dbc record (the light editor's copy first), or null. */
  private skyModel(id: number, original = false): SkyModel | null {
    if (!id) return null
    const { dbc, row } = this.lightTable('LightSkybox.dbc', original)
    const r = row(id)
    const name = r === undefined ? '' : dbc.string(r, 1)
    return name ? { id, path: skyFile(name), flags: dbc.uint(r!, 2) } : null
  }

  /**
   * The sky models a light can have: LightSkybox.dbc's, those with the same model and flags as one entry (the id
   * lights use most), and the client's own in Environments\\Stars that have no record. Models the client hasn't got
   * are left out.
   */
  async skyModels(): Promise<SkyModel[]> {
    const files = await this.listed(SKY_FOLDER)
    const uses = new Map<number, number>()
    const params = this.lightTable('LightParams.dbc').dbc
    for (let r = 0; r < params.records; r++) uses.set(params.uint(r, 2), (uses.get(params.uint(r, 2)) ?? 0) + 1)
    const found = new Map<string, SkyModel>()
    const listed = new Set<string>()
    const table = this.lightTable('LightSkybox.dbc').dbc
    for (let r = 0; r < table.records; r++) {
      const sky = this.skyModel(table.uint(r, 0))
      if (!sky || !this.files.has(sky.path)) continue
      listed.add(sky.path.toLowerCase())
      const key = `${sky.path.toLowerCase()}|${sky.flags}`
      const same = found.get(key)
      if (!same || (uses.get(sky.id) ?? 0) > (uses.get(same.id) ?? 0)) found.set(key, sky)
    }
    for (const path of files)
      if (/\.m2$/i.test(path) && !listed.has(path.toLowerCase()))
        found.set(path.toLowerCase(), { id: 0, path, flags: 0 })
    const name = (s: SkyModel): string => s.path.split('\\').pop()!
    return [...found.values()].sort(
      (a, b) => name(a).localeCompare(name(b), undefined, { sensitivity: 'base' }) || a.flags - b.flags
    )
  }

  /** The Lights tool's presets, read from the app's own files (never the light editor's exported copies). */
  lightPresets(): LightPreset[] {
    const { dbc, row } = this.lightTable('Light.dbc', true)
    const sets = this.lightTable('LightParams.dbc', true)
    const out: LightPreset[] = []
    for (const preset of LIGHT_PRESETS) {
      const r = row(preset.light)
      if (r === undefined) continue
      const params = Array.from({ length: 8 }, (_, i) => dbc.uint(r, 7 + i))
      const look = this.lightParams(params[0]!, true)
      if (!look) continue
      const skies: Record<number, SkyModel | null> = {}
      for (const slot of SKY_SLOTS) {
        const set = sets.row(params[slot]!)
        if (set !== undefined) skies[params[slot]!] = this.skyModel(sets.dbc.uint(set, 2), true)
      }
      out.push({ ...preset, params, look, skies })
    }
    return out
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
    } catch (err) {
      noteProblem('Light.dbc', err)
      return { lightParams, globalLight: 0, lights: [] }
    }
  }

  /** One LightParams record: its 18 LightIntBand rows (the fallback's where a band is missing) and water alphas. */
  private lightParams(params: number, original = false): LightParamsData | null {
    const table = this.lightTable('LightIntBand.dbc', original)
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
    const lpTable = this.lightTable('LightParams.dbc', original)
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

  /** Light.dbc or LightIntBand.dbc: the DBC export folder's copy when there is one (the light editor's), else (or for `original`) the app's. */
  private lightTable(
    file: LightFile,
    original = false
  ): {
    dbc: DbcFile
    row: (id: number) => number | undefined
  } {
    const folder = original ? '' : this.dbcExportFolder()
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
    const elsewhere = new Set<number>()
    const record = (r: DbcRow): LightRecord => {
      const [x, y, z] = [Number(r[2]), Number(r[3]), Number(r[4])]
      const global = x === 0 && y === 0 && z === 0
      return {
        id: Number(r[0]),
        global,
        position: global ? [0, 0, 0] : [x / 36 - ZEROPOINT, y / 36, z / 36 - ZEROPOINT],
        inner: Number(r[5]) / 36,
        outer: Number(r[6]) / 36,
        params: Array.from({ length: 8 }, (_, i) => Number(r[7 + i]) || 0)
      }
    }
    for (const r of rows) {
      const light = record(r)
      if (Number(r[1]) === mapId) lights.push(light)
      else for (const id of light.params) if (id) elsewhere.add(id)
    }
    const first = rows.find((r) => Number(r[0]) === DEFAULT_LIGHT)
    const fallback = first
      ? { ...record(first), id: 0, global: true, position: [0, 0, 0] as [number, number, number] }
      : null
    const shown = fallback ? [...lights, fallback] : lights
    for (const l of shown) if (l.params[0]) used.add(l.params[0])
    const skies: Record<number, SkyModel | null> = {}
    const paramsTable = this.lightTable('LightParams.dbc')
    for (const l of shown)
      for (const slot of SKY_SLOTS) {
        const id = l.params[slot]!
        if (!id || id in skies) continue
        const r = paramsTable.row(id)
        skies[id] = r === undefined ? null : this.skyModel(paramsTable.dbc.uint(r, 2))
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
      skies,
      usedElsewhere: [...elsewhere],
      fallback,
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
    // Lights given their own colours: copies of the LightParams record they had (and its bands, below).
    const used = new Set(edit.lights.flatMap((l) => l.params.map((p) => Math.round(Number(p) || 0))))
    const copies = Object.entries(edit.copies ?? {})
      .map(([to, from]) => [Number(to), Number(from)] as const)
      .filter(([to, from]) => Number.isInteger(to) && to > 0 && Number.isInteger(from) && from > 0 && used.has(to))
    for (const [to, from] of copies)
      for (let b = 0; b < 18; b++) {
        const was = byId.get(from * 18 - 17 + b)
        const id = to * 18 - 17 + b
        if (was && !byId.has(id)) byId.set(id, [id, ...was.slice(1)])
      }
    const bandFile = buildDbc(
      ints.def,
      [...byId.values()].sort((a, b) => Number(a[0]) - Number(b[0]))
    )
    const files: { path: string; data: Buffer; name: LightFile }[] = [
      { path: join(dbcFolder, 'Light.dbc'), data: lightFile, name: 'Light.dbc' },
      { path: join(dbcFolder, 'LightIntBand.dbc'), data: bandFile, name: 'LightIntBand.dbc' }
    ]
    const skies = Object.entries(edit.skies ?? {})
      .map(([id, sky]) => [Number(id), sky] as const)
      .filter(([id]) => used.has(id) && id > 0)
    if (copies.length || skies.length) {
      // The copied LightParams records with their six LightFloatBand rows, and the skies the records are given.
      const params = this.lightRows('LightParams.dbc')
      const floats = copies.length ? this.lightRows('LightFloatBand.dbc') : null
      const paramsById = new Map(params.rows.map((r) => [Number(r[0]), r]))
      const floatsById = new Map(floats?.rows.map((r) => [Number(r[0]), r]))
      for (const [to, from] of copies) {
        if (paramsById.has(to)) continue
        const source = paramsById.get(from)
        const row: DbcRow = source?.slice() ?? Array.from({ length: params.def.columns.length }, () => 0)
        row[0] = to
        paramsById.set(to, row)
        for (let b = 0; b < 6; b++) {
          const was = floatsById.get(from * 6 - 5 + b)
          const copy: DbcRow = was?.slice() ?? Array.from({ length: floats!.def.columns.length }, () => 0)
          copy[0] = to * 6 - 5 + b
          floatsById.set(to * 6 - 5 + b, copy)
        }
      }
      const table = this.lightRows('LightSkybox.dbc')
      const added: DbcRow[] = []
      for (const [id, sky] of skies) {
        const row = paramsById.get(id)?.slice()
        if (!row) throw new Error(`LightParams.dbc has no record ${id} to give a sky to.`)
        row[2] = sky ? this.skyRecord(sky, table.rows, added) : 0
        paramsById.set(id, row)
      }
      if (added.length)
        files.push({
          path: join(dbcFolder, 'LightSkybox.dbc'),
          data: buildDbc(table.def, [...table.rows, ...added]),
          name: 'LightSkybox.dbc'
        })
      const sorted = (m: Map<number, DbcRow>): DbcRow[] => [...m.values()].sort((a, b) => Number(a[0]) - Number(b[0]))
      files.push({
        path: join(dbcFolder, 'LightParams.dbc'),
        data: buildDbc(params.def, sorted(paramsById)),
        name: 'LightParams.dbc'
      })
      if (floats)
        files.push({
          path: join(dbcFolder, 'LightFloatBand.dbc'),
          data: buildDbc(floats.def, sorted(floatsById)),
          name: 'LightFloatBand.dbc'
        })
    }
    writeAll(files.map(({ path, data }) => ({ path, data })))
    if (info.dbcIsSource) for (const f of files) this.models.forgetDbc(f.name)
    return { files: files.map((f) => `DBFilesClient\\${f.name}`), ids }
  }

  /** The LightSkybox.dbc id of a sky model: its record, one with the same model and flags, or a new one (put in `added`). */
  private skyRecord(sky: SkyModel, rows: DbcRow[], added: DbcRow[]): number {
    const path = String(sky.path)
    const flags = Math.max(0, Math.round(Number(sky.flags) || 0))
    const same = [...rows, ...added].filter(
      (r) => skyFile(String(r[1])).toLowerCase() === path.toLowerCase() && Number(r[2]) === flags
    )
    const row = same.find((r) => Number(r[0]) === sky.id) ?? same[0]
    if (row) return Number(row[0])
    if (!/\.m2$/i.test(path) || !this.files.has(path))
      throw new Error(`${path} is not a model in the client’s archives.`)
    const id = Math.max(0, ...[...rows, ...added].map((r) => Number(r[0]))) + 1
    added.push([id, path.replace(/\.m2$/i, '.mdx'), flags])
    return id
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
