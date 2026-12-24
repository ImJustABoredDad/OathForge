import { faLightbulb } from '@fortawesome/free-solid-svg-icons'
import {
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace
} from 'three'
import type { LightBand, LightParamsData, MapLight } from '@shared/world'
import type { LightColorBand, LightPreset, LightRecord, MapLightsData, SkyModel } from '@shared/world-edit'
import { errorMessage } from '../../lib/dom'
import type { WorldView } from '../world/world-view'

/**
 * Edit mode's light editor (the Lights tool): the open map's Light.dbc records (the global light and the local ones,
 * each full strength within its inner radius and gone at its outer one) and the LightIntBand colours of the params
 * they use in clear weather. Changes show in the view at once (WorldView.previewLights) and are written by save()
 * to Light.dbc and LightIntBand.dbc in the DBC export folder. Each local light shows as a see-through dome with a bulb
 * icon: click the icon (or inside the circle) to select it, drag the icon to move it (Ctrl+drag: up and down).
 * Shift+click moves the selected one there.
 */

/** LightIntBand's 18 bands of a LightParams record. */
export const LIGHT_BANDS = [
  'Diffuse (sun)',
  'Ambient',
  'Sky top',
  'Sky middle',
  'Sky lower',
  'Sky above horizon',
  'Sky horizon',
  'Fog',
  'Band 8',
  'Sun',
  'Sun halo',
  'Band 11',
  'Clouds',
  'Band 13',
  'Ocean near',
  'Ocean far',
  'River near',
  'River far'
]

/** The colours shown at first (the rest behind "all colours"): sun, ambient, sky, horizon, fog, water. */
export const MAIN_BANDS = [0, 1, 2, 6, 7, 16]

/** A band's colour at a time (half-minutes since midnight): its keys blended, wrapping round midnight. */
export function bandColorAt(band: LightColorBand, t: number): number {
  const n = band.times.length
  if (!n) return 0x808080
  if (n === 1) return band.colors[0]!
  let i = band.times.findIndex((k) => k > t) - 1
  if (i === -2) i = n - 1 // after the last key
  if (i < 0) i = n - 1 // before the first: from the last one, round midnight
  const j = (i + 1) % n
  const from = band.times[i]!
  let to = band.times[j]!
  let at = t
  if (to <= from) to += 2880
  if (at < from) at += 2880
  const k = to === from ? 0 : (at - from) / (to - from)
  const a = band.colors[i]!
  const b = band.colors[j]!
  const mix = (shift: number): number => Math.round(((a >> shift) & 255) * (1 - k) + ((b >> shift) & 255) * k) << shift
  return mix(16) | mix(8) | mix(0)
}

/** Keys this close (half-minutes, 20 minutes) to a time count as the key at that time. */
export const KEY_NEAR = 40

const SEGMENTS = 64
const COLOR = 0xfff0a0
const SELECTED = 0xffb454
/** The bulb icon's width on screen, and how near its middle a press counts (pixels). */
const ICON_SIZE = 34
const ICON_REACH = 19
/** A press on an icon becomes a drag once the cursor has moved this far (pixels). */
const DRAG_START = 4
/** Shared by every light's domes (scaled to its radii). */
const DOME = new SphereGeometry(1, 48, 24)

let icons: { plain: CanvasTexture; selected: CanvasTexture } | null = null

/** A light bulb in a dark disc ringed with the light's colour. */
function iconTexture(color: number): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const c = canvas.getContext('2d')!
  const css = `#${color.toString(16).padStart(6, '0')}`
  c.beginPath()
  c.arc(64, 64, 58, 0, Math.PI * 2)
  c.fillStyle = 'rgba(20, 22, 28, 0.85)'
  c.fill()
  c.lineWidth = 9
  c.strokeStyle = css
  c.stroke()
  const [w, h, , , path] = faLightbulb.icon
  const scale = 70 / h
  c.translate(64 - (w * scale) / 2, 64 - (h * scale) / 2)
  c.scale(scale, scale)
  c.fillStyle = css
  c.fill(new Path2D(path as string))
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

/** An icon that keeps its size on screen, drawn over everything. */
function lightIcon(selected: boolean): Sprite {
  icons ??= { plain: iconTexture(COLOR), selected: iconTexture(SELECTED) }
  const sprite = new Sprite(
    new SpriteMaterial({
      map: selected ? icons.selected : icons.plain,
      sizeAttenuation: false,
      depthTest: false,
      transparent: true,
      fog: false,
      toneMapped: false
    })
  )
  sprite.renderOrder = selected ? 11 : 10
  sprite.onBeforeRender = (renderer, _scene, camera) => {
    const fov = ((camera as PerspectiveCamera).fov * Math.PI) / 180
    const size = selected ? ICON_SIZE * 1.15 : ICON_SIZE
    sprite.scale.setScalar((size * 2 * Math.tan(fov / 2)) / Math.max(1, renderer.domElement.clientHeight))
    sprite.updateMatrixWorld()
  }
  return sprite
}

/** The params slots of a light that its sky is set on: clear weather and storms. */
const SKY_SLOTS = [0, 2]

const sameSky = (a: SkyModel | null | undefined, b: SkyModel | null | undefined): boolean =>
  a && b ? a.path.toLowerCase() === b.path.toLowerCase() && a.flags === b.flags : !a === !b

export interface LightEditorOptions {
  view: WorldView
  changed: () => void
  setStatus: (text: string, kind?: 'ok' | 'error' | 'busy') => void
}

export class LightEditor {
  /** The lights as edited (the global light first). */
  lights: LightRecord[] = []
  /** LightParams id → its 18 bands, as edited. */
  bands: Record<number, LightColorBand[]> = {}
  /** LightParams id → its sky model (null: none), as edited. */
  skies: Record<number, SkyModel | null> = {}
  /** The skies as the files have them: Save writes only the ones that changed. */
  private savedSkies: Record<number, SkyModel | null> = {}
  selected = -1
  /** Unsaved changes. */
  dirty = false
  loading = false
  /** The next click on the map adds a light there. */
  placing: 'add' | null = null
  /** Colour sets made here (new LightParams id → the one copied); written with the lights by save(). */
  copies: Record<number, number> = {}
  /** The presets' LightParams the copies come from: the map's own data hasn't got them. */
  private presetSets: Record<number, LightParamsData> = {}
  private nextParams = 1
  private past: string[] = []
  private future: string[] = []
  private lastChange = 0
  private loadedMap: number | null = null
  private info: MapLightsData | null = null
  private readonly group = new Group()
  private on = false
  /** The view shows changes that were dropped: load() puts the files' lights back. */
  private stale = false
  /** The camera's pitch before lookUp(). */
  private pitchBefore: number | null = null
  /** An icon held down: where the press was, then where the cursor was last. */
  private drag: { index: number; x: number; y: number; moved: boolean } | null = null

  constructor(private readonly options: LightEditorOptions) {
    this.group.name = 'light editor'
    this.group.renderOrder = 9
  }

  get dbcFolder(): string {
    return this.info?.dbcFolder ?? ''
  }

  get dbcIsSource(): boolean {
    return this.info?.dbcIsSource ?? false
  }

  get mapId(): number | null {
    return this.loadedMap
  }

  /** The tool is picked (edit mode): the circles show and the map's lights are read when needed. */
  setActive(on: boolean): void {
    if (on === this.on) return
    this.on = on
    if (on) this.options.view.overlay.add(this.group)
    else this.options.view.overlay.remove(this.group)
    if (on && this.options.view.mapId !== this.loadedMap) void this.load()
    this.options.view.redraw()
  }

  /** Reads the open map's lights again (unsaved changes are dropped). */
  async load(): Promise<void> {
    const mapId = this.options.view.mapId
    if (mapId === null) return
    this.loading = true
    this.options.changed()
    try {
      const info = await window.api.world.mapLights(mapId)
      if (this.options.view.mapId !== mapId) return
      this.info = info
      this.loadedMap = mapId
      this.lights = info.lights
        .map((l) => ({ ...l, position: [...l.position] as [number, number, number], params: [...l.params] }))
        .sort((a, b) => Number(b.global) - Number(a.global) || a.id - b.id)
      this.bands = structuredClone(info.bands)
      this.skies = structuredClone(info.skies)
      this.savedSkies = structuredClone(info.skies)
      this.selected = this.lights.length ? 0 : -1
      this.past = []
      this.future = []
      this.placing = null
      this.copies = {}
      this.nextParams = info.nextParams
      // The view still shows the dropped changes: put the lights as read back.
      if (this.dirty || this.stale) this.preview()
      this.dirty = this.stale = false
      this.draw()
    } catch (err) {
      this.options.setStatus(`Couldn’t read the lights: ${errorMessage(err)}`, 'error')
    } finally {
      this.loading = false
      this.options.changed()
    }
  }

  /**
   * A click in the view: selects the light nearest it (within its outer radius); Shift moves the selected one there
   * (not with `selectOnly`, the Skybox tool's).
   */
  down(e: PointerEvent, selectOnly = false): boolean {
    const hit = this.placing || e.shiftKey ? -1 : this.iconAt(e.clientX, e.clientY)
    if (hit >= 0) {
      this.select(hit)
      if (!selectOnly) this.hold(hit, e)
      return true
    }
    const at = this.options.view.groundPoint(e.clientX, e.clientY)
    if (!at) return true
    const light = this.lights[this.selected]
    if (!selectOnly && this.placing === 'add') {
      this.placing = null
      this.add(at)
      return true
    }
    if (!selectOnly && e.shiftKey) {
      if (!light || light.global) {
        this.options.setStatus('Select a local light to move it (the global light has no place).', 'error')
        this.options.changed()
        return true
      }
      this.change(() => (light.position = [at.x, at.y + Math.max(0, light.position[1] - at.y), at.z]))
      return true
    }
    let best = -1
    let bestReach = Infinity
    this.lights.forEach((l, i) => {
      if (l.global) return
      const d = Math.hypot(l.position[0] - at.x, l.position[2] - at.z)
      if (d <= Math.max(l.outer, 5) && l.outer < bestReach) {
        best = i
        bestReach = l.outer
      }
    })
    this.select(best >= 0 ? best : this.lights.findIndex((l) => l.global))
    return true
  }

  /** The local light whose icon is at a client position, or −1 (the selected one wins where they overlap). */
  iconAt(clientX: number, clientY: number): number {
    let best = -1
    let bestOff = ICON_REACH
    this.lights.forEach((l, i) => {
      if (l.global) return
      const at = this.options.view.screenPoint(...l.position)
      if (!at) return
      const off = Math.hypot(at.x - clientX, at.y - clientY) - (i === this.selected ? 4 : 0)
      if (off < bestOff) {
        best = i
        bestOff = off
      }
    })
    return best
  }

  /**
   * Drags the held light level, at the same height above the terrain: the cursor's sideways steps go along the camera's
   * right, up and down ones away and back. With Ctrl, up and down. It never reads the ground under the cursor, so it
   * doesn't stall over the sky or far ground.
   */
  move(e: PointerEvent): void {
    const drag = this.drag
    const light = drag && this.lights[drag.index]
    if (!drag || !light) return
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_START) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    const view = this.options.view
    const [x, y, z] = light.position
    const camera = view.camera.position
    const away = Math.max(1, Math.hypot(x - camera.x, y - camera.y, z - camera.z))
    // Yards per pixel at the light's distance (a 60° view).
    const perPixel = (away * 1.15) / Math.max(1, view.el.clientHeight)
    let next: [number, number, number]
    if (e.ctrlKey) next = [x, y - dy * perPixel, z]
    else {
      const yaw = (view.camera.yaw * Math.PI) / 180
      const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)]
      // Ground seen at a slant covers more yards per pixel going away; held back when seen nearly edge-on.
      const slant = Math.max(0.35, Math.min(1, Math.abs(camera.y - y) / away))
      const side = dx * perPixel
      const ahead = (-dy * perPixel) / slant
      const nx = x - cos * side + sin * ahead
      const nz = z + sin * side + cos * ahead
      const from = view.groundHeight(x, z)
      const to = view.groundHeight(nx, nz)
      next = [nx, from === null || to === null ? y : y + to - from, nz]
    }
    drag.x = e.clientX
    drag.y = e.clientY
    // The whole drag is one undo step.
    this.lastChange = drag.moved ? performance.now() : 0
    drag.moved = true
    this.change(() => (light.position = next))
  }

  private hold(index: number, e: PointerEvent): void {
    this.drag = { index, x: e.clientX, y: e.clientY, moved: false }
  }

  up(): void {
    if (this.drag?.moved) this.lastChange = 0
    this.drag = null
  }

  select(index: number): void {
    this.selected = index
    this.draw()
    this.options.changed()
  }

  /** Runs a change to the lights or bands, then shows it. Changes in quick succession (dragging a colour) are one undo step. */
  change(fn: () => void): void {
    const now = performance.now()
    if (now - this.lastChange > 600) {
      this.past.push(this.snapshot())
      if (this.past.length > 100) this.past.shift()
      this.future = []
    }
    this.lastChange = now
    fn()
    this.dirty = true
    this.draw()
    this.preview()
    this.options.changed()
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }

  get canRedo(): boolean {
    return this.future.length > 0
  }

  undo(): void {
    const state = this.past.pop()
    if (state === undefined) return
    this.future.push(this.snapshot())
    this.restore(state)
  }

  redo(): void {
    const state = this.future.pop()
    if (state === undefined) return
    this.past.push(this.snapshot())
    this.restore(state)
  }

  private snapshot(): string {
    return JSON.stringify({
      lights: this.lights,
      bands: this.bands,
      skies: this.skies,
      selected: this.selected,
      copies: this.copies
    })
  }

  private restore(state: string): void {
    const s = JSON.parse(state) as {
      lights: LightRecord[]
      bands: Record<number, LightColorBand[]>
      skies: Record<number, SkyModel | null>
      selected: number
      copies: Record<number, number>
    }
    this.lights = s.lights
    this.bands = s.bands
    this.skies = s.skies
    this.copies = s.copies
    this.selected = Math.min(s.selected, this.lights.length - 1)
    this.lastChange = 0
    this.dirty = true
    this.draw()
    this.preview()
    this.options.changed()
  }

  /** Moves the camera over a light. */
  goTo(index = this.selected): void {
    const l = this.lights[index]
    if (!l || l.global) return
    // Render (x, y, z) → server X = −z, Y = −x.
    this.options.view.goTo(-l.position[2], -l.position[0], undefined, Math.max(40, Math.min(400, l.outer * 0.5)))
  }

  /** Sets a colour of the selected light at a time (half-minutes): the key there, or a new one (16 at most). */
  setColorAt(band: number, t: number, color: number): void {
    const b = this.selectedBand(band)
    if (!b) return
    this.change(() => {
      const near = nearestKey(b, t)
      if (near >= 0 && (Math.abs(b.times[near]! - t) <= KEY_NEAR || b.times.length >= 16)) {
        b.colors[near] = color
        return
      }
      const at = b.times.findIndex((k) => k > t)
      const i = at < 0 ? b.times.length : at
      b.times.splice(i, 0, t)
      b.colors.splice(i, 0, color)
    })
  }

  /** The key of a colour at a time (within KEY_NEAR), or −1. */
  keyAt(band: number, t: number): number {
    const b = this.selectedBand(band)
    if (!b) return -1
    const near = nearestKey(b, t)
    return near >= 0 && Math.abs(b.times[near]! - t) <= KEY_NEAR ? near : -1
  }

  /** Takes away the key of a colour at a time (one is always kept). */
  removeKeyAt(band: number, t: number): void {
    const b = this.selectedBand(band)
    const i = this.keyAt(band, t)
    if (!b || i < 0 || b.times.length <= 1) return
    this.change(() => {
      b.times.splice(i, 1)
      b.colors.splice(i, 1)
    })
  }

  /** A band of the selected light's colours (null: no light, or its colours aren't read). */
  selectedBand(band: number): LightColorBand | null {
    const l = this.lights[this.selected]
    return (l && this.bands[l.params[0]!]?.[band]) ?? null
  }

  /** How many lights use the selected light's colours. */
  get sharedBy(): number {
    const l = this.lights[this.selected]
    return l ? this.lights.filter((o) => o.params[0] === l.params[0]).length : 0
  }

  /** Gives the selected light a colour set of its own (a copy of the one it uses), so changing it changes only this light. */
  ownColours(): void {
    const l = this.lights[this.selected]
    const from = l?.params[0]
    if (!l || !from) return
    this.change(() => {
      const id = this.nextParams++
      this.copySet(from, id)
      l.params[0] = id
    })
  }

  /** A colour set as a new one: its bands and sky, and what Save copies the rest from. */
  private copySet(from: number, to: number): void {
    if (this.bands[from]) this.bands[to] = structuredClone(this.bands[from]!)
    this.skies[to] = this.skies[from] ?? null
    this.copies[to] = this.copies[from] ?? from
  }

  // ── Skies (the Skybox tool) ───────────────────────────────────────

  /** The sky model of the selected light, or of the whole map when none is (null: none). */
  get sky(): SkyModel | null {
    const light = this.lights[this.selected] ?? this.lights.find((l) => l.global) ?? this.info?.fallback
    return (light && this.skies[light.params[0]!]) ?? null
  }

  /** Every sky the map's lights have in clear weather, each once. */
  get mapSkies(): SkyModel[] {
    const lights =
      this.lights.some((l) => l.global) || !this.info?.fallback ? this.lights : [...this.lights, this.info.fallback]
    const out: SkyModel[] = []
    for (const l of lights) {
      const sky = this.skies[l.params[0]!]
      if (sky && !out.some((s) => sameSky(s, sky))) out.push(sky)
    }
    return out
  }

  /**
   * Gives the selected light (none selected: the whole map) a sky model, in clear weather and storms, or takes it
   * away. A map with no global light gets one, a copy of the one the client uses for it. A colour set some other
   * light uses too, on any map, is copied first, so nothing else's sky changes.
   */
  setSky(sky: SkyModel | null): void {
    if (this.loading || !this.info || sameSky(sky, this.sky)) return
    if (!this.lights[this.selected] && !this.lights.some((l) => l.global) && !this.info.fallback)
      return this.options.setStatus(
        'This map has no global light, and Light.dbc has no light 1 to make one from.',
        'error'
      )
    this.change(() => this.putSky(this.target(), sky))
  }

  /** The light a sky or preset goes on: the selected one, else the global one (made when the map has none). */
  private target(): LightRecord {
    let light = this.lights[this.selected] ?? this.lights.find((l) => l.global)
    if (!light) {
      light = structuredClone(this.info!.fallback!)
      this.lights.unshift(light)
    }
    this.selected = this.lights.indexOf(light)
    return light
  }

  private putSky(light: LightRecord, sky: SkyModel | null): void {
    const elsewhere = new Set(this.info!.usedElsewhere)
    const made = new Map<number, number>()
    for (const slot of SKY_SLOTS) {
      const from = light.params[slot]!
      if (!from || (!made.has(from) && sameSky(this.skies[from], sky))) continue
      const shared =
        elsewhere.has(from) ||
        this.lights.some((l) => l.params.some((p, i) => p === from && !(l === light && SKY_SLOTS.includes(i))))
      let id = made.get(from) ?? from
      if (shared && id === from) {
        id = this.nextParams++
        this.copySet(from, id)
      }
      made.set(from, id)
      light.params[slot] = id
      this.skies[id] = sky
    }
  }

  // ── Presets ───────────────────────────────────────────────────────

  /**
   * Gives the selected light (none selected: the whole map) a preset's lighting: its colours as a set of this light's
   * own, its weather and underwater sets, and its sky (`withSky` off: the light keeps the one it has).
   */
  applyPreset(preset: LightPreset, withSky = true): void {
    if (this.loading || !this.info) return
    if (!this.lights[this.selected] && !this.lights.some((l) => l.global) && !this.info.fallback)
      return this.options.setStatus(
        'This map has no global light, and Light.dbc has no light 1 to make one from.',
        'error'
      )
    // Each preset is a step of its own, however quickly they are tried.
    this.lastChange = 0
    this.change(() => {
      const kept = this.sky
      const light = this.target()
      const from = preset.params[0]!
      // Trying one preset after another uses the same new set.
      const mine = light.params[0]!
      const id = mine in this.copies && this.sharedBy === 1 ? mine : this.nextParams++
      light.params = preset.params.map((p) => (p === from ? id : p))
      this.bands[id] = preset.look.bands.map((b) => ({ times: [...b.times], colors: [...b.values] }))
      this.copies[id] = from
      this.presetSets[from] = preset.look
      this.skies[id] = preset.skies[from] ?? null
      for (const slot of SKY_SLOTS) {
        const set = preset.params[slot]!
        if (!set || set === from || set in this.skies) continue
        this.skies[set] = this.savedSkies[set] = preset.skies[set] ?? null
      }
      if (!withSky) this.putSky(light, kept)
    })
    this.lastChange = 0
  }

  /** The selected light (none: the whole map's) has exactly a preset's colours. */
  hasPreset(preset: LightPreset): boolean {
    const light = this.lights[this.selected] ?? this.lights.find((l) => l.global)
    const bands = light && this.bands[light.params[0]!]
    return (
      !!bands &&
      preset.look.bands.every(
        (b, i) =>
          bands[i]?.times.length === b.times.length &&
          b.times.every((t, k) => bands[i]!.times[k] === t && bands[i]!.colors[k] === b.values[k])
      )
    )
  }

  /** The local light whose sky shows at the camera (as LightField blends them); null: the global light's. */
  strongestHere(): LightRecord | null {
    const p = this.options.view.camera.position
    let left = 1
    let best: LightRecord | null = null
    let most = 0
    for (const l of this.lights.filter((o) => !o.global && o.params[0]).sort((a, b) => a.outer - b.outer)) {
      const d = Math.hypot(p.x - l.position[0], p.y - l.position[1], p.z - l.position[2])
      if (d >= l.outer || left <= 0) continue
      const weight = Math.min(left, d <= l.inner ? 1 : (l.outer - d) / Math.max(1e-6, l.outer - l.inner))
      left -= weight
      if (weight > most) {
        most = weight
        best = l
      }
    }
    return left > most ? null : best
  }

  /** Why a change to the selected light (none: the whole map) doesn't show where the camera is; empty: it does. */
  get outOfView(): string {
    if (this.loading) return ''
    const light = this.lights[this.selected]
    const here = this.strongestHere()
    if (here === (light && !light.global ? light : null)) return ''
    return here
      ? `The camera is inside ${here.id ? `light ${here.id}` : 'the new light'}’s circle, so you see its light and sky here, not this one’s.`
      : 'The camera is outside this light’s circle, so you see the whole map’s light and sky here. Double-click the light to go there.'
  }

  /** Turns the camera up to the sky; when it looks up already, back to where it looked. */
  lookUp(): void {
    const view = this.options.view
    const [x, y, z, yaw] = view.cameraState()
    const up = view.camera.pitch < 0
    const pitch = up ? (this.pitchBefore ?? 15) : -25
    this.pitchBefore = up ? null : view.camera.pitch
    view.restoreCamera([x!, y!, z!, yaw!, pitch])
  }

  /** Lets unsaved changes go; the lights are read again when a tool shows them next. */
  drop(): void {
    this.stale = this.stale || this.dirty
    this.dirty = false
    this.loadedMap = null
    this.past = []
    this.future = []
    this.options.changed()
  }

  /** A new local light at a render position, with the global light's params (or the selected light's). */
  add(at: { x: number; y: number; z: number }): void {
    const like = this.lights[this.selected] ?? this.lights.find((l) => l.global) ?? this.info?.fallback
    this.change(() => {
      const params = like ? [...like.params] : [12, 0, 0, 0, 0, 0, 0, 0]
      // Its own colours from the start (a copy), so changing them doesn't change the light it was made from.
      const from = params[0]!
      if (from && this.bands[from]) {
        const id = this.nextParams++
        this.copySet(from, id)
        params[0] = id
      }
      this.lights.push({ id: 0, global: false, position: [at.x, at.y + 10, at.z], inner: 60, outer: 120, params })
      this.selected = this.lights.length - 1
    })
    void this.ensureBands(this.lights[this.selected]!.params[0]!)
  }

  remove(): void {
    if (this.selected < 0) return
    this.change(() => {
      this.lights.splice(this.selected, 1)
      this.selected = Math.min(this.selected, this.lights.length - 1)
    })
  }

  /** The bands of a params id (read from the files when the map's lights didn't use it yet). */
  async ensureBands(params: number): Promise<void> {
    if (!params || this.bands[params]) return
    // Not used by the map: start from the global light's bands (the files' own come in once saved and reloaded).
    const global = this.lights.find((l) => l.global)
    const from = global ? this.bands[global.params[0]!] : undefined
    this.bands[params] = from
      ? structuredClone(from)
      : Array.from({ length: 18 }, () => ({ times: [0], colors: [0x808080] }))
    this.options.changed()
  }

  /** Writes Light.dbc and LightIntBand.dbc to the DBC export folder, and the files new colour sets and skies need. */
  async save(writeDbcFolder = false): Promise<string[] | null> {
    const mapId = this.loadedMap
    if (mapId === null) return null
    const used = new Set(this.lights.map((l) => l.params[0]!).filter(Boolean))
    const bands: Record<number, LightColorBand[]> = {}
    for (const id of used) if (this.bands[id]) bands[id] = this.bands[id]!
    const inUse = new Set(this.lights.flatMap((l) => SKY_SLOTS.map((slot) => l.params[slot]!)))
    const skies: Record<number, SkyModel | null> = {}
    for (const id of inUse) {
      const from = this.copies[id] ?? id
      if (!(id in this.skies)) continue
      if (!(from in this.savedSkies) || !sameSky(this.skies[id], this.savedSkies[from])) skies[id] = this.skies[id]!
    }
    const result = await window.api.world.saveLights(mapId, {
      lights: this.lights,
      bands,
      copies: this.copies,
      skies,
      writeDbcFolder
    })
    this.copies = {}
    this.savedSkies = structuredClone(this.skies)
    this.lights.forEach((l, i) => (l.id = result.ids[i] ?? l.id))
    this.dirty = false
    this.options.changed()
    return result.files
  }

  /** Shows the edited lights in the view. */
  preview(): void {
    const toBand = (b: LightColorBand): LightBand => ({ times: b.times, values: b.colors })
    const bands: Record<number, LightBand[]> = {}
    for (const [id, list] of Object.entries(this.bands)) bands[Number(id)] = list.map(toBand)
    const local: MapLight[] = this.lights
      .filter((l) => !l.global && l.params[0])
      .map((l) => ({ position: l.position, inner: l.inner, outer: l.outer, params: l.params[0]! }))
    const global = this.lights.find((l) => l.global)?.params[0] ?? 0
    const skies: Record<number, string | null> = {}
    for (const [id, sky] of Object.entries(this.skies)) skies[Number(id)] = sky?.path ?? null
    this.options.view.previewLights(local, global, bands, this.copies, skies, this.presetSets)
  }

  /** The circles of every local light (inner and outer radius) and a post from the ground to it. */
  private draw(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child)
      // The domes' geometry and the icons' (three's own) are shared.
      const part = child as LineLoop
      if (child instanceof LineLoop || child instanceof LineSegments) part.geometry.dispose()
      ;(part.material as LineBasicMaterial).dispose()
    }
    this.lights.forEach((l, i) => {
      if (l.global) return
      const color = i === this.selected ? SELECTED : COLOR
      const [x, y, z] = l.position
      for (const [r, opacity] of [
        [l.inner, 0.9],
        [l.outer, 0.5]
      ] as const) {
        const points: number[] = []
        for (let k = 0; k < SEGMENTS; k++) {
          const a = (k / SEGMENTS) * Math.PI * 2
          points.push(x + Math.cos(a) * r, y, z + Math.sin(a) * r)
        }
        const geometry = new BufferGeometry()
        geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
        const loop = new LineLoop(
          geometry,
          new LineBasicMaterial({ color, transparent: true, opacity, depthTest: false })
        )
        loop.renderOrder = 9
        this.group.add(loop)
      }
      const ground = this.options.view.groundHeight(x, z) ?? y - 10
      const post = new BufferGeometry()
      post.setAttribute('position', new Float32BufferAttribute([x, ground, z, x, y, z], 3))
      const seg = new LineSegments(post, new LineBasicMaterial({ color, depthTest: false }))
      seg.renderOrder = 9
      this.group.add(seg)
      // Domes: front faces only, so a camera inside one isn't looking through a tint. The inner one for the selected.
      const domes: [number, number][] = [[l.outer, i === this.selected ? 0.16 : 0.08]]
      if (i === this.selected) domes.push([l.inner, 0.14])
      for (const [r, opacity] of domes) {
        const dome = new Mesh(
          DOME,
          new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, fog: false })
        )
        dome.position.set(x, y, z)
        dome.scale.setScalar(Math.max(0.1, r))
        dome.renderOrder = 8
        this.group.add(dome)
      }
      const icon = lightIcon(i === this.selected)
      icon.position.set(x, y, z)
      this.group.add(icon)
    })
    this.options.view.redraw()
  }

  dispose(): void {
    this.setActive(false)
    this.lights = []
    this.draw()
  }
}

/** The key nearest a time (wrapping round midnight), or −1 when there are none. */
function nearestKey(band: LightColorBand, t: number): number {
  let best = -1
  let bestGap = Infinity
  band.times.forEach((k, i) => {
    const gap = Math.min(Math.abs(k - t), 2880 - Math.abs(k - t))
    if (gap < bestGap) {
      best = i
      bestGap = gap
    }
  })
  return best
}
