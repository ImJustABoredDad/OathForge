import { Vector3 } from 'three'
import type { ModelScene, SceneResult } from '@shared/model'
import { h } from '../lib/dom'
import { ModelViewer } from './model-view/viewer'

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

/**
 * A small 3D view for the Titles page: a character (from the client's archives) standing in its
 * Stand animation, with a name plate over its head that shows the title with a player's name in it.
 * One view is kept and moved into the tab each time it's drawn (WebGL contexts are scarce).
 */
export class TitlePreview extends ModelViewer {
  /** The gender whose character is shown (-1: none yet). */
  gender = -1
  private readonly plate = h('div', { class: 'tp-plate' })
  private readonly nameLine = h('div', { class: 'tp-name' })
  private readonly guildLine = h('div', { class: 'tp-guild' })
  private readonly message = h('div', { class: 'tp-message' })
  /** Where the name plate hangs, in view space (above the head). */
  private readonly anchor = new Vector3(0, 2, 0)
  private readonly projected = new Vector3()
  private shows = 0

  constructor() {
    super()
    this.el.className = 'tp-view'
    this.renderer.domElement.className = 'tp-canvas'
    this.plate.append(this.nameLine, this.guildLine)
    this.el.append(this.plate, this.message)
    this.controls.enablePan = false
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
  override async show(scene: ModelScene): Promise<void> {
    const mine = ++this.shows
    await super.show({ ...scene, upright: false })
    if (mine === this.shows) this.setMessage('')
  }

  /** Puts the name plate over the anchor point, as the game does: same size however far the camera is. */
  protected override drawn(): void {
    this.projected.copy(this.anchor).project(this.camera)
    const x = ((this.projected.x + 1) / 2) * this.el.clientWidth
    const y = ((1 - this.projected.y) / 2) * this.el.clientHeight
    this.plate.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`
    this.plate.style.visibility = this.projected.z > 1 ? 'hidden' : ''
  }

  /** Frames the body and the space above it for the plate. */
  protected override frameCamera(): void {
    const box = this.drawnBox()
    if (box.isEmpty()) box.set(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 2, 0.5))
    const center = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3())
    // The plate hangs a little above the top of the head.
    this.anchor.set(center.x, box.max.y + size.y * 0.06, center.z)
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
}
