import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  CustomBlending,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  DstColorFactor,
  FrontSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Material,
  Matrix4,
  Matrix3,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshMatcapMaterial,
  NormalBlending,
  PerspectiveCamera,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SrcColorFactor,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  ZeroFactor
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type {
  BoneTracks,
  M2Animation,
  M2Batch,
  M2Model,
  ModelScene,
  SceneModel,
  TextureData,
  TextureRef
} from '@shared/model'
import { h } from '../../lib/dom'
import { CALM_FRAME_MS, frameLoop, HIDDEN_FRAME_MS } from '../../lib/frame-loop'
import { makeAdditive } from './blending'
import { addSecondLayer } from './layers'
import { ParticleSystem } from './particles'
import { faceCamera, Skeleton, skin } from './skeleton'
import { sample, sequenceTime, trackTime } from './tracks'

/** Decoded textures, shared by every view; kept for the most recently used ones. */
const textureCache = new Map<string, Promise<TextureData | null>>()

export function loadTexture(path: string): Promise<TextureData | null> {
  const key = path.toLowerCase()
  let hit = textureCache.get(key)
  if (hit) {
    textureCache.delete(key)
  } else {
    hit = window.api.client.texture(path).catch(() => null)
  }
  textureCache.set(key, hit)
  while (textureCache.size > 300) textureCache.delete(textureCache.keys().next().value!)
  return hit
}

const animationCache = new Map<string, Promise<M2Animation | null>>()

function loadAnimation(model: M2Model, sequence: number): Promise<M2Animation | null> {
  const key = `${model.path.toLowerCase()}#${sequence}`
  let hit = animationCache.get(key)
  if (!hit) {
    hit = window.api.client.animation(model.path, sequence).catch(() => null)
    animationCache.set(key, hit)
    while (animationCache.size > 200) animationCache.delete(animationCache.keys().next().value!)
  }
  return hit
}

/** A batch whose color, transparency or texture coordinates animate. */
interface AnimatedBatch {
  batch: M2Batch
  material: Material & { color?: Color; map?: DataTexture | null }
  baseOpacity: number
  /** The second texture, when its coordinates animate. */
  map2?: DataTexture
}

interface Instance {
  scene: SceneModel
  group: Group
  mesh: Mesh
  geometry: BufferGeometry
  skeleton: Skeleton
  /** Bone matrices with billboards turned to the camera (the skeleton's own when it has none). */
  bones: Matrix4[]
  positions: Float32Array
  normals: Float32Array
  /** The playing sequence's tracks (null: none). */
  animation: M2Animation | null
  particles: ParticleSystem | null
  animatedBatches: AnimatedBatch[]
}

/** The client’s models are Z-up and face +X; the view is Y-up and looks down -Z: (x, y, z) → (y, z, x). */
const CLIENT_TO_VIEW = new Matrix4().set(0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1)
/** Turns a standalone item 90° to the right around the vertical axis (the side facing the camera moves right). */
const TURN_RIGHT = new Matrix4().set(0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1)

/** A three.js view of a ModelScene: orbit with the mouse, plays an animation. */
export class ModelViewer {
  readonly el: HTMLElement
  protected readonly renderer: WebGLRenderer
  protected readonly scene = new Scene()
  protected readonly camera = new PerspectiveCamera(35, 1, 0.01, 1000)
  protected readonly controls: OrbitControls
  private readonly root = new Group()
  private instances: Instance[] = []
  private textures: DataTexture[] = []
  private materials: Material[] = []
  private animationStart = 0
  private shownAt = 0
  private version = 0
  private readonly resize: ResizeObserver
  private readonly attach = new Matrix4()
  private readonly billboardInverse = new Matrix4()
  private readonly billboardEye = new Vector3()
  private readonly billboardUp = new Vector3()
  private lastFrame = 0
  private readonly uvMatrix = new Matrix3()
  private readonly uvQuat = new Quaternion()
  private readonly uvVec = new Vector3()

  constructor() {
    const canvas = h('canvas', { class: 'model-canvas' })
    this.el = h('div', { class: 'model-view' }, canvas)
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(window.devicePixelRatio)
    // Shader errors are only worth waiting for the driver while developing.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV
    this.renderer.setClearColor(new Color(0x000000), 0)
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.15
    this.controls.autoRotateSpeed = 1.5

    this.root.matrixAutoUpdate = false
    this.root.matrix.copy(CLIENT_TO_VIEW)
    this.scene.add(this.root)
    this.scene.add(new AmbientLight(0xffffff, 1.4))
    const key = new DirectionalLight(0xffffff, 1.6)
    key.position.set(2, 3, 4)
    const fill = new DirectionalLight(0xb0c0ff, 0.5)
    fill.position.set(-3, 1, -2)
    this.scene.add(key, fill)

    this.resize = new ResizeObserver(() => this.fitSize())
    this.resize.observe(this.el)
    this.stopFrames = frameLoop((now) => this.frame(now))
  }

  /** Camera distance when a model is framed: 1 fills the view, higher starts further out. */
  zoomOut = 1

  set autoRotate(on: boolean) {
    this.controls.autoRotate = on
  }

  /** Root model's animations, for the picker. */
  sequences(): M2Model['sequences'] {
    return this.instances[0]?.scene.model.sequences ?? []
  }

  /** Shows a scene; resolves once its textures are in. */
  async show(scene: ModelScene, keepCamera = false): Promise<void> {
    const version = ++this.version
    const textures = await Promise.all(
      scene.models.map(async (m) => {
        const entries = await Promise.all(
          Object.entries(m.textures).map(async ([slot, ref]) => [Number(slot), await this.texture(ref)] as const)
        )
        return new Map(entries)
      })
    )
    if (version !== this.version) return
    this.clear()
    scene.models.forEach((model, i) => this.addModel(model, textures[i]!))
    this.animationStart = this.shownAt = performance.now()
    this.pose(0, 0)
    this.root.matrix.copy(scene.upright ? TURN_RIGHT.clone().multiply(this.uprightMatrix()) : CLIENT_TO_VIEW)
    this.root.matrixWorldNeedsUpdate = true
    this.scene.background = null
    if (!keepCamera) this.frameCamera()
  }

  /** Plays one of the root model's sequences (index into sequences()). */
  async playAnimation(sequence: number): Promise<void> {
    const root = this.instances[0]
    if (!root) return
    const version = this.version
    const animation = await loadAnimation(root.scene.model, sequence)
    if (version !== this.version) return
    root.skeleton.setAnimation(animation)
    root.animation = animation
    this.animationStart = performance.now()
  }

  clear(): void {
    for (const i of this.instances) {
      i.geometry.dispose()
      i.particles?.dispose()
      if (i.particles) this.scene.remove(i.particles.root)
    }
    for (const t of this.textures) t.dispose()
    for (const m of this.materials) m.dispose()
    this.root.clear()
    this.instances = []
    this.textures = []
    this.materials = []
  }

  /** Draws the shown scene once and returns it as an image. */
  snapshot(): string {
    this.fitSize()
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    return this.renderer.domElement.toDataURL('image/webp', 0.85)
  }

  /** The same for the lists' many pictures: the shaders and the image file are made in the background. */
  async thumbnail(): Promise<string> {
    this.fitSize()
    this.controls.update()
    await this.renderer.compileAsync(this.scene, this.camera)
    this.renderer.render(this.scene, this.camera)
    const picture = await new Promise<Blob | null>((resolve) =>
      this.renderer.domElement.toBlob(resolve, 'image/webp', 0.85)
    )
    if (!picture) throw new Error('The picture could not be made.')
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(picture)
    })
  }

  /** Puts the camera inside the model (a sky dome) looking at the horizon and up, over a plain night blue. */
  lookAround(): void {
    this.camera.fov = 60
    this.camera.near = 0.01
    this.camera.updateProjectionMatrix()
    this.camera.position.set(0, 0, 0)
    this.controls.minDistance = 0
    this.controls.target.set(0, 0.0035, -0.01)
    this.controls.update()
    this.scene.background = new Color(0x1c2b45)
  }

  resetCamera(): void {
    this.frameCamera()
  }

  dispose(): void {
    this.version++
    this.stopFrames()
    this.resize.disconnect()
    this.clear()
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  // ── Building ─────────────────────────────────────────────────────

  private async texture(ref: TextureRef): Promise<TextureData | null> {
    return 'data' in ref ? ref.data : loadTexture(ref.path)
  }

  private addModel(scene: SceneModel, textures: Map<number, TextureData | null>): void {
    const model = scene.model
    const geometry = new BufferGeometry()
    const positions = new Float32Array(model.positions)
    const normals = new Float32Array(model.normals)
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3))
    geometry.setAttribute('uv', new BufferAttribute(model.uvs, 2))
    if (model.uvs2) geometry.setAttribute('m2uv2', new BufferAttribute(model.uvs2, 2))
    geometry.setIndex(new BufferAttribute(model.indices, 1))

    const visible = scene.geosets ? new Set(scene.geosets) : null
    const made = new Map<number, DataTexture>()
    const materials: Material[] = []
    const animatedBatches: AnimatedBatch[] = []
    const batches = model.batches
      .map((b, order) => ({ b, order }))
      .filter(({ b }) => {
        const sub = model.submeshes[b.submesh]
        return sub && b.opacity > 0.01 && (!visible || visible.has(sub.id))
      })
      .sort((x, y) => x.b.priority - y.b.priority || x.order - y.order)
    /**
     * The texture for a slot. With `fromBrightness`, a texture without alpha gets alpha from
     * its brightness, so its black background disappears (effect textures meant for blending).
     */
    const textureOf = (index: number, fromBrightness: boolean): DataTexture | null => {
      const data = textures.get(index)
      if (!data) return null
      const derive = fromBrightness && isOpaque(data)
      const key = derive ? -1 - index : index
      let texture = made.get(key)
      if (!texture) {
        texture = this.makeTexture(derive ? alphaFromBrightness(data) : data, model.textures[index]?.flags ?? 0)
        made.set(key, texture)
      }
      return texture
    }
    for (const { b } of batches) {
      const sub = model.submeshes[b.submesh]!
      let map = b.texture >= 0 ? textureOf(b.texture, !!scene.effect && b.blend >= 1 && b.blend <= 2) : null
      geometry.addGroup(sub.start, sub.count, materials.length)
      const animatedUv = (b.uvAnim ?? -1) >= 0 && hasUvTracks(model, b.uvAnim!)
      // Animated texture coordinates need a texture of their own (same pixels, own transform).
      if (animatedUv && map) {
        map = map.clone()
        map.matrixAutoUpdate = false
        map.needsUpdate = true
        this.textures.push(map)
      }
      const material = this.makeMaterial(b, map, hasAlphaTracks(model, b))
      // A second texture multiplied in (environment-mapped second layers are left out).
      let map2: DataTexture | null = null
      const animatedUv2 = (b.uvAnim2 ?? -1) >= 0 && hasUvTracks(model, b.uvAnim2!)
      if ((b.texture2 ?? -1) >= 0 && map) {
        map2 = textureOf(b.texture2!, false)
        if (map2) {
          // Its own copy: the shader reads its transform (animated or identity).
          map2 = map2.clone()
          map2.matrixAutoUpdate = false
          map2.needsUpdate = true
          this.textures.push(map2)
          addSecondLayer(material, map2, b.uvSet2 ?? 0, b.shader ?? 0)
        }
      }
      materials.push(material)
      if (animatedUv || animatedUv2 || hasAlphaTracks(model, b) || hasColorTracks(model, b)) {
        animatedBatches.push({
          batch: b,
          material,
          baseOpacity: material.opacity,
          ...(animatedUv2 && map2 ? { map2 } : {})
        })
      }
    }

    const mesh = new Mesh(geometry, materials)
    mesh.frustumCulled = false
    const group = new Group()
    group.matrixAutoUpdate = false
    group.add(mesh)
    if (scene.placement) group.matrix.fromArray(scene.placement)
    else if (scene.scale !== 1) group.matrix.makeScale(scene.scale, scene.scale, scene.scale)
    this.root.add(group)
    const skeleton = new Skeleton(model)
    skeleton.setAnimation(model.animation)

    let particles: ParticleSystem | null = null
    if (model.particles?.length) {
      // Additive particles hide black on their own; blended ones need alpha.
      particles = new ParticleSystem(model, (index, blend) => textureOf(index, blend <= 2))
      this.scene.add(particles.root)
    }
    this.instances.push({
      scene,
      group,
      mesh,
      geometry,
      skeleton,
      bones: skeleton.matrices,
      positions,
      normals,
      animation: model.animation,
      particles,
      animatedBatches
    })
  }

  private makeTexture(data: TextureData, flags: number): DataTexture {
    const texture = new DataTexture(data.rgba, data.width, data.height, RGBAFormat)
    texture.colorSpace = SRGBColorSpace
    texture.wrapS = flags & 1 ? RepeatWrapping : ClampToEdgeWrapping
    texture.wrapT = flags & 2 ? RepeatWrapping : ClampToEdgeWrapping
    texture.generateMipmaps = true
    texture.minFilter = LinearMipmapLinearFilter
    texture.magFilter = LinearFilter
    texture.anisotropy = 4
    texture.needsUpdate = true
    this.textures.push(texture)
    return texture
  }

  private makeMaterial(b: M2Batch, map: DataTexture | null, animatedAlpha = false): Material {
    const side = b.flags & 0x4 ? DoubleSide : FrontSide
    const common = { map, side, color: map ? 0xffffff : 0x9aa0aa }
    let material: Material
    if (b.envMap && map) material = new MeshMatcapMaterial({ matcap: map, side })
    else if (b.flags & 0x1) material = new MeshBasicMaterial(common)
    else material = new MeshLambertMaterial(common)

    material.opacity = b.opacity
    switch (b.blend) {
      case 0:
        break
      case 1:
        material.alphaTest = 0.5
        break
      case 2:
        material.transparent = true
        material.blending = NormalBlending
        material.depthWrite = false
        break
      case 3:
      case 4:
        makeAdditive(material)
        break
      case 5:
      case 6:
        material.transparent = true
        material.blending = CustomBlending
        material.blendSrc = DstColorFactor
        material.blendDst = b.blend === 5 ? ZeroFactor : SrcColorFactor
        material.depthWrite = false
        break
    }
    if (b.opacity < 1 || animatedAlpha) material.transparent = true
    if (b.flags & 0x10) material.depthWrite = false
    // Two-sided blended batches in one pass, as the client (and the map) draw them.
    material.forceSinglePass = true
    this.materials.push(material)
    return material
  }

  // ── Frames ───────────────────────────────────────────────────────

  private readonly stopFrames: () => void

  /** One frame; returns how long to rest before the next (see frameLoop). */
  private frame(now: number): number {
    if (!this.el.isConnected || !this.el.clientWidth) return HIDDEN_FRAME_MS
    const begun = performance.now()
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0
    this.lastFrame = now
    // Billboards turn with the camera, so their models are posed every frame too.
    if (this.instances.some((i) => i.skeleton.animated || i.skeleton.hasBillboards)) {
      this.pose(now - this.animationStart, now - this.shownAt, false)
    }
    this.animateEffects(now, dt)
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.drawn()
    return Math.max(0, CALM_FRAME_MS - (performance.now() - begun))
  }

  /** After every frame: for a view that lays something over the model. */
  protected drawn(): void {}

  /** Particles, and batches whose color, transparency or texture coordinates animate. */
  private animateEffects(now: number, dt: number): void {
    const global = now - this.shownAt
    let world = false
    for (const inst of this.instances) {
      const model = inst.scene.model
      const time = sequenceTime(model, inst.animation, now - this.animationStart)
      for (const a of inst.animatedBatches) this.animateBatch(model, inst.animation, a, time, global)
      if (inst.particles) {
        if (!world) {
          this.scene.updateMatrixWorld()
          this.camera.updateMatrixWorld()
          world = true
        }
        inst.particles.update(dt, time, global, inst.animation, inst.bones, inst.group.matrixWorld, this.camera)
      }
    }
  }

  private animateBatch(
    model: M2Model,
    animation: M2Animation | null,
    a: AnimatedBatch,
    time: number,
    global: number
  ): void {
    const pick = <T>(list: (extra: NonNullable<M2Model['globalExtra']>) => T | undefined): T | undefined =>
      (animation?.extra ? list(animation.extra) : undefined) ??
      (model.globalExtra ? list(model.globalExtra) : undefined)
    const at = (track: { globalSequence: number } & Parameters<typeof sample>[0]): number =>
      trackTime(model, track, time, global)
    const b = a.batch
    let alpha = 1
    let touched = false
    if ((b.colorIndex ?? -1) >= 0) {
      const color = pick((e) => e.colors[b.colorIndex!]?.color)
      const alphaTrack = pick((e) => e.colors[b.colorIndex!]?.alpha)
      if (color && a.material.color) {
        a.material.color.setRGB(sample(color, at(color), 0), sample(color, at(color), 1), sample(color, at(color), 2))
      }
      if (alphaTrack) {
        alpha *= sample(alphaTrack, at(alphaTrack))
        touched = true
      }
    }
    if ((b.weightIndex ?? -1) >= 0) {
      const weight = pick((e) => e.weights[b.weightIndex!])
      if (weight) {
        alpha *= sample(weight, at(weight))
        touched = true
      }
    }
    if (touched) a.material.opacity = Math.max(0, Math.min(1, alpha))
    // Each part on its own: an animation can have an empty entry while the global sequence has the keys.
    const uvTracks = (i: number): BoneTracks => {
      const out: BoneTracks = {}
      const translation = pick((e) => e.uv[i]?.translation)
      const rotation = pick((e) => e.uv[i]?.rotation)
      const scale = pick((e) => e.uv[i]?.scale)
      if (translation) out.translation = translation
      if (rotation) out.rotation = rotation
      if (scale) out.scale = scale
      return out
    }
    const map = a.material.map
    if ((b.uvAnim ?? -1) >= 0 && map) this.animateUv(uvTracks(b.uvAnim!), map, at)
    if ((b.uvAnim2 ?? -1) >= 0 && a.map2) this.animateUv(uvTracks(b.uvAnim2!), a.map2, at)
  }

  /** Sets a texture's transform from an M2 texture animation at this moment. */
  private animateUv(
    tracks: NonNullable<M2Model['globalExtra']>['uv'][number] | undefined,
    map: DataTexture,
    at: (track: Parameters<typeof sample>[0]) => number
  ): void {
    if (!tracks) return
    let tx = 0
    let ty = 0
    let sx = 1
    let sy = 1
    let angle = 0
    if (tracks.translation) {
      tx = sample(tracks.translation, at(tracks.translation), 0)
      ty = sample(tracks.translation, at(tracks.translation), 1)
    }
    if (tracks.scale) {
      sx = sample(tracks.scale, at(tracks.scale), 0)
      sy = sample(tracks.scale, at(tracks.scale), 1)
    }
    if (tracks.rotation) {
      const t = at(tracks.rotation)
      this.uvQuat.set(
        sample(tracks.rotation, t, 0),
        sample(tracks.rotation, t, 1),
        sample(tracks.rotation, t, 2),
        sample(tracks.rotation, t, 3)
      )
      this.uvVec.set(1, 0, 0).applyQuaternion(this.uvQuat.normalize())
      angle = Math.atan2(this.uvVec.y, this.uvVec.x)
    }
    // uv' = T(t) · T(0.5) · R · S · T(-0.5)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    this.uvMatrix.set(
      cos * sx,
      -sin * sy,
      0.5 + tx - 0.5 * (cos * sx - sin * sy),
      sin * sx,
      cos * sy,
      0.5 + ty - 0.5 * (sin * sx + cos * sy),
      0,
      0,
      1
    )
    map.matrix.copy(this.uvMatrix)
  }

  /** Poses every model for a moment of its animation and places attached models. */
  private pose(time: number, global: number, all = true): void {
    for (const inst of this.instances) {
      if (!all && !inst.skeleton.animated && !inst.skeleton.hasBillboards) continue
      inst.skeleton.update(time, global)
      inst.bones = this.facedBones(inst)
      skin(inst.scene.model, inst.bones, inst.positions, inst.normals)
      inst.geometry.attributes.position!.needsUpdate = true
      inst.geometry.attributes.normal!.needsUpdate = true
    }
    for (const inst of this.instances) {
      const a = inst.scene.attach
      if (!a) continue
      const parent = this.instances[a.parent]
      const point = parent?.scene.model.attachments.find((p) => p.id === a.attachment)
      if (!parent || !point) continue
      const bone = parent.bones[point.bone]
      this.attach.makeTranslation(point.position[0], point.position[1], point.position[2])
      if (bone) this.attach.premultiply(bone)
      inst.group.matrix.copy(parent.group.matrix).multiply(this.attach)
      inst.group.matrixWorldNeedsUpdate = true
    }
  }

  /** The instance's bones with its billboards facing the camera (in the model's own space). */
  private facedBones(inst: Instance): Matrix4[] {
    if (!inst.skeleton.hasBillboards) return inst.skeleton.matrices
    this.camera.updateMatrixWorld()
    inst.mesh.updateWorldMatrix(true, false)
    const toModel = this.billboardInverse.copy(inst.mesh.matrixWorld).invert()
    const eye = this.billboardEye.setFromMatrixPosition(this.camera.matrixWorld).applyMatrix4(toModel)
    const up = this.billboardUp.setFromMatrixColumn(this.camera.matrixWorld, 1).transformDirection(toModel)
    return faceCamera(inst.skeleton, inst.scene.model, eye, up, inst.bones === inst.skeleton.matrices ? [] : inst.bones)
  }

  /**
   * For an item alone: if it's longest along the model's forward axis (swords, staves),
   * stand that axis upright with the head (+X) at the top.
   */
  private uprightMatrix(): Matrix4 {
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (const inst of this.instances) {
      const p = inst.positions
      for (let i = 0; i < p.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, p[i + k]!)
          max[k] = Math.max(max[k]!, p[i + k]!)
        }
      }
    }
    const size = [0, 1, 2].map((k) => max[k]! - min[k]!)
    if (!(size[0]! > size[2]! && size[0]! > size[1]!)) return CLIENT_TO_VIEW
    // Weapon heads (blade, axe head, staff top) always point along +X from the grip, even when
    // the shaft below the grip is longer (staves, polearms). (x, y, z) → (y, x, -z) puts +X up.
    return new Matrix4().set(0, 1, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1)
  }

  /** The box around what is drawn (particles not included), in view space. */
  protected drawnBox(): Box3 {
    // Only the vertices that are drawn: character models also hold hidden capes, robes…
    const box = new Box3()
    const point = new Vector3()
    this.root.updateMatrixWorld(true)
    for (const inst of this.instances) {
      const index = inst.scene.model.indices
      const p = inst.positions
      for (const g of inst.geometry.groups) {
        for (let k = g.start; k < g.start + g.count; k += 3) {
          const v = index[k]!
          box.expandByPoint(point.set(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!).applyMatrix4(inst.mesh.matrixWorld))
        }
      }
    }
    return box
  }

  protected frameCamera(): void {
    this.camera.fov = 35
    const box = this.drawnBox()
    const point = new Vector3()
    // Particle effects: where each emitter is and how far its particles go (most stay well inside).
    for (const inst of this.instances) {
      if (!inst.particles) continue
      for (const { at, reach } of inst.particles.extents(inst.scene.model, inst.bones, inst.animation)) {
        const center = at.applyMatrix4(inst.mesh.matrixWorld)
        box.expandByPoint(point.copy(center).addScalar(reach * 0.6))
        box.expandByPoint(point.copy(center).addScalar(-reach * 0.6))
      }
    }
    if (box.isEmpty()) box.set(new Vector3(-1, -1, -1), new Vector3(1, 1, 1))
    const center = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3())
    const radius = Math.max(size.length() / 2, 0.1)
    const distance = (radius / Math.sin(((this.camera.fov / 2) * Math.PI) / 180)) * this.zoomOut
    this.camera.near = distance / 100
    this.camera.far = distance * 100
    this.camera.position.set(center.x, center.y + radius * 0.15, center.z + distance * 0.95)
    this.camera.updateProjectionMatrix()
    this.controls.target.copy(center)
    this.controls.minDistance = radius * 0.2
    this.controls.maxDistance = distance * 6
    this.controls.update()
  }

  private fitSize(): void {
    const w = this.el.clientWidth
    const hgt = this.el.clientHeight
    if (!w || !hgt) return
    this.renderer.setSize(w, hgt, false)
    this.camera.aspect = w / hgt
    this.camera.updateProjectionMatrix()
  }
}

/** Whether a texture transform has keys in any animation or global sequence. */
function hasUvTracks(model: M2Model, index: number): boolean {
  const has = (t: M2Model['globalExtra']): boolean => {
    const u = t?.uv[index]
    return !!(u && (u.translation || u.rotation || u.scale))
  }
  return has(model.globalExtra) || has(model.animation?.extra)
}

function hasAlphaTracks(model: M2Model, b: M2Batch): boolean {
  const has = (t: M2Model['globalExtra']): boolean =>
    !!(
      ((b.colorIndex ?? -1) >= 0 &&
        t?.colors[b.colorIndex!]?.alpha &&
        t.colors[b.colorIndex!]!.alpha!.times.length > 1) ||
      ((b.weightIndex ?? -1) >= 0 && t?.weights[b.weightIndex!] && t.weights[b.weightIndex!]!.times.length > 1)
    )
  return has(model.globalExtra) || has(model.animation?.extra)
}

function hasColorTracks(model: M2Model, b: M2Batch): boolean {
  const has = (t: M2Model['globalExtra']): boolean => (b.colorIndex ?? -1) >= 0 && !!t?.colors[b.colorIndex!]?.color
  return has(model.globalExtra) || has(model.animation?.extra)
}

/** True when every pixel is fully opaque (the texture has no real alpha). */
const opaqueCache = new WeakMap<TextureData, boolean>()
function isOpaque(data: TextureData): boolean {
  let hit = opaqueCache.get(data)
  if (hit === undefined) {
    hit = true
    for (let i = 3; i < data.rgba.length; i += 4) {
      if (data.rgba[i]! < 255) {
        hit = false
        break
      }
    }
    opaqueCache.set(data, hit)
  }
  return hit
}

/** A copy whose alpha is each pixel's brightness (black → transparent). */
const brightnessCache = new WeakMap<TextureData, TextureData>()
function alphaFromBrightness(data: TextureData): TextureData {
  let hit = brightnessCache.get(data)
  if (!hit) {
    const rgba = new Uint8Array(data.rgba)
    for (let i = 0; i < rgba.length; i += 4) rgba[i + 3] = Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)
    hit = { width: data.width, height: data.height, rgba }
    brightnessCache.set(data, hit)
  }
  return hit
}
