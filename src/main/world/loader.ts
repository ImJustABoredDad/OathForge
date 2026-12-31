import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { M2Model, TextureData } from '@shared/model'
import type { LiquidFrames, ModelRef, TerrainTile, WorldTextureRequest, WorldWmo } from '@shared/world'
import { decodeBlp } from '../client/blp'
import { ClientFilesUnavailable, createClientFiles } from '../client/client-files'
import type { ClientFilesLike } from '../engine'
import { M2File } from '../client/m2'
import { readWmo } from '../client/wmo'
import { DoodadPacker, readAdt, readAdtAreas, readObjects } from './adt'

/**
 * Reads what the Map page draws from the client's archives: ADT tiles, M2 models, WMOs and
 * textures. Runs in the world worker threads (worker.ts), so the main process stays free.
 * Only reads.
 */

export type WorldJob =
  /** `workFolder`: the Maps export folder; a tile saved there (edit mode) is read in place of the client's. */
  | { kind: 'tile'; directory: string; x: number; y: number; bigAlpha: boolean; workFolder?: string }
  | { kind: 'model'; ref: ModelRef }
  | { kind: 'wmo'; path: string }
  | { kind: 'texture'; request: WorldTextureRequest }
  | { kind: 'liquid'; pattern: string }
  /** The chunk area ids of some tiles: 256 per tile, in the order asked (0 for a missing file). */
  | { kind: 'areas'; directory: string; tiles: number[]; workFolder?: string }
  /** The highest placement uniqueId (MDDF, MODF) in some tiles (0 when they have none). */
  | { kind: 'uniqueIds'; directory: string; tiles: number[]; workFolder?: string }
  /** The names of the client's files under a path prefix (all of them, or its terrain textures or models), sorted. */
  | { kind: 'list'; prefix: string; only?: 'textures' | 'models' }

export type WorldJobResult =
  TerrainTile | M2Model | WorldWmo | TextureData | LiquidFrames | Uint32Array | string[] | number | null

/** Liquid textures are all this size (a frame is 64 KB; water is seen from afar). */
const LIQUID_SIZE = 128
/** Frames read at most (the client's liquids have 30). */
const LIQUID_FRAMES = 32

const NO_NAMES = new Map<number, string>()

export class WorldLoader {
  private files: ClientFilesLike
  private clientPath = ''

  constructor() {
    this.files = createClientFiles(() => this.clientPath)
  }

  /** Lets go of the open archives (the engine's file loader changed). */
  reset(): void {
    this.files.close()
    this.files = createClientFiles(() => this.clientPath)
  }

  run(job: WorldJob, clientPath: string): WorldJobResult {
    if (clientPath !== this.clientPath) {
      this.files.close()
      this.clientPath = clientPath
    }
    switch (job.kind) {
      case 'tile':
        return this.tile(job.directory, job.x, job.y, job.bigAlpha, job.workFolder)
      case 'model':
        return this.model(job.ref)
      case 'wmo':
        return this.wmo(job.path)
      case 'texture':
        return this.texture(job.request)
      case 'liquid':
        return this.liquid(job.pattern)
      case 'areas':
        return this.areas(job.directory, job.tiles, job.workFolder)
      case 'uniqueIds':
        return this.highestUniqueId(job.directory, job.tiles, job.workFolder)
      case 'list':
        return this.list(job.prefix, job.only)
    }
  }

  /** From the archives' file lists: empty when they have none, or there is no client. */
  private list(prefix: string, only?: 'textures' | 'models'): string[] {
    let names: string[]
    try {
      names = this.files.list?.(prefix) ?? []
    } catch (err) {
      if (err instanceof ClientFilesUnavailable) return []
      throw err
    }
    // Without the specular and height companions, and without the group files of WMOs.
    if (only === 'textures') names = names.filter((name) => /\.blp$/i.test(name) && !/_[sh]\.blp$/i.test(name))
    if (only === 'models')
      names = names.filter((name) => /\.m2$/i.test(name) || (/\.wmo$/i.test(name) && !/_\d{3}\.wmo$/i.test(name)))
    return names.sort(new Intl.Collator(undefined, { sensitivity: 'base' }).compare)
  }

  /** `tiles`: tile indices (y * 64 + x). */
  private areas(directory: string, tiles: number[], workFolder?: string): Uint32Array {
    const out = new Uint32Array(tiles.length * 256)
    tiles.forEach((index, i) => {
      const data = this.adt(directory, index % 64, Math.floor(index / 64), workFolder)
      if (data) readAdtAreas(data, out.subarray(i * 256, i * 256 + 256))
    })
    return out
  }

  private highestUniqueId(directory: string, tiles: number[], workFolder?: string): number {
    let highest = 0
    for (const index of tiles) {
      const data = this.adt(directory, index % 64, Math.floor(index / 64), workFolder)
      if (!data) continue
      const objects = readObjects(data)
      for (const o of objects.doodads) highest = Math.max(highest, o.uniqueId)
      for (const o of objects.wmos) highest = Math.max(highest, o.uniqueId)
    }
    return highest
  }

  /** A tile's ADT: the edited copy in the Maps export folder when there is one, else the client's. */
  private adt(directory: string, x: number, y: number, workFolder?: string): Buffer | null {
    if (workFolder) {
      const edited = join(workFolder, 'World', 'Maps', directory, `${directory}_${x}_${y}.adt`)
      if (existsSync(edited)) return readFileSync(edited)
    }
    return this.files.read(`World\\Maps\\${directory}\\${directory}_${x}_${y}.adt`)
  }

  private tile(directory: string, x: number, y: number, bigAlpha: boolean, workFolder?: string): TerrainTile | null {
    const data = this.adt(directory, x, y, workFolder)
    return data ? readAdt(data, x, y, { bigAlpha }) : null
  }

  private model(ref: ModelRef): M2Model {
    const path = ref.path
    const data = this.files.read(path)
    if (!data) throw new Error(`${path} was not found in the client's archives.`)
    const base = path.replace(/\.m2$/i, '')
    const skin = this.files.read(`${base}00.skin`)
    // A 2.x model (version below 264) has its views inside, and no .skin.
    if (!skin && data.readUInt32LE(4) >= 264) throw new Error(`${base}00.skin was not found in the client's archives.`)
    const file = new M2File(data, skin, path, NO_NAMES, (id, variation) =>
      this.files.read(`${base}${String(id).padStart(4, '0')}-${String(variation).padStart(2, '0')}.anim`)
    )
    // Another animation than Stand (a creature walking or running): its first variation, if the model has it.
    if (ref.animation) {
      const sequences = file.model.sequences
      let index = -1
      for (let i = 0; i < sequences.length; i++) {
        const s = sequences[i]!
        if (s.id === ref.animation && (index < 0 || s.variation < sequences[index]!.variation)) index = i
      }
      if (index >= 0) file.model.animation = file.animation(index) ?? file.model.animation
    }
    // Kept whole: the view poses it (bones, the animation) and animates its batches and emitters.
    return refine(file.model, ref)
  }

  private wmo(path: string): WorldWmo {
    const root = this.files.read(path)
    if (!root) throw new Error(`${path} was not found in the client's archives.`)
    const base = path.slice(0, -4)
    const wmo = readWmo(root, path, (i) => this.files.read(`${base}_${String(i).padStart(3, '0')}.wmo`))
    // Every placement keeps its position (doodad sets index into them); nameless ones get an empty path.
    const doodads = new DoodadPacker()
    for (const d of wmo.allDoodads) doodads.add(d.model.replace(/\.(mdx|mdl)$/i, '.m2'), d.matrix)
    return { model: wmo.model, doodadSets: wmo.doodadSets, doodads: doodads.done(), liquid: wmo.liquid }
  }

  /**
   * A liquid's animated texture: the pattern with %d replaced by 1, 2… until a frame is missing.
   * Every frame is decoded at LIQUID_SIZE and packed one after another.
   */
  private liquid(pattern: string): LiquidFrames | null {
    const animated = pattern.includes('%d')
    const frames: Uint8Array[] = []
    for (let i = animated ? 1 : 0; i <= (animated ? LIQUID_FRAMES : 0); i++) {
      const path = animated ? pattern.replace('%d', String(i)) : pattern
      const data = this.files.read(path)
      if (!data) break
      const texture = decodeBlp(data, path, LIQUID_SIZE)
      frames.push(
        (texture.width === LIQUID_SIZE && texture.height === LIQUID_SIZE ? texture : resample(texture, LIQUID_SIZE))
          .rgba
      )
    }
    if (!frames.length) return null
    const frameBytes = LIQUID_SIZE * LIQUID_SIZE * 4
    const rgba = new Uint8Array(frames.length * frameBytes)
    frames.forEach((f, i) => rgba.set(f, i * frameBytes))
    return { frames: frames.length, size: LIQUID_SIZE, rgba }
  }

  private texture(request: WorldTextureRequest): TextureData | null {
    const data = this.files.read(request.path)
    if (!data) return null
    const texture = decodeBlp(data, request.path, request.maxSize)
    if (request.squareFit) {
      let size = 64
      while (size < Math.max(texture.width, texture.height) && size < request.maxSize) size *= 2
      return withMips(texture.width === size && texture.height === size ? texture : resample(texture, size))
    }
    return request.square ? withMips(resample(texture, request.square)) : texture
  }
}

/**
 * The texture followed by all its smaller mip levels (2 × 2 averages), down to 1 × 1, in one
 * buffer. The view uploads them itself: having the GPU make mipmaps for the whole terrain
 * texture array every time one layer changes stalls it.
 */
function withMips(base: TextureData): TextureData {
  let total = 0
  for (let s = base.width; s >= 1; s >>= 1) total += s * s * 4
  const out = new Uint8Array(total)
  out.set(base.rgba)
  let src = 0
  let dst = base.rgba.length
  for (let size = base.width; size > 1; size >>= 1) {
    const half = size >> 1
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        const a = src + (y * 2 * size + x * 2) * 4
        const b = a + size * 4
        const o = dst + (y * half + x) * 4
        for (let c = 0; c < 4; c++)
          out[o + c] = (out[a + c]! + out[a + 4 + c]! + out[b + c]! + out[b + 4 + c]! + 2) >> 2
      }
    }
    src = dst
    dst += half * half * 4
  }
  return { width: base.width, height: base.height, rgba: out }
}

/**
 * The model as its reference asks for it: skins replace the textures of their type, and a
 * character model keeps the geosets of its look, not every hair and armor part.
 */
function refine(model: M2Model, ref: ModelRef): M2Model {
  for (const skin of ref.skins ?? []) {
    for (const t of model.textures) {
      if (t.type === skin.type) {
        t.file = skin.file
        t.type = 0
      }
    }
  }
  // A replaceable texture nothing replaced, that names a file (custom models do): that file.
  for (const t of model.textures) if (t.type !== 0 && t.file) t.type = 0
  if (ref.geosets) {
    const show = new Set(ref.geosets)
    model.batches = model.batches.filter((b) => show.has(model.submeshes[b.submesh]?.id ?? -1))
  }
  return model
}

/** Bilinear resample to size × size (terrain textures all go into one texture array). */
function resample(src: TextureData, size: number): TextureData {
  if (src.width === size && src.height === size) return src
  const out = new Uint8Array(size * size * 4)
  const sx = src.width / size
  const sy = src.height / size
  for (let y = 0; y < size; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5)
    const y0 = Math.min(src.height - 1, Math.floor(fy))
    const y1 = Math.min(src.height - 1, y0 + 1)
    const ty = fy - y0
    for (let x = 0; x < size; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5)
      const x0 = Math.min(src.width - 1, Math.floor(fx))
      const x1 = (x0 + 1) % src.width // terrain textures tile
      const tx = fx - x0
      for (let c = 0; c < 4; c++) {
        const a = src.rgba[(y0 * src.width + x0) * 4 + c]!
        const b = src.rgba[(y0 * src.width + x1) * 4 + c]!
        const d = src.rgba[(y1 * src.width + x0) * 4 + c]!
        const e = src.rgba[(y1 * src.width + x1) * 4 + c]!
        out[(y * size + x) * 4 + c] = (a + (b - a) * tx) * (1 - ty) + (d + (e - d) * tx) * ty
      }
    }
  }
  return { width: size, height: size, rgba: out }
}
