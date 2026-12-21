import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, LineSegments } from 'three'
import type { LightBand, MapLight } from '@shared/world'
import type { LightColorBand, LightRecord, MapLightsData } from '@shared/world-edit'
import { errorMessage } from '../../lib/dom'
import type { WorldView } from '../world/world-view'

/**
 * Edit mode's light editor (the Lights tool): the open map's Light.dbc records (the global light and the local ones,
 * each full strength within its inner radius and gone at its outer one) and the LightIntBand colours of the params
 * they use in clear weather. Changes show in the view at once (WorldView.previewLights) and are written by save()
 * to Light.dbc and LightIntBand.dbc in the DBC export folder. Click near a light to select it; Shift+click moves the
 * selected one there.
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
  selected = -1
  /** Unsaved changes. */
  dirty = false
  loading = false
  /** The next click on the map adds a light there, or moves the selected one there. */
  placing: 'add' | 'move' | null = null
  /** Colour sets made here (new LightParams id → the one copied); written with the lights by save(). */
  copies: Record<number, number> = {}
  private nextParams = 1
  private past: string[] = []
  private future: string[] = []
  private lastChange = 0
  private loadedMap: number | null = null
  private info: MapLightsData | null = null
  private readonly group = new Group()
  private on = false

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
      this.selected = this.lights.length ? 0 : -1
      this.past = []
      this.future = []
      this.placing = null
      this.copies = {}
      this.nextParams = info.nextParams
      // The view still shows the dropped changes: put the lights as read back.
      if (this.dirty) this.preview()
      this.dirty = false
      this.draw()
    } catch (err) {
      this.options.setStatus(`Couldn’t read the lights: ${errorMessage(err)}`, 'error')
    } finally {
      this.loading = false
      this.options.changed()
    }
  }

  /** A click in the view: selects the light nearest it (within its outer radius); Shift moves the selected one there. */
  down(e: PointerEvent): boolean {
    const at = this.options.view.groundPoint(e.clientX, e.clientY)
    if (!at) return true
    const light = this.lights[this.selected]
    if (this.placing === 'add') {
      this.placing = null
      this.add(at)
      return true
    }
    if (this.placing === 'move' || e.shiftKey) {
      this.placing = null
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
    return JSON.stringify({ lights: this.lights, bands: this.bands, selected: this.selected, copies: this.copies })
  }

  private restore(state: string): void {
    const s = JSON.parse(state) as {
      lights: LightRecord[]
      bands: Record<number, LightColorBand[]>
      selected: number
      copies: Record<number, number>
    }
    this.lights = s.lights
    this.bands = s.bands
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
      this.bands[id] = structuredClone(this.bands[from] ?? [])
      this.copies[id] = this.copies[from] ?? from
      l.params[0] = id
    })
  }

  /** A new local light at a render position, with the global light's params (or the selected light's). */
  add(at: { x: number; y: number; z: number }): void {
    const like = this.lights[this.selected] ?? this.lights.find((l) => l.global)
    this.change(() => {
      const params = like ? [...like.params] : [12, 0, 0, 0, 0, 0, 0, 0]
      // Its own colours from the start (a copy), so changing them doesn't change the light it was made from.
      const from = params[0]!
      if (from && this.bands[from]) {
        const id = this.nextParams++
        this.bands[id] = structuredClone(this.bands[from])
        this.copies[id] = this.copies[from] ?? from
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

  /** Writes Light.dbc and LightIntBand.dbc to the DBC export folder. */
  async save(writeDbcFolder = false): Promise<string[] | null> {
    const mapId = this.loadedMap
    if (mapId === null) return null
    const used = new Set(this.lights.map((l) => l.params[0]!).filter(Boolean))
    const bands: Record<number, LightColorBand[]> = {}
    for (const id of used) if (this.bands[id]) bands[id] = this.bands[id]!
    const result = await window.api.world.saveLights(mapId, {
      lights: this.lights,
      bands,
      copies: this.copies,
      writeDbcFolder
    })
    this.copies = {}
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
    this.options.view.previewLights(local, global, bands, this.copies)
  }

  /** The circles of every local light (inner and outer radius) and a post from the ground to it. */
  private draw(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child)
      const line = child as LineLoop
      line.geometry.dispose()
      ;(line.material as LineBasicMaterial).dispose()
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
