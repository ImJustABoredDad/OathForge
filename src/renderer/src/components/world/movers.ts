import { DynamicDrawUsage, Group, InstancedMesh, Matrix4, Vector3 } from 'three'
import type { MapObject, ModelRef, WaypointPath } from '@shared/world'
import type { WaypointAction } from '@shared/world-edit'
import { refKey, type DoodadLayer, type ModelAsset, type ModelAssets } from './models'
import { matrixScale } from './math'

/**
 * Creatures that move, as the server moves them.
 *
 * A walker (MovementType 2) follows its waypoint path (WaypointMovementGenerator): it walks or
 * runs to each point as the point's move_type says, at the creature's own walk or run speed,
 * waits there for the point's delay (turning to the point's orientation if it has one), and goes
 * round again after the last point. A wanderer (MovementType 1) does what
 * RandomMovementGenerator does: 2–10 walks to random points within its wander distance of the
 * spawn, one after another, then a 4–10 second rest. With the server's mmaps a walk follows the
 * navigation mesh (a point it can't reach is skipped, as the server does); without them it's a straight line.
 *
 * A moving creature is drawn here, not in the static layer, and plays its Walk or Run animation
 * while it moves and Stand while it doesn't. Only the nearest ones move (MOVER_LIMIT, within
 * MOVER_RANGE); when one goes out of range it goes back to the static layer, standing where it
 * was. A walker's place is a function of the clock, so it's the same whenever it's shown.
 */

/** Moving creatures drawn at once (unless told otherwise: MoverLayer.limit), and how far from the camera they may be (yards): farther, they stand. */
const MOVER_LIMIT = 60
const MOVER_RANGE = 120
/** Time per frame spent posing the models of moving creatures. */
const ANIMATE_BUDGET_MS = 2
/** How often the layer picks which creatures move (ms). */
const RECONCILE_MS = 250
/** Time per frame spent setting creatures moving that came near. */
const ACTIVATE_BUDGET_MS = 2
/** A creature that moved this far beyond the range goes back to the static layer. */
const RELEASE_MARGIN = 40
/** Random movement (RandomMovementGenerator): walks in a row, then a rest of 4–10 seconds. */
const WANDER_STEPS_MIN = 2
const WANDER_STEPS_MAX = 10
const WANDER_REST_MIN_S = 4
const WANDER_REST_MAX_S = 10
/** A wanderer follows the ground only when its spawn is this close to it (yards); otherwise it's on something else. */
const GROUND_SNAP = 4
/** Seconds before a wanderer tries again when the navigation mesh has no route to the spot it picked. */
const NO_ROUTE_RETRY_S = 1

/** AnimationData.dbc ids. */
const ANIM_STAND = 0
const ANIM_WALK = 4
const ANIM_RUN = 5
const ANIM_MOUNT = 91
/** waypoint_data.move_type that runs (the others walk; land and take off keep the creature's pace). */
const MOVE_TYPE_RUN = 1

const RAD = Math.PI / 180

/** The creature's key in the object layers (see world-view). */
export const creatureKey = (o: MapObject): string => `c${o.guid}`

/** What a moving creature is doing, for the info panel. */
export interface MoverProgress {
  /** Walkers: the index (in the path) of the point it's walking to or waiting at. */
  point: number
  /** Walking or running, or standing (waiting at a point, resting between strolls). */
  moving: boolean
  running: boolean
  /** Seconds until it moves on, when it's standing and that's known. */
  waitLeft: number
}

/** One waypoint path walked at a creature's speeds: when the walker leaves each point, and how long each leg takes. */
interface Timeline {
  path: WaypointPath
  /** Render positions of the points. */
  nodes: Vector3[]
  /** Seconds into the cycle when the walker leaves each point (after its delay). */
  leave: Float64Array
  /** Seconds walking from each point to the next (the last one leads back to the first). */
  walk: Float64Array
  /** Whether the leg from each point runs. */
  runs: Uint8Array
  /** Seconds per cycle. */
  total: number
  /** The emotes of the points' actions, by when in the cycle they happen. */
  emotes: Emote[]
}

/** An emote at a time of the cycle; `until` is when the walker leaves the point it happens at. */
interface Emote {
  at: number
  until: number
  animation: number
  state: boolean
}

/** The emotes a path's actions make its walker do. */
function emotesOf(
  path: WaypointPath,
  leave: Float64Array,
  total: number,
  actions: Map<number, WaypointAction>
): Emote[] {
  const out: Emote[] = []
  for (let i = 0; i < leave.length; i++) {
    if (!path.actionChances[i]) continue
    for (const e of actions.get(path.actions[i]!)?.emotes ?? []) {
      const at = (leave[i]! - path.delays[i]! / 1000 + e.after) % total
      out.push({ at, until: leave[i]!, animation: e.animation, state: e.state })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

function timelineOf(
  path: WaypointPath,
  walkSpeed: number,
  runSpeed: number,
  actions: Map<number, WaypointAction>
): Timeline | null {
  const n = path.pointIds.length
  if (n < 2) return null
  const nodes = Array.from(
    { length: n },
    (_, i) => new Vector3(path.points[i * 3]!, path.points[i * 3 + 1]!, path.points[i * 3 + 2]!)
  )
  const walk = new Float64Array(n)
  const runs = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    // A leg is walked as the point it leads to says (the server moves to a point with its move_type).
    const next = (i + 1) % n
    runs[i] = path.moveTypes[next] === MOVE_TYPE_RUN ? 1 : 0
    walk[i] =
      nodes[i]!.distanceTo(nodes[next]!) / Math.max(0.1, path.velocities?.[next] || (runs[i] ? runSpeed : walkSpeed))
  }
  const leave = new Float64Array(n)
  let t = 0
  for (let i = 0; i < n; i++) {
    t += path.delays[i]! / 1000
    leave[i] = t
    t += walk[i]!
  }
  return t > 0 ? { path, nodes, leave, walk, runs, total: t, emotes: emotesOf(path, leave, t, actions) } : null
}

interface Located {
  pos: Vector3
  /** Direction of the leg it's on (render). */
  dir: Vector3
  moving: boolean
  running: boolean
  /** The point it's walking to, or waiting at. */
  point: number
  /** Seconds until it leaves the point it waits at (0 while moving). */
  waitLeft: number
}

/** Where a walker is `time` seconds into its cycle. */
function locate(tl: Timeline, time: number, out: Located): Located {
  const n = tl.nodes.length
  let t = time % tl.total
  if (t < 0) t += tl.total
  // The last point it left before now; before the first, the cycle's last point (from the previous lap).
  let i = n - 1
  let start = tl.leave[n - 1]! - tl.total
  for (let k = 0; k < n; k++) {
    if (tl.leave[k]! <= t) {
      i = k
      start = tl.leave[k]!
    }
  }
  const next = (i + 1) % n
  const from = tl.nodes[i]!
  const to = tl.nodes[next]!
  out.dir.subVectors(to, from)
  const walk = tl.walk[i]!
  const f = walk > 0 ? (t - start) / walk : 1
  out.moving = f < 1
  out.running = out.moving && tl.runs[i] === 1
  out.point = next
  out.pos.copy(from).lerp(to, Math.min(1, Math.max(0, f)))
  if (out.moving) out.waitLeft = 0
  else {
    // Waiting at `next` until it leaves it (wrapping round at the end of the cycle).
    let leaveAt = tl.leave[next]!
    if (next <= i) leaveAt += tl.total
    out.waitLeft = Math.max(0, leaveAt - t)
  }
  return out
}

/** The server facing (radians) of a direction in render space: the reverse of what spawns use. */
function facingOf(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz)
}

/**
 * The placement matrix of a creature at a render position, facing `heading` (radians, server): placementMatrix with only
 * a turn about the up axis, written out because every moving creature needs it each frame.
 */
function matrixAt(pos: Vector3, heading: number, scale: number): number[] {
  const c = -Math.sin(heading) * scale
  const s = Math.cos(heading) * scale
  return [c, 0, -s, 0, -s, 0, -c, 0, 0, scale, 0, 0, pos.x, pos.y, pos.z, 1]
}

/** Creatures of one model playing one animation: one instanced mesh. */
interface MoverGroup {
  key: string
  ref: ModelRef
  state: 'loading' | 'ready' | 'failed' | 'dropped'
  asset: ModelAsset | null
  mesh: InstancedMesh | null
  capacity: number
  movers: Mover[]
  /** Movers that may use it (it's kept while there are any, so switching animation doesn't reload it). */
  users: number
}

interface Mover {
  obj: MapObject
  key: string
  /** The creature's model as it stands; walking and running are the same with another animation. */
  ref: ModelRef
  scale: number
  /** Where it was spawned (render). Random movement strolls around it. */
  origin: Vector3
  pos: Vector3
  heading: number
  /** Walkers: their timeline and the clock offset that starts them at their starting point. */
  timeline: Timeline | null
  phase: number
  /** Wanderers: a random state, the current stroll and the walks left before a rest. */
  seed: number
  moving: boolean
  running: boolean
  from: Vector3
  to: Vector3
  t0: number
  t1: number
  nextAt: number
  steps: number
  /** Walkers: the point it's walking to or waiting at, and how long until it moves on. */
  point: number
  waitLeft: number
  state: 'pending' | 'live'
  /** The group it's drawn in, its place there, and the groups it holds. */
  group: MoverGroup | null
  index: number
  held: Set<string>
  /** The path it was set walking on (undefined for wanderers); a new one restarts it. */
  path: WaypointPath | undefined
  /** A formation member walking its leader's path: where it keeps from the leader. */
  follows: { dist: number; angle: number } | null
  /** Wanderers: the route of the walk it's on (null: a straight line), and whether it waits for the mesh to plan one. */
  route: Route | null
  planning: boolean
}

/** A walk along the navigation mesh: points on the ground and the distance reached at each. */
interface Route {
  points: Vector3[]
  at: number[]
  length: number
}

function routeOf(points: Vector3[]): Route {
  const at = [0]
  for (let i = 1; i < points.length; i++) at.push(at[i - 1]! + points[i - 1]!.distanceTo(points[i]!))
  return { points, at, length: at[at.length - 1]! }
}

/** Where the server's navigation and ground data come in (see ServerGround). */
export interface MoverGround {
  /** Ground height at a render position nearest to y, or null when unknown. */
  height(x: number, z: number, y: number): number | null
  /** Whether a navigation mesh covers the map. */
  readonly navigable: boolean
  /** A walkable route (points every few yards, on the ground) between two positions, or null when there is none. */
  route(from: Vector3, to: Vector3): Promise<Vector3[] | null>
  /** Gets the ground around a position ready. */
  prefetch(x: number, z: number, radius: number): void
}

/** Deterministic random numbers (0–1) for a creature's strolls. */
function nextRandom(m: Mover): number {
  m.seed = (m.seed + 0x6d2b79f5) | 0
  let t = m.seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** The animation a creature stands in: its emote state, else Stand. */
const idle = (ref: ModelRef): number => ref.animation ?? ANIM_STAND
/** A model playing another animation: one reference per animation, so its key is made once. */
function withAnimation(ref: ModelRef, animation: number): ModelRef {
  if (animation === idle(ref)) return ref
  let all = animated.get(ref)
  if (!all) animated.set(ref, (all = new Map()))
  let made = all.get(animation)
  if (!made) all.set(animation, (made = { ...ref, animation }))
  return made
}
const animated = new WeakMap<ModelRef, Map<number, ModelRef>>()

export class MoverLayer {
  readonly root = new Group()
  private movables: MapObject[] = []
  /** Where they were spawned (x, y, z each), side by side: a scan reads all of them. */
  private spawnPoints = new Float32Array(0)
  private paths = new Map<number, WaypointPath>()
  /** The map's creatures by guid: a formation member walks its leader's path. */
  private spawns = new Map<number, MapObject>()
  private timelines = new Map<string, Timeline | null>()
  private active = new Map<string, Mover>()
  private groups = new Map<string, MoverGroup>()
  /** Where a creature was (and its facing) when it last went back to the static layer, so it carries on from there. */
  private lastPlace = new Map<string, { pos: Vector3; heading: number }>()
  /** Creatures whose model didn't load: they stay where they are. */
  private failed = new Set<string>()
  private readonly start = performance.now()
  private lastReconcile = -Infinity
  /** Where the camera was when the creatures were last scanned (the scan is skipped while it stays put). */
  private readonly scanFrom = new Vector3(Infinity, 0, 0)
  private readonly located: Located = {
    pos: new Vector3(),
    dir: new Vector3(),
    moving: false,
    running: false,
    point: 0,
    waitLeft: 0
  }
  private readonly lastCamera = new Vector3()
  /** Creatures that must move whatever the distance (the selected one, the one the camera follows). */
  private readonly pinned = new Set<string>()
  /** Walkers to start at a point of their path when they are next made (see playFrom). */
  private readonly replays = new Map<string, number>()
  /** Waypoint actions by id, for the emotes walkers do at their points. */
  private actions = new Map<number, WaypointAction>()
  /** A creature held at its spawn point (the Map editor is dragging it), or null. */
  private frozen: string | null = null

  constructor(
    private readonly assets: ModelAssets,
    private readonly statics: DoodadLayer,
    /** Ground height at a render position (near a given height), if it's known. */
    private readonly ground: MoverGround,
    private readonly changed: () => void
  ) {
    this.root.name = 'moving creatures'
  }

  /**
   * The map's creatures that move, and the paths they use. Called again when the editor changes
   * one: a creature that no longer moves, or whose path changed, starts over from its spawn point.
   */
  setCreatures(list: MapObject[], paths: Map<number, WaypointPath>): void {
    this.paths = paths
    this.spawns = new Map(list.map((o) => [o.guid, o]))
    this.timelines.clear()
    this.scanFrom.set(Infinity, 0, 0)
    this.lastReconcile = -Infinity
    this.movables = list.filter((o) => o.model && this.moves(o))
    this.spawnPoints = new Float32Array(this.movables.length * 3)
    this.movables.forEach((o, i) => this.spawnPoints.set([o.matrix[12]!, o.matrix[13]!, o.matrix[14]!], i * 3))
    const movable = new Set(this.movables)
    for (const [key, m] of [...this.active]) {
      const path = this.pathOf(m.obj)
      if (!movable.has(m.obj) || path !== m.path) this.restart(key)
    }
  }

  /** The waypoint actions came in: walkers' timelines are made again with their emotes. */
  setActions(actions: WaypointAction[]): void {
    this.actions = new Map(actions.map((a) => [a.id, a]))
    this.timelines.clear()
    for (const [key, m] of [...this.active]) if (m.timeline) this.restart(key)
    this.scanFrom.set(Infinity, 0, 0)
    this.lastReconcile = -Infinity
  }

  /** Whether a creature moves at all: walks a path (of two points or more) or wanders. */
  moves(o: MapObject): boolean {
    const path = this.pathOf(o)
    return (!!path && path.pointIds.length >= 2) || (o.movement === 1 && o.wander > 0)
  }

  /** The creature whose path (and pace) a creature walks: its formation's leader when that walks, else itself. */
  private walkerOf(o: MapObject): MapObject {
    const leader = o.formation ? this.spawns.get(o.formation.leader) : undefined
    if (leader && leader !== o && leader.movement === 2) {
      const path = this.paths.get(leader.path)
      if (path && path.pointIds.length >= 2) return leader
    }
    return o
  }

  private pathOf(o: MapObject): WaypointPath | undefined {
    const walker = this.walkerOf(o)
    return walker.movement === 2 ? this.paths.get(walker.path) : undefined
  }

  /** Puts a walker at a point of its path (its index), setting off from it at once. */
  playFrom(key: string, point: number): void {
    if (this.frozen === key) this.freeze(null)
    const m = this.active.get(key)
    if (m?.timeline) m.phase = m.timeline.leave[point]! - (performance.now() - this.start) / 1000
    else this.replays.set(key, point)
    this.scanFrom.set(Infinity, 0, 0)
    this.lastReconcile = -Infinity
  }

  /** Holds a creature at its spawn point (null: lets it go): the Map editor is moving or turning it. */
  freeze(key: string | null): void {
    if (key === this.frozen) return
    this.frozen = key
    if (key) this.restart(key)
    this.scanFrom.set(Infinity, 0, 0)
    this.lastReconcile = -Infinity
  }

  /** Takes a moving creature back to its spawn point, standing (it's picked up again if it still moves). */
  private restart(key: string): void {
    const m = this.active.get(key)
    if (!m) return
    const live = m.state === 'live'
    // Standing again before the moving copy goes, so its model stays loaded (no blink).
    if (live) this.statics.add(key, m.ref, m.obj.matrix)
    this.deactivate(key, false)
    this.lastPlace.delete(key)
    this.changed()
  }

  /** Creatures drawn as moving right now. */
  get count(): number {
    let n = 0
    for (const m of this.active.values()) if (m.state === 'live') n++
    return n
  }

  /** Every creature drawn as moving, with where it is now (render). */
  *live(): Iterable<[MapObject, Vector3]> {
    for (const m of this.active.values()) if (m.state === 'live') yield [m.obj, m.pos]
  }

  /** Where a moving creature is now (render), or null when it stands in the static layer. */
  position(key: string): Vector3 | null {
    const m = this.active.get(key)
    return m && m.state === 'live' ? m.pos : null
  }

  /** A moving creature's bounding sphere where it is now (render), or null when it isn't drawn as moving. */
  bounds(key: string): { x: number; y: number; z: number; r: number } | null {
    const m = this.active.get(key)
    const asset = m?.group?.asset
    if (!m || m.state !== 'live' || !asset) return null
    // Model space is Z-up: the centre's height above the feet is its z.
    return { x: m.pos.x, y: m.pos.y + asset.center.z * m.scale, z: m.pos.z, r: asset.radius * m.scale }
  }

  /** What a moving creature is doing, or null when it isn't drawn as moving. */
  progress(key: string): MoverProgress | null {
    const m = this.active.get(key)
    if (!m || m.state !== 'live') return null
    const time = (performance.now() - this.start) / 1000
    const waitLeft = m.timeline ? m.waitLeft : m.moving ? 0 : Math.max(0, m.nextAt - time)
    return { point: m.point, moving: m.moving, running: m.running, waitLeft }
  }

  /** Keeps a creature moving wherever the camera is (null: none). */
  pin(key: string | null): void {
    this.pinned.clear()
    if (key) this.pinned.add(key)
    this.scanFrom.set(Infinity, 0, 0)
    this.lastReconcile = -Infinity
  }

  /** How many move at once: the nearest ones. */
  set limit(limit: number) {
    if (limit === this._limit) return
    // Fewer: they all stand, and the nearest set off again from where they are.
    if (this.active.size > limit)
      for (const key of [...this.active.keys()]) if (!this.pinned.has(key)) this.deactivate(key, true)
    this._limit = limit
    this.scanFrom.set(Infinity, 0, 0)
    this.lastReconcile = -Infinity
  }
  private _limit = MOVER_LIMIT

  /** Takes a creature out of the layer (its tile unloaded). The static layer is left alone. */
  drop(key: string): void {
    this.deactivate(key, false)
  }

  /** Moves the moving creatures and poses their models; picks who moves every so often. Returns true if anything drew. */
  update(now: number, camera: Vector3, viewDistance: number): boolean {
    if (now - this.lastReconcile >= RECONCILE_MS) {
      this.lastReconcile = now
      this.reconcile(camera, viewDistance)
    }
    const time = (now - this.start) / 1000
    for (const m of this.active.values()) {
      if (m.state !== 'live') continue
      this.step(m, time)
      this.animateAs(m, m.moving ? (m.running ? ANIM_RUN : ANIM_WALK) : this.standing(m, time))
    }
    for (const group of this.groups.values()) {
      const mesh = group.mesh
      if (!mesh) continue
      const attribute = mesh.instanceMatrix
      const array = attribute.array as Float32Array
      for (const m of group.movers) array.set(matrixAt(m.pos, m.heading, m.scale), m.index * 16)
      mesh.count = group.movers.length
      if (!group.movers.length) continue
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, group.movers.length * 16)
      attribute.needsUpdate = true
    }
    // Helms and shoulders are moved together: a model many carry is gone through once.
    this.statics.together(() => {
      for (const m of this.active.values()) if (m.state === 'live') this.carry(m, false)
    })
    // Posing the models is the costly part: within a budget per frame, the rest wait their turn.
    const deadline = performance.now() + ANIMATE_BUDGET_MS
    for (const group of this.groups.values()) {
      if (performance.now() > deadline) break
      if (group.movers.length) group.asset?.animator?.update(now)
    }
    return this.active.size > 0
  }

  clear(): void {
    for (const key of [...this.active.keys()]) this.deactivate(key, false)
    this.movables = []
    this.paths = new Map()
    this.timelines.clear()
    this.lastPlace.clear()
    this.failed.clear()
    this.pinned.clear()
    this.replays.clear()
  }

  /** Brings the set of moving creatures up to date with the camera. */
  private reconcile(camera: Vector3, viewDistance: number): void {
    this.lastCamera.copy(camera)
    if (this.scanFrom.distanceToSquared(camera) < 16 && this.active.size > 0) return
    this.scanFrom.copy(camera)
    // More of them at once: from as much more ground.
    const range = Math.min(viewDistance, MOVER_RANGE * Math.max(1, Math.sqrt(this._limit / MOVER_LIMIT)))
    for (const [key, m] of this.active) {
      if (this.pinned.has(key)) continue
      if (m.pos.distanceTo(camera) > range + RELEASE_MARGIN) this.deactivate(key, true)
    }
    const candidates: { obj: MapObject; d: number }[] = []
    const at = this.spawnPoints
    for (let i = 0; i < this.movables.length; i++) {
      // The distance first: a map has thousands of these, and only a few are near.
      const dx = at[i * 3]! - camera.x
      const dy = at[i * 3 + 1]! - camera.y
      const dz = at[i * 3 + 2]! - camera.z
      const d = dx * dx + dy * dy + dz * dz
      if (d >= range * range && !this.pinned.size) continue
      const obj = this.movables[i]!
      const key = creatureKey(obj)
      const pinned = this.pinned.has(key)
      if (d >= range * range && !pinned) continue
      if (key === this.frozen || this.active.has(key) || this.failed.has(key) || !this.statics.has(key)) continue
      candidates.push({ obj, d: pinned ? -1 : d })
    }
    candidates.sort((a, b) => a.d - b.d)
    const deadline = performance.now() + ACTIVATE_BUDGET_MS
    for (const { obj, d } of candidates) {
      if (this.active.size >= this._limit && d >= 0) break
      if (performance.now() > deadline) {
        // The rest on the next frame.
        this.scanFrom.set(Infinity, 0, 0)
        this.lastReconcile = -Infinity
        break
      }
      this.activate(obj)
    }
  }

  private activate(obj: MapObject): void {
    const key = creatureKey(obj)
    const origin = new Vector3(obj.matrix[12]!, obj.matrix[13]!, obj.matrix[14]!)
    const mover = this.makeMover(obj, key, origin)
    this.active.set(key, mover)
    // It goes live once its standing model is in.
    const group = this.hold(mover, idle(mover.ref))
    if (group.state === 'ready') this.goLive(mover, group)
  }

  /** The mover's model is in: it leaves the static layer and is drawn here. */
  private goLive(mover: Mover, group: MoverGroup): void {
    if (mover.state === 'live' || this.active.get(mover.key) !== mover) return
    mover.state = 'live'
    this.join(mover, group)
    // The models of its emotes, so a short one isn't over before it has loaded.
    if (!this.mounted(mover)) for (const e of mover.timeline?.emotes ?? []) this.hold(mover, e.animation)
    // Its helm and shoulders are taken over from the static copy before that goes.
    this.carry(mover, true)
    this.statics.remove(mover.key)
    this.changed()
  }

  /** The group of a mover's model with an animation, held by the mover (made, and its model loaded, if new). */
  private hold(mover: Mover, animation: number): MoverGroup {
    const ref = withAnimation(mover.ref, animation)
    const key = refKey(ref)
    let group = this.groups.get(key)
    if (!group) {
      const made: MoverGroup = {
        key,
        ref,
        state: 'loading',
        asset: null,
        mesh: null,
        capacity: 0,
        movers: [],
        users: 0
      }
      group = made
      this.groups.set(key, made)
      const origin = mover.origin
      void this.assets
        .m2(ref, () => origin.distanceTo(this.lastCamera), 'doodad')
        .then((asset) => {
          if (made.state === 'dropped') {
            if (asset) this.assets.releaseM2(ref)
            return
          }
          if (!asset) {
            made.state = 'failed'
            this.assets.releaseM2(ref)
            // Without its standing model a creature can't be drawn here: it stays in the static layer.
            if (animation === idle(mover.ref)) {
              for (const m of [...this.active.values()]) {
                if (m.held.has(key) && m.state === 'pending') {
                  this.failed.add(m.key)
                  this.deactivate(m.key, false)
                }
              }
            }
            return
          }
          made.asset = asset
          made.state = 'ready'
          if (animation === idle(mover.ref)) {
            for (const m of [...this.active.values()]) if (m.held.has(key)) this.goLive(m, made)
          }
          this.changed()
        })
    }
    if (!mover.held.has(key)) {
      mover.held.add(key)
      group.users++
    }
    return group
  }

  /** Lets go of a group; the last user frees it. */
  private unhold(key: string): void {
    const group = this.groups.get(key)
    if (!group || --group.users > 0) return
    this.groups.delete(key)
    if (group.mesh) {
      this.root.remove(group.mesh)
      group.mesh.dispose()
    }
    if (group.state === 'ready') this.assets.releaseM2(group.ref)
    group.state = 'dropped'
  }

  /** Draws a live creature with an animation, once that animation's model is in (until then it carries on as it was). */
  private animateAs(m: Mover, animation: number): void {
    const current = m.group
    const wanted = refKey(withAnimation(m.ref, animation))
    if (current?.key === wanted) return
    const group = this.hold(m, animation)
    if (group.state !== 'ready') {
      // Walking without a walk animation (the model has none, or it didn't load): stand.
      if (group.state === 'failed' && animation !== idle(m.ref)) this.animateAs(m, idle(m.ref))
      return
    }
    this.leave(m)
    // An emote done once starts from its beginning (when nobody else is in the middle of it).
    const once = m.timeline?.emotes.some((e) => !e.state && e.animation === animation)
    if (once && !group.movers.length) group.asset!.animator?.restart()
    this.join(m, group)
  }

  private mounted(m: Mover): boolean {
    return !!m.ref.attachments?.some((a) => a.ref.animation === ANIM_MOUNT)
  }

  /** What a walker does while it stands at `time`: a one-off emote while that lasts, else its emote state. */
  private standing(m: Mover, time: number): number {
    const tl = m.timeline
    if (!tl?.emotes.length || this.mounted(m)) return idle(m.ref)
    let t = (time + m.phase) % tl.total
    if (t < 0) t += tl.total
    for (const e of tl.emotes) {
      if (e.state) continue
      const since = (t - e.at + tl.total) % tl.total
      if (since < Math.min(this.lasts(m, e.animation), e.until - e.at)) return e.animation
    }
    // The last state set before now; before the lap's first, the one the lap before left.
    let state: Emote | undefined
    for (const e of tl.emotes) if (e.state && (e.at <= t || !state || state.at > t)) state = e
    return state ? state.animation : idle(m.ref)
  }

  /** Seconds one play of an animation takes (a guess until its model is in). */
  private lasts(m: Mover, animation: number): number {
    const model = this.groups.get(refKey(withAnimation(m.ref, animation)))?.asset?.model
    const sequence = model?.animation && model.sequences[model.animation.sequence]
    return sequence ? sequence.duration / 1000 : 2
  }

  private makeMover(obj: MapObject, key: string, origin: Vector3): Mover {
    const scale = matrixScale(obj.matrix)
    const walker = this.walkerOf(obj)
    const path = this.pathOf(obj)
    let timeline: Timeline | null = null
    let phase = 0
    if (path) {
      const id = `${path.id}|${walker.walkSpeed}|${walker.runSpeed}`
      if (!this.timelines.has(id))
        this.timelines.set(id, timelineOf(path, walker.walkSpeed, walker.runSpeed, this.actions))
      timeline = this.timelines.get(id) ?? null
      if (timeline) {
        const at = path.pointIds.indexOf(walker.startPoint)
        phase = timeline.leave[at >= 0 ? at : 0]!
        const replay = this.replays.get(key)
        if (replay !== undefined && replay < timeline.leave.length)
          phase = timeline.leave[replay]! - (performance.now() - this.start) / 1000
        this.replays.delete(key)
      }
    }
    // Facing as spawned: the placement's forward axis.
    const m = obj.matrix
    const last = this.lastPlace.get(key)
    const time = (performance.now() - this.start) / 1000
    const mover: Mover = {
      obj,
      key,
      ref: obj.model!,
      scale,
      origin,
      pos: last ? last.pos.clone() : origin.clone(),
      heading: last ? last.heading : facingOf(m[0]!, m[2]!),
      timeline,
      phase,
      seed: obj.guid || 1,
      moving: false,
      running: false,
      from: new Vector3(),
      to: new Vector3(),
      t0: 0,
      t1: 0,
      nextAt: 0,
      steps: 0,
      point: 0,
      waitLeft: 0,
      state: 'pending',
      group: null,
      index: 0,
      held: new Set(),
      path,
      follows: walker !== obj && obj.formation ? obj.formation : null,
      route: null,
      planning: false
    }
    if (!timeline && obj.wander > 0) this.ground.prefetch(origin.x, origin.z, obj.wander + 2)
    // Wanderers start at different moments, as they would after a while on the server.
    mover.nextAt = time + nextRandom(mover) * WANDER_REST_MAX_S
    mover.steps = this.wanderSteps(mover)
    if (timeline) this.followWalk(mover, time)
    return mover
  }

  /** Puts a live creature in a group (one instanced mesh per model and animation). */
  private join(mover: Mover, group: MoverGroup): void {
    const asset = group.asset!
    if (!group.mesh || group.movers.length >= group.capacity) {
      const capacity = Math.max(8, group.capacity * 2)
      const mesh = this.makeMesh(asset, capacity)
      if (group.mesh) {
        this.root.remove(group.mesh)
        group.mesh.dispose()
      }
      group.mesh = mesh
      group.capacity = capacity
      this.root.add(mesh)
    }
    mover.group = group
    mover.index = group.movers.length
    group.movers.push(mover)
    group.mesh.count = group.movers.length
  }

  private leave(mover: Mover): void {
    const group = mover.group
    if (!group) return
    const last = group.movers.pop()!
    if (last !== mover) {
      group.movers[mover.index] = last
      last.index = mover.index
    }
    mover.group = null
    if (group.mesh) group.mesh.count = group.movers.length
  }

  private makeMesh(asset: ModelAsset, capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(asset.geometry, asset.materials, capacity)
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.count = 0
    return mesh
  }

  /** Hands a creature back to the static layer (or just drops it), keeping its place. */
  private deactivate(key: string, restore: boolean): void {
    const mover = this.active.get(key)
    if (!mover) return
    this.active.delete(key)
    const live = mover.state === 'live'
    this.leave(mover)
    for (const held of mover.held) this.unhold(held)
    mover.held.clear()
    if (!live) return
    // Its helm and shoulders go with it, unless the static copy (back, or kept) carries them now.
    if (!this.statics.has(key))
      for (let i = 0; i < (mover.ref.attachments?.length ?? 0); i++) this.statics.remove(`${key}#${i}`)
    this.lastPlace.set(key, { pos: mover.pos.clone(), heading: mover.heading })
    if (restore) this.statics.add(key, mover.ref, matrixAt(mover.pos, mover.heading, mover.scale))
    this.changed()
  }

  private readonly carriedWorld = new Matrix4()
  private readonly carriedLocal = new Matrix4()

  /**
   * Puts what a live creature carries (helm, shoulders) on its attachment points as posed now,
   * through the static layer (keys "c<guid>#<n>"). `take` first takes over the ones the static copy
   * of the creature carried, so they don't blink when it goes.
   */
  private carry(m: Mover, take: boolean): void {
    const carried = m.ref.attachments
    const asset = m.group?.asset
    if (!carried?.length || !asset) return
    this.carriedWorld.fromArray(matrixAt(m.pos, m.heading, m.scale))
    carried.forEach((c, i) => {
      const point = asset.model.attachments.find((p) => p.id === c.point)
      if (!point) return
      this.carriedLocal.makeTranslation(point.position[0], point.position[1], point.position[2])
      const bone = asset.skeleton?.matrices[point.bone]
      if (bone) this.carriedLocal.premultiply(bone)
      const matrix = this.carriedWorld.clone().multiply(this.carriedLocal).elements
      const key = `${m.key}#${i}`
      if (take || !this.statics.has(key)) this.statics.add(key, c.ref, matrix)
      this.statics.move(key, matrix)
    })
  }

  /** Moves a creature to where it is at the current clock. */
  private step(m: Mover, time: number): void {
    if (m.timeline) this.followWalk(m, time)
    else this.stroll(m, time)
  }

  private followWalk(m: Mover, time: number): void {
    const tl = m.timeline!
    const loc = locate(tl, time + m.phase, this.located)
    m.pos.copy(loc.pos)
    m.moving = loc.moving
    m.running = loc.running
    m.point = loc.point
    m.waitLeft = loc.waitLeft
    if (loc.moving) {
      m.heading = facingOf(loc.dir.x, loc.dir.z)
    } else {
      // Waiting: the server turns it to the point's orientation, when the point has one and a delay.
      const facing = tl.path.facings[loc.point]!
      if (Number.isFinite(facing) && tl.path.delays[loc.point]! > 0) m.heading = facing
    }
    const f = m.follows
    if (f) {
      // Behind the leader's line of travel, turned by the formation angle (server: X north, Y west).
      const a = facingOf(loc.dir.x, loc.dir.z) + Math.PI + f.angle * RAD
      m.pos.x -= f.dist * Math.sin(a)
      m.pos.z -= f.dist * Math.cos(a)
      const ground = this.ground.height(m.pos.x, m.pos.z, m.pos.y)
      if (ground !== null && Math.abs(ground - m.pos.y) < GROUND_SNAP) m.pos.y = ground
    }
  }

  /** How many walks a wanderer makes before it rests. */
  private wanderSteps(m: Mover): number {
    return WANDER_STEPS_MIN + Math.floor(nextRandom(m) * (WANDER_STEPS_MAX - WANDER_STEPS_MIN + 1))
  }

  /** Random movement: walks to points near the spawn, a few in a row, then a rest; over and over. */
  private stroll(m: Mover, time: number): void {
    if (m.moving) {
      const f = (time - m.t0) / (m.t1 - m.t0)
      if (f < 1) {
        const route = m.route
        if (route) this.alongRoute(m, route, Math.max(0, f))
        else m.pos.lerpVectors(m.from, m.to, Math.max(0, f))
        return
      }
      m.pos.copy(m.to)
      m.moving = false
      m.route = null
      if (--m.steps > 0) m.nextAt = time
      else {
        m.steps = this.wanderSteps(m)
        m.nextAt = time + WANDER_REST_MIN_S + nextRandom(m) * (WANDER_REST_MAX_S - WANDER_REST_MIN_S)
      }
    }
    if (time < m.nextAt || m.obj.wander <= 0 || m.planning) return
    const angle = nextRandom(m) * Math.PI * 2
    const dist = nextRandom(m) * m.obj.wander
    m.to.set(m.origin.x + Math.cos(angle) * dist, m.origin.y, m.origin.z + Math.sin(angle) * dist)
    // On the ground, unless the spawn isn't (a floor, a bridge, a tower): then at the spawn's height.
    const ground = this.groundNear(m.to.x, m.to.z, m.origin.y)
    m.to.y = ground !== null && Math.abs(ground - m.origin.y) < GROUND_SNAP ? ground : m.origin.y
    if (this.ground.navigable) {
      this.plan(m)
      return
    }
    this.startWalk(m, time, null)
  }

  /** The ground height near a height: the server's when it's in, else the terrain's. */
  private groundNear(x: number, z: number, y: number): number | null {
    return this.ground.height(x, z, y)
  }

  /** Walks the creature from where it stands to m.to (along the route, when it has one). */
  private startWalk(m: Mover, time: number, route: Route | null): void {
    m.from.copy(m.pos)
    m.route = route
    const length = route ? route.length : m.from.distanceTo(m.to)
    if (length < 0.5) {
      m.route = null
      return
    }
    m.t0 = time
    m.t1 = time + length / Math.max(0.1, m.obj.walkSpeed)
    m.moving = true
    m.running = false
    m.heading = facingOf(m.to.x - m.from.x, m.to.z - m.from.z)
    if (route) this.alongRoute(m, route, 0)
  }

  /** Asks the navigation mesh for the way to m.to; the walk starts when it answers. No route: it picks again soon. */
  private plan(m: Mover): void {
    m.planning = true
    const to = m.to.clone()
    void this.ground.route(m.pos.clone(), to).then((points) => {
      m.planning = false
      // The creature went back to the static layer, or was picked up again, while the mesh worked.
      if (this.active.get(m.key) !== m) return
      const time = (performance.now() - this.start) / 1000
      if (!points || points.length < 2) {
        m.nextAt = time + NO_ROUTE_RETRY_S
        return
      }
      points[0]!.copy(m.pos)
      m.to.copy(points[points.length - 1]!)
      this.startWalk(m, time, routeOf(points))
    })
  }

  /** Puts a creature the given fraction of the way along a route and faces it along the leg it's on. */
  private alongRoute(m: Mover, route: Route, f: number): void {
    const d = f * route.length
    let i = 1
    while (i < route.at.length - 1 && route.at[i]! < d) i++
    const a = route.points[i - 1]!
    const b = route.points[i]!
    const span = route.at[i]! - route.at[i - 1]!
    m.pos.lerpVectors(a, b, span > 0 ? Math.min(1, Math.max(0, (d - route.at[i - 1]!) / span)) : 1)
    if (span > 0.01) m.heading = facingOf(b.x - a.x, b.z - a.z)
  }
}
