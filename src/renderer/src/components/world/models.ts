import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Camera,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  FloatType,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  Raycaster,
  RGBAFormat,
  Sphere,
  Texture,
  Vector3,
  type ShaderMaterial
} from 'three'
import type { M2Model } from '@shared/model'
import type { LiquidMesh, ModelRef, WmoPlacement, WorldWmo } from '@shared/world'
import { ParticleBatches, ParticleSystem } from '../model-view/particles'
import { faceCamera, Skeleton, vertexBillboards } from '../model-view/skeleton'
import { sequenceTime } from '../model-view/tracks'
import { animates, applyLook, ModelAnimator, staticLook, type AnimatedBatch, type BillboardAttributes } from './animate'
import type { WorldUniforms } from './lighting'
import { createModelMaterial, type ModelTextures } from './materials'
import type { RequestQueue } from './queue'
import { worldData } from './world-data'
import type { ModelTextureArrays } from './texture-arrays'
import { StaticBatches, type BatchPart } from './batches'
import { sphereOutsideCone } from './math'

/**
 * Models placed in the world: M2 doodads (trees, rocks, lamps…) drawn instanced, one draw per
 * model and batch however many times it is placed, and WMOs (buildings, caves, cities) with
 * the doodads of their doodad sets. Both are loaded when the camera comes near and dropped
 * when the tiles that place them are unloaded. Animated models share one pose (see animate.ts);
 * the nearest ones with particle emitters get their own systems.
 */

/** Geometry and materials of a model, shared by all its instances. */
export interface ModelAsset {
  geometry: BufferGeometry
  materials: ShaderMaterial[]
  /** Model-space bounding sphere (rest pose). */
  center: Vector3
  radius: number
  /** The model's data: bones, animations, emitters. */
  model: M2Model
  /** Set when the model moves (bones or batch tracks). */
  animator: ModelAnimator | null
  /** Set for a model whose bones don't move: its still draws, drawn with others like them (batches.ts). */
  parts: BatchPart[] | null
  /** What's drawn instanced: the whole model, its animated draws only (with parts), or nothing. */
  instanced: BufferGeometry | null
  /** The bone matrices the shader skins with, when it does. */
  bones: DataTexture | null
  /** The pose's bones (the animator's, or the rest pose's), for emitters and billboards. */
  skeleton: Skeleton | null
  /** Textures of the particle emitters, by texture index. */
  particleTextures: Map<number, Texture>
}

interface AssetEntry<T> {
  promise: Promise<T | null>
  refs: number
  /** Textures to release with the asset: particle ones, and texture array layers. */
  textures: [string, number][]
  arrayTextures: string[]
  value: T | null
}

export interface WmoAsset extends ModelAsset {
  wmo: WorldWmo
}

export type ModelVariant = 'doodad' | 'sky'

/** A batch flag of the app's own (above the file's 16 bits): lit the same from both sides. */
const BOTH_SIDES_ALIKE = 0x10000

/** Loads and shares M2 and WMO geometry; frees it (and its textures) when the last user lets go. */
export class ModelAssets {
  private readonly m2s = new Map<string, AssetEntry<ModelAsset>>()
  private readonly wmos = new Map<string, AssetEntry<WmoAsset>>()

  constructor(
    private readonly queue: RequestQueue,
    private readonly textures: ModelTextures,
    private readonly arrays: ModelTextureArrays,
    readonly uniforms: WorldUniforms
  ) {}

  /** A doodad, or (variant 'sky') the same model drawn as the sky dome, which has materials of its own. */
  m2(model: ModelRef | string, priority: () => number, variant: ModelVariant = 'doodad'): Promise<ModelAsset | null> {
    const ref = toRef(model)
    return this.acquire(this.m2s, keyOf(ref, variant), ref.path, async (entry) => {
      const loaded = await this.queue.run(priority, () => worldData.model(ref))
      // Ground clutter is lit as the ground it stands on is, not as its flat cards (half would be dark).
      if (/^world\\nodxt\\detail\\/i.test(ref.path)) {
        for (let i = 0; i < loaded.normals.length; i++) loaded.normals[i] = i % 3 === 2 ? 1 : 0
        for (const b of loaded.batches) b.flags |= BOTH_SIDES_ALIKE
      }
      return this.build(loaded, entry, priority, variant === 'sky')
    })
  }

  wmo(path: string, priority: () => number): Promise<WmoAsset | null> {
    return this.acquire(this.wmos, keyOf({ path }, 'doodad'), path, async (entry) => {
      const wmo = await this.queue.run(priority, () => worldData.wmo(path))
      const asset = await this.build(wmo.model, entry, priority, false, false)
      return { ...asset, wmo }
    })
  }

  releaseM2(model: ModelRef | string, variant: ModelVariant = 'doodad'): void {
    this.release(this.m2s, keyOf(toRef(model), variant))
  }

  releaseWmo(path: string): void {
    this.release(this.wmos, keyOf({ path }, 'doodad'))
  }

  dispose(): void {
    for (const map of [this.m2s, this.wmos] as Map<string, AssetEntry<ModelAsset>>[]) {
      for (const entry of map.values()) void entry.promise.then((a) => a && disposeAsset(a))
      map.clear()
    }
  }

  private acquire<T extends ModelAsset>(
    map: Map<string, AssetEntry<T>>,
    key: string,
    path: string,
    load: (entry: AssetEntry<T>) => Promise<T>
  ): Promise<T | null> {
    let entry = map.get(key)
    if (!entry) {
      const made: AssetEntry<T> = {
        refs: 0,
        textures: [],
        arrayTextures: [],
        value: null,
        promise: Promise.resolve(null)
      }
      made.promise = load(made)
        .then((value) => (made.value = value))
        .catch((err) => {
          console.warn(`Could not load ${path}:`, err)
          return null
        })
      map.set(key, (entry = made))
    }
    entry.refs++
    return entry.promise
  }

  private release<T extends ModelAsset>(map: Map<string, AssetEntry<T>>, key: string): void {
    const entry = map.get(key)
    if (!entry || --entry.refs > 0) return
    map.delete(key)
    void entry.promise.then((asset) => {
      if (asset) disposeAsset(asset)
      for (const [file, flags] of entry.textures) this.textures.release(file, flags)
      for (const file of entry.arrayTextures) this.arrays.release(file)
    })
  }

  private async build(
    model: M2Model,
    entry: AssetEntry<ModelAsset>,
    priority: () => number,
    sky: boolean,
    /** False for WMOs: their layer draws them whole. */
    batchable = true
  ): Promise<ModelAsset> {
    const batches = model.batches
      .map((b, order) => ({ b, order }))
      .filter(({ b }) => {
        const sub = model.submeshes[b.submesh]
        if (!sub || !sub.count || b.opacity <= 0.01) return false
        // Textures picked at run time (creature skins, capes…) can't be known here: leave those parts out.
        const tex = b.texture >= 0 ? model.textures[b.texture] : undefined
        if (tex && tex.type !== 0) return false
        // Always see-through (a constant transparency of 0): nothing to draw.
        return animates(model, b) || staticLook(model, b).opacity > 0.01
      })
      .sort((x, y) => x.b.priority - y.b.priority || x.order - y.order)

    // Each batch's texture: a layer of a texture array page.
    const slots = await Promise.all(
      batches.map(({ b }) => {
        const tex = b.texture >= 0 ? model.textures[b.texture] : undefined
        if (!tex?.file) return Promise.resolve(null)
        entry.arrayTextures.push(tex.file)
        return this.arrays.acquire(tex.file, priority)
      })
    )

    // Emitters draw their textures without the material's: load each one once.
    const particleTextures = new Map<number, Texture>()
    const emitterTextures = [...new Set((model.particles ?? []).map((p) => p.texture))]
    await Promise.all(
      emitterTextures.map(async (index) => {
        const tex = model.textures[index]
        if (!tex?.file) return
        entry.textures.push([tex.file, tex.flags])
        const texture = await this.textures.acquire(tex.file, tex.flags, priority)
        if (texture) particleTextures.set(index, texture)
      })
    )

    // What each batch's vertices carry: its layer and flags (1 unlit, 2/4 clamp U/V, 8 both sides lit alike), and a
    // number for that pair (with the page) to tell when a vertex is needed twice.
    const info = batches.map(({ b }, i) => {
      const tex = b.texture >= 0 ? model.textures[b.texture] : undefined
      const slot = slots[i]
      const layer = slot ? slot.layer : -1
      const flags =
        (b.flags & 0x1) |
        (tex && !(tex.flags & 1) ? 2 : 0) |
        (tex && !(tex.flags & 2) ? 4 : 0) |
        (b.flags & BOTH_SIDES_ALIKE ? 8 : 0)
      const page = slot?.page ?? null
      const moving = animates(model, b)
      const look = staticLook(model, b)
      return {
        layer,
        flags,
        page,
        moving,
        look,
        sig: ((page ? page.id + 1 : 0) * 1024 + layer + 1) * 16 + flags
      }
    })
    /** What a still batch's material is: batches with the same key are drawn together. */
    const materialKey = (i: number): string | null => {
      const x = info[i]!
      const b = batches[i]!.b
      return x.moving
        ? null
        : `${x.page ? x.page.id : 'n'}|${b.blend}|${b.flags & 0x14}|${x.look.opacity}|${x.look.tint.join(',')}`
    }

    // Draws: batches that blend alike (and don't animate) are drawn together, whatever their
    // textures, as long as those are in the same page. Opaque ones go together from anywhere;
    // blended ones only with their neighbours, so the drawing order stays the same.
    const draws: { key: string | null; members: number[] }[] = []
    const opaqueDraws = new Map<string, { key: string | null; members: number[] }>()
    batches.forEach(({ b }, i) => {
      const key = materialKey(i)
      const opaque = b.blend <= 1
      const last = draws[draws.length - 1]
      const into = key ? (opaque ? opaqueDraws.get(key) : last?.key === key ? last : undefined) : undefined
      if (into) {
        into.members.push(i)
        return
      }
      const draw = { key, members: [i] }
      draws.push(draw)
      if (key && opaque) opaqueDraws.set(key, draw)
    })

    // Indices, with a copy of every vertex that two batches with different textures share.
    const vertexCount = model.positions.length / 3
    const owner = new Int32Array(vertexCount).fill(-1)
    const copyOf = new Map<number, number>()
    const copies: number[] = []
    const copySigs: number[] = []
    const vertexFor = (v: number, sig: number): number => {
      const own = owner[v]!
      if (own === -1) {
        owner[v] = sig
        return v
      }
      if (own === sig) return v
      const key = v * 2 ** 21 + sig
      let c = copyOf.get(key)
      if (c === undefined) {
        c = vertexCount + copies.length / 2
        copies.push(v, c)
        copySigs.push(sig)
        copyOf.set(key, c)
      }
      return c
    }
    let indexCount = 0
    for (const d of draws) for (const i of d.members) indexCount += model.submeshes[batches[i]!.b.submesh]!.count
    const indices = new Uint32Array(indexCount)
    const ranges: { start: number; count: number }[] = []
    let at = 0
    for (const d of draws) {
      const start = at
      for (const i of d.members) {
        const sub = model.submeshes[batches[i]!.b.submesh]!
        const sig = info[i]!.sig
        for (let k = sub.start; k < sub.start + sub.count; k++) indices[at++] = vertexFor(model.indices[k]!, sig)
      }
      ranges.push({ start, count: at - start })
    }
    const total = vertexCount + copies.length / 2

    // Vertex arrays, copies after the model's own. The rest pose; the animator poses positions
    // and normals in place.
    const grow = <T extends Float32Array | Uint8Array>(src: T, size: number, make: (n: number) => T): T => {
      const out = make(total * size)
      out.set(src.subarray(0, vertexCount * size))
      for (let k = 0; k < copies.length; k += 2)
        for (let c = 0; c < size; c++) out[copies[k + 1]! * size + c] = src[copies[k]! * size + c]!
      return out
    }
    const floats = (n: number): Float32Array => new Float32Array(n)
    const bytes = (n: number): Uint8Array => new Uint8Array(n)
    const positions = grow(model.positions, 3, floats)
    const normals = grow(model.normals, 3, floats)
    const batchInfo = new Float32Array(total * 2)
    const sigInfo = new Map<number, { layer: number; flags: number }>()
    for (const x of info) sigInfo.set(x.sig, x)
    for (let v = 0; v < total; v++) {
      const sig = v < vertexCount ? owner[v]! : copySigs[v - vertexCount]!
      const x = sigInfo.get(sig)
      batchInfo[v * 2] = x ? x.layer : -1
      batchInfo[v * 2 + 1] = x ? x.flags : 0
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3))
    geometry.setAttribute('uv', new BufferAttribute(grow(model.uvs, 2, floats), 2))
    geometry.setAttribute('batchInfo', new BufferAttribute(batchInfo, 2))
    if (model.colors) geometry.setAttribute('wmoPaint', new BufferAttribute(grow(model.colors, 4, bytes), 4, true))

    // Billboard bones face the camera per instance, in the shader (rest pose pivots until posed).
    const restSkeleton = model.bones.length ? new Skeleton(model) : null
    let billboards: BillboardAttributes | null = null
    if (restSkeleton?.hasBillboards) {
      billboards = { modes: new Float32Array(total), pivots: new Float32Array(total * 3) }
      vertexBillboards(model, restSkeleton, billboards.modes, billboards.pivots)
      for (let k = 0; k < copies.length; k += 2) {
        const s = copies[k]!
        const d = copies[k + 1]!
        billboards.modes[d] = billboards.modes[s]!
        billboards.pivots.copyWithin(d * 3, s * 3, s * 3 + 3)
      }
      geometry.setAttribute('billboardMode', new BufferAttribute(billboards.modes, 1))
      geometry.setAttribute('billboardPivot', new BufferAttribute(billboards.pivots, 3))
    }
    // Animated models are skinned in the shader from a texture of bone matrices (billboard ones
    // on the CPU, since their vertices also need the posed pivots).
    restSkeleton?.setAnimation(model.animation)
    let bones: DataTexture | null = null
    if (restSkeleton?.animated && !billboards) {
      geometry.setAttribute('skinIdx', new BufferAttribute(grow(model.boneIndices, 4, bytes), 4))
      geometry.setAttribute('skinWgt', new BufferAttribute(grow(model.boneWeights, 4, bytes), 4, true))
      const data = new Float32Array(model.bones.length * 16)
      for (let i = 0; i < model.bones.length; i++) data.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], i * 16)
      bones = new DataTexture(data, 4, model.bones.length, RGBAFormat, FloatType)
      bones.magFilter = NearestFilter
      bones.minFilter = NearestFilter
      bones.needsUpdate = true
    }

    const materials: ShaderMaterial[] = []
    const animated: AnimatedBatch[] = []
    draws.forEach((d, n) => {
      const first = d.members[0]!
      const b = batches[first]!.b
      geometry.addGroup(ranges[n]!.start, ranges[n]!.count, materials.length)
      const material = createModelMaterial(b, info[first]!.page?.texture ?? null, this.uniforms, {
        vertexColor: !!model.colors,
        sky,
        billboard: !!billboards,
        bones
      })
      if (d.key !== null) applyLook(material, info[first]!.look)
      materials.push(material)
      animated.push({ batch: b, material })
    })
    geometry.setIndex(new BufferAttribute(indices, 1))

    // The model's own vertices the drawn batches use (a copy counts for its source): only those
    // are posed on the CPU.
    const seen = new Uint8Array(vertexCount)
    for (let k = 0; k < indices.length; k++) {
      const v = indices[k]!
      seen[v < vertexCount ? v : copies[(v - vertexCount) * 2]!] = 1
    }
    let usedCount = 0
    for (let v = 0; v < vertexCount; v++) usedCount += seen[v]!
    const used = new Uint32Array(usedCount)
    for (let v = 0, j = 0; v < vertexCount; v++) if (seen[v]) used[j++] = v
    const animator = new ModelAnimator(
      model,
      geometry,
      positions,
      normals,
      animated,
      billboards,
      used,
      bones,
      copies.length ? Uint32Array.from(copies) : null
    )

    // A model whose bones don't move is drawn together with others (batches.ts): a part per
    // draw that doesn't animate, with just the vertices that draw uses. Its animated draws
    // (texture, colour or transparency tracks) stay instanced, on a geometry of their own.
    const still = batchable && !sky && !billboards && !bones && !animator.skeleton?.animated
    const parts: BatchPart[] | null = still
      ? draws.flatMap((d, n) => {
          if (d.key === null) return []
          const first = d.members[0]!
          const b = batches[first]!.b
          const { start, count } = ranges[n]!
          const remap = new Int32Array(total).fill(-1)
          const keep: number[] = []
          const partIndices = new Uint32Array(count)
          for (let k = 0; k < count; k++) {
            const v = indices[start + k]!
            if (remap[v] === -1) {
              remap[v] = keep.length
              keep.push(v)
            }
            partIndices[k] = remap[v]!
          }
          const pick = (src: Float32Array, size: number): Float32Array => {
            const out = new Float32Array(keep.length * size)
            keep.forEach((v, j) => out.set(src.subarray(v * size, v * size + size), j * size))
            return out
          }
          const part = new BufferGeometry()
          part.setAttribute('position', new BufferAttribute(pick(positions, 3), 3))
          part.setAttribute('normal', new BufferAttribute(pick(normals, 3), 3))
          part.setAttribute('uv', new BufferAttribute(pick(geometry.attributes.uv!.array as Float32Array, 2), 2))
          part.setAttribute('batchInfo', new BufferAttribute(pick(batchInfo, 2), 2))
          part.setIndex(new BufferAttribute(partIndices, 1))
          const page = info[first]!.page
          return [{ key: d.key, geometry: part, batch: b, page: page?.texture ?? null, look: info[first]!.look }]
        })
      : null
    let instanced: BufferGeometry | null = geometry
    if (still) {
      const moving = draws.flatMap((d, n) => (d.key === null ? [n] : []))
      instanced = null
      if (moving.length) {
        // The same buffers; only the animated draws.
        instanced = new BufferGeometry()
        for (const [name, attribute] of Object.entries(geometry.attributes)) instanced.setAttribute(name, attribute)
        instanced.setIndex(geometry.index)
        for (const n of moving) instanced.addGroup(ranges[n]!.start, ranges[n]!.count, n)
      }
    }

    const box = new Box3()
    if (positions.length) {
      box.min.set(Infinity, Infinity, Infinity)
      box.max.set(-Infinity, -Infinity, -Infinity)
      for (let i = 0; i < positions.length; i += 3) {
        box.min.set(
          Math.min(box.min.x, positions[i]!),
          Math.min(box.min.y, positions[i + 1]!),
          Math.min(box.min.z, positions[i + 2]!)
        )
        box.max.set(
          Math.max(box.max.x, positions[i]!),
          Math.max(box.max.y, positions[i + 1]!),
          Math.max(box.max.z, positions[i + 2]!)
        )
      }
    } else box.set(new Vector3(-1, -1, -1), new Vector3(1, 1, 1))
    const center = box.getCenter(new Vector3())
    const radius = Math.max(0.5, box.getSize(new Vector3()).length() / 2)
    geometry.boundingBox = box
    geometry.boundingSphere = new Sphere(center.clone(), radius)
    return {
      geometry,
      materials,
      center,
      radius,
      model,
      animator: animator.animated ? animator : null,
      skeleton: animator.animated ? animator.skeleton : restSkeleton,
      bones,
      parts,
      instanced,
      particleTextures
    }
  }
}

/** Models with the same file, skins and geosets share one asset. */
function keyOf(ref: ModelRef, variant: ModelVariant): string {
  // Asked for every placement: thousands share a reference.
  let key = keys.get(ref)
  if (!key) keys.set(ref, (key = doodadKey(ref)))
  return variant === 'sky' ? `${key}#sky` : key
}
const keys = new WeakMap<ModelRef, string>()

function doodadKey(ref: ModelRef): string {
  const skins = (ref.skins ?? []).map((s) => `${s.type}=${s.file.toLowerCase()}`).join(',')
  const character = ref.geosets ? `g${ref.geosets.join('.')}` : ''
  const animation = ref.animation ? `@${ref.animation}` : ''
  return `${ref.path.toLowerCase()}|${skins}|${character}${animation}`
}

/** What a model carries (helm, shoulders), as part of its group's key. */
function carriedKey(ref: ModelRef): string {
  return ref.attachments?.length
    ? `+${ref.attachments.map((a) => `${a.point}:${keyOf(a.ref, 'doodad')}`).join('+')}`
    : ''
}

/** The key of a model in the asset cache: the same for every user of the same model, skins and geosets. */
export const refKey = (ref: ModelRef): string => keyOf(ref, 'doodad')

/** A reference from a path, or the reference itself. */
export function toRef(model: ModelRef | string): ModelRef {
  if (typeof model !== 'string') return model
  let ref = pathRefs.get(model)
  if (!ref) pathRefs.set(model, (ref = { path: model }))
  return ref
}
/** One reference per path, so its key is made once. */
const pathRefs = new Map<string, ModelRef>()

function disposeAsset(asset: ModelAsset): void {
  asset.geometry.dispose()
  asset.bones?.dispose()
  for (const p of asset.parts ?? []) p.geometry.dispose()
  if (asset.instanced && asset.instanced !== asset.geometry) asset.instanced.dispose()
  for (const m of asset.materials) m.dispose()
}

// ── Doodads ──────────────────────────────────────────────────────────

interface DoodadInstance {
  key: string
  group: DoodadGroup
  /** Render-space matrix, column-major. */
  matrix: Float32Array
  world: Matrix4
  scale: number
  /** World bounding sphere; the placement point (radius 0) until the model is in. */
  x: number
  y: number
  z: number
  r: number
  /** How many tiles (or WMOs) place it; the same uniqueId is listed by every tile it overlaps. */
  refs: number
  /** Position in group.instances. */
  index: number
  /** Its copies in the layer's still batches (one per part), once its model is in and still. */
  parts: number[] | null
}

interface DoodadGroup {
  ref: ModelRef
  /** Its key in the layer: the model with its skins and geosets. */
  id: string
  instances: DoodadInstance[]
  /** The instances' bounding spheres (x, y, z, r each), side by side: a pass reads all of them. */
  spheres: Float32Array
  /** 1 for the instances whose copies in the still batches are shown. */
  shown: Uint8Array
  state: 'idle' | 'loading' | 'ready' | 'failed' | 'removed'
  asset: ModelAsset | null
  mesh: InstancedMesh | null
  capacity: number
  /** The instances in the mesh, by index in `instances`, and whether their matrices have to be written again. */
  written: Int32Array
  stale: boolean
  /** Distance from the camera to the nearest instance, at the last update. */
  nearest: number
  /** Instances drawn at the last update. */
  drawn: number
}

interface Emitting {
  system: ParticleSystem
  asset: ModelAsset
  /** Its bones with billboards facing the camera (only used when the model has billboards). */
  bones: Matrix4[]
  /** Seconds since it last stepped (far ones step every few frames). */
  wait: number
  /** Frames since it last stepped. */
  tick: number
}

/** Doodads are loaded once one is this close (yards, before the view distance applies). */
const DOODAD_LOAD_DISTANCE = 900
/**
 * How far a doodad of a given radius is drawn: small things go first, as in the client. `near`
 * is how far a thing a yard across is drawn (the layer's own: creatures less than scenery), `detail` stretches it all.
 */
const doodadReach = (radius: number, viewDistance: number, near: number, detail: number): number =>
  Math.min(viewDistance + radius, (near + radius * 30) * detail)
/** Time per frame spent picking which doodads to draw; a full pass is spread over frames. */
const UPDATE_BUDGET_MS = 2.5
/**
 * Particle emitters run only on doodads this near, and at most this many at once per layer (each
 * is a system of its own). After every pass the ones that look biggest from the camera (radius
 * over distance) get them, so a portal in front of you wins over the pumpkins around it.
 */
const PARTICLE_RANGE = 3000
const PARTICLE_LIMIT = 500
/**
 * Emitters this small on screen don't run (size: (radius + 1) / distance): their particles would
 * be a pixel or two. A yard-wide candle stops at about 165 yards, a portal at about 330.
 */
const PARTICLE_MIN_SIZE = 0.012
/**
 * View cone: only what's inside a cone twice as wide as the view is drawn (and runs emitters).
 * The margin outside the view is what lets the camera turn without things popping in: a new pass
 * starts once it has turned through half of it.
 */
export interface ViewCone {
  /** Unit direction the camera looks (render space). */
  look: Vector3
  /** Half-angle (radians) of the cone around `look` that holds the whole view (to its corners). */
  halfAngle: number
}
const CONE_WIDEN = 2
/** How often animated models are posed when big on screen (ms). */
const ANIMATE_STEP_MS = 1000 / 30
/** Passes over every model start at most this often (unless the camera turned). */
const PASS_EVERY_MS = 100
/** Time per frame spent placing the doodads of WMOs that came in. */
const FILL_BUDGET_MS = 2
/**
 * How far a WMO of a given radius is drawn (yards, past its edge): big ones (cities) to the view
 * distance, a house about 1200 yards (a few pixels by then).
 */
const wmoReach = (radius: number, viewDistance: number, detail: number): number =>
  Math.min(viewDistance, (800 + radius * 20) * detail)

export class DoodadLayer {
  readonly root = new Group()
  private readonly instances = new Map<string, DoodadInstance>()
  private readonly groups = new Map<string, DoodadGroup>()
  private readonly attachCache = new WeakMap<DoodadGroup, Map<number, Matrix4>>()
  /** Groups still to update in the current pass. */
  private pass: DoodadGroup[] = []
  private readonly passFrom = new Vector3(Infinity, 0, 0)
  private passAt = -Infinity
  /** Where the camera looked when the pass started. */
  private readonly passLook = new Vector3(0, 0, 0)
  /** cos of the turn after which a new pass starts (half the cone's margin). */
  private turnLimit = 1
  /** The widened cone the current pass draws: its direction and half-angle (π: everything). */
  private readonly coneLook = new Vector3(0, 0, 1)
  private coneAngle = Math.PI
  /** The view itself (not widened) as of the last update: emitters outside it pause. */
  private readonly viewLook = new Vector3(0, 0, 1)
  private viewAngle = Math.PI
  private dirty = true
  private visibleCount = 0
  /** Animators of the models drawn at the last pass. */
  private readonly animated = new Map<ModelAnimator, number>()
  private readonly emitting = new Map<DoodadInstance, Emitting>()
  /** Still models of the layer, drawn together. */
  private readonly still: StaticBatches
  /** Every running emitter of the layer draws into these: one draw per texture and blend. */
  private readonly particleBatches = new ParticleBatches()
  /** Instances with emitters drawn this pass, with how big they look (bigger first). */
  private readonly emitterCandidates = new Map<DoodadInstance, { asset: ModelAsset; size: number }>()
  private readonly start = performance.now()
  private readonly temp = new Vector3()
  private readonly tempMatrix = new Matrix4()
  private readonly tempUp = new Vector3()
  /** The camera place and view distance of the last update (a moved instance is drawn with them at once). */
  private readonly lastCamera = new Vector3(Infinity, 0, 0)
  private lastViewDistance = 0

  constructor(
    private readonly assets: ModelAssets,
    /** The camera that's drawn with (particles face it). */
    private readonly view: Camera,
    /** Called when something new can be drawn. */
    private readonly changed: () => void,
    /** How far (yards) a thing a yard across is drawn; bigger ones farther. */
    public near = 250
  ) {
    this.root.name = 'doodads'
    this.still = new StaticBatches(assets.uniforms)
    this.root.add(this.still.root)
    this.root.add(this.particleBatches.root)
  }

  /** Places a model (`matrix`: render space, column-major); placing the same key again only counts it. */
  add(key: string, model: ModelRef | string, matrix: Matrix4 | ArrayLike<number>): void {
    const found = this.instances.get(key)
    if (found) {
      found.refs++
      return
    }
    const ref = toRef(model)
    // The same body with another helm is a group of its own (its model is shared: the asset's key leaves the helm out).
    const id = keyOf(ref, 'doodad') + carriedKey(ref)
    let group = this.groups.get(id)
    if (!group) {
      group = {
        ref,
        id,
        instances: [],
        spheres: new Float32Array(16),
        shown: new Uint8Array(4),
        state: 'idle',
        asset: null,
        mesh: null,
        capacity: 0,
        written: new Int32Array(0),
        stale: true,
        nearest: Infinity,
        drawn: 0
      }
      this.groups.set(id, group)
    }
    const m = new Float32Array(16)
    m.set(matrix instanceof Matrix4 ? matrix.elements : matrix)
    const scale = Math.cbrt(Math.abs(this.tempMatrix.fromArray(m).determinant())) || 1
    const instance: DoodadInstance = {
      key,
      group,
      matrix: m,
      world: new Matrix4().fromArray(m),
      scale,
      x: m[12]!,
      y: m[13]!,
      z: m[14]!,
      r: 0,
      refs: 1,
      index: group.instances.length,
      parts: null
    }
    group.instances.push(instance)
    if (group.shown.length < group.instances.length) {
      const spheres = new Float32Array(group.spheres.length * 2)
      spheres.set(group.spheres)
      group.spheres = spheres
      const shown = new Uint8Array(group.shown.length * 2)
      shown.set(group.shown)
      group.shown = shown
    }
    group.shown[instance.index] = 0
    if (group.asset) this.bound(instance, group.asset)
    else this.noteSphere(instance)
    this.instances.set(key, instance)
    this.attachCarried(instance)
    this.dirty = true
  }

  /**
   * Gives a placed instance another model and matrix, for every tile that placed it: taking it out and adding it again
   * would only count one tile less and one more, and keep the old model.
   */
  replace(key: string, model: ModelRef | string, matrix: ArrayLike<number>): void {
    const refs = this.instances.get(key)?.refs ?? 1
    const old = this.instances.get(key)
    if (old) old.refs = 1
    this.remove(key)
    this.add(key, model, matrix)
    this.instances.get(key)!.refs = refs
  }

  remove(key: string): void {
    const instance = this.instances.get(key)
    if (!instance || --instance.refs > 0) return
    this.instances.delete(key)
    for (let i = 0; i < (instance.group.ref.attachments?.length ?? 0); i++) this.remove(`${key}#${i}`)
    this.stopEmitter(instance)
    this.emitterCandidates.delete(instance)
    const group = instance.group
    if (instance.parts && group.asset?.parts) this.still.remove(group.asset.parts, instance.parts)
    instance.parts = null
    // Swap with the last one.
    const last = group.instances.pop()!
    if (last !== instance) {
      group.instances[instance.index] = last
      group.shown[instance.index] = group.shown[last.index]!
      last.index = instance.index
      this.noteSphere(last)
    }
    group.stale = true
    this.dirty = true
    if (group.instances.length) return
    this.groups.delete(group.id)
    if (group.mesh) {
      this.root.remove(group.mesh)
      group.mesh.dispose()
      group.mesh = null
    }
    if (group.state !== 'idle') this.assets.releaseM2(group.ref)
    group.state = 'removed' // a load still on its way is dropped
  }

  /**
   * Moves a placed instance (render-space matrix) without taking it out: its model stays loaded
   * and it's drawn at the new place on the next frame. False when the key isn't placed.
   */
  move(key: string, matrix: ArrayLike<number>): boolean {
    const inst = this.instances.get(key)
    if (!inst) return false
    inst.matrix.set(matrix)
    inst.world.fromArray(inst.matrix)
    inst.scale = Math.cbrt(Math.abs(inst.world.determinant())) || 1
    inst.x = inst.matrix[12]!
    inst.y = inst.matrix[13]!
    inst.z = inst.matrix[14]!
    const group = inst.group
    group.stale = true
    if (group.asset) this.bound(inst, group.asset)
    else this.noteSphere(inst)
    if (inst.parts && group.asset?.parts) this.still.move(group.asset.parts, inst.parts, inst.matrix)
    if (this.moved) this.moved.add(group)
    else if (Number.isFinite(this.lastCamera.x)) this.updateGroup(group, this.lastCamera, this.lastViewDistance)
    this.attachCarried(inst)
    this.changed()
    return true
  }

  /** The models of the instances moved so far, while many are moved at once. */
  private moved: Set<DoodadGroup> | null = null

  /** Moves many instances: each model is drawn again once at the end, not after every move. */
  together(change: () => void): void {
    if (this.moved) return change()
    const moved = (this.moved = new Set())
    try {
      change()
    } finally {
      this.moved = null
      if (Number.isFinite(this.lastCamera.x))
        for (const group of moved)
          if (group.state !== 'removed') this.updateGroup(group, this.lastCamera, this.lastViewDistance)
    }
  }

  /** Attachment points (model space) of a group's model, at the start of its stand animation; made once. */
  private attachPoints(group: DoodadGroup): Map<number, Matrix4> {
    let points = this.attachCache.get(group)
    if (points) return points
    points = new Map()
    const model = group.asset!.model
    const skeleton = new Skeleton(model)
    skeleton.setAnimation(model.animation)
    skeleton.update(0, 0)
    for (const p of model.attachments) {
      const m = new Matrix4().makeTranslation(p.position[0], p.position[1], p.position[2])
      const bone = skeleton.matrices[p.bone]
      if (bone) m.premultiply(bone)
      points.set(p.id, m)
    }
    this.attachCache.set(group, points)
    return points
  }

  /**
   * Puts the models a character carries (helm, shoulders) on its attachment points, and keeps
   * them there as it moves. They appear once the body's model is in, since the points come from it.
   */
  private attachCarried(inst: DoodadInstance): void {
    const carried = inst.group.ref.attachments
    if (!carried?.length || !inst.group.asset) return
    const points = this.attachPoints(inst.group)
    carried.forEach((c, i) => {
      const point = points.get(c.point)
      if (!point) return
      const key = `${inst.key}#${i}`
      const world = new Matrix4().copy(inst.world).multiply(point)
      if (this.instances.has(key)) this.move(key, world.elements)
      else this.add(key, c.ref, world)
    })
  }

  /** Whether an instance with this key is placed. */
  has(key: string): boolean {
    return this.instances.has(key)
  }

  /**
   * Where a ray first meets an instance's triangles (rest pose), as a distance along it; null when it misses or the
   * model isn't in yet.
   */
  raycast(key: string, raycaster: Raycaster): number | null {
    const inst = this.instances.get(key)
    const geometry = inst?.group.asset?.geometry
    if (!inst || !geometry) return null
    const probe = (DoodadLayer.probe ??= new Mesh(undefined, new MeshBasicMaterial({ side: DoubleSide })))
    probe.geometry = geometry
    probe.matrixWorld.copy(inst.world)
    const hit = raycaster.intersectObject(probe, false)[0]
    return hit ? hit.distance : null
  }
  private static probe: Mesh | null = null

  /** An instance's box in the world from its model's geometry (null until the model is in). */
  box(key: string): Box3 | null {
    const inst = this.instances.get(key)
    const geometry = inst?.group.asset?.geometry
    if (!inst || !geometry) return null
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    return geometry.boundingBox!.clone().applyMatrix4(inst.world)
  }

  /** An instance's bounding sphere in the world (its placement point, radius 0, until its model is in). */
  bounds(key: string): { x: number; y: number; z: number; r: number } | null {
    return this.instances.get(key) ?? null
  }

  /** Stretches how far everything in the layer is drawn (1: as usual). */
  get detail(): number {
    return this._detail
  }
  set detail(detail: number) {
    if (detail !== this._detail) this.dirty = true
    this._detail = detail
  }
  private _detail = 1

  /** How many of the emitters run: 0 none, 1 as usual, more than that for more. */
  get effects(): number {
    return this._effects
  }
  set effects(part: number) {
    if (part !== this._effects) this.dirty = true
    this._effects = part
  }
  private _effects = 1

  /** Instances not drawn (edit mode's Hide), by key; they stay placed. */
  readonly hidden = new Set<string>()

  /** Hides or shows an instance (it stays placed; only drawing skips it). */
  setHidden(key: string, hidden: boolean): void {
    if (hidden) this.hidden.add(key)
    else this.hidden.delete(key)
  }

  get stats(): { models: number; placed: number; drawn: number; loading: number; animated: number; emitters: number } {
    let loading = 0
    for (const g of this.groups.values()) if (g.state === 'loading') loading++
    return {
      models: this.groups.size,
      placed: this.instances.size,
      drawn: this.visibleCount,
      loading,
      animated: this.animated.size,
      emitters: this.emitting.size
    }
  }

  /**
   * Picks what to draw for this camera position. A pass over every model starts when the
   * camera has moved 8 yards, turned through half the view cone's margin, or models came and
   * went, and runs a few milliseconds per frame until it's done, so flying never stalls on it.
   * Without a cone everything around the camera is drawn.
   */
  update(camera: Vector3, viewDistance: number, cone?: ViewCone, budgetMs = UPDATE_BUDGET_MS): void {
    this.lastCamera.copy(camera)
    this.lastViewDistance = viewDistance
    if (cone) {
      this.viewLook.copy(cone.look)
      this.viewAngle = cone.halfAngle
    } else this.viewAngle = Math.PI
    if (!this.pass.length) {
      const turned = cone ? cone.look.dot(this.passLook) < this.turnLimit : false
      if (!this.dirty && !turned && this.passFrom.distanceToSquared(camera) < 8 * 8) return
      // Flying fast, with models coming in, there'd be one after the other. Turning can't wait: it would show gaps.
      const now = performance.now()
      if (!turned && now - this.passAt < PASS_EVERY_MS) return
      this.passAt = now
      this.dirty = false
      this.passFrom.copy(camera)
      if (cone) {
        const wide = Math.min(Math.PI, cone.halfAngle * CONE_WIDEN)
        this.passLook.copy(cone.look)
        this.coneLook.copy(cone.look)
        this.coneAngle = wide
        this.turnLimit = Math.cos((wide - cone.halfAngle) / 2)
      } else {
        this.coneAngle = Math.PI
        this.turnLimit = -2
      }
      this.pass = [...this.groups.values()]
      this.animated.clear()
      this.emitterCandidates.clear()
    }
    const deadline = performance.now() + budgetMs
    let any = false
    while (this.pass.length && performance.now() < deadline) {
      const group = this.pass.pop()!
      if (group.state === 'removed') continue
      this.updateGroup(group, camera, viewDistance)
      any = true
    }
    if (!this.pass.length) {
      let drawn = 0
      for (const g of this.groups.values()) drawn += g.drawn
      this.visibleCount = drawn
      if (any) this.pickEmitters()
    }
    if (any) this.changed()
  }

  /**
   * Poses the models in view (a few per frame, within `budgetMs`) and runs the emitters near
   * the camera. Returns true when anything moved, so the view knows to draw again.
   */
  animate(now: number, dt: number, budgetMs: number): boolean {
    const deadline = performance.now() + budgetMs
    let moved = false
    for (const [animator, step] of this.animated) {
      if (performance.now() > deadline) break
      if (animator.update(now, step)) moved = true
    }
    if (this.emitting.size) {
      const elapsed = now - this.start
      const camera = this.lastCamera
      const look = this.viewLook
      // A little past the view's corners, so particles at the edge don't blink.
      const angle = this.viewAngle * 1.1
      this.particleBatches.begin(this.view)
      for (const [inst, running] of this.emitting) {
        const dx = inst.x - camera.x
        const dy = inst.y - camera.y
        const dz = inst.z - camera.z
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
        // Out of view: no new particles (the GPU finishes the ones in flight).
        if (angle < Math.PI && d > inst.r) {
          if (sphereOutsideCone(dx, dy, dz, d, inst.r, look.x, look.y, look.z, angle)) {
            running.wait = 0
            continue
          }
        }
        // Small on screen: spawn every 2nd or 4th frame (for the time gone by).
        const size = (inst.r + 1) / Math.max(d, 1)
        const every = size > 0.05 ? 1 : size > 0.02 ? 2 : 4
        running.wait = Math.min(0.25, running.wait + dt)
        running.tick = (running.tick + 1) % every
        const simulate = running.tick === 0
        const { system, asset } = running
        const model = asset.model
        system.update(
          simulate ? running.wait : 0,
          sequenceTime(model, model.animation, elapsed),
          elapsed,
          model.animation,
          simulate ? this.emitterBones(inst, running) : running.bones,
          inst.world,
          this.view,
          simulate
        )
        if (simulate) running.wait = 0
      }
      this.particleBatches.end()
      moved = true
    }
    return moved
  }

  clear(): void {
    for (const key of [...this.instances.keys()]) {
      const inst = this.instances.get(key)
      if (inst) inst.refs = 1
      this.remove(key)
    }
    this.pass = []
  }

  private updateGroup(group: DoodadGroup, camera: Vector3, viewDistance: number): void {
    const asset = group.state === 'ready' ? group.asset : null
    // Still draws go into the layer's batches; the rest is drawn instanced.
    const parts = asset?.parts?.length ? asset.parts : null
    const instanced = asset?.instanced ?? null
    if (asset && instanced && (!group.mesh || group.capacity < group.instances.length))
      this.makeMesh(group, asset, instanced)
    const mesh = instanced ? group.mesh : null
    const array = mesh ? (mesh.instanceMatrix.array as Float32Array) : null
    const cx = camera.x
    const cy = camera.y
    const cz = camera.z
    const culling = this.coneAngle < Math.PI
    const lx = this.coneLook.x
    const ly = this.coneLook.y
    const lz = this.coneLook.z
    const coneAngle = this.coneAngle
    const emits = !!asset?.model.particles?.length
    const drawable = !!(array || parts)
    const near = this.near
    const detail = this.detail
    const smallest = PARTICLE_MIN_SIZE / Math.max(this.effects, 0.05)
    const { instances, spheres, shown, written } = group
    const hidden = this.hidden.size ? this.hidden : null
    let nearest = Infinity
    let biggest = 0
    let n = 0
    // Whether the mesh has to be written again: other instances than last time, or one that moved.
    let changed = group.stale
    for (let i = 0; i < instances.length; i++) {
      const at = i * 4
      const dx = spheres[at]! - cx
      const dy = spheres[at + 1]! - cy
      const dz = spheres[at + 2]! - cz
      const r = spheres[at + 3]!
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (d < nearest) nearest = d
      const visible =
        drawable &&
        d - r <= doodadReach(r, viewDistance, near, detail) &&
        // Outside the cone: the angle to its centre less the angle its bounding sphere spans.
        !(culling && d > r && sphereOutsideCone(dx, dy, dz, d, r, lx, ly, lz, coneAngle)) &&
        !hidden?.has(instances[i]!.key)
      if (parts && visible !== (shown[i] === 1)) {
        const inst = instances[i]!
        inst.parts ??= this.still.add(parts, inst.matrix)
        this.still.show(parts, inst.parts, visible)
        shown[i] = visible ? 1 : 0
      }
      if (!visible) continue
      if (array) {
        if (changed || written[n] !== i) {
          changed = true
          written[n] = i
          array.set(instances[i]!.matrix, n * 16)
        }
      }
      n++
      const size = (r + 1) / Math.max(d, 1)
      if (size > biggest) biggest = size
      if (emits && d < PARTICLE_RANGE && size >= smallest)
        this.emitterCandidates.set(instances[i]!, { asset: asset!, size })
    }
    group.nearest = nearest
    group.drawn = n
    if (group.state === 'idle' && nearest < Math.min(viewDistance, DOODAD_LOAD_DISTANCE * Math.max(1, detail)))
      this.load(group)
    // Posed 30 times a second when big on screen; 15 or 7.5 when all its copies are small.
    if (asset && n && asset.animator) {
      const step = biggest > 0.05 ? ANIMATE_STEP_MS : biggest > 0.015 ? ANIMATE_STEP_MS * 2 : ANIMATE_STEP_MS * 4
      this.animated.set(asset.animator, Math.min(step, this.animated.get(asset.animator) ?? Infinity))
    }
    if (!mesh) return
    mesh.count = n
    mesh.visible = n > 0
    group.stale = false
    if (!changed || !n) return
    mesh.instanceMatrix.clearUpdateRanges()
    mesh.instanceMatrix.addUpdateRange(0, n * 16)
    mesh.instanceMatrix.needsUpdate = true
  }

  /** The bones an instance's emitters follow: billboards turned to the camera for this instance. */
  private emitterBones(inst: DoodadInstance, running: Emitting): Matrix4[] {
    const skeleton = running.asset.skeleton
    if (!skeleton) return []
    if (!skeleton.hasBillboards) return skeleton.matrices
    const toModel = this.tempMatrix.copy(inst.world).invert()
    this.view.updateMatrixWorld()
    const eye = this.temp.setFromMatrixPosition(this.view.matrixWorld).applyMatrix4(toModel)
    const up = this.tempUp.setFromMatrixColumn(this.view.matrixWorld, 1).transformDirection(toModel)
    return faceCamera(skeleton, running.asset.model, eye, up, running.bones)
  }

  /** Runs emitters on the candidates that look biggest (up to the limit) and stops the rest. */
  private pickEmitters(): void {
    const chosen = [...this.emitterCandidates]
      .sort((a, b) => b[1].size - a[1].size)
      .slice(0, Math.round(PARTICLE_LIMIT * this.effects))
    const keep = new Set(chosen.map(([inst]) => inst))
    for (const inst of [...this.emitting.keys()]) if (!keep.has(inst)) this.stopEmitter(inst)
    for (const [inst, { asset }] of chosen) {
      if (this.emitting.has(inst)) continue
      const system = new ParticleSystem(
        asset.model,
        (index) => asset.particleTextures.get(index) ?? null,
        this.particleBatches
      )
      this.emitting.set(inst, { system, asset, bones: [], wait: 0, tick: 0 })
    }
  }

  private stopEmitter(inst: DoodadInstance): void {
    const running = this.emitting.get(inst)
    if (!running) return
    running.system.dispose()
    this.emitting.delete(inst)
    // Its particles are hidden through the frame table; upload it now if nothing else will.
    if (!this.emitting.size) this.particleBatches.end()
  }

  /** The instance's bounding sphere in the world, from the model's. */
  private bound(inst: DoodadInstance, asset: ModelAsset): void {
    const c = this.temp.copy(asset.center).applyMatrix4(this.tempMatrix.fromArray(inst.matrix))
    inst.x = c.x
    inst.y = c.y
    inst.z = c.z
    inst.r = asset.radius * inst.scale
    this.noteSphere(inst)
  }

  /** Copies an instance's sphere to where the passes read it. */
  private noteSphere(inst: DoodadInstance): void {
    const { spheres } = inst.group
    const at = inst.index * 4
    spheres[at] = inst.x
    spheres[at + 1] = inst.y
    spheres[at + 2] = inst.z
    spheres[at + 3] = inst.r
  }

  private load(group: DoodadGroup): void {
    group.state = 'loading'
    void this.assets
      .m2(group.ref, () => group.nearest)
      .then((asset) => {
        if (group.state !== 'loading') return // removed meanwhile
        group.asset = asset
        group.state = asset ? 'ready' : 'failed'
        if (asset) for (const inst of group.instances) this.bound(inst, asset)
        if (asset) for (const inst of [...group.instances]) this.attachCarried(inst)
        this.dirty = true
        this.changed()
      })
  }

  private makeMesh(group: DoodadGroup, asset: ModelAsset, geometry: BufferGeometry): void {
    if (group.mesh) {
      this.root.remove(group.mesh)
      group.mesh.dispose()
    }
    let capacity = 4
    while (capacity < group.instances.length) capacity *= 2
    const mesh = new InstancedMesh(geometry, asset.materials, capacity)
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.count = 0
    group.mesh = mesh
    group.capacity = capacity
    group.written = new Int32Array(capacity)
    group.stale = true
    this.root.add(mesh)
  }
}

// ── WMOs ─────────────────────────────────────────────────────────────

interface WmoInstance {
  placement: WmoPlacement
  refs: number
  /** Removes its liquid from the scene. */
  removeLiquid: (() => void) | null
  state: 'idle' | 'loading' | 'ready' | 'failed' | 'removed'
  mesh: Mesh | null
  asset: WmoAsset | null
  doodads: string[]
  /** Its doodads still to be placed (indices into the WMO's list). */
  waiting: number[]
  center: Vector3
  radius: number
}

export class WmoLayer {
  readonly root = new Group()
  private readonly instances = new Map<number, WmoInstance>()
  private readonly temp = new Vector3()

  constructor(
    private readonly assets: ModelAssets,
    private readonly doodads: DoodadLayer,
    /** The camera position (kept up to date by the view), for load order. */
    private readonly camera: Vector3,
    private readonly changed: () => void,
    /** Puts a WMO's liquid (WMO space, placed by `matrix`) on screen; returns how to take it off. */
    private readonly addLiquid: (liquid: LiquidMesh, matrix: Matrix4) => () => void
  ) {
    this.root.name = 'wmos'
  }

  add(placement: WmoPlacement): void {
    const found = this.instances.get(placement.uniqueId)
    if (found) {
      found.refs++
      return
    }
    const min = new Vector3(...placement.min)
    const max = new Vector3(...placement.max)
    this.instances.set(placement.uniqueId, {
      placement,
      refs: 1,
      removeLiquid: null,
      state: 'idle',
      mesh: null,
      asset: null,
      doodads: [],
      waiting: [],
      center: min.clone().add(max).multiplyScalar(0.5),
      radius: Math.max(1, min.distanceTo(max) / 2)
    })
    this.settled = false
  }

  remove(uniqueId: number): void {
    const inst = this.instances.get(uniqueId)
    if (!inst || --inst.refs > 0) return
    this.instances.delete(uniqueId)
    if (inst.mesh) this.root.remove(inst.mesh)
    inst.waiting = []
    this.filling.delete(inst)
    inst.removeLiquid?.()
    for (const key of inst.doodads) this.doodads.remove(key)
    if (inst.state !== 'idle') this.assets.releaseWmo(inst.placement.path)
    inst.state = 'removed'
  }

  /**
   * Places a WMO somewhere else (edit mode): the same uniqueId with a new matrix, bounds or doodad set. Its geometry
   * stays loaded; its doodads and liquid are placed again. False when it isn't placed.
   */
  move(placement: WmoPlacement): boolean {
    const inst = this.instances.get(placement.uniqueId)
    if (!inst) return false
    const pathChanged = inst.placement.path.toLowerCase() !== placement.path.toLowerCase()
    if (pathChanged) {
      const refs = inst.refs
      inst.refs = 1
      this.remove(placement.uniqueId)
      this.add(placement)
      this.instances.get(placement.uniqueId)!.refs = refs
      this.changed()
      return true
    }
    const sameSet = inst.placement.doodadSet === placement.doodadSet
    inst.placement = placement
    this.settled = false
    const min = new Vector3(...placement.min)
    const max = new Vector3(...placement.max)
    inst.center = min.clone().add(max).multiplyScalar(0.5)
    inst.radius = Math.max(1, min.distanceTo(max) / 2)
    if (inst.state === 'ready' && inst.asset && inst.mesh) {
      const matrix = new Matrix4().fromArray(placement.matrix)
      inst.mesh.matrix.copy(matrix)
      inst.mesh.matrixWorldNeedsUpdate = true
      inst.removeLiquid?.()
      inst.removeLiquid = inst.asset.wmo.liquid ? this.addLiquid(inst.asset.wmo.liquid, matrix) : null
      if (sameSet) {
        // The furniture goes along where it is: it isn't taken out and placed again on every step of a drag.
        const list = inst.asset.wmo.doodads
        const local = new Matrix4()
        this.doodads.together(() => {
          for (const key of inst.doodads) {
            const i = Number(key.slice(key.indexOf(':') + 1))
            this.doodads.move(key, local.fromArray(list.matrices, i * 16).premultiply(matrix).elements)
          }
        })
      } else {
        for (const key of inst.doodads) this.doodads.remove(key)
        inst.doodads = []
        this.furnish(inst, inst.asset)
      }
    }
    this.changed()
    return true
  }

  has(uniqueId: number): boolean {
    return this.instances.has(uniqueId)
  }

  /** Loads a placed WMO now, however far away it is (edit mode measures it). */
  want(uniqueId: number): void {
    const inst = this.instances.get(uniqueId)
    if (inst?.state === 'idle') this.load(inst)
  }

  /** A placed WMO's box in render space from its geometry (null until it is loaded, or when it isn't placed). */
  box(uniqueId: number): Box3 | null {
    const inst = this.instances.get(uniqueId)
    const geometry = inst?.mesh?.geometry
    if (!inst || !geometry) return null
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    return geometry.boundingBox!.clone().applyMatrix4(new Matrix4().fromArray(inst.placement.matrix))
  }

  /** The placed WMOs' meshes (loaded ones), by uniqueId: for picking. */
  meshes(): Map<number, Mesh> {
    const out = new Map<number, Mesh>()
    for (const [id, inst] of this.instances) if (inst.mesh) out.set(id, inst.mesh)
    return out
  }

  get stats(): { placed: number; loading: number } {
    let loading = 0
    for (const i of this.instances.values()) if (i.state === 'loading') loading++
    return { placed: this.instances.size, loading }
  }

  /** WMOs not drawn (edit mode's Hide), by uniqueId; their doodads are hidden with them. */
  private readonly hidden = new Set<number>()

  setHidden(uniqueId: number, hidden: boolean): void {
    if (hidden) this.hidden.add(uniqueId)
    else this.hidden.delete(uniqueId)
    const inst = this.instances.get(uniqueId)
    for (const key of inst?.doodads ?? []) this.doodads.setHidden(key, hidden || !this.doodadsShown)
    if (inst?.mesh) inst.mesh.visible = !hidden
  }

  /** The models inside WMOs (furniture, lamps…) are drawn (the WMO doodads layer). */
  private doodadsShown = true

  setDoodadsShown(shown: boolean): void {
    if (shown === this.doodadsShown) return
    this.doodadsShown = shown
    for (const inst of this.instances.values()) {
      const hidden = !shown || this.hidden.has(inst.placement.uniqueId)
      for (const key of inst.doodads) this.doodads.setHidden(key, hidden)
    }
    this.changed()
  }

  isHidden(uniqueId: number): boolean {
    return this.hidden.has(uniqueId)
  }

  /** Every WMO's bounds, for placing the camera on maps that are only a WMO. */
  bounds(): { center: Vector3; radius: number }[] {
    return [...this.instances.values()].map((i) => ({ center: i.center, radius: i.radius }))
  }

  /** The WMOs whose doodads are still being placed. */
  private readonly filling = new Set<WmoInstance>()
  /** Nothing was added or moved since the last update, which was for this camera place and view distance. */
  private settled = false
  private readonly updatedAt = new Vector3(Infinity, 0, 0)
  private updatedReach = 0

  /** Stretches how far WMOs are drawn (1: as usual). */
  set detail(detail: number) {
    if (detail !== this._detail) this.settled = false
    this._detail = detail
  }
  private _detail = 1

  /** WMOs still taking in their doodads. */
  get busy(): number {
    return this.filling.size
  }

  update(viewDistance: number): void {
    this.fill(FILL_BUDGET_MS)
    if (this.settled && this.updatedReach === viewDistance && this.updatedAt.distanceToSquared(this.camera) < 1) return
    this.settled = true
    this.updatedAt.copy(this.camera)
    this.updatedReach = viewDistance
    for (const inst of this.instances.values()) {
      const distance = this.temp.copy(inst.center).distanceTo(this.camera) - inst.radius
      if (inst.state === 'idle' && distance < viewDistance) this.load(inst)
      if (inst.mesh)
        inst.mesh.visible =
          !this.hidden.has(inst.placement.uniqueId) && distance < wmoReach(inst.radius, viewDistance, this._detail)
    }
  }

  clear(): void {
    for (const [id, inst] of [...this.instances]) {
      inst.refs = 1
      this.remove(id)
    }
  }

  /** Places doodads that wait, for so many milliseconds: a city has thousands. */
  private fill(budgetMs: number): void {
    if (!this.filling.size) return
    const deadline = performance.now() + budgetMs
    for (const inst of this.filling) {
      const list = inst.asset!.wmo.doodads
      const placement = new Matrix4().fromArray(inst.placement.matrix)
      const local = new Matrix4()
      const id = inst.placement.uniqueId
      const hidden = this.hidden.has(id) || !this.doodadsShown
      while (inst.waiting.length) {
        const i = inst.waiting.pop()!
        const key = `w${id}:${i}`
        this.doodads.add(
          key,
          list.paths[list.models[i]!]!,
          local.fromArray(list.matrices, i * 16).premultiply(placement)
        )
        inst.doodads.push(key)
        if (hidden) this.doodads.setHidden(key, true)
        if (inst.waiting.length % 16 === 0 && performance.now() > deadline) break
      }
      if (inst.waiting.length) return this.changed()
      this.filling.delete(inst)
    }
    this.changed()
  }

  private load(inst: WmoInstance): void {
    inst.state = 'loading'
    const priority = (): number => Math.max(0, inst.center.distanceTo(this.camera) - inst.radius)
    void this.assets.wmo(inst.placement.path, priority).then((asset) => {
      if (inst.state !== 'loading') return
      if (!asset) {
        inst.state = 'failed'
        return
      }
      inst.state = 'ready'
      inst.asset = asset
      this.settled = false
      this.show(inst, asset)
      this.changed()
    })
  }

  /** Puts a loaded WMO on screen at its placement: the mesh, its liquid and the doodads of its sets. */
  private show(inst: WmoInstance, asset: WmoAsset): void {
    const mesh = new Mesh(asset.geometry, asset.materials)
    mesh.matrixAutoUpdate = false
    mesh.matrix.fromArray(inst.placement.matrix)
    mesh.matrixWorldNeedsUpdate = true
    inst.mesh = mesh
    this.root.add(mesh)
    const placement = new Matrix4().fromArray(inst.placement.matrix)
    if (asset.wmo.liquid) inst.removeLiquid = this.addLiquid(asset.wmo.liquid, placement)
    this.furnish(inst, asset)
  }

  /** Has the doodads of a WMO's sets placed (a few milliseconds' worth each frame, see fill). */
  private furnish(inst: WmoInstance, asset: WmoAsset): void {
    inst.waiting = []
    // Doodads of set 0 (always) and of the set the placement picks.
    const sets = new Set([0, inst.placement.doodadSet])
    for (const s of sets) {
      const set = asset.wmo.doodadSets[s]
      if (!set) continue
      const list = asset.wmo.doodads
      for (let i = set.start; i < Math.min(set.start + set.count, list.models.length); i++) {
        if (list.paths[list.models[i]!]) inst.waiting.push(i)
      }
    }
    if (inst.waiting.length) this.filling.add(inst)
  }
}
