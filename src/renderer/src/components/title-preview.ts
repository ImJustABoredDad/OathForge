import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  FrontSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NormalBlending,
  PerspectiveCamera,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { M2Model, SceneModel, SceneResult, TextureData } from '@shared/model'
import { h } from '../lib/dom'
import { loadTexture } from './model-view/viewer'
import { Skeleton, skin } from './model-view/skeleton'

/** WoW models are Z-up and face +X; the view is Y-up and looks down -Z: (x, y, z) → (y, z, x). */
const WOW_TO_VIEW = new Matrix4().set(0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1)

/** The Recruit's Shirt (item 38): a plain shirt to dress the character in. */
const SHIRT_DISPLAY = 9891
/** CreatureDisplayInfo ids of a bare human male / female, for when the shirt can't be shown. */
const BARE_HUMAN_DISPLAY = 49

/** Scenes by gender (0 male, 1 female), loaded once. */
const scenes = new Map<number, Promise<SceneResult>>()

/** A human of the given gender (ChrRaces 1) from the client's archives. */
export function humanScene(gender: number): Promise<SceneResult> {
  let scene = scenes.get(gender)
  if (!scene) {
    scene = (async (): Promise<SceneResult> => {
      const options = { race: 1, gender }
      const shirt = await window.api.client.itemScene(SHIRT_DISPLAY, 4, options)
      if (!('unavailable' in shirt)) return shirt
      return window.api.displays.scene('creature', BARE_HUMAN_DISPLAY + gender, options)
    })()
    scenes.set(gender, scene)
    // A failure isn't kept: the next try asks again.
    scene.catch(() => scenes.delete(gender))
  }
  return scene
}

interface Instance {
  scene: SceneModel
  model: M2Model
  group: Group
  mesh: Mesh
  geometry: BufferGeometry
  skeleton: Skeleton
  positions: Float32Array
  normals: Float32Array
}

/**
 * A small 3D view for the Titles page: a character (from the client's archives) standing in its
 * Stand animation, with a name plate over its head that shows the title with a player's name in it.
 * One view is kept and moved into the tab each time it's drawn (WebGL contexts are scarce).
 */
export class TitlePreview {
  readonly el: HTMLElement
  /** The gender whose character is shown (-1: none yet). */
  gender = -1
  private readonly canvas = h('canvas', { class: 'tp-canvas' })
  private readonly plate = h('div', { class: 'tp-plate' })
  private readonly nameLine = h('div', { class: 'tp-name' })
  private readonly guildLine = h('div', { class: 'tp-guild' })
  private readonly message = h('div', { class: 'tp-message' })
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(35, 1, 0.01, 1000)
  private readonly controls: OrbitControls
  private readonly root = new Group()
  private readonly resize: ResizeObserver
  private instances: Instance[] = []
  private textures: Texture[] = []
  private materials: Material[] = []
  /** Where the name plate hangs, in view space (above the head). */
  private readonly anchor = new Vector3(0, 2, 0)
  private readonly projected = new Vector3()
  private version = 0
  private start = performance.now()

  constructor() {
    this.plate.append(this.nameLine, this.guildLine)
    this.el = h('div', { class: 'tp-view' }, this.canvas, this.plate, this.message)

    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(window.devicePixelRatio)
    this.renderer.setClearColor(new Color(0x000000), 0)
    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.15
    this.controls.enablePan = false

    this.root.matrixAutoUpdate = false
    this.root.matrix.copy(WOW_TO_VIEW)
    this.scene.add(this.root)
    this.scene.add(new AmbientLight(0xffffff, 1.4))
    const key = new DirectionalLight(0xffffff, 1.6)
    key.position.set(2, 3, 4)
    const fill = new DirectionalLight(0xb0c0ff, 0.5)
    fill.position.set(-3, 1, -2)
    this.scene.add(key, fill)

    this.resize = new ResizeObserver(() => this.fitSize())
    this.resize.observe(this.el)
    this.renderer.setAnimationLoop((now) => this.frame(now))
  }

  /** The text over the head: `name` (the title with the player's name), `guild` (or ''), and a CSS colour. */
  setPlate(name: string, guild: string, color: string): void {
    this.nameLine.textContent = name
    this.nameLine.style.color = color
    this.guildLine.textContent = guild ? `<${guild}>` : ''
    this.guildLine.hidden = !guild
  }

  setMessage(text: string): void {
    this.message.textContent = text
    this.message.hidden = !text
    this.plate.hidden = !!text
  }

  /** Shows a ModelScene; resolves when its textures are in. */
  async show(result: Exclude<SceneResult, { unavailable: string }>): Promise<void> {
    const version = ++this.version
    const textures = await Promise.all(
      result.models.map(async (m) => {
        const entries = await Promise.all(
          Object.entries(m.textures).map(async ([slot, ref]): Promise<[number, TextureData | null]> => [
            Number(slot),
            'data' in ref ? ref.data : await loadTexture(ref.path)
          ])
        )
        return new Map(entries)
      })
    )
    if (version !== this.version) return
    this.clear()
    result.models.forEach((m, i) => this.addModel(m, textures[i]!))
    this.start = performance.now()
    this.pose(0)
    this.placeAttached()
    this.frameCamera()
    this.setMessage('')
  }

  private clear(): void {
    for (const i of this.instances) i.geometry.dispose()
    for (const t of this.textures) t.dispose()
    for (const m of this.materials) m.dispose()
    this.root.clear()
    this.instances = []
    this.textures = []
    this.materials = []
  }

  dispose(): void {
    this.version++
    this.renderer.setAnimationLoop(null)
    this.resize.disconnect()
    this.clear()
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  resetCamera(): void {
    this.frameCamera()
  }

  // ── Building ─────────────────────────────────────────────────────

  private addModel(sceneModel: SceneModel, textures: Map<number, TextureData | null>): void {
    const model = sceneModel.model
    const geometry = new BufferGeometry()
    const positions = new Float32Array(model.positions)
    const normals = new Float32Array(model.normals)
    geometry.setAttribute('position', new BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new BufferAttribute(normals, 3))
    geometry.setAttribute('uv', new BufferAttribute(model.uvs, 2))
    geometry.setIndex(new BufferAttribute(model.indices, 1))

    const visible = sceneModel.geosets ? new Set(sceneModel.geosets) : null
    const made = new Map<number, Texture>()
    const textureOf = (index: number): Texture | null => {
      const data = textures.get(index)
      if (!data) return null
      let texture = made.get(index)
      if (!texture) {
        texture = this.makeTexture(data, model.textures[index]?.flags ?? 0)
        made.set(index, texture)
      }
      return texture
    }
    const materials: Material[] = []
    const batches = model.batches
      .map((b, order) => ({ b, order }))
      .filter(({ b }) => {
        const sub = model.submeshes[b.submesh]
        return sub && b.opacity > 0.01 && (!visible || visible.has(sub.id))
      })
      .sort((x, y) => x.b.priority - y.b.priority || x.order - y.order)
    for (const { b } of batches) {
      const sub = model.submeshes[b.submesh]!
      geometry.addGroup(sub.start, sub.count, materials.length)
      materials.push(this.makeMaterial(b, b.texture >= 0 ? textureOf(b.texture) : null))
    }

    const mesh = new Mesh(geometry, materials)
    mesh.frustumCulled = false
    const group = new Group()
    group.matrixAutoUpdate = false
    group.add(mesh)
    if (sceneModel.scale !== 1) group.matrix.makeScale(sceneModel.scale, sceneModel.scale, sceneModel.scale)
    this.root.add(group)
    const skeleton = new Skeleton(model)
    skeleton.setAnimation(model.animation)
    this.instances.push({ scene: sceneModel, model, group, mesh, geometry, skeleton, positions, normals })
  }

  private makeTexture(data: TextureData, flags: number): Texture {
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

  private makeMaterial(b: M2Model['batches'][number], map: Texture | null): Material {
    const side = b.flags & 0x4 ? DoubleSide : FrontSide
    const common = { map, side, color: map ? 0xffffff : 0x9aa0aa }
    const material = b.flags & 0x1 ? new MeshBasicMaterial(common) : new MeshLambertMaterial(common)
    material.opacity = b.opacity
    if (b.blend === 1) material.alphaTest = 0.5
    else if (b.blend >= 2) {
      material.transparent = true
      material.blending = NormalBlending
      material.depthWrite = false
    }
    if (b.opacity < 1) material.transparent = true
    material.forceSinglePass = true
    this.materials.push(material)
    return material
  }

  // ── Frames ───────────────────────────────────────────────────────

  private frame(now: number): void {
    if (!this.el.isConnected || !this.el.clientWidth) return
    if (this.instances.some((i) => i.skeleton.animated)) {
      this.pose(now - this.start)
      this.placeAttached()
    }
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
    this.placePlate()
  }

  private pose(time: number): void {
    for (const inst of this.instances) {
      inst.skeleton.update(time, time)
      skin(inst.model, inst.skeleton.matrices, inst.positions, inst.normals)
      inst.geometry.attributes.position!.needsUpdate = true
      inst.geometry.attributes.normal!.needsUpdate = true
    }
  }

  /** Helms, shoulders and weapons follow their attachment points. */
  private placeAttached(): void {
    const m = new Matrix4()
    for (const inst of this.instances) {
      const a = inst.scene.attach
      if (!a) continue
      const parent = this.instances[a.parent]
      const point = parent?.model.attachments.find((p) => p.id === a.attachment)
      if (!parent || !point) continue
      m.makeTranslation(point.position[0], point.position[1], point.position[2])
      const bone = parent.skeleton.matrices[point.bone]
      if (bone) m.premultiply(bone)
      inst.group.matrix.copy(parent.group.matrix).multiply(m)
      inst.group.matrixWorldNeedsUpdate = true
    }
  }

  /** Puts the name plate over the anchor point, as the game does: same size however far the camera is. */
  private placePlate(): void {
    this.projected.copy(this.anchor).project(this.camera)
    const x = ((this.projected.x + 1) / 2) * this.el.clientWidth
    const y = ((1 - this.projected.y) / 2) * this.el.clientHeight
    this.plate.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`
    this.plate.style.visibility = this.projected.z > 1 ? 'hidden' : ''
  }

  private frameCamera(): void {
    // Only the drawn vertices: character models also hold every hair style and armour shape.
    const box = new Box3()
    const point = new Vector3()
    this.root.updateMatrixWorld(true)
    for (const inst of this.instances) {
      const index = inst.model.indices
      const p = inst.positions
      for (const g of inst.geometry.groups) {
        for (let k = g.start; k < g.start + g.count; k++) {
          const v = index[k]!
          box.expandByPoint(point.set(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!).applyMatrix4(inst.mesh.matrixWorld))
        }
      }
    }
    if (box.isEmpty()) box.set(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 2, 0.5))
    const center = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3())
    // The plate hangs a little above the top of the head.
    this.anchor.set(center.x, box.max.y + size.y * 0.06, center.z)
    // Frame the body and the space above it for the plate.
    const target = new Vector3(center.x, center.y + size.y * 0.12, center.z)
    const radius = Math.max(size.y * 0.68, 0.1)
    const distance = radius / Math.sin(((this.camera.fov / 2) * Math.PI) / 180)
    this.camera.near = distance / 100
    this.camera.far = distance * 100
    this.camera.position.set(target.x, target.y + radius * 0.1, target.z + distance)
    this.camera.updateProjectionMatrix()
    this.controls.target.copy(target)
    this.controls.minDistance = radius * 0.4
    this.controls.maxDistance = distance * 4
    this.controls.update()
  }

  private fitSize(): void {
    const w = this.el.clientWidth
    const hh = this.el.clientHeight
    if (!w || !hh) return
    this.renderer.setSize(w, hh, false)
    this.camera.aspect = w / hh
    this.camera.updateProjectionMatrix()
  }
}
