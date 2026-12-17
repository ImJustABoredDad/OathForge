import {
  faLocationDot,
  faRoute,
  faTrash,
  faTrashCan,
  faTriangleExclamation,
  faXmark
} from '@fortawesome/free-solid-svg-icons'
import { MOVEMENT_TYPE } from '@shared/creature/enums'
import { objectMatrix, rotatedMatrix, spawnMatrix, toServer, yawRotation } from '@shared/spawn'
import type { MapObject, ObjectDetails, WaypointPath } from '@shared/world'
import type { DeleteImpactItem, SpawnEdit, SpawnTemplate, WaypointEdit, WorldEdits } from '@shared/world-edit'
import { openModal } from '../modal'
import { ALL_PHASES, type ViewTool, type WorldView } from '../world/world-view'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { matrixScale } from '../world/math'

/**
 * The Map page's editor: spawning, moving, turning and deleting creatures and game objects, and
 * drawing creatures' waypoint paths. Changes are kept here (and shown in the view) until Save
 * writes them all in one transaction; Discard reads the map again. Nothing is written otherwise.
 *
 * One Select tool edits creatures and game objects alike; new spawns are dragged in from the
 * spawn panel.
 */

/** waypoint_data.move_type (WaypointDefines.h). */
const MOVE_TYPES = ['Walk', 'Run', 'Land', 'Take off']
/** gameobject.state (SharedDefines.h, GOState). */
const GO_STATES = ['Active (open)', 'Ready (closed)', 'Destroyed']
/** Default respawn times of new spawns (the table defaults). */
const CREATURE_RESPAWN = 120
const OBJECT_RESPAWN = 300

/**
 * The warning before Save deletes spawns that have data going with them (waypoints, formations,
 * scripts…), until "Don't ask again". Resolves true to go ahead (also when there is nothing to warn about).
 */
async function confirmDeleteData(deleted: WorldEdits['deleted']): Promise<boolean> {
  if (!deleted.length) return true
  const settings = await window.api.settings.get()
  if (!settings.mapView.warnDeleteData) return true
  const items: DeleteImpactItem[] = await window.api.world.deleteImpact(deleted)
  if (!items.length) return true
  const dontAsk = h('input', { type: 'checkbox' })
  return new Promise((resolve) => {
    openModal({
      title: 'Deleted spawns have data that goes with them',
      icon: faTriangleExclamation,
      width: 480,
      body: h(
        'div',
        { class: 'form-col' },
        h(
          'p',
          {},
          'Saving deletes these along with the spawns. Anything else that used them (another creature, a script) would lose them too:'
        ),
        h('ul', {}, ...items.map((i) => h('li', {}, `${i.label}: ${i.count}`)))
      ),
      footerStart: h('label', { class: 'check muted' }, dontAsk, h('span', {}, "Don't ask again")),
      onCancel: () => resolve(false),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve(false) },
        {
          label: 'Delete and Save',
          kind: 'danger',
          onClick: async () => {
            if (dontAsk.checked) {
              const current = await window.api.settings.get()
              await window.api.settings.update('mapView', { ...current.mapView, warnDeleteData: false })
            }
            resolve(true)
          }
        }
      ]
    })
  })
}

const DEG = 180 / Math.PI
const keyOf = (kind: MapObject['kind'], guid: number): string => `${kind}:${guid}`

interface PathDraft {
  id: number
  /** The creature it belongs to (a negative guid for a new one). */
  guid: number
  /** creature_template_addon's path: shared by the entry's spawns. */
  fromTemplate: boolean
  points: WaypointEdit[]
}

/** An object's state in the view, for undo. */
interface ObjectState {
  present: boolean
  matrix: number[]
  path: number
  movement: number
  wander: number
  phaseMask: number
  /** creature_template.scale its matrix was drawn with (1 for game objects). */
  scale: number
}

/** Everything the editor holds at one moment: what undo goes back to. */
interface Snapshot {
  spawns: Map<string, SpawnEdit>
  deleted: Map<string, { kind: MapObject['kind']; guid: number }>
  paths: Map<number, PathDraft>
  removedPaths: Map<number, { id: number; guid: number }>
  templates: Map<string, SpawnTemplate>
  scales: Map<number, number>
  objects: Map<MapObject, ObjectState>
  nextGuid: number
  nextPath: number
}

interface HistoryStep {
  label: string
  at: number
  /** Steps with the same key close together are one step (typing in a field). */
  merge?: string
  /** The state before the step (undo), or after it (redo). */
  state: Snapshot
}

/** One step of the action history, for the History list. */
export interface HistoryItem {
  label: string
  at: number
  /** Undone (redo brings it back). */
  undone: boolean
}

/** The most steps kept. */
const HISTORY_LIMIT = 300

/** What a spawn looks like now: the database row with the editor's changes on top. */
interface SpawnValues {
  position: [number, number, number]
  orientation: number
  spawnTime: number
  phaseMask: number
  spawnMask: number
  movementType: number
  wanderDistance: number
  state: number
}

export interface MapEditorOptions {
  view: WorldView
  mapId: () => number | null
  /** The changes or the mode changed: the page updates its header and the panel. */
  onChange: () => void
  /** The selected spawn's values changed (dragged…): the panel shows them again. */
  onEdited: () => void
  setStatus: (text: string, kind?: 'ok' | 'error' | 'busy') => void
}

export class MapEditor implements ViewTool {
  /** A template being spawned: each click on the ground puts one down. */
  placing: SpawnTemplate | null = null
  /** Clicks on the ground add waypoints to the selected creature's path. */
  addingPoints = false

  private spawns = new Map<string, SpawnEdit>()
  private deleted = new Map<string, { kind: MapObject['kind']; guid: number }>()
  private paths = new Map<number, PathDraft>()
  private removedPaths = new Map<number, { id: number; guid: number }>()
  /** New spawns: the template they came from. */
  private templates = new Map<string, SpawnTemplate>()
  private nextGuid = -1
  private nextPath = -1
  private drag: {
    kind: 'move' | 'turn' | 'point' | 'gizmo'
    o: MapObject | null
    point: number
    moved: boolean
    /** creature_template.scale when a scale drag started. */
    scaleStart?: number
    /** Direct turn by dragging the selected model, independent of terrain or collision hits. */
    turnStart?: { x: number; yaw: number }
  } | null = null
  /** What the gizmo does: move along the axes, turn about the up axis, or scale a creature. */
  gizmoMode: 'translate' | 'rotate' | 'scale' = 'translate'
  /** creature_template.scale as edited, by entry (the scale tool). */
  private scales = new Map<number, number>()
  /** creature_template.scale in the database, by entry (read when the scale tool needs it). */
  private baseScales = new Map<number, number>()
  private loadingScales = new Set<number>()
  /** Undo and redo steps; each holds the editor's state before (undo) or after (redo) it. */
  private past: HistoryStep[] = []
  private future: HistoryStep[] = []
  /** Objects the editor changed, as they were before the first change. */
  private known = new Map<MapObject, ObjectState>()
  /** Paths the editor changed, as the view had them before the first change (null: none). */
  private originalPaths = new Map<number, WaypointPath | null>()
  /** >0 inside a recorded step: what it does is part of that step. */
  private recording = 0
  private busy = false
  private revision = 0

  get editRevision(): number {
    return this.revision
  }

  constructor(private readonly options: MapEditorOptions) {
    options.view.onGizmoChange = (at, yaw, scale) => this.gizmoMoved(at, yaw, scale)
  }

  // ── The gizmo ────────────────────────────────────────────────────

  setGizmoMode(mode: 'translate' | 'rotate' | 'scale'): void {
    this.gizmoMode = mode
    this.syncGizmo()
    this.options.onChange()
  }

  /**
   * Puts the gizmo on what's being edited: the marked waypoint of the selected creature, else
   * the selected spawn (at its spawn point, which is what is saved).
   */
  syncGizmo(): void {
    const view = this.view
    const o = view.selection
    if (!o || this.placing) {
      view.setGizmo(null)
      return
    }
    const marked = o.kind === 'creature' && o.path ? view.markedPoint : -1
    if (this.gizmoMode === 'scale') {
      // Game objects and waypoints aren't scaled; a creature once its template scale is read.
      if (o.kind !== 'creature' || marked >= 0 || !this.baseScales.has(o.entry)) {
        view.setGizmo(null)
        if (o.kind === 'creature' && marked < 0) this.loadScale(o.entry)
        return
      }
      const m = o.matrix
      view.setGizmo({ x: m[12]!, y: m[13]!, z: m[14]! }, facingOf(m), 'scale')
      return
    }
    const point = marked >= 0 ? this.pointsOf(o)[marked] : undefined
    if (point) {
      const [x, y, z] = point.position
      view.setGizmo({ x: -y, y: z, z: -x }, point.orientation ?? 0, this.gizmoMode)
      return
    }
    const m = o.matrix
    view.setGizmo({ x: m[12]!, y: m[13]!, z: m[14]! }, facingOf(m), this.gizmoMode)
  }

  /** The gizmo was dragged: the marked waypoint or the spawn follows it. */
  private gizmoMoved(at: { x: number; y: number; z: number }, yaw: number, scale: number): void {
    const drag = this.drag
    const o = drag?.kind === 'gizmo' ? drag.o : null
    if (!o || !drag) return
    if (!drag.moved) {
      const what =
        drag.point >= 0 ? `a waypoint of ${nameOf(o)}` : this.gizmoMode === 'scale' ? `every ${nameOf(o)}` : nameOf(o)
      const verb = this.gizmoMode === 'translate' ? 'Moved' : this.gizmoMode === 'rotate' ? 'Turned' : 'Scaled'
      this.startDragStep(`${verb} ${what}`, o)
    }
    drag.moved = true
    if (this.gizmoMode === 'scale') {
      if (o.kind === 'creature' && drag.scaleStart !== undefined)
        this.setScale(o.entry, Math.round(Math.min(50, Math.max(0.05, drag.scaleStart * scale)) * 1000) / 1000)
      return
    }
    if (drag.point >= 0) {
      if (this.gizmoMode === 'translate') this.movePoint(o, drag.point, at, this.sharedPath)
      else {
        const point = this.draftOf(o, this.sharedPath)?.points[drag.point]
        if (point) point.orientation = yaw
      }
    } else if (this.gizmoMode === 'translate') {
      this.edit(o, { position: toServer(at.x, at.y, at.z) })
    } else {
      this.edit(o, { orientation: yaw })
    }
  }

  private get view(): WorldView {
    return this.options.view
  }

  // ── State ────────────────────────────────────────────────────────

  /** Whether the panel edits this object (the mode is its kind). */
  edits(_o: MapObject): boolean {
    return true
  }

  get changeCount(): number {
    let n = this.spawns.size + this.deleted.size + this.removedPaths.size + this.changedScales().length
    for (const p of this.paths.values()) if (!this.removedPaths.has(p.id)) n++
    return n
  }

  isDirty(): boolean {
    return this.changeCount > 0
  }

  get saving(): boolean {
    return this.busy
  }

  /** Stops placing and adding points (Esc). True if there was something to stop. */
  stopTool(): boolean {
    if (!this.placing && !this.addingPoints) return false
    this.placing = null
    this.addingPoints = false
    this.options.onChange()
    return true
  }

  startPlacing(template: SpawnTemplate): void {
    this.placing = template
    this.addingPoints = false
    this.options.onChange()
  }

  /** The panel's details for a spawn that isn't in the database yet. */
  localDetails(o: MapObject): ObjectDetails | null {
    if (o.guid >= 0) return null
    const v = this.values(o, null)
    return {
      kind: o.kind,
      guid: o.guid,
      entry: o.entry,
      name: o.name,
      subname: 'New spawn (not saved)',
      position: v.position,
      orientation: v.orientation * DEG,
      spawnTime: v.spawnTime,
      phaseMask: v.phaseMask,
      spawnMask: v.spawnMask,
      movementType: v.movementType,
      wanderDistance: v.wanderDistance,
      state: v.state,
      displayId: undefined,
      modelPath: o.model?.path
    }
  }

  private values(o: MapObject, d: ObjectDetails | null): SpawnValues {
    const e = this.spawns.get(keyOf(o.kind, o.guid))
    const m = o.matrix
    return {
      position: e?.position ?? toServer(m[12]!, m[13]!, m[14]!),
      orientation: e?.orientation ?? (d ? d.orientation / DEG : facingOf(m)),
      spawnTime: e?.spawnTime ?? d?.spawnTime ?? (o.kind === 'creature' ? CREATURE_RESPAWN : OBJECT_RESPAWN),
      phaseMask: e?.phaseMask ?? d?.phaseMask ?? 1,
      spawnMask: e?.spawnMask ?? d?.spawnMask ?? 1,
      movementType: e?.movementType ?? d?.movementType ?? o.movement,
      wanderDistance: e?.wanderDistance ?? d?.wanderDistance ?? o.wander,
      state: e?.state ?? d?.state ?? 1
    }
  }

  /** Changes fields of a spawn; a new place or facing moves it in the view. */
  edit(o: MapObject, patch: Partial<SpawnEdit>): void {
    this.record(
      `Changed ${nameOf(o)}`,
      [o],
      () => this.editNow(o, patch),
      `edit:${o.kind}:${o.guid}:${Object.keys(patch).sort().join()}`
    )
  }

  private editNow(o: MapObject, patch: Partial<SpawnEdit>): void {
    const key = keyOf(o.kind, o.guid)
    let e = this.spawns.get(key)
    if (!e) {
      e = { kind: o.kind, guid: o.guid, isNew: o.guid < 0, entry: o.entry, map: this.options.mapId() ?? 0 }
      this.spawns.set(key, e)
    }
    Object.assign(e, patch)
    if (patch.movementType !== undefined) o.movement = patch.movementType
    if (patch.wanderDistance !== undefined) o.wander = patch.wanderDistance
    if (patch.phaseMask !== undefined && patch.phaseMask !== o.phaseMask) {
      // Out of the phases shown, it goes from the view (Undo brings it back).
      o.phaseMask = patch.phaseMask
      this.view.refreshSpawned()
    }

    const m = o.matrix
    const scale = matrixScale(m)
    if (patch.orientation !== undefined) {
      const [x, y, z] = e.position ?? toServer(m[12]!, m[13]!, m[14]!)
      if (o.kind === 'creature') {
        this.view.moveObject(o, spawnMatrix(x, y, z, patch.orientation, scale))
      } else {
        // Turning a game object sets its rotation to a turn about Z (as .gobject turn does).
        e.rotation = yawRotation(patch.orientation)
        this.view.moveObject(o, rotatedMatrix(x, y, z, e.rotation, scale))
      }
    } else if (patch.position) {
      const [x, y, z] = patch.position
      const next = [...m]
      next[12] = -y
      next[13] = z
      next[14] = -x
      this.view.moveObject(o, next)
    }
    if (patch.position) {
      const area = this.view.areaAt(-patch.position[1], -patch.position[0])
      if (area) e.areaId = area
    }
    // A path drawn with the creature's new movement type (walked or only stored).
    if (patch.movementType !== undefined && o.path) this.applyPath(o)
    // While dragging, the panel is built again once, on release.
    if (!this.drag) this.options.onChange()
  }

  /** Puts a new spawn of the template at a render position, facing the camera. */
  spawn(template: SpawnTemplate, at: { x: number; y: number; z: number }): MapObject {
    return this.record(`Spawned ${template.name || template.entry}`, [], () => this.spawnNow(template, at))
  }

  private spawnNow(template: SpawnTemplate, at: { x: number; y: number; z: number }): MapObject {
    const guid = this.nextGuid--
    const position = toServer(at.x, at.y, at.z)
    const cam = this.view.camera.position
    const orientation = Math.atan2(-(cam.x - at.x), -(cam.z - at.z))
    const rotation = yawRotation(orientation)
    // In the phase being looked at (phase 1 when every phase is shown).
    const phaseMask = this.view.phaseMask === ALL_PHASES ? 1 : this.view.phaseMask
    if (template.kind === 'creature' && !this.baseScales.has(template.entry))
      this.baseScales.set(template.entry, template.templateScale)
    const drawnScale =
      template.kind === 'creature'
        ? (template.scale / (template.templateScale || 1)) * this.scaleOf(template.entry)
        : template.scale
    const matrix =
      template.kind === 'creature'
        ? spawnMatrix(position[0], position[1], position[2], orientation, drawnScale)
        : objectMatrix(position[0], position[1], position[2], orientation, rotation, template.scale)
    const o: MapObject = {
      kind: template.kind,
      guid,
      entry: template.entry,
      name: template.name,
      subname: template.subname,
      reaction: template.reaction,
      model: template.model,
      wmo: template.wmo,
      matrix,
      path: 0,
      movement: 0,
      wander: 0,
      startPoint: 0,
      walkSpeed: 2.5,
      runSpeed: 7,
      phaseMask
    }
    this.known.set(o, { ...this.stateOf(o), present: false })
    const key = keyOf(o.kind, guid)
    this.templates.set(key, template)
    this.spawns.set(key, {
      kind: o.kind,
      guid,
      isNew: true,
      entry: o.entry,
      map: this.options.mapId() ?? 0,
      position,
      orientation,
      areaId: this.view.areaAt(at.x, at.z) || undefined,
      spawnTime: o.kind === 'creature' ? CREATURE_RESPAWN : OBJECT_RESPAWN,
      phaseMask,
      spawnMask: 1,
      ...(o.kind === 'creature' ? { movementType: 0, wanderDistance: 0 } : { rotation, state: 1 })
    })
    this.view.addObject(o)
    this.options.onChange()
    return o
  }

  /** Deletes a spawn (a new one is simply dropped). */
  remove(o: MapObject): void {
    this.record(`Deleted ${nameOf(o)}`, [o], () => this.removeNow(o))
  }

  private removeNow(o: MapObject): void {
    const key = keyOf(o.kind, o.guid)
    this.spawns.delete(key)
    this.templates.delete(key)
    if (o.guid >= 0) this.deleted.set(key, { kind: o.kind, guid: o.guid })
    // Its new path goes with it.
    if (o.kind === 'creature' && o.path < 0) this.paths.delete(o.path)
    this.view.removeObject(o)
    this.options.onChange()
  }

  // ── Waypoints ────────────────────────────────────────────────────

  /** The creature's path as the editor has it (made from the view's on the first change). */
  private draftOf(o: MapObject, fromTemplate = false): PathDraft | null {
    if (!o.path) return null
    let draft = this.paths.get(o.path)
    if (draft) return draft
    const path = this.view.pathOf(o.path)
    if (!path) return null
    this.touchPath(o.path)
    const points: WaypointEdit[] = []
    for (let i = 0; i < path.pointIds.length; i++) {
      const f = path.facings[i]!
      points.push({
        position: toServer(path.points[i * 3]!, path.points[i * 3 + 1]!, path.points[i * 3 + 2]!),
        orientation: Number.isNaN(f) ? null : f,
        delay: path.delays[i]!,
        moveType: path.moveTypes[i]!
      })
    }
    draft = { id: o.path, guid: o.guid, fromTemplate, points }
    this.paths.set(o.path, draft)
    return draft
  }

  /** The points of a creature's path for the panel (the editor's, else the view's). */
  pointsOf(o: MapObject): WaypointEdit[] {
    const draft = this.paths.get(o.path)
    if (draft) return draft.points
    const path = this.view.pathOf(o.path)
    if (!path) return []
    const out: WaypointEdit[] = []
    for (let i = 0; i < path.pointIds.length; i++) {
      const f = path.facings[i]!
      out.push({
        position: toServer(path.points[i * 3]!, path.points[i * 3 + 1]!, path.points[i * 3 + 2]!),
        orientation: Number.isNaN(f) ? null : f,
        delay: path.delays[i]!,
        moveType: path.moveTypes[i]!
      })
    }
    return out
  }

  /** Shows the editor's version of a creature's path in the view. */
  private applyPath(o: MapObject): void {
    const draft = this.paths.get(o.path)
    if (!draft) {
      this.view.refreshHighlight()
      return
    }
    this.view.setPath(draft.id, toWaypointPath(draft, o.movement === 2))
  }

  /**
   * A creature's path changed: it walks it from now on (MovementType 2, as the server needs to
   * use the path), and the view shows the new path and sets it walking.
   */
  private pathChanged(o: MapObject): void {
    if (o.movement !== 2)
      this.edit(o, { movementType: 2 }) // shows the path too
    else this.applyPath(o)
  }

  /** Gives a creature a new, empty path (and waypoint movement); clicks on the ground then add points. */
  addPath(o: MapObject): void {
    this.record(`Gave ${nameOf(o)} a path`, [o], () => this.addPathNow(o))
  }

  private addPathNow(o: MapObject): void {
    const id = this.nextPath--
    this.touchPath(id)
    this.paths.set(id, { id, guid: o.guid, fromTemplate: false, points: [] })
    o.path = id
    this.edit(o, { movementType: 2 })
    this.applyPath(o)
    this.addingPoints = true
    this.options.onChange()
  }

  /** Takes the path off the creature (its points are deleted on save) and stops it walking. */
  removePath(o: MapObject): void {
    this.record(`Took the path off ${nameOf(o)}`, [o], () => this.removePathNow(o))
  }

  private removePathNow(o: MapObject): void {
    const id = o.path
    if (!id) return
    this.touchPath(id)
    this.paths.delete(id)
    if (id > 0) this.removedPaths.set(id, { id, guid: o.guid })
    o.path = 0
    this.addingPoints = false
    this.view.setPath(id, null)
    if (o.movement === 2) this.edit(o, { movementType: 0 })
    this.options.onChange()
  }

  /** Adds a point after the marked one (or at the end) and marks it. */
  addPoint(o: MapObject, at: { x: number; y: number; z: number }, fromTemplate: boolean): void {
    this.record(`Added a waypoint to ${nameOf(o)}`, [o], () => this.addPointNow(o, at, fromTemplate))
  }

  private addPointNow(o: MapObject, at: { x: number; y: number; z: number }, fromTemplate: boolean): void {
    const draft = this.draftOf(o, fromTemplate)
    if (!draft) return
    const marked = this.view.markedPoint
    const index = marked >= 0 && marked < draft.points.length ? marked + 1 : draft.points.length
    const previous = draft.points[index - 1]
    draft.points.splice(index, 0, {
      position: toServer(at.x, at.y, at.z),
      orientation: null,
      delay: 0,
      moveType: previous?.moveType ?? 0
    })
    this.pathChanged(o)
    this.view.highlightPoint(index)
    this.options.onChange()
  }

  movePoint(o: MapObject, index: number, at: { x: number; y: number; z: number }, fromTemplate: boolean): void {
    this.record(`Moved a waypoint of ${nameOf(o)}`, [o], () => this.movePointNow(o, index, at, fromTemplate))
  }

  private movePointNow(
    o: MapObject,
    index: number,
    at: { x: number; y: number; z: number },
    fromTemplate: boolean
  ): void {
    const draft = this.draftOf(o, fromTemplate)
    const point = draft?.points[index]
    if (!point) return
    point.position = toServer(at.x, at.y, at.z)
    this.pathChanged(o)
  }

  editPoint(o: MapObject, index: number, patch: Partial<WaypointEdit>, fromTemplate: boolean): void {
    this.record(
      `Changed waypoint ${index + 1} of ${nameOf(o)}`,
      [o],
      () => this.editPointNow(o, index, patch, fromTemplate),
      `point:${o.guid}:${index}:${Object.keys(patch).sort().join()}`
    )
  }

  private editPointNow(o: MapObject, index: number, patch: Partial<WaypointEdit>, fromTemplate: boolean): void {
    const point = this.draftOf(o, fromTemplate)?.points[index]
    if (!point) return
    Object.assign(point, patch)
    this.pathChanged(o)
    this.options.onChange()
  }

  deletePoint(o: MapObject, index: number, fromTemplate: boolean): void {
    this.record(`Deleted waypoint ${index + 1} of ${nameOf(o)}`, [o], () => this.deletePointNow(o, index, fromTemplate))
  }

  private deletePointNow(o: MapObject, index: number, fromTemplate: boolean): void {
    const draft = this.draftOf(o, fromTemplate)
    if (!draft || !draft.points[index]) return
    draft.points.splice(index, 1)
    this.pathChanged(o)
    this.view.highlightPoint(Math.min(index, draft.points.length - 1))
    this.options.onChange()
  }

  /** Whether the selected creature's path is the template's (shared); the panel says so. */
  private sharedPath = false
  setSharedPath(shared: boolean): void {
    this.sharedPath = shared
  }

  // ── The view tool ────────────────────────────────────────────────

  down(e: PointerEvent): boolean {
    if (this.placing) return false
    const view = this.view
    const selected = view.selection
    // The gizmo's handles come first: the gizmo drags itself, and gizmoMoved follows it.
    if (selected && view.gizmoHot) {
      const marked = selected.kind === 'creature' && selected.path ? view.markedPoint : -1
      this.drag = { kind: 'gizmo', o: selected, point: marked, moved: false, scaleStart: this.scaleOf(selected.entry) }
      view.freezeCreature(selected)
      return true
    }
    if (selected?.kind === 'creature') {
      const point = view.pickPoint(e.clientX, e.clientY)
      if (point >= 0) {
        this.drag = { kind: 'point', o: selected, point, moved: false }
        // It waits at its spawn point while its path is being changed, then walks the new one.
        view.freezeCreature(selected)
        return true
      }
    }
    const hit = view.pickObject(e.clientX, e.clientY)
    if (hit && hit === selected) {
      const rotate = this.gizmoMode === 'rotate' && !e.ctrlKey
      this.drag = {
        kind: e.ctrlKey || rotate ? 'turn' : 'move',
        o: hit,
        point: -1,
        moved: false,
        turnStart: rotate ? { x: e.clientX, yaw: facingOf(hit.matrix) } : undefined
      }
      // A walking creature goes back to its spawn point, which is what is moved or turned.
      view.freezeCreature(hit)
      return true
    }
    return false
  }

  /** The newest drag move asked for: an answer that comes after a newer one is dropped. */
  private moveTicket = 0

  move(e: PointerEvent): void {
    const drag = this.drag
    if (!drag?.o || drag.kind === 'gizmo') return
    if (drag.turnStart) {
      const dx = e.clientX - drag.turnStart.x
      if (!drag.moved && Math.abs(dx) < 3) return
      if (!drag.moved) this.startDragStep('Turned ' + nameOf(drag.o), drag.o)
      drag.moved = true
      this.edit(drag.o, { orientation: drag.turnStart.yaw + dx / DEG })
      return
    }
    // With the server's collision data the point can be on a building: that's asked of the main process.
    if (!this.view.collision) {
      const at = this.view.groundPoint(e.clientX, e.clientY)
      if (at) this.dragTo(drag, at)
      return
    }
    const ticket = ++this.moveTicket
    void this.view.surfacePoint(e.clientX, e.clientY).then((at) => {
      if (at && ticket === this.moveTicket && this.drag === drag) this.dragTo(drag, at)
    })
  }

  private dragTo(drag: NonNullable<MapEditor['drag']>, at: { x: number; y: number; z: number }): void {
    if (!drag.o) return
    if (!drag.moved) {
      const o = drag.o
      const label =
        drag.kind === 'point'
          ? `Moved a waypoint of ${nameOf(o)}`
          : `${drag.kind === 'move' ? 'Moved' : 'Turned'} ${nameOf(o)}`
      this.startDragStep(label, o)
    }
    drag.moved = true
    if (drag.kind === 'point') {
      this.movePoint(drag.o, drag.point, at, this.sharedPath)
    } else if (drag.kind === 'move') {
      this.edit(drag.o, { position: toServer(at.x, at.y, at.z) })
    } else {
      const m = drag.o.matrix
      const dx = at.x - m[12]!
      const dz = at.z - m[14]!
      if (dx * dx + dz * dz > 0.04) this.edit(drag.o, { orientation: Math.atan2(-dx, -dz) })
    }
  }

  up(): void {
    const drag = this.drag
    this.drag = null
    if (!drag) return
    this.view.freezeCreature(null)
    // A click on a waypoint (no drag) marks it.
    if (drag.kind === 'point' && !drag.moved) this.view.highlightPoint(drag.point)
    // A turned waypoint's facing is shown in the panel once the turn is done.
    if (drag.kind === 'gizmo' && drag.point >= 0 && drag.moved && this.gizmoMode === 'rotate') this.pathChanged(drag.o!)
    if (drag.moved) this.options.onEdited()
    this.options.onChange()
  }

  click(e: PointerEvent): boolean {
    if (this.busy) return true
    if (this.placing) {
      const revision = this.revision
      const template = this.placing
      void this.view.surfacePoint(e.clientX, e.clientY).then((at) => {
        if (this.busy || revision !== this.revision) return
        if (!at) {
          this.options.setStatus('Click on the ground: spawns are put on the terrain.', 'error')
          return
        }
        this.view.selectObject(this.spawn(template, at))
      })
      return true
    }
    const selected = this.view.selection
    if (this.addingPoints && selected?.kind === 'creature') {
      // A click on a creature still selects it.
      if (this.view.pickObject(e.clientX, e.clientY)) return false
      void this.view.surfacePoint(e.clientX, e.clientY).then((at) => {
        if (at && !this.busy && this.view.selection === selected) this.addPoint(selected, at, this.sharedPath)
      })
      return true
    }
    return false
  }

  // ── Saving ───────────────────────────────────────────────────────

  private buildEdits(): WorldEdits {
    const map = this.options.mapId() ?? 0
    const deletedCreatures = new Set([...this.deleted.values()].filter((d) => d.kind === 'creature').map((d) => d.guid))
    return {
      map,
      spawns: [...this.spawns.values()].map((s) => ({ ...s, map })),
      deleted: [...this.deleted.values()],
      paths: [...this.paths.values()]
        .filter((p) => !this.removedPaths.has(p.id) && !(p.id < 0 && deletedCreatures.has(p.guid)))
        .map((p) => ({ id: p.id, guid: p.guid, points: p.points })),
      removedPaths: [...this.removedPaths.values()].filter((r) => !deletedCreatures.has(r.guid)),
      creatureScales: this.changedScales()
    }
  }

  /** Writes every change (one transaction), then reads the map again. Resolves true when saved. */
  async save(): Promise<boolean> {
    if (this.busy || !this.isDirty()) return !this.busy
    if (this.drag) return false
    this.busy = true
    this.revision++
    const view = this.view
    const selected = view.selection
    this.options.setStatus('Saving…')
    this.options.onChange()
    try {
      const edits = this.buildEdits()
      if (!(await confirmDeleteData(edits.deleted))) {
        this.options.setStatus('Save cancelled. Nothing was written.')
        return false
      }
      const result = await window.api.world.saveEdits(edits)
      this.clear()
      this.options.setStatus('Checking saved spawns...')
      try {
        await view.reloadObjects(true)
        const pending = new Map<string, number>()
        for (const s of edits.spawns) {
          const ids = s.kind === 'creature' ? result.creatures : result.gameObjects
          const guid = s.isNew ? ids[s.guid] : s.guid
          if (!guid) throw new Error(`Missing GUID for ${s.kind} ${s.entry}.`)
          pending.set(keyOf(s.kind, guid), s.entry)
        }
        for (const o of view.objects) {
          if (!pending.size) break
          const key = keyOf(o.kind, o.guid)
          if (pending.get(key) === o.entry) pending.delete(key)
        }
        for (const [key, entry] of pending)
          throw new Error(`Missing spawn ${key} (entry ${entry}) on map ${edits.map}.`)
      } catch (err) {
        this.options.setStatus(
          `Database committed, but map verification failed: ${errorMessage(err)} Reload before retrying.`,
          'error'
        )
        return false
      }
      this.options.setStatus('Saved. Restart the world server to load spawn changes in game.', 'ok')
      if (selected) {
        const ids = selected.kind === 'creature' ? result.creatures : result.gameObjects
        const guid = selected.guid < 0 ? ids[selected.guid] : selected.guid
        const again = guid ? view.findObject(selected.kind, guid) : null
        if (again) view.selectObject(again)
      }
      return true
    } catch (err) {
      this.options.setStatus(`Couldn’t save: ${errorMessage(err)}`, 'error')
      return false
    } finally {
      this.busy = false
      this.options.onChange()
    }
  }

  /** Drops every change and reads the map again. */
  async discard(): Promise<void> {
    const selected = this.view.selection
    this.clear()
    this.options.onChange()
    await this.view.reloadObjects()
    if (selected && selected.guid >= 0) {
      const again = this.view.findObject(selected.kind, selected.guid)
      if (again) this.view.selectObject(again)
    }
  }

  /** Forgets every change (the map was closed or read again). */
  clear(): void {
    this.revision++
    this.spawns.clear()
    this.deleted.clear()
    this.paths.clear()
    this.removedPaths.clear()
    this.templates.clear()
    this.scales.clear()
    this.baseScales.clear()
    this.past = []
    this.future = []
    this.known.clear()
    this.originalPaths.clear()
    this.placing = null
    this.addingPoints = false
    this.drag = null
  }

  // ── Scale (creature_template.scale) ──────────────────────────────

  /** The template scale a creature entry is drawn with now. */
  scaleOf(entry: number): number {
    return this.scales.get(entry) ?? this.baseScales.get(entry) ?? 1
  }

  /** The template's scale when it's known (read once the scale tool is used on it). */
  knownScale(entry: number): number | null {
    return this.baseScales.has(entry) ? this.scaleOf(entry) : null
  }

  /** Sets a creature template's scale: every spawn of the entry grows or shrinks with it. */
  setScale(entry: number, scale: number): void {
    const from = this.scaleOf(entry)
    if (scale === from || !(scale > 0)) return
    this.rescaleAll(entry, from, scale)
    this.scales.set(entry, scale)
    if (!this.drag) this.options.onChange()
  }

  /** Records a typed scale as one step. */
  editScale(o: MapObject, scale: number): void {
    this.record(`Scaled every ${nameOf(o)}`, [], () => this.setScale(o.entry, scale), `scale:${o.entry}`)
  }

  private changedScales(): { entry: number; scale: number }[] {
    return [...this.scales]
      .filter(([entry, scale]) => scale !== (this.baseScales.get(entry) ?? 1))
      .map(([entry, scale]) => ({ entry, scale }))
  }

  private loadScale(entry: number): void {
    if (this.baseScales.has(entry) || this.loadingScales.has(entry)) return
    this.loadingScales.add(entry)
    void window.api.world
      .spawnTemplate('creature', entry)
      .then((t) => this.baseScales.set(entry, t?.templateScale ?? 1))
      .catch((err) => this.options.setStatus(`Couldn’t read the creature’s scale: ${errorMessage(err)}`, 'error'))
      .finally(() => {
        this.loadingScales.delete(entry)
        this.syncGizmo()
        this.options.onEdited()
      })
  }

  private rescaleAll(entry: number, from: number, to: number): void {
    for (const o of this.view.objectsOf('creature', entry)) this.view.moveObject(o, scaled(o.matrix, to / from))
  }

  // ── History (undo / redo) ────────────────────────────────────────

  get canUndo(): boolean {
    return this.past.length > 0 && !this.busy && !this.drag
  }

  get canRedo(): boolean {
    return this.future.length > 0 && !this.busy && !this.drag
  }

  /** Every step, oldest first: what was done, then what was undone (newest undone last). */
  history(): HistoryItem[] {
    return [
      ...this.past.map((s) => ({ label: s.label, at: s.at, undone: false })),
      ...[...this.future].reverse().map((s) => ({ label: s.label, at: s.at, undone: true }))
    ]
  }

  /** The label of the step undo would take back. */
  get undoLabel(): string | null {
    return this.past.at(-1)?.label ?? null
  }

  get redoLabel(): string | null {
    return this.future.at(-1)?.label ?? null
  }

  undo(): boolean {
    if (!this.canUndo) return false
    const step = this.past.pop()!
    this.future.push({ label: step.label, at: step.at, state: this.snapshot() })
    this.restore(step.state)
    return true
  }

  redo(): boolean {
    if (!this.canRedo) return false
    const step = this.future.pop()!
    this.past.push({ label: step.label, at: step.at, state: this.snapshot() })
    this.restore(step.state)
    return true
  }

  /** Goes to just after step `index` of history() (-1: before the first). */
  goTo(index: number): void {
    while (this.past.length - 1 > index && this.undo()) {
      // Undoing back to it.
    }
    while (this.past.length - 1 < index && this.redo()) {
      // Redoing up to it.
    }
  }

  /** Runs a user action as one history step (nested actions are part of it). */
  private record<T>(label: string, objects: MapObject[], fn: () => T, merge?: string): T {
    for (const o of objects) this.touch(o)
    if (this.recording === 0 && !this.drag) this.checkpoint(label, merge)
    this.recording++
    try {
      return fn()
    } finally {
      this.recording--
    }
  }

  /** A drag is one step: recorded when it first moves. */
  private startDragStep(label: string, o: MapObject): void {
    this.touch(o)
    this.checkpoint(label)
  }

  private checkpoint(label: string, merge?: string): void {
    const last = this.past.at(-1)
    const now = Date.now()
    if (merge && last?.merge === merge && now - last.at < 2000 && !this.future.length) {
      last.at = now
      return
    }
    this.past.push({ label, at: now, merge, state: this.snapshot() })
    if (this.past.length > HISTORY_LIMIT) this.past.shift()
    this.future = []
  }

  private touch(o: MapObject): void {
    if (!this.known.has(o)) this.known.set(o, this.stateOf(o))
  }

  private touchPath(id: number): void {
    if (!this.originalPaths.has(id)) this.originalPaths.set(id, this.view.pathOf(id) ?? null)
  }

  private stateOf(o: MapObject): ObjectState {
    return {
      present: this.view.hasObject(o),
      matrix: [...o.matrix],
      path: o.path,
      movement: o.movement,
      wander: o.wander,
      phaseMask: o.phaseMask,
      scale: o.kind === 'creature' ? this.scaleOf(o.entry) : 1
    }
  }

  private snapshot(): Snapshot {
    return {
      spawns: new Map([...this.spawns].map(([k, v]) => [k, structuredClone(v)])),
      deleted: new Map(this.deleted),
      paths: new Map([...this.paths].map(([k, v]) => [k, structuredClone(v)])),
      removedPaths: new Map(this.removedPaths),
      templates: new Map(this.templates),
      scales: new Map(this.scales),
      objects: new Map([...this.known.keys()].map((o) => [o, this.stateOf(o)])),
      nextGuid: this.nextGuid,
      nextPath: this.nextPath
    }
  }

  /** Puts the editor and the view back to a snapshot. */
  private restore(s: Snapshot): void {
    const view = this.view
    const pathIds = new Set([...this.paths.keys(), ...s.paths.keys(), ...this.originalPaths.keys()])

    // Template scales first: every spawn of the entry, drawn or not yet changed.
    for (const entry of new Set([...this.scales.keys(), ...s.scales.keys()])) {
      const from = this.scaleOf(entry)
      const to = s.scales.get(entry) ?? this.baseScales.get(entry) ?? 1
      if (from !== to) this.rescaleAll(entry, from, to)
    }
    this.scales = new Map(s.scales)

    this.spawns = new Map([...s.spawns].map(([k, v]) => [k, structuredClone(v)]))
    this.deleted = new Map(s.deleted)
    this.paths = new Map([...s.paths].map(([k, v]) => [k, structuredClone(v)]))
    this.removedPaths = new Map(s.removedPaths)
    this.templates = new Map(s.templates)
    this.nextGuid = s.nextGuid
    this.nextPath = s.nextPath
    this.placing = null
    this.addingPoints = false

    for (const [o, original] of this.known) {
      const st = s.objects.get(o) ?? original
      const there = view.hasObject(o)
      o.path = st.path
      o.movement = st.movement
      o.wander = st.wander
      o.phaseMask = st.phaseMask
      const scale = o.kind === 'creature' ? this.scaleOf(o.entry) : 1
      const matrix = st.scale !== scale ? scaled(st.matrix, scale / st.scale) : st.matrix
      if (st.present && !there) {
        o.matrix = [...matrix]
        view.addObject(o)
      } else if (!st.present && there) {
        view.removeObject(o)
      } else if (there) {
        view.moveObject(o, [...matrix])
      }
    }

    for (const id of pathIds) {
      const draft = this.paths.get(id)
      if (draft) {
        const owner = [...this.known.keys()].find((o) => o.kind === 'creature' && o.path === id)
        view.setPath(id, toWaypointPath(draft, owner ? owner.movement === 2 : !!this.originalPaths.get(id)?.walked))
      } else if (this.originalPaths.has(id)) {
        view.setPath(id, this.originalPaths.get(id) ?? null)
      }
    }
    view.refreshSpawned()
    if (view.selection && !view.hasObject(view.selection)) view.selectObject(null)
    view.refreshHighlight()
    this.syncGizmo()
    this.options.onChange()
    this.options.onEdited()
  }

  // ── Panel sections ───────────────────────────────────────────────

  /** The editable sections of the panel for a spawn: its fields, and a creature's waypoints. */
  sections(o: MapObject, d: ObjectDetails): HTMLElement[] {
    const v = this.values(o, d)
    const out: HTMLElement[] = [this.spawnSection(o, v)]
    if (o.kind === 'creature') out.push(this.waypointSection(o, d))
    return out
  }

  private spawnSection(o: MapObject, v: SpawnValues): HTMLElement {
    const num = (value: number, step: number, commit: (n: number) => void, title = ''): HTMLInputElement => {
      const input = h('input', { type: 'number', class: 'num map-edit-input', step: String(step), title })
      input.value = String(Math.round(value * 1000) / 1000)
      input.addEventListener('change', () => {
        const n = Number(input.value)
        if (input.value.trim() !== '' && Number.isFinite(n)) commit(n)
      })
      return input
    }
    const select = (options: [number, string][], value: number, commit: (n: number) => void): HTMLSelectElement => {
      const s = h(
        'select',
        { class: 'map-edit-input' },
        ...options.map(([n, label]) => h('option', { value: String(n) }, label))
      )
      if (!options.some(([n]) => n === value)) s.append(h('option', { value: String(value) }, String(value)))
      s.value = String(value)
      s.addEventListener('change', () => commit(Number(s.value)))
      return s
    }
    const [x, y, z] = v.position
    const setAxis = (i: number) => (n: number) => {
      const p: [number, number, number] = [...this.values(o, null).position]
      p[i] = n
      this.edit(o, { position: p })
      this.options.onEdited()
    }
    const rows: [string, HTMLElement][] = [
      [
        'Position',
        h(
          'div',
          { class: 'map-edit-xyz' },
          num(x, 0.1, setAxis(0), 'X'),
          num(y, 0.1, setAxis(1), 'Y'),
          num(z, 0.1, setAxis(2), 'Z')
        )
      ],
      [
        'Facing (°)',
        num((((v.orientation * DEG) % 360) + 360) % 360, 1, (n) => {
          this.edit(o, { orientation: n / DEG })
        })
      ],
      ['Respawn (s)', num(v.spawnTime, 1, (n) => this.edit(o, { spawnTime: Math.max(0, Math.round(n)) }))],
      ['Phase mask', num(v.phaseMask, 1, (n) => this.edit(o, { phaseMask: Math.max(0, Math.round(n)) }))],
      ['Spawn mask', num(v.spawnMask, 1, (n) => this.edit(o, { spawnMask: Math.max(0, Math.round(n)) }))]
    ]
    if (o.kind === 'creature') {
      rows.push(
        [
          'Movement',
          select(
            MOVEMENT_TYPE.map((m) => [Number(m.value), `${m.label} (${m.value})`]),
            v.movementType,
            (n) => {
              this.edit(o, { movementType: n })
              this.options.onEdited()
            }
          )
        ],
        ['Wander (yd)', num(v.wanderDistance, 1, (n) => this.edit(o, { wanderDistance: Math.max(0, n) }))]
      )
    } else {
      rows.push([
        'State',
        select(
          GO_STATES.map((s, i) => [i, `${s} (${i})`]),
          v.state,
          (n) => this.edit(o, { state: n })
        )
      ])
    }
    const del = h(
      'button',
      { class: 'btn small danger-text', title: 'Delete this spawn (Del)' },
      fa(faTrashCan),
      'Delete'
    )
    del.addEventListener('click', () => this.remove(o))
    const changed = this.spawns.has(keyOf(o.kind, o.guid))
    return h(
      'section',
      { class: 'map-edit-section' },
      h('div', { class: 'map-edit-title' }, 'Spawn', changed ? h('span', { class: 'map-edit-badge' }, 'changed') : ''),
      h(
        'div',
        { class: 'muted map-info-note' },
        'Gizmo: arrows move it along one axis (T), drag the ring or drag the model sideways to turn it (R) · or drag it over the ground, Ctrl+drag to face the cursor · a walker goes back to its spawn point while you do'
      ),
      h('dl', { class: 'map-edit-fields' }, ...rows.flatMap(([label, el]) => [h('dt', {}, label), h('dd', {}, el)])),
      h('div', { class: 'map-info-actions' }, del)
    )
  }

  private waypointSection(o: MapObject, d: ObjectDetails): HTMLElement {
    const view = this.view
    const fromTemplate = o.path > 0 && !!d.path?.fromTemplate && d.path.id === o.path
    this.setSharedPath(fromTemplate)
    const button = (icon: typeof faRoute, text: string, title: string, click: () => void, cls = ''): HTMLElement => {
      const b = h('button', { class: `btn small ${cls}`, title }, fa(icon), text)
      b.addEventListener('click', click)
      return b
    }
    const parts: HTMLElement[] = []
    if (!o.path) {
      parts.push(
        h('div', { class: 'muted map-info-note' }, 'No waypoint path.'),
        h(
          'div',
          { class: 'map-info-actions' },
          button(faRoute, 'Add Path', 'Give it a new path; then click the ground to add points', () => this.addPath(o))
        )
      )
    } else {
      const points = this.pointsOf(o)
      const adding = button(
        faLocationDot,
        this.addingPoints ? 'Adding Points…' : 'Add Points',
        'Click the ground to add points after the marked one (Esc to stop)',
        () => {
          this.addingPoints = !this.addingPoints
          this.placing = null
          this.options.onChange()
        },
        this.addingPoints ? 'active' : ''
      )
      const remove = button(faXmark, 'Remove Path', 'Take the path off this creature and delete its points', () =>
        this.removePath(o)
      )
      if (fromTemplate) {
        remove.setAttribute('disabled', '')
        remove.title = 'This is the template’s path (creature_template_addon): remove it from the template instead.'
      }
      const notes: HTMLElement[] = []
      if (fromTemplate) {
        notes.push(
          h(
            'div',
            { class: 'map-info-note map-edit-warning' },
            `Shared path: it comes from creature_template_addon, so every spawn of entry ${o.entry} without its own path walks it.`
          )
        )
      }
      if (o.movement !== 2) {
        notes.push(h('div', { class: 'muted map-info-note' }, 'Stored only: set Movement to Waypoint (2) to walk it.'))
      }
      const marked = view.markedPoint
      const rows = points.map((w, i) => {
        const cell = (value: number, step: number, commit: (n: number) => void, title: string): HTMLElement => {
          const input = h('input', { type: 'number', class: 'num map-edit-input', step: String(step), title })
          input.value = String(Math.round(value * 100) / 100)
          input.addEventListener('change', () => {
            const n = Number(input.value)
            if (input.value.trim() !== '' && Number.isFinite(n)) commit(n)
          })
          return h('td', {}, input)
        }
        const facing = h('input', {
          type: 'number',
          class: 'num map-edit-input',
          step: '1',
          title: 'Facing while it waits here (degrees); empty for none'
        })
        facing.value = w.orientation === null ? '' : String(Math.round((((w.orientation * DEG) % 360) + 360) % 360))
        facing.addEventListener('change', () => {
          const text = facing.value.trim()
          const n = Number(text)
          this.editPoint(o, i, { orientation: text === '' || !Number.isFinite(n) ? null : n / DEG }, fromTemplate)
        })
        const move = h(
          'select',
          { class: 'map-edit-input' },
          ...MOVE_TYPES.map((t, n) => h('option', { value: String(n) }, t))
        )
        move.value = String(w.moveType)
        move.addEventListener('change', () => this.editPoint(o, i, { moveType: Number(move.value) }, fromTemplate))
        const del = h('button', { class: 'icon-btn', title: 'Delete this point' }, fa(faTrash))
        del.addEventListener('click', () => this.deletePoint(o, i, fromTemplate))
        const setAxis = (axis: number) => (n: number) => {
          const p: [number, number, number] = [...w.position]
          p[axis] = n
          this.editPoint(o, i, { position: p }, fromTemplate)
        }
        const row = h(
          'tr',
          { class: i === marked ? 'picked' : '' },
          h('td', { class: 'map-edit-index', title: 'Mark this point and fly to it' }, String(i + 1)),
          cell(w.position[0], 0.1, setAxis(0), 'X'),
          cell(w.position[1], 0.1, setAxis(1), 'Y'),
          cell(w.position[2], 0.1, setAxis(2), 'Z'),
          cell(
            w.delay,
            100,
            (n) => this.editPoint(o, i, { delay: Math.max(0, Math.round(n)) }, fromTemplate),
            'Wait (ms)'
          ),
          h('td', {}, move),
          h('td', {}, facing),
          h('td', {}, del)
        )
        row.firstElementChild!.addEventListener('click', () => {
          view.highlightPoint(i)
          view.focusPoint(...w.position)
          this.options.onChange()
        })
        return row
      })
      parts.push(
        ...notes,
        h('div', { class: 'map-info-actions' }, adding, remove),
        points.length
          ? h(
              'div',
              { class: 'map-waypoints map-edit-waypoints' },
              h(
                'table',
                {},
                h(
                  'thead',
                  {},
                  h('tr', {}, ...['#', 'X', 'Y', 'Z', 'Wait ms', 'Move', 'Facing°', ''].map((t) => h('th', {}, t)))
                ),
                h('tbody', {}, ...rows)
              )
            )
          : h('div', { class: 'muted map-info-note' }, 'No points yet: click the ground to add them.'),
        h(
          'div',
          { class: 'muted map-info-note' },
          'Drag a point to move it · click it to mark it · new points go after the marked one'
        ),
        h(
          'div',
          { class: 'muted map-info-note' },
          'Changing the path sets Movement to Waypoint (2), and it walks the new path here at once. In game, the world server reads paths and spawns at start-up: restart it after saving.'
        )
      )
    }
    const changed = !!o.path && (this.paths.has(o.path) || o.path < 0)
    return h(
      'section',
      { class: 'map-edit-section' },
      h(
        'div',
        { class: 'map-edit-title' },
        o.path ? `Waypoints · path ${o.path > 0 ? o.path : 'new'}` : 'Waypoints',
        changed ? h('span', { class: 'map-edit-badge' }, 'changed') : ''
      ),
      ...parts
    )
  }

  /** The toolbar's hint for the current tool, or '' for none. */
  hint(): string {
    if (this.placing) {
      const kind = this.placing.kind === 'creature' ? 'creature' : 'game object'
      return `Spawning ${kind} ${this.placing.entry} (${this.placing.name || 'no name'}): click the ground to put one down · Esc to stop`
    }
    if (this.addingPoints) return 'Adding waypoints: click the ground · Esc to stop'
    return ''
  }
}

/** A spawn's name for the history. */
function nameOf(o: MapObject): string {
  return o.name || `${o.kind === 'creature' ? 'creature' : 'object'} ${o.entry}`
}

/** A render matrix with its size multiplied (position kept). */
function scaled(m: number[], ratio: number): number[] {
  const out = [...m]
  for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) out[i] = out[i]! * ratio
  return out
}

/** Which way a spawn faces (server radians), from its matrix: the model's +X axis. */
function facingOf(m: number[]): number {
  return Math.atan2(-m[0]!, -m[2]!)
}

/** A path draft as the view draws it (render coordinates). */
function toWaypointPath(draft: PathDraft, walked: boolean): WaypointPath {
  const n = draft.points.length
  const points = new Float32Array(n * 3)
  draft.points.forEach((w, i) => {
    const [x, y, z] = w.position
    points.set([-y, z, -x], i * 3)
  })
  return {
    id: draft.id,
    pointIds: Uint32Array.from(draft.points, (_, i) => i + 1),
    delays: Uint32Array.from(draft.points, (w) => w.delay),
    facings: Float32Array.from(draft.points, (w) => (w.orientation === null ? NaN : w.orientation)),
    moveTypes: Uint8Array.from(draft.points, (w) => w.moveType),
    points,
    walked
  }
}
