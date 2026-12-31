import { Box3, BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments, Vector3 } from 'three'
import { CHUNK_SIZE, TILE_SIZE, ZEROPOINT, type AdtDoodad, type AdtObjects, type AdtWmo } from '@shared/world'
import { doodadModelPath, fileOf, renderOf } from '@shared/placement'
import { errorMessage, h } from '../../lib/dom'
import type { WorldView } from '../world/world-view'
import { worldData } from '../world/world-data'

/**
 * Edit mode's object tool: the models (MDDF) and WMOs (MODF) placed in the terrain's ADT files. Click one to select
 * it (double click: every copy of it on the map; Ctrl+click adds or takes away one, Ctrl+drag over empty ground
 * selects all in a box), drag them over the
 * ground or with the gizmo (move, turn about all three axes, size), delete, hide, copy and paste them, swap their
 * model, or put a new one from the client's models on the ground (Shift+click). Every change is one undo step of the
 * terrain editor: the tiles' placement lists before and after. Spawns (creatures, game objects) are never touched.
 */

export type PlacementKind = 'doodad' | 'wmo'

/** The drag data of the model browser's rows: the model's or WMO's path (dropped in the view, it is placed there). */
export const MODEL_DRAG_TYPE = 'application/x-oathforge-model'

export interface PlacementRef {
  kind: PlacementKind
  uniqueId: number
}

/** One tile's placements before and after a change (tile: y * 64 + x). */
export interface ObjectEdit {
  tile: number
  before: AdtObjects
  after: AdtObjects
}

/** A tile the tool works on: a loaded terrain tile's position and placements. */
export interface ObjectTile {
  x: number
  y: number
  objects: AdtObjects
}

export interface ObjectEditorOptions {
  view: WorldView
  /** A change is done: one undo step. */
  commit: (edits: ObjectEdit[]) => void
  /** The selection or a setting changed: draw the panel again. */
  changed: () => void
  setStatus: (text: string, kind?: 'ok' | 'error' | 'busy') => void
}

type Placement = AdtDoodad | AdtWmo
type GizmoMode = 'translate' | 'rotate' | 'scale'

const DEG = Math.PI / 180
const SELECTED_COLOR = 0xffb454
/** A box's 12 edges, two corners each (bits: 1 max x, 2 max y, 4 max z). */
const BOX_EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7]
/** Pixels the pointer moves before a press on an object becomes a drag. */
const DRAG_START = 3
/** Tiles asked for at once while the map is searched. */
const SEARCH_AT_ONCE = 4

const clone = (o: AdtObjects): AdtObjects => structuredClone(o)
const isWmo = (r: Placement): r is AdtWmo => 'extentsMin' in r
const tileIndex = (t: { x: number; y: number }): number => t.y * 64 + t.x
const refKey = (r: PlacementRef): string => `${r.kind}:${r.uniqueId}`
/** The same for every spelling of a model's path (MDDF names .mdx, .mdl or .m2). */
const modelKey = (path: string): string => doodadModelPath(path).replace(/\//g, '\\').toLowerCase()
const round3 = (v: number): number => Math.round(v * 1000) / 1000
/** An angle in degrees brought into -180…180. */
const wrapDeg = (v: number): number => round3(((((v + 180) % 360) + 360) % 360) - 180)
/** The tile (x, y) that holds a render position. */
const tileOf = (x: number, z: number): [number, number] => [
  Math.floor((x + ZEROPOINT) / TILE_SIZE),
  Math.floor((z + ZEROPOINT) / TILE_SIZE)
]

/** A placement's turn (MDDF/MODF degrees) as the gizmo's Euler angles ('YZX', radians; see shared/placement.ts). */
export function eulerOfRotation(r: readonly number[]): { x: number; y: number; z: number } {
  return { x: r[2]! * DEG, y: (r[1]! - 90) * DEG, z: -r[0]! * DEG }
}

/** The gizmo's Euler angles back as a placement's turn in degrees. */
export function rotationOfEuler(e: { x: number; y: number; z: number }): [number, number, number] {
  return [wrapDeg(-e.z / DEG), wrapDeg(e.y / DEG + 90), wrapDeg(e.x / DEG)]
}

/** Where a selected placement was when a drag began. */
interface Start {
  ref: PlacementRef
  position: [number, number, number]
  rotation: [number, number, number]
  /** MDDF scale (1024 = as made); WMOs 1024. */
  scale: number
  /** Its height above the ground then. */
  above: number
}

export class ObjectEditor {
  /** The model or WMO picked to put down with Shift+click (a path in the client's archives); null: none. */
  placeModel: string | null = null
  /** New objects are turned to a random angle. */
  randomTurn = true
  /** New objects lean up to this many degrees each way, at random (0: upright). */
  randomTilt = 0
  /** New models' size (1 = as made). */
  placeScale = 1
  /** How much a new model's size may vary at random, as a share each way (0–0.9). */
  randomScale = 0
  /** Dragging keeps objects at the same height above the ground (off: at the height they had). */
  snapToGround = true
  /** What the gizmo does to the selection. */
  gizmoMode: GizmoMode = 'translate'

  private _selection: PlacementRef[] = []
  /** The placements changed since the last save (their chunk lists and WMO extents are made again on save). */
  private readonly touched = new Set<string>()
  private readonly view: WorldView
  private readonly boxes: LineSegments<BufferGeometry, LineBasicMaterial>
  private on = false
  /** The change going on: each tile's placements before it. */
  private tx: Map<number, AdtObjects> | null = null
  private drag: {
    start: { x: number; y: number }
    moving: boolean
    /** The grabbed object's offset from the ground point under the pointer. */
    offset: { x: number; z: number }
    gizmo: boolean
    starts: Start[]
    /** Where the gizmo was when the drag began, and its yaw. */
    centre: { x: number; y: number; z: number }
    yaw: number
  } | null = null
  /** Ctrl+drag over empty ground: the box being drawn (client coordinates) and the selection before it. */
  private boxSelect: {
    x: number
    y: number
    to: { x: number; y: number }
    el: HTMLElement
    before: PlacementRef[]
  } | null = null
  /** What was copied: the records, and their offsets from the first one's position. */
  private clipboard: { records: Placement[]; offsets: [number, number, number][] } | null = null
  private previousGizmo: WorldView['onGizmoChange'] = null
  private pointer: { x: number; y: number } | null = null
  private remeasure = 0
  /**
   * The selection is every copy of a model (selectSame), all over the map: the gizmo is at the first one, and turning
   * and sizing works on each where it stands.
   */
  private each = false
  /** The search of selectSame going on (another number: it was stopped). */
  private search = 0
  private searching = false
  /** What to do once the search has found every copy (whenFound). */
  private afterSearch: { label: string; act: () => void } | null = null
  /** The tiles each model is on, by modelKey, from the tiles' files (`read`: which were read), of one map. */
  private where: { mapId: number; read: Set<number>; tiles: Map<string, Set<number>> } | null = null
  /** The loaded placements by refKey (made again when tiles came or went). */
  private found: { version: number; refs: Map<string, { tile: ObjectTile; record: Placement }[]> } | null = null
  /** Tiles to draw again at the end of the batch going on. */
  private stale: Set<ObjectTile> | null = null
  /** Tiles out of view, drawn again when the drag ends. */
  private readonly later = new Set<ObjectTile>()

  constructor(private readonly options: ObjectEditorOptions) {
    this.view = options.view
    this.boxes = new LineSegments(
      new BufferGeometry(),
      new LineBasicMaterial({ color: SELECTED_COLOR, depthTest: false, toneMapped: false })
    )
    this.boxes.frustumCulled = false
    this.boxes.renderOrder = 10
    this.boxes.visible = false
    this.view.overlay.add(this.boxes)
  }

  /** The first selected placement (the one the panel shows), or null. */
  get selection(): PlacementRef | null {
    return this._selection[0] ?? null
  }

  /** Every selected placement. */
  get selections(): readonly PlacementRef[] {
    return this._selection
  }

  /** A drag (over the ground, with the gizmo, or a box) is going on: undo waits until it ends. */
  get dragging(): boolean {
    return this.drag !== null || this.tx !== null || this.boxSelect !== null
  }

  /** Something was copied (Ctrl+V can paste). */
  get hasClipboard(): boolean {
    return !!this.clipboard
  }

  /** The tool is in use (edit mode with the object tool picked): the gizmo and the selection boxes show. */
  setActive(on: boolean): void {
    if (on === this.on) return
    this.on = on
    if (on) {
      // The map's uniqueIds are looked up now, so the first new object doesn't wait for it.
      const mapId = this.view.mapId
      if (mapId !== null) void window.api.world.newUniqueIds(mapId, 0).catch(() => undefined)
      this.previousGizmo = this.view.onGizmoChange
      this.view.onGizmoChange = (at, yaw, scale, euler) => this.gizmoMoved(at, yaw, scale, euler)
    } else {
      this.stopSearch()
      this.view.onGizmoChange = this.previousGizmo
      this.end()
      this.drag = null
      this.cancelBox()
    }
    this.sync()
  }

  /** Selects one placement (null: none). */
  select(ref: PlacementRef | null): void {
    this.setSelection(ref ? [ref] : [])
  }

  /** Selects these placements (the first is the one the panel shows). */
  setSelection(refs: readonly PlacementRef[]): void {
    this.letGo()
    this.assign(refs)
  }

  /** The selection is no longer every copy of a model: the search stops, and the tiles kept for it may go. */
  private letGo(): void {
    this.search++
    this.searching = false
    this.afterSearch = null
    if (this.each) this.view.holdTiles([])
    this.each = false
  }

  private assign(refs: readonly PlacementRef[]): void {
    const seen = new Set<string>()
    this._selection = refs.filter((r) => {
      const k = refKey(r)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    this.sync()
    this.options.changed()
  }

  /** Adds a placement to the selection, or takes it away when it is in it. */
  toggle(ref: PlacementRef): void {
    const has = this._selection.some((r) => refKey(r) === refKey(ref))
    this.assign(has ? this._selection.filter((r) => refKey(r) !== refKey(ref)) : [...this._selection, ref])
    if (!this._selection.length) this.letGo()
  }

  /**
   * Selects every copy of a placement's model (or WMO) on the map, this one first. The loaded ones at once; then the
   * map's other tiles are read (once per map), and the ones with copies are loaded and kept while the selection lasts,
   * so everything done to it is done to all of them. Hidden ones are left out.
   */
  async selectSame(ref: PlacementRef): Promise<void> {
    const mapId = this.view.mapId
    const record = this.copies(ref)[0]?.record
    if (mapId === null || !record || this.dragging) return
    const name = shortName(record.path)
    const key = modelKey(record.path)
    const tilesOf = new Set<number>()
    const select = (): void => {
      const refs = [ref]
      tilesOf.clear()
      for (const { tile } of this.view.terrainTiles()) {
        const { doodads, wmos } = (tile as unknown as ObjectTile).objects
        for (const r of ref.kind === 'doodad' ? doodads : wmos) {
          if (modelKey(r.path) !== key || this.view.isPlacementHidden(ref.kind, r.uniqueId)) continue
          tilesOf.add(tileIndex(tile))
          refs.push({ kind: ref.kind, uniqueId: r.uniqueId })
        }
      }
      this.assign(refs)
    }
    const search = ++this.search
    this.afterSearch = null
    const stopped = (): boolean => search !== this.search || this.view.mapId !== mapId
    this.searching = true
    this.each = true
    select()
    if (this.where?.mapId !== mapId) this.where = { mapId, read: new Set(), tiles: new Map() }
    const where = this.where
    const loaded = (i: number): boolean => !!this.view.terrainOf(i % 64, Math.floor(i / 64))
    const broken = new Set<number>()
    const missing = (): number[] =>
      this.view.mapTiles().filter((i) => !where.read.has(i) && !loaded(i) && !broken.has(i))
    let unread = missing()
    let total = unread.length
    let done = 0
    const progress = (): void =>
      this.options.setStatus(
        `Searching the map for ${name}: ${Math.floor((done / total) * 100)}% (Esc stops). ${this._selection.length.toLocaleString()} selected so far${this.next()}.`,
        'busy'
      )
    if (total) progress()
    const read = async (): Promise<void> => {
      for (let i = unread.pop(); i !== undefined && !stopped(); i = unread.pop()) {
        try {
          const tile = await worldData.tile(mapId, i % 64, Math.floor(i / 64))
          for (const r of tile ? [...tile.objects.doodads, ...tile.objects.wmos] : []) {
            const k = modelKey(r.path)
            const on = where.tiles.get(k)
            if (on) on.add(i)
            else where.tiles.set(k, new Set([i]))
          }
          where.read.add(i)
        } catch (err) {
          errorMessage(err) // logs it; the count is told at the end
          broken.add(i)
        }
        done++
        if (!stopped()) progress()
      }
    }
    // Again for what was on screen when it began and left it before it was read (the camera moved on).
    for (; unread.length; unread = missing(), total += unread.length) {
      await Promise.all(Array.from({ length: SEARCH_AT_ONCE }, read))
      if (stopped()) return
    }
    // Tiles that came on screen meanwhile have copies too: without this they would leave with the camera.
    select()
    // The loaded tiles count as they are now, the others as their files are.
    const hold = new Set(tilesOf)
    for (const i of where.tiles.get(key) ?? []) if (where.read.has(i) && !loaded(i)) hold.add(i)
    this.view.holdTiles(hold)
    for (let left = this.view.heldLoading; left; left = this.view.heldLoading) {
      this.options.setStatus(
        `Loading ${left} more tile${left === 1 ? '' : 's'} with ${name} (Esc stops)${this.next()}…`,
        'busy'
      )
      await new Promise((r) => setTimeout(r, 100))
      if (stopped()) return
    }
    select()
    this.searching = false
    const failed = broken.size + [...hold].filter((i) => !loaded(i)).length
    const after = this.takeAfterSearch()
    const count = this._selection.length.toLocaleString()
    const on = `${tilesOf.size} tile${tilesOf.size === 1 ? '' : 's'}`
    this.options.setStatus(
      failed
        ? `${count} ${name} selected on ${on}, but ${failed} tile${failed === 1 ? '' : 's'} couldn’t be read: there may be more.${after ? ` ${after.label} again to go on with these.` : ''}`
        : `${count} ${name} selected: every one on the map (${on}).`,
      failed ? 'error' : 'ok'
    )
    if (after && !failed) after.act()
  }

  private takeAfterSearch(): { label: string; act: () => void } | null {
    const after = this.afterSearch
    this.afterSearch = null
    return after
  }

  /** The end of the search's status: what comes after it. */
  private next(): string {
    return this.afterSearch ? `; ${this.afterSearch.label} comes when all are found` : ''
  }

  /**
   * Does something to the selection, once it is whole: while selectSame still searches the map it waits for the end
   * (Esc or a click in the view calls it off). `label` is what the button says.
   */
  whenFound(label: string, act: () => void): void {
    if (!this.searching) return act()
    this.afterSearch = { label, act }
    this.options.setStatus(`Still searching the map (Esc stops)${this.next()}…`, 'busy')
  }

  /** Stops selectSame's search; what it found so far stays selected. */
  private stopSearch(): boolean {
    if (!this.searching) return false
    const after = this.takeAfterSearch()
    this.search++
    this.searching = false
    this.options.setStatus(
      `Search stopped: ${this._selection.length.toLocaleString()} selected, not every one on the map.${after ? ` ${after.label} was called off.` : ''}`,
      'ok'
    )
    return true
  }

  setGizmoMode(mode: GizmoMode): void {
    this.gizmoMode = mode
    this.sync()
    this.options.changed()
  }

  /** The first selected placement's record (the first copy when it is in more than one tile), with its tile. */
  selected(): { record: Placement; tile: { x: number; y: number }; copies: number; count: number } | null {
    const sel = this.selection
    if (!sel) return null
    const copies = this.copies(sel)
    const first = copies[0]
    return first
      ? {
          record: first.record,
          tile: { x: first.tile.x, y: first.tile.y },
          copies: copies.length,
          count: this._selection.length
        }
      : null
  }

  // ── Pointer and keys (the terrain editor passes them on while the tool is picked) ──

  down(e: PointerEvent): boolean {
    this.stopSearch()
    this.pointer = { x: e.clientX, y: e.clientY }
    if (this._selection.length && this.view.gizmoHot) {
      // The gizmo drags itself; gizmoMoved follows it.
      this.begin()
      const starts = this.starts()
      this.drag = {
        start: this.pointer,
        moving: true,
        offset: { x: 0, z: 0 },
        gizmo: true,
        starts,
        centre: this.pivot(starts) ?? { x: 0, y: 0, z: 0 },
        yaw: starts[0] ? eulerOfRotation(starts[0].rotation).y : 0
      }
      return true
    }
    if (e.shiftKey) {
      void this.place(e.clientX, e.clientY)
      return true
    }
    const hit = this.view.pickPlacement(e.clientX, e.clientY)
    if (e.ctrlKey) {
      if (hit) this.toggle(hit)
      else this.startBox(e.clientX, e.clientY)
      return true
    }
    if (!hit) {
      this.select(null)
      return true
    }
    // A press on one of the selected keeps the group (a drag moves them all), with that one first.
    if (this._selection.some((r) => refKey(r) === refKey(hit)))
      this.assign([hit, ...this._selection.filter((r) => refKey(r) !== refKey(hit))])
    else this.select(hit)
    const found = this.selected()
    const ground = this.view.groundPoint(e.clientX, e.clientY)
    if (found && ground) {
      const [x, y, z] = renderOf(found.record.position)
      this.drag = {
        start: this.pointer,
        moving: false,
        offset: { x: x - ground.x, z: z - ground.z },
        gizmo: false,
        starts: this.starts(),
        centre: { x, y, z },
        yaw: 0
      }
    }
    return true
  }

  move(e: PointerEvent): void {
    this.pointer = { x: e.clientX, y: e.clientY }
    if (this.boxSelect) return this.moveBox(e.clientX, e.clientY)
    const drag = this.drag
    if (!drag || drag.gizmo || !drag.starts.length) return
    if (!drag.moving) {
      if (Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) < DRAG_START) return
      drag.moving = true
      this.begin()
    }
    // The grabbed one follows the ground under the pointer; the others keep their place around it.
    const ground = this.view.groundPoint(e.clientX, e.clientY)
    if (!ground) return
    const dx = ground.x + drag.offset.x - drag.centre.x
    const dz = ground.z + drag.offset.z - drag.centre.z
    this.together(() => {
      for (const s of drag.starts) {
        const [x, y, z] = renderOf(s.position)
        const nx = x + dx
        const nz = z + dz
        const ny = this.snapToGround ? (this.view.groundHeight(nx, nz) ?? y - s.above) + s.above : y
        this.setPosition(s.ref, nx, ny, nz)
      }
    })
  }

  up(): void {
    if (this.boxSelect) return this.endBox()
    const drag = this.drag
    this.drag = null
    if (drag?.moving) {
      this.drawLater()
      this.together(() => this._selection.forEach((r) => this.adopt(r)))
      this.end()
    }
  }

  /** The pointer moved over the view (no button): remembered for paste. */
  hover(e: PointerEvent): void {
    this.pointer = { x: e.clientX, y: e.clientY }
  }

  /**
   * Keys of the tool: Delete, Escape, Ctrl+C, Ctrl+V, T (move), R (turn), G (size), H (hide), Shift+H (show all).
   * True when one was used.
   */
  key(e: KeyboardEvent): boolean {
    const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
    if (plain && (e.key === 'Delete' || e.key === 'Backspace'))
      return (this.whenFound('Delete', () => this.remove()), true)
    if (plain && e.key === 'Escape') return (this.stopSearch() || this.select(null), true)
    if (plain && e.code === 'KeyT') return (this.setGizmoMode('translate'), true)
    if (plain && e.code === 'KeyR') return (this.setGizmoMode('rotate'), true)
    if (plain && e.code === 'KeyG') return (this.setGizmoMode('scale'), true)
    if (plain && e.code === 'KeyH') return (this.whenFound('Hide', () => this.hideSelected()), true)
    if (e.shiftKey && !e.ctrlKey && !e.altKey && e.code === 'KeyH') return (this.showAll(), true)
    if (e.ctrlKey && !e.altKey && e.code === 'KeyC') return (this.copy(), true)
    if (e.ctrlKey && !e.altKey && e.code === 'KeyV') {
      if (this.pointer) void this.paste(this.pointer.x, this.pointer.y)
      return true
    }
    return false
  }

  // ── Box selection ─────────────────────────────────────────────────

  private startBox(x: number, y: number): void {
    const el = h('div', { class: 'object-box-select' })
    this.view.el.append(el)
    this.boxSelect = { x, y, to: { x, y }, el, before: [...this._selection] }
    this.moveBox(x, y)
  }

  private moveBox(x: number, y: number): void {
    const box = this.boxSelect
    if (!box) return
    box.to = { x, y }
    const rect = this.view.el.getBoundingClientRect()
    box.el.style.left = `${Math.min(box.x, x) - rect.left}px`
    box.el.style.top = `${Math.min(box.y, y) - rect.top}px`
    box.el.style.width = `${Math.abs(x - box.x)}px`
    box.el.style.height = `${Math.abs(y - box.y)}px`
  }

  private cancelBox(): void {
    this.boxSelect?.el.remove()
    this.boxSelect = null
  }

  private endBox(): void {
    const box = this.boxSelect
    if (!box) return
    this.cancelBox()
    const { x, y } = box.to
    if (Math.abs(x - box.x) < DRAG_START && Math.abs(y - box.y) < DRAG_START) return
    const found = this.view.placementsInRect(box.x, box.y, x, y)
    this.assign([...box.before, ...found])
    this.options.setStatus(`${this._selection.length} selected.`, 'ok')
  }

  // ── Changes ───────────────────────────────────────────────────────

  /**
   * Sets fields of the selection: position (render space; the first selected goes there and the others move with
   * it), rotation (degrees, every one), scale (every model), doodad set and name set (every WMO).
   */
  edit(change: {
    position?: [number, number, number]
    rotation?: [number, number, number]
    scale?: number
    doodadSet?: number
    nameSet?: number
  }): void {
    const first = this.selected()
    if (!first) return
    this.begin()
    if (change.position) {
      const [x, y, z] = renderOf(first.record.position)
      const d = [change.position[0] - x, change.position[1] - y, change.position[2] - z] as const
      this.together(() => {
        for (const s of this.starts()) {
          const [sx, sy, sz] = renderOf(s.position)
          this.setPosition(s.ref, sx + d[0], sy + d[1], sz + d[2])
        }
      })
    }
    this.change((sel) => {
      for (const { tile, record } of this.copies(sel)) {
        this.touch(tile)
        if (change.rotation) record.rotation = [...change.rotation]
        if (change.scale !== undefined && !isWmo(record))
          record.scale = Math.max(1, Math.min(0xffff, Math.round(change.scale * 1024)))
        if (change.doodadSet !== undefined && isWmo(record))
          record.doodadSet = Math.max(0, Math.round(change.doodadSet))
        if (change.nameSet !== undefined && isWmo(record)) record.nameSet = Math.max(0, Math.round(change.nameSet))
      }
    })
    this.together(() => this._selection.forEach((r) => this.adopt(r)))
    this.end()
  }

  /** Turns each selected placement by some degrees about one of its axes (0 tilt, 1 turn, 2 roll). */
  turnBy(axis: 0 | 1 | 2, degrees: number): void {
    if (!this._selection.length) return
    this.begin()
    this.change((sel) => {
      for (const { tile, record } of this.copies(sel)) {
        this.touch(tile)
        const r = [...record.rotation] as [number, number, number]
        r[axis] = wrapDeg(r[axis] + degrees)
        record.rotation = r
      }
    })
    this.end()
  }

  /** Puts the selection on the ground under each one. */
  dropToGround(): void {
    if (!this._selection.length) return
    this.begin()
    let missing = 0
    this.together(() => {
      for (const s of this.starts()) {
        const [x, , z] = renderOf(s.position)
        const ground = this.view.groundHeight(x, z)
        if (ground === null) missing++
        else this.setPosition(s.ref, x, ground, z)
      }
    })
    this.end()
    if (missing) this.options.setStatus(`The ground under ${missing} of them is not loaded.`, 'error')
  }

  /** Gives the selected placements another model (models get a model, WMOs a WMO). Returns how many changed. */
  replaceModel(path: string): number {
    const wmo = /\.wmo$/i.test(path)
    let changed = 0
    this.begin()
    this.change((sel) => {
      if ((sel.kind === 'wmo') !== wmo) return false
      for (const { tile, record } of this.copies(sel)) {
        this.touch(tile)
        record.path = path
      }
      changed++
      return true
    })
    this.end()
    return changed
  }

  /** Deletes the selection from every tile that has it. */
  remove(): void {
    if (!this._selection.length) return
    this.begin()
    const tiles = new Set<ObjectTile>()
    const gone = new Set<string>()
    for (const sel of this._selection) {
      for (const { tile } of this.copies(sel)) tiles.add(tile)
      gone.add(refKey(sel))
      this.touched.delete(refKey(sel))
    }
    for (const tile of tiles) {
      this.touch(tile)
      tile.objects.doodads = tile.objects.doodads.filter((d) => !gone.has(`doodad:${d.uniqueId}`))
      tile.objects.wmos = tile.objects.wmos.filter((w) => !gone.has(`wmo:${w.uniqueId}`))
    }
    this.found = null
    this.view.refreshObjectsOf(tiles)
    const count = this._selection.length
    this._selection = []
    this.end()
    this.letGo()
    this.options.setStatus(count > 1 ? `${count.toLocaleString()} deleted.` : '', 'ok')
  }

  /** Deletes every model and WMO a tile lists (and their copies in the other loaded tiles). False: it had none. */
  clearTile(tile: ObjectTile): boolean {
    const refs: PlacementRef[] = [
      ...tile.objects.doodads.map((d) => ({ kind: 'doodad' as const, uniqueId: d.uniqueId })),
      ...tile.objects.wmos.map((w) => ({ kind: 'wmo' as const, uniqueId: w.uniqueId }))
    ]
    if (!refs.length) return false
    this._selection = refs
    this.remove()
    return true
  }

  /** Hides the selection in the view (not saved; Show all brings them back). */
  hideSelected(): void {
    if (!this._selection.length) return
    this.view.setPlacementsHidden([...this._selection], true)
    this.select(null)
    this.options.setStatus(`${this.view.hiddenPlacementCount} hidden: Shift+H or Show all brings them back.`, 'ok')
  }

  showAll(): void {
    this.view.showAllPlacements()
    this.options.changed()
  }

  copy(): void {
    const starts = this.starts()
    if (!starts.length) return
    const records: Placement[] = []
    const offsets: [number, number, number][] = []
    const [ox, oy, oz] = renderOf(starts[0]!.position)
    for (const s of starts) {
      const record = this.copies(s.ref)[0]?.record
      if (!record) continue
      const [x, y, z] = renderOf(record.position)
      records.push(structuredClone(record))
      offsets.push([x - ox, y - oy, z - oz])
    }
    this.clipboard = { records, offsets }
    const what = records.length === 1 ? shortName(records[0]!.path) : `${records.length} objects`
    this.options.setStatus(
      `Copied ${what}: Ctrl+V puts ${records.length === 1 ? 'it' : 'them'} under the cursor.`,
      'ok'
    )
    this.options.changed()
  }

  /** Puts a copy of what was copied on the ground under a screen point (new uniqueIds, the same turns and sizes). */
  async paste(clientX: number, clientY: number): Promise<void> {
    const copied = this.clipboard
    if (!copied) return
    const ground = this.view.groundPoint(clientX, clientY)
    if (!ground) return this.options.setStatus('Point at the ground to paste.', 'error')
    // The first one on the ground there; the others where they were from it (on the ground under them with snap on).
    const at = copied.offsets.map(([dx, dy, dz], i) => {
      const x = ground.x + dx
      const z = ground.z + dz
      const ground2 = i > 0 && this.snapToGround ? this.view.groundHeight(x, z) : null
      return { x, y: ground2 ?? ground.y + dy, z }
    })
    await this.add(
      copied.records.map((r) => structuredClone(r)),
      at
    )
  }

  /** Puts the picked model (or the one given: a drop from the browser) on the ground under a screen point. */
  async place(clientX: number, clientY: number, path = this.placeModel): Promise<void> {
    if (!path) return this.options.setStatus('Pick a model or WMO to place first.', 'error')
    const ground = this.view.groundPoint(clientX, clientY)
    if (!ground) return this.options.setStatus('Click on the ground to place it.', 'error')
    const turn = this.randomTurn ? Math.round(Math.random() * 3600) / 10 : 0
    const tilt = Math.max(0, Math.min(90, this.randomTilt))
    const lean = (): number => (tilt > 0 ? Math.round((Math.random() * 2 - 1) * tilt * 10) / 10 : 0)
    const rotation: [number, number, number] = [lean(), turn, lean()]
    const vary = Math.min(0.9, Math.max(0, this.randomScale))
    const size = this.placeScale * (1 + (Math.random() * 2 - 1) * vary)
    const position = fileOf(ground.x, ground.y, ground.z)
    const record: Placement = /\.wmo$/i.test(path)
      ? {
          uniqueId: 0,
          path,
          position,
          rotation,
          extentsMin: [position[0] - 1, position[1] - 1, position[2] - 1],
          extentsMax: [position[0] + 1, position[1] + 1, position[2] + 1],
          flags: 0,
          doodadSet: 0,
          nameSet: 0,
          scale: 0,
          chunks: []
        }
      : {
          uniqueId: 0,
          path,
          position,
          rotation,
          scale: Math.max(1, Math.min(0xffff, Math.round(size * 1024))),
          flags: 0,
          chunks: []
        }
    await this.add([record], [ground])
  }

  /** Adds records (each gets a new uniqueId) at render positions, in the tiles there; they become the selection. */
  private async add(records: Placement[], at: { x: number; y: number; z: number }[]): Promise<void> {
    const mapId = this.view.mapId
    if (mapId === null || !records.length) return
    const tiles = at.map((p) => {
      const [tx, ty] = tileOf(p.x, p.z)
      return this.view.terrainOf(tx, ty)?.tile as unknown as ObjectTile | undefined
    })
    if (tiles.some((t) => !t)) return this.options.setStatus('That tile is not loaded.', 'error')
    let ids: number[]
    this.options.setStatus(records.length === 1 ? 'Numbering the new object…' : 'Numbering the new objects…', 'busy')
    try {
      ids = await window.api.world.newUniqueIds(mapId, records.length)
    } catch (err) {
      return this.options.setStatus(`Couldn’t number the new objects: ${errorMessage(err)}`, 'error')
    }
    this.options.setStatus('', 'ok')
    this.begin()
    const added: PlacementRef[] = []
    records.forEach((record, i) => {
      const p = at[i]!
      const tile = tiles[i]!
      const was = renderOf(record.position)
      record.uniqueId = ids[i]!
      record.position = fileOf(p.x, p.y, p.z)
      if (isWmo(record)) {
        // The extents move with it; they are made again from the WMO itself on save.
        const d = [p.x - was[0], p.y - was[1], p.z - was[2]] as const
        record.extentsMin = record.extentsMin.map((v, k) => v + d[k]!) as [number, number, number]
        record.extentsMax = record.extentsMax.map((v, k) => v + d[k]!) as [number, number, number]
      }
      record.chunks = []
      this.touch(tile)
      const ref: PlacementRef = { kind: isWmo(record) ? 'wmo' : 'doodad', uniqueId: record.uniqueId }
      if (isWmo(record)) tile.objects.wmos.push(record)
      else tile.objects.doodads.push(record)
      this.marked(ref)
      added.push(ref)
    })
    this.found = null
    this.view.refreshObjectsOf(new Set(tiles as ObjectTile[]))
    this.letGo()
    this._selection = added
    this.end()
  }

  /** Moves one placement (every copy) to a render position; a WMO's extents move with it. */
  private setPosition(sel: PlacementRef, x: number, y: number, z: number): void {
    for (const { tile, record } of this.copies(sel)) {
      this.touch(tile)
      const was = renderOf(record.position)
      record.position = fileOf(x, y, z)
      if (isWmo(record)) {
        const d = [x - was[0], y - was[1], z - was[2]] as const
        record.extentsMin = record.extentsMin.map((v, k) => v + d[k]!) as [number, number, number]
        record.extentsMax = record.extentsMax.map((v, k) => v + d[k]!) as [number, number, number]
      }
    }
    this.marked(sel)
    this.refreshTiles(sel)
  }

  /**
   * The gizmo was dragged. Move: everything moves with it. Turn: one object turns about all three axes; a group
   * turns about the up axis around the gizmo. Size: models grow or shrink (a group spreads out with them). Every copy
   * of a model (selectSame) turns and grows where it stands.
   */
  private gizmoMoved(
    at: { x: number; y: number; z: number },
    yaw: number,
    scale: number,
    euler: { x: number; y: number; z: number }
  ): void {
    const drag = this.drag
    if (!drag?.gizmo || !drag.starts.length) return
    this.together(() => this.followGizmo(drag, at, yaw, scale, euler))
  }

  private followGizmo(
    drag: NonNullable<ObjectEditor['drag']>,
    at: { x: number; y: number; z: number },
    yaw: number,
    scale: number,
    euler: { x: number; y: number; z: number }
  ): void {
    const c = drag.centre
    if (this.gizmoMode === 'translate') {
      for (const s of drag.starts) {
        const [x, y, z] = renderOf(s.position)
        this.setPosition(s.ref, x + at.x - c.x, y + at.y - c.y, z + at.z - c.z)
      }
    } else if (this.gizmoMode === 'rotate' && drag.starts.length === 1) {
      const s = drag.starts[0]!
      for (const { tile, record } of this.copies(s.ref)) {
        this.touch(tile)
        record.rotation = rotationOfEuler(euler)
      }
      this.marked(s.ref)
      this.refreshTiles(s.ref)
    } else if (this.gizmoMode === 'rotate') {
      // A group: the turn about the up axis since the drag began, around the gizmo.
      const turn = yaw - drag.yaw
      const cos = Math.cos(turn)
      const sin = Math.sin(turn)
      for (const s of drag.starts) {
        const [x, y, z] = renderOf(s.position)
        const dx = x - c.x
        const dz = z - c.z
        if (this.each) this.marked(s.ref)
        else this.setPosition(s.ref, c.x + dx * cos + dz * sin, y, c.z - dx * sin + dz * cos)
        for (const { tile, record } of this.copies(s.ref)) {
          this.touch(tile)
          record.rotation = [s.rotation[0], wrapDeg(s.rotation[1] + turn / DEG), s.rotation[2]]
        }
        this.refreshTiles(s.ref)
      }
    } else {
      // Size.
      const f = Math.max(0.01, scale)
      for (const s of drag.starts) {
        if (drag.starts.length > 1 && !this.each) {
          const [x, y, z] = renderOf(s.position)
          this.setPosition(s.ref, c.x + (x - c.x) * f, y, c.z + (z - c.z) * f)
        }
        if (s.ref.kind !== 'doodad') continue
        for (const { tile, record } of this.copies(s.ref)) {
          this.touch(tile)
          ;(record as AdtDoodad).scale = Math.max(1, Math.min(0xffff, Math.round(s.scale * f)))
        }
        this.marked(s.ref)
        this.refreshTiles(s.ref)
      }
    }
  }

  /**
   * A placement in one tile only that was moved into another loaded tile goes to that tile's list (the client finds
   * placements by the tile they are in).
   */
  private adopt(sel: PlacementRef): void {
    const copies = this.copies(sel)
    if (copies.length !== 1) return
    const { tile, record } = copies[0]!
    const [x, , z] = renderOf(record.position)
    const [tx, ty] = tileOf(x, z)
    if (tx === tile.x && ty === tile.y) return
    const target = this.view.terrainOf(tx, ty)?.tile as unknown as ObjectTile | undefined
    if (!target) return
    this.touch(tile)
    this.touch(target)
    record.chunks = []
    if (isWmo(record)) {
      tile.objects.wmos = tile.objects.wmos.filter((w) => w !== record)
      target.objects.wmos.push(record)
    } else {
      tile.objects.doodads = tile.objects.doodads.filter((d) => d !== record)
      target.objects.doodads.push(record)
    }
    copies[0]!.tile = target
    this.refreshTile(tile)
    this.refreshTile(target)
  }

  /** Where each selected placement is now (for drags and group moves). */
  private starts(): Start[] {
    const out: Start[] = []
    for (const ref of this._selection) {
      const record = this.copies(ref)[0]?.record
      if (!record) continue
      const [x, y, z] = renderOf(record.position)
      const ground = this.view.groundHeight(x, z)
      out.push({
        ref,
        position: [...record.position],
        rotation: [...record.rotation],
        scale: isWmo(record) ? 1024 : record.scale,
        above: ground === null ? 0 : y - ground
      })
    }
    return out
  }

  /** Where the gizmo goes: the middle of the selection, or its first one when it is every copy of a model. */
  private pivot(starts: Start[]): { x: number; y: number; z: number } | null {
    return this.centre(this.each ? starts.slice(0, 1) : starts)
  }

  /** The middle of placements' positions, in render space. */
  private centre(starts: Start[]): { x: number; y: number; z: number } | null {
    if (!starts.length) return null
    let x = 0
    let y = 0
    let z = 0
    for (const s of starts) {
      const p = renderOf(s.position)
      x += p[0]
      y += p[1]
      z += p[2]
    }
    return { x: x / starts.length, y: y / starts.length, z: z / starts.length }
  }

  // ── Undo ──────────────────────────────────────────────────────────

  private begin(): void {
    this.stopSearch()
    this.tx ??= new Map()
  }

  private touch(tile: ObjectTile): void {
    const i = tileIndex(tile)
    if (this.tx && !this.tx.has(i)) this.tx.set(i, clone(tile.objects))
  }

  /** Ends the change going on: one undo step with each tile it changed. */
  private end(): void {
    this.drawLater()
    const tx = this.tx
    this.tx = null
    if (!tx) return
    const edits: ObjectEdit[] = []
    for (const [index, before] of tx) {
      const tile = this.view.terrainOf(index % 64, Math.floor(index / 64))?.tile as unknown as ObjectTile | undefined
      if (!tile) continue
      const after = clone(tile.objects)
      if (JSON.stringify(after) === JSON.stringify(before)) continue
      edits.push({ tile: index, before, after })
      // Read again from its file once it is saved and unloaded.
      this.where?.read.delete(index)
    }
    if (edits.length) this.options.commit(edits)
    this.sync()
    this.options.changed()
  }

  /** Puts the placements `which` of an undo step back. */
  restore(edits: ObjectEdit[], which: 'before' | 'after'): void {
    this.stopSearch()
    const tiles: ObjectTile[] = []
    for (const e of edits) {
      const tile = this.view.terrainOf(e.tile % 64, Math.floor(e.tile / 64))?.tile as unknown as ObjectTile | undefined
      if (!tile) continue
      tile.objects = clone(e[which])
      // Only the placements this step changed are made again on save (an unloaded model's chunk list can't be).
      const other = e[which === 'before' ? 'after' : 'before']
      const was = new Map([
        ...other.doodads.map((d) => [`doodad:${d.uniqueId}`, JSON.stringify(d)] as const),
        ...other.wmos.map((w) => [`wmo:${w.uniqueId}`, JSON.stringify(w)] as const)
      ])
      for (const d of tile.objects.doodads)
        if (was.get(`doodad:${d.uniqueId}`) !== JSON.stringify(d)) this.touched.add(`doodad:${d.uniqueId}`)
      for (const w of tile.objects.wmos)
        if (was.get(`wmo:${w.uniqueId}`) !== JSON.stringify(w)) this.touched.add(`wmo:${w.uniqueId}`)
      tiles.push(tile)
    }
    this.found = null
    this.view.refreshObjectsOf(tiles)
    this._selection = this._selection.filter((r) => this.copies(r).length)
    if (!this._selection.length) this.letGo()
    this.sync()
    this.options.changed()
  }

  /** Forgets which placements changed (after a save or discard). */
  clearTouched(): void {
    this.touched.clear()
  }

  /**
   * Waits (a few seconds at most) for the changed WMOs of these tiles to load, so their extents can be measured on
   * save. False when some are still not in.
   */
  async ready(tiles: ObjectTile[]): Promise<boolean> {
    const waiting = (): boolean =>
      tiles.some((tile) =>
        tile.objects.wmos.some(
          (w) => this.touched.has(`wmo:${w.uniqueId}`) && !this.view.placementBox('wmo', w.uniqueId)?.loaded
        )
      )
    for (const tile of tiles)
      for (const w of tile.objects.wmos) if (this.touched.has(`wmo:${w.uniqueId}`)) this.view.wantWmo(w.uniqueId)
    for (let i = 0; i < 50 && waiting(); i++) await new Promise((r) => setTimeout(r, 100))
    return !waiting()
  }

  /**
   * Before a save: each changed placement of a tile gets the chunks its bounds cover (they list it in MCRF, so the
   * client draws it when one of them is in view), and a changed WMO its extents from its geometry once loaded.
   */
  finish(tile: ObjectTile): void {
    const origin = [tile.x * TILE_SIZE - ZEROPOINT, tile.y * TILE_SIZE - ZEROPOINT]
    const chunksOf = (box: Box3, at: readonly number[]): number[] => {
      const out: number[] = []
      const range = (lo: number, hi: number, o: number): [number, number] => [
        Math.max(0, Math.floor((lo - o) / CHUNK_SIZE)),
        Math.min(15, Math.floor((hi - o) / CHUNK_SIZE))
      ]
      const [c0, c1] = range(box.min.x, box.max.x, origin[0]!)
      const [r0, r1] = range(box.min.z, box.max.z, origin[1]!)
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(r * 16 + c)
      if (out.length) return out
      // Bounds outside the tile: at least the chunk of its position.
      const col = Math.max(0, Math.min(15, Math.floor((at[0]! - origin[0]!) / CHUNK_SIZE)))
      const row = Math.max(0, Math.min(15, Math.floor((at[2]! - origin[1]!) / CHUNK_SIZE)))
      return [row * 16 + col]
    }
    for (const d of tile.objects.doodads) {
      if (!this.touched.has(`doodad:${d.uniqueId}`) && d.chunks.length) continue
      const at = renderOf(d.position)
      const bounds = this.view.placementBox('doodad', d.uniqueId)
      d.chunks = chunksOf(bounds?.box ?? new Box3(new Vector3(...at), new Vector3(...at)), at)
    }
    for (const w of tile.objects.wmos) {
      if (!this.touched.has(`wmo:${w.uniqueId}`) && w.chunks.length) continue
      const at = renderOf(w.position)
      const bounds = this.view.placementBox('wmo', w.uniqueId)
      if (bounds?.loaded) {
        w.extentsMin = fileOf(bounds.box.min.x, bounds.box.min.y, bounds.box.min.z)
        w.extentsMax = fileOf(bounds.box.max.x, bounds.box.max.y, bounds.box.max.z)
      }
      const box = new Box3(new Vector3(...renderOf(w.extentsMin)), new Vector3(...renderOf(w.extentsMax)))
      w.chunks = chunksOf(box, at)
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────

  /** Every loaded copy of a placement (a big WMO is listed in each tile it reaches). */
  private copies(sel: PlacementRef): { tile: ObjectTile; record: Placement }[] {
    if (this.found?.version !== this.view.terrainVersion) this.found = null
    if (!this.found) {
      const refs = new Map<string, { tile: ObjectTile; record: Placement }[]>()
      for (const mesh of this.view.terrainTiles()) {
        const tile = mesh.tile as unknown as ObjectTile
        const list = (kind: PlacementKind, records: Placement[]): void => {
          for (const record of records) {
            const key = refKey({ kind, uniqueId: record.uniqueId })
            const copies = refs.get(key)
            if (copies) copies.push({ tile, record })
            else refs.set(key, [{ tile, record }])
          }
        }
        list('doodad', tile.objects.doodads)
        list('wmo', tile.objects.wmos)
      }
      this.found = { version: this.view.terrainVersion, refs }
    }
    return this.found.refs.get(refKey(sel)) ?? []
  }

  /** Runs changes that draw tiles again: each tile, the boxes and the gizmo once, at the end. */
  private together(change: () => void): void {
    if (this.stale) return change()
    const stale = (this.stale = new Set())
    try {
      change()
    } finally {
      this.stale = null
      if (this.drag?.moving)
        for (const tile of stale)
          if (!this.view.tileInReach(tile.x, tile.y)) {
            stale.delete(tile)
            this.later.add(tile)
          }
      this.view.refreshObjectsOf(stale)
      this.sync()
    }
  }

  /** Draws the tiles a drag left for its end. */
  private drawLater(): void {
    if (!this.later.size) return
    this.view.refreshObjectsOf(this.later)
    this.later.clear()
  }

  /** Changes each selected placement (false: it was left alone) and draws it again. */
  private change(change: (sel: PlacementRef) => boolean | void): void {
    this.together(() => {
      for (const sel of this._selection) {
        if (change(sel) === false) continue
        this.marked(sel)
        this.refreshTiles(sel)
      }
    })
  }

  private refreshTile(tile: ObjectTile): void {
    if (this.stale) this.stale.add(tile)
    else this.view.refreshObjects(tile.x, tile.y)
  }

  private marked(sel: PlacementRef): void {
    this.touched.add(refKey(sel))
  }

  /** Draws the tiles holding a placement again (the boxes follow on the next sync). */
  private refreshTiles(sel: PlacementRef): void {
    for (const { tile } of this.copies(sel)) this.refreshTile(tile)
  }

  /** The selection boxes, and the gizmo where the selection is. */
  sync(): void {
    if (this.stale) return
    const refs = this.on ? this._selection.filter((r) => this.copies(r).length) : []
    // All in one mesh: there can be thousands.
    const lines = new Float32Array(refs.length * BOX_EDGES.length * 3)
    let n = 0
    let measuring = false
    for (const r of refs) {
      const bounds = this.view.placementBox(r.kind, r.uniqueId)
      if (!bounds?.loaded) {
        measuring = true
        if (r.kind === 'wmo') this.view.wantWmo(r.uniqueId)
      }
      if (!bounds) continue
      const { min, max } = bounds.box
      for (const corner of BOX_EDGES) {
        lines[n++] = corner & 1 ? max.x : min.x
        lines[n++] = corner & 2 ? max.y : min.y
        lines[n++] = corner & 4 ? max.z : min.z
      }
    }
    this.boxes.geometry.dispose()
    this.boxes.geometry = new BufferGeometry()
    this.boxes.geometry.setAttribute('position', new BufferAttribute(lines.subarray(0, n), 3))
    this.boxes.visible = n > 0
    // Until a model is in, its box is a guess: measure again shortly.
    if (measuring) {
      clearTimeout(this.remeasure)
      this.remeasure = window.setTimeout(() => this.sync(), 300)
    }
    if (!refs.length) {
      this.view.setGizmo(null)
    } else if (!this.drag?.gizmo) {
      const starts = this.starts()
      const first = starts[0]!
      const single = starts.length === 1
      const at = this.pivot(starts)!
      const euler = eulerOfRotation(first.rotation)
      this.view.setGizmo(at, euler.y, this.gizmoMode, single && this.gizmoMode === 'rotate' ? euler : undefined)
    }
    this.view.redraw()
  }

  dispose(): void {
    clearTimeout(this.remeasure)
    this.setActive(false)
    this.search++
    this.view.overlay.remove(this.boxes)
    this.boxes.geometry.dispose()
    this.boxes.material.dispose()
  }
}

/** A model's file name without its folders. */
export function shortName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
