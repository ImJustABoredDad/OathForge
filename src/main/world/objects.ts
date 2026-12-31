import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { objectMatrix, spawnMatrix } from '@shared/spawn'
import type { MapObject, MapObjects, ModelRef, ObjectDetails, WaypointPath } from '@shared/world'
import type {
  DeleteImpactItem,
  SpawnEdit,
  SpawnTemplate,
  TemplateListItem,
  WorldEditResult,
  WorldEdits,
  WaypointAction
} from '@shared/world-edit'
import type { ModelService } from '../client/models'
import { breather } from '../breather'
import { Tooltips } from '../client/tooltips'
import type { Reaction } from '@shared/model'
import type { WorldDatabase } from '../database/pool'
import { hasQuery, sql } from '../database/queries'
import type { StatementName } from '../database/query-files'
import type { DbcFile } from '../dbc/reader'
import { noteProblem } from '../problems'
import { gameEventStates } from './game-events'

/** No rows for a query the map can do without. A table this server doesn't have is fine, anything else is logged. */
function withoutTable(name: StatementName, err: unknown): [RowDataPacket[]] {
  if ((err as { code?: string }).code !== 'ER_NO_SUCH_TABLE') console.warn(`The map goes on without ${name}:`, err)
  return [[]]
}

/**
 * The creatures, game objects and waypoint paths of a map, from the world database. Positions
 * go through the same placement matrices as ADT placements, so they sit where the client puts
 * them: the server's (X, Y, Z) becomes render (−Y, Z, −X). Reads, except save(): the Map
 * editor's Save button.
 */

/** Spawn fields and their columns (both tables), for updates and inserts. */
const SPAWN_COLUMNS: [keyof SpawnEdit, string][] = [
  ['zoneId', 'zoneId'],
  ['areaId', 'areaId'],
  ['spawnTime', 'spawntimesecs'],
  ['phaseMask', 'phaseMask'],
  ['spawnMask', 'spawnMask']
]
const CREATURE_COLUMNS: [keyof SpawnEdit, string][] = [
  ['movementType', 'MovementType'],
  ['wanderDistance', 'wander_distance']
]

/** Tables that point at a spawn by guid, cleared with it (when the database has them). */
const CREATURE_LINKS: [string, string][] = [
  ['creature_addon', 'guid'],
  ['game_event_creature', 'guid'],
  ['game_event_model_equip', 'guid'],
  ['creature_movement_override', 'SpawnId'],
  ['creature_formations', 'memberGUID'],
  // A deleted leader would leave its members following nobody.
  ['creature_formations', 'leaderGUID'],
  // AzerothCore's pools: a table for each kind (TrinityCore's pool_members holds both).
  ['pool_creature', 'guid']
]
const OBJECT_LINKS: [string, string][] = [
  ['gameobject_addon', 'guid'],
  ['game_event_gameobject', 'guid'],
  ['pool_gameobject', 'guid']
]
/** Tables of both kinds of spawn, by spawnType (0 creature, 1 game object) and spawnId: groups, and AzerothCore's random entries. */
const TYPED_LINKS: [table: string, label: string][] = [
  ['spawn_group', 'Spawn group memberships'],
  ['spawn_entry', 'Random entries']
]

const DEGREES = 180 / Math.PI
/** Creatures' base speeds, yards per second (Unit.cpp, baseMoveSpeed: MOVE_WALK, MOVE_RUN). */
const WALK_SPEED = 2.5
const RUN_SPEED = 7

/** The creature's model: its own display, else the template's first one. */
/** creature_template.scale as the server uses it (0 or unset: 1). */
function templateScale(value: unknown): number {
  return Number(value) > 0 ? Number(value) : 1
}

function displayOf(row: RowDataPacket): number {
  const templateModels = [row.modelid1, row.modelid2, row.modelid3, row.modelid4].map(Number)
  return Number(row.modelid) || templateModels.find((v) => v > 0) || 0
}

/** A waypoint_scripts row in words (the commands of ScriptCommands, ObjectMgr.h). */
/** An Emotes.dbc name in words: ONESHOT_WAVE(DNR) → “Wave (once)”, STATE_DANCE → “Dance (keeps doing it)”. */
function emoteName(command: string): string {
  const name = command.replace(/\(.*?\)/g, '').trim()
  const [, kind, rest] = /^(ONESHOT|STATE)_(.*)$/i.exec(name) ?? [null, '', name]
  const words = (rest ?? name).replace(/_/g, ' ').trim().toLowerCase()
  if (!words) return ''
  const how = !kind ? '' : kind.toUpperCase() === 'STATE' ? ' (keeps doing it)' : ' (once)'
  return words[0]!.toUpperCase() + words.slice(1) + how
}

function scriptStep(row: RowDataPacket, emotes: Map<number, string>): string {
  const value = Number(row.datalong)
  switch (Number(row.command)) {
    case 0: {
      const text = String(row.Text || row.Text1 || '').trim()
      return text ? `${Number(row.datalong) === 1 ? 'Yell' : 'Say'} “${text}”` : 'Talk'
    }
    case 1:
      return value ? `Emote: ${emotes.get(value) || value}` : 'Stop emoting'
    case 2:
      return `Set field ${value} to ${Number(row.datalong2)}`
    case 3:
      return 'Move to a spot'
    case 6:
      return `Teleport (map ${value})`
    case 14:
      return `Remove aura ${value}`
    case 15:
      return `Cast spell ${value}`
    case 16:
      return `Play sound ${value}`
    case 18:
      return 'Despawn'
    case 30:
      return 'Turn'
    case 31:
      return `Equip ${value}`
    case 32:
      return `Change model to ${value}`
    case 35:
      return `Change movement to ${value}`
    default:
      return `Command ${Number(row.command)}`
  }
}

/** AnimationData.dbc: sitting on a mount. */
const ANIM_MOUNT = 91

export class MapObjectRepository {
  private readonly creatureModels = new Map<number, { ref: ModelRef; scale: number } | null>()
  private readonly objectModels = new Map<number, { ref: ModelRef; wmo: boolean } | null>()
  private readonly reactions = new Map<number, Reaction>()

  constructor(
    private readonly db: WorldDatabase,
    private readonly models: ModelService,
    /** The DBC database (settings) and Emotes.dbc, for naming the emotes of waypoint actions. */
    private readonly emoteSources: { database: () => string; dbc: () => Map<number, { label: string }> }
  ) {}

  /** Emote id → what it does: the DBC database's emotes table, or Emotes.dbc when that isn't imported. */
  private async emoteNames(): Promise<Map<number, string>> {
    let names: [number, string][]
    try {
      const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('map.emotes'), [this.emoteSources.database()])
      names = rows.map((r) => [Number(r.id), String(r.emote_slash_command ?? '')])
    } catch {
      try {
        names = [...this.emoteSources.dbc()].map(([id, e]) => [id, e.label])
      } catch {
        names = []
      }
    }
    return new Map(names.map(([id, command]) => [id, emoteName(command)]))
  }

  /** A faction template as one colour: hostile to both sides, friendly to either, or neutral. */
  private reaction(faction: number): Reaction {
    let r = this.reactions.get(faction)
    if (r === undefined) {
      const sides = new Tooltips(this.models).creature(faction)
      r = !sides
        ? 'neutral'
        : sides.alliance === 'friendly' || sides.horde === 'friendly'
          ? 'friendly'
          : sides.alliance === 'hostile' || sides.horde === 'hostile'
            ? 'hostile'
            : 'neutral'
      this.reactions.set(faction, r)
    }
    return r
  }

  async load(mapId: number): Promise<MapObjects> {
    const pool = this.db.pool()
    const [creatureRows] = await pool.query<RowDataPacket[]>(sql('map.creature_spawns'), [mapId])
    const [objectRows] = await pool.query<RowDataPacket[]>(sql('map.gameobject_spawns'), [mapId])

    const optional = async (name: StatementName, values: unknown[] = []): Promise<RowDataPacket[]> =>
      (await pool.query<RowDataPacket[]>(sql(name), values).catch((err) => withoutTable(name, err)))[0]

    // What creatures hold (creature_equip_template sets by creature) and who follows whom.
    const [equipRows, formationRows, mountRows] = await Promise.all([
      optional('map.creature_equipment', [mapId]),
      optional('map.creature_formations', [mapId]),
      optional('map.creature_poses', [mapId])
    ])
    const poses = new Map(mountRows.map((r) => [Number(r.guid), r]))
    const emotes = this.emoteAnimations()
    const equipSets = new Map<number, RowDataPacket[]>()
    for (const row of equipRows) {
      const list = equipSets.get(Number(row.CreatureID))
      if (list) list.push(row)
      else equipSets.set(Number(row.CreatureID), [row])
    }
    const formations = new Map<number, { leader: number; dist: number; angle: number }>()
    for (const row of formationRows) {
      const member = Number(row.memberGUID)
      const leader = Number(row.leaderGUID)
      if (member !== leader) formations.set(member, { leader, dist: Number(row.dist), angle: Number(row.angle) })
    }

    // Hundreds of guards hold the same: the client's tables are asked once for each set.
    const weapons = new Map<string, ReturnType<ModelService['weaponRefs']>>()
    const weaponsOf = (set: RowDataPacket): ReturnType<ModelService['weaponRefs']> => {
      const items = [set.ItemID1, set.ItemID2, set.ItemID3].map(Number)
      const key = items.join()
      let held = weapons.get(key)
      if (!held) weapons.set(key, (held = this.models.weaponRefs(items)))
      return held
    }

    const creatures: MapObject[] = []
    const pathIds = new Set<number>()
    const walked = new Set<number>()
    const rest = breather()
    for (const row of creatureRows) {
      const pause = rest()
      if (pause) await pause
      let model = this.creatureModel(displayOf(row))
      // The equipment set the spawn uses: its own id, a random one (-1), or none (0).
      const sets = equipSets.get(Number(row.id))
      const wanted = Number(row.equipment_id)
      const set =
        !sets || wanted === 0
          ? undefined
          : wanted < 0
            ? sets[Number(row.guid) % sets.length]
            : sets.find((s) => Number(s.ID) === wanted)
      if (model && set) {
        const held = weaponsOf(set)
        if (held.length)
          model = { ...model, ref: { ...model.ref, attachments: [...(model.ref.attachments ?? []), ...held] } }
      }
      model = this.posed(model, poses.get(Number(row.guid)), emotes)
      const path = Number(row.path_id)
      const movement = Number(row.MovementType)
      if (path) {
        pathIds.add(path)
        if (movement === 2) walked.add(path)
      }
      creatures.push({
        kind: 'creature',
        guid: Number(row.guid),
        entry: Number(row.id),
        name: String(row.name ?? ''),
        subname: String(row.subname ?? ''),
        reaction: this.reaction(Number(row.faction)),
        model: model?.ref ?? null,
        wmo: false,
        matrix: spawnMatrix(
          Number(row.position_x),
          Number(row.position_y),
          Number(row.position_z),
          Number(row.orientation),
          (model?.scale ?? 1) * templateScale(row.scale)
        ),
        path,
        movement,
        wander: Number(row.wander_distance),
        startPoint: Number(row.currentwaypoint),
        walkSpeed: WALK_SPEED * (Number(row.speed_walk) || 1),
        runSpeed: RUN_SPEED * (Number(row.speed_run) || 1),
        phaseMask: Number(row.phaseMask),
        formation: formations.get(Number(row.guid))
      })
    }

    const gameObjects: MapObject[] = []
    for (const row of objectRows) {
      const pause = rest()
      if (pause) await pause
      const display = this.objectModel(Number(row.displayId))
      // Game objects are turned (and maybe tilted) by their rotation quaternion; without one, by their orientation.
      const q = [row.rotation0, row.rotation1, row.rotation2, row.rotation3].map(Number) as [
        number,
        number,
        number,
        number
      ]
      const [x, y, z, size] = [row.position_x, row.position_y, row.position_z, row.size].map(Number) as [
        number,
        number,
        number,
        number
      ]
      gameObjects.push({
        kind: 'gameobject',
        guid: Number(row.guid),
        entry: Number(row.id),
        name: String(row.name ?? ''),
        model: display?.ref ?? null,
        wmo: display?.wmo ?? false,
        matrix: objectMatrix(x, y, z, Number(row.orientation), q, size || 1),
        path: 0,
        movement: 0,
        wander: 0,
        startPoint: 0,
        walkSpeed: 0,
        runSpeed: 0,
        phaseMask: Number(row.phaseMask)
      })
    }

    const paths: WaypointPath[] = []
    if (pathIds.size) {
      const [points] = await pool.query<RowDataPacket[]>(sql('map.waypoint_points'), [[...pathIds]])
      const byId = new Map<
        number,
        {
          ids: number[]
          delays: number[]
          facings: number[]
          moveTypes: number[]
          actions: number[]
          chances: number[]
          velocities: number[]
          smooth: number[]
          values: number[]
        }
      >()
      for (const row of points) {
        const pause = rest()
        if (pause) await pause
        const id = Number(row.id)
        let list = byId.get(id)
        if (!list)
          byId.set(
            id,
            (list = {
              ids: [],
              delays: [],
              facings: [],
              moveTypes: [],
              actions: [],
              chances: [],
              velocities: [],
              smooth: [],
              values: []
            })
          )
        list.ids.push(Number(row.point))
        list.delays.push(Number(row.delay))
        list.facings.push(row.orientation === null ? NaN : Number(row.orientation))
        list.moveTypes.push(Number(row.move_type))
        list.actions.push(Number(row.action ?? 0))
        list.chances.push(Number(row.action_chance ?? 100))
        if (row.velocity !== undefined) {
          list.velocities.push(Number(row.velocity))
          list.smooth.push(Number(row.smoothTransition) ? 1 : 0)
        }
        // Render coordinates: (X, Y, Z) → (−Y, Z, −X).
        list.values.push(-Number(row.position_y), Number(row.position_z), -Number(row.position_x))
      }
      for (const [id, list] of byId) {
        paths.push({
          id,
          pointIds: new Uint32Array(list.ids),
          delays: new Uint32Array(list.delays),
          facings: new Float32Array(list.facings),
          moveTypes: new Uint8Array(list.moveTypes),
          actions: new Uint32Array(list.actions),
          actionChances: new Uint8Array(list.chances),
          ...(list.velocities.length
            ? { velocities: new Float32Array(list.velocities), smooth: new Uint8Array(list.smooth) }
            : {}),
          points: new Float32Array(list.values),
          walked: walked.has(id)
        })
      }
    }

    // Game events: which spawns belong to which, and which run now (none when the tables aren't there).
    const [eventRows, holidayDates, creatureEvents, objectEvents] = await Promise.all([
      optional('map.game_events'),
      optional('map.holiday_dates'),
      optional('map.creature_events', [mapId, mapId]),
      optional('map.gameobject_events', [mapId, mapId])
    ])
    let holidays: DbcFile | null = null
    try {
      holidays = this.models.dbc('Holidays.dbc')
    } catch {
      // No client files: holiday events use their game_event times.
    }
    const gameEvents = gameEventStates(eventRows, holidayDates, holidays)
    const link = (list: MapObject[], rows: RowDataPacket[]): void => {
      const byGuid = new Map(list.map((o) => [o.guid, o]))
      for (const row of rows) {
        const o = byGuid.get(Number(row.guid))
        if (o) (o.events ??= []).push(Number(row.eventEntry))
      }
    }
    link(creatures, creatureEvents)
    link(gameObjects, objectEvents)

    return { creatures, gameObjects, paths, gameEvents }
  }

  /** One creature or game object spawn in full, with its waypoints, read when the info panel asks. */
  /** Every waypoint action (waypoint_scripts id), each step of it in words. */
  async waypointActions(): Promise<WaypointAction[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('map.waypoint_scripts'))
    const emotes = await this.emoteNames()
    const animations = this.emoteAnimations()
    const played = new Map<number, NonNullable<WaypointAction['emotes']>>()
    const steps = new Map<number, string[]>()
    for (const row of rows) {
      const id = Number(row.id)
      const after = Number(row.delay) ? ` after ${Number(row.delay)} s` : ''
      let list = steps.get(id)
      if (!list) steps.set(id, (list = []))
      list.push(scriptStep(row, emotes) + after)
      if (Number(row.command) !== 1) continue
      // datalong2 1: set as the creature's emote state; emote 0 ends the state.
      const emote = Number(row.datalong)
      const known = emote ? animations.get(emote) : { animation: 0, state: true }
      if (!known) continue
      const state = known.state || Number(row.datalong2) === 1
      let shown = played.get(id)
      if (!shown) played.set(id, (shown = []))
      shown.push({ after: Number(row.delay), animation: known.animation, state })
    }
    return [...steps].map(([id, list]) => ({ id, summary: list.join(' → '), emotes: played.get(id) }))
  }

  async details(kind: 'creature' | 'gameobject', guid: number): Promise<ObjectDetails | null> {
    const pool = this.db.pool()
    if (kind === 'creature') {
      const [rows] = await pool.query<RowDataPacket[]>(sql('map.creature_details'), [guid])
      const row = rows[0]
      if (!row) return null
      const displayId = displayOf(row)
      const model = this.creatureModel(displayId)
      const details: ObjectDetails = {
        kind,
        guid: Number(row.guid),
        entry: Number(row.id),
        name: String(row.name ?? ''),
        subname: String(row.subname ?? ''),
        position: [Number(row.position_x), Number(row.position_y), Number(row.position_z)],
        orientation: Number(row.orientation) * DEGREES,
        level: [Number(row.minlevel), Number(row.maxlevel)],
        rank: Number(row.rank),
        displayId,
        modelPath: model?.ref.path,
        scale: model?.scale,
        movementType: Number(row.MovementType),
        wanderDistance: Number(row.wander_distance),
        spawnTime: Number(row.spawntimesecs),
        phaseMask: Number(row.phaseMask),
        spawnMask: Number(row.spawnMask),
        faction: Number(row.faction),
        npcFlags: Number(row.npcflag),
        speedWalk: Number(row.speed_walk),
        speedRun: Number(row.speed_run)
      }
      const path = Number(row.path_id)
      if (path) {
        const [points] = await pool.query<RowDataPacket[]>(sql('map.waypoint_rows'), [path])
        details.path = {
          id: path,
          fromTemplate: row.own_path_id === null,
          walked: details.movementType === 2,
          waypoints: points.map((p) => ({
            point: Number(p.point),
            position: [Number(p.position_x), Number(p.position_y), Number(p.position_z)],
            orientation: p.orientation === null ? null : Number(p.orientation) * DEGREES,
            delay: Number(p.delay),
            moveType: Number(p.move_type),
            action: Number(p.action ?? 0),
            actionChance: Number(p.action_chance ?? 100),
            ...(p.velocity === undefined ? {} : { velocity: Number(p.velocity), smooth: !!Number(p.smoothTransition) })
          }))
        }
      }
      return details
    }

    const [rows] = await pool.query<RowDataPacket[]>(sql('map.gameobject_details'), [guid])
    const row = rows[0]
    if (!row) return null
    const display = this.objectModel(Number(row.displayId))
    return {
      kind,
      guid: Number(row.guid),
      entry: Number(row.id),
      name: String(row.name ?? ''),
      subname: '',
      position: [Number(row.position_x), Number(row.position_y), Number(row.position_z)],
      orientation: Number(row.orientation) * DEGREES,
      displayId: Number(row.displayId),
      modelPath: display?.ref.path,
      gameObjectType: Number(row.type),
      size: Number(row.size),
      spawnTime: Number(row.spawntimesecs),
      phaseMask: Number(row.phaseMask),
      spawnMask: Number(row.spawnMask),
      state: Number(row.state),
      rotation: [row.rotation0, row.rotation1, row.rotation2, row.rotation3].map(Number) as [
        number,
        number,
        number,
        number
      ]
    }
  }

  /** A template's name and model, to spawn it in the editor. */
  async template(kind: 'creature' | 'gameobject', entry: number): Promise<SpawnTemplate | null> {
    const pool = this.db.pool()
    if (kind === 'creature') {
      const [rows] = await pool.query<RowDataPacket[]>(sql('map.creature_template'), [entry])
      const row = rows[0]
      if (!row) return null
      // Optional: a database without the addon tables still places creatures.
      const [addon] = await this.db
        .pool()
        .query<RowDataPacket[]>(sql('map.template_pose'), [entry])
        .catch((err) => withoutTable('map.template_pose', err))
      const model = this.posed(this.creatureModel(displayOf(row)), addon[0], this.emoteAnimations())
      return {
        kind,
        entry,
        name: String(row.name ?? ''),
        subname: String(row.subname ?? ''),
        reaction: this.reaction(Number(row.faction)),
        model: model?.ref ?? null,
        wmo: false,
        scale: (model?.scale ?? 1) * templateScale(row.scale),
        templateScale: templateScale(row.scale)
      }
    }
    const [rows] = await pool.query<RowDataPacket[]>(sql('map.gameobject_template'), [entry])
    const row = rows[0]
    if (!row) return null
    const display = this.objectModel(Number(row.displayId))
    return {
      kind,
      entry,
      name: String(row.name ?? ''),
      subname: '',
      model: display?.ref ?? null,
      wmo: display?.wmo ?? false,
      scale: Number(row.size) || 1,
      templateScale: 1
    }
  }

  /** A page of creature or game object templates for the entity tray, by entry. */
  async templateList(
    kind: 'creature' | 'gameobject',
    rawQuery: string,
    descending: boolean,
    offset: number,
    limit: number
  ): Promise<TemplateListItem[]> {
    const q = rawQuery.trim()
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`
    const isNumber = /^\d+$/.test(q)
    const where = q ? (isNumber ? 'WHERE entry = ? OR name LIKE ?' : 'WHERE name LIKE ?') : ''
    const params: unknown[] = q ? (isNumber ? [Number(q), like] : [like]) : []
    const order = descending ? 'DESC' : 'ASC'
    const [rows] = await this.db
      .pool()
      .query<RowDataPacket[]>(
        sql(kind === 'creature' ? 'map.creature_template_list' : 'map.gameobject_template_list', { where, order }),
        [...params, Math.max(1, Math.min(200, limit)), Math.max(0, offset)]
      )
    return rows.map((r) => ({
      entry: Number(r.entry),
      name: String(r.name ?? ''),
      displayId: kind === 'creature' ? displayOf(r) : Number(r.displayId) || 0
    }))
  }

  /**
   * What is stored besides the spawn rows for spawns about to be deleted (what save() removes with
   * them), counted for the warning. Reads only; spawns that aren't saved yet have nothing.
   */
  async deleteImpact(deleted: WorldEdits['deleted']): Promise<DeleteImpactItem[]> {
    const items: DeleteImpactItem[] = []
    const creatures = deleted.filter((d) => d.kind === 'creature' && d.guid >= 0).map((d) => d.guid)
    const objects = deleted.filter((d) => d.kind === 'gameobject' && d.guid >= 0).map((d) => d.guid)
    if (!creatures.length && !objects.length) return items
    const conn = await this.db.pool().getConnection()
    try {
      const tables = await existingTables(conn)
      const count = async (
        name: StatementName,
        params: unknown[],
        values?: Record<string, string>
      ): Promise<number> => {
        const [rows] = await conn.query<RowDataPacket[]>(sql(name, values), params)
        return Number(rows[0]?.n) || 0
      }
      const add = (label: string, n: number): void => {
        if (n > 0) items.push({ label, count: n })
      }

      if (creatures.length) {
        if (tables.has('creature_addon') && tables.has('waypoint_data')) {
          const [paths] = await conn.query<RowDataPacket[]>(sql('map.creature_paths'), [creatures])
          let points = 0
          for (const p of paths) {
            const id = Number(p.path_id)
            // A path another creature still walks stays.
            if (!(await count('map.path_users_outside', [id, creatures])))
              points += await count('map.count_waypoints', [id])
          }
          add('Waypoints', points)
        }
        const links: [string, string, string][] = [
          ['game_event_creature', 'guid', 'Game event links'],
          ['game_event_model_equip', 'guid', 'Game event models'],
          ['creature_movement_override', 'SpawnId', 'Movement overrides'],
          ['creature_formations', 'memberGUID', 'Formation memberships'],
          ['creature_formations', 'leaderGUID', 'Formation members led by it']
        ]
        for (const [link, column, label] of links)
          if (tables.has(link)) add(label, await count('map.count_link', [creatures], { link, column }))
        if (tables.has('pool_creature'))
          add('Pool memberships', await count('map.count_link', [creatures], { link: 'pool_creature', column: 'guid' }))
        await this.countShared(tables, count, add, 0, creatures, [0, 1], [0, 3])
      }
      if (objects.length) {
        if (tables.has('game_event_gameobject'))
          add(
            'Game event links',
            await count('map.count_link', [objects], { link: 'game_event_gameobject', column: 'guid' })
          )
        if (tables.has('pool_gameobject'))
          add('Pool memberships', await count('map.count_link', [objects], { link: 'pool_gameobject', column: 'guid' }))
        await this.countShared(tables, count, add, 1, objects, [2, 3], [1, 2])
      }
    } finally {
      conn.release()
    }
    return items
  }

  /** Pool, spawn group, linked respawn and SmartAI rows of spawns (type 0 creature, 1 object). */
  private async countShared(
    tables: Set<string>,
    count: (name: StatementName, params: unknown[], values?: Record<string, string>) => Promise<number>,
    add: (label: string, n: number) => void,
    type: number,
    guids: number[],
    own: number[],
    target: number[]
  ): Promise<void> {
    if (tables.has('pool_members')) add('Pool memberships', await count('map.count_pool_members', [type, guids]))
    if (tables.has('spawn_group_spawns'))
      add('Spawn group memberships', await count('map.count_spawn_group_members', [type, guids]))
    for (const [link, label] of TYPED_LINKS)
      if (tables.has(link)) add(label, await count('map.count_typed_spawn_link', [type, guids], { link }))
    if (tables.has('smart_scripts'))
      add('SmartAI script lines', await count('map.count_spawn_smart_scripts', [type, guids.map((g) => -g)]))
    if (tables.has('linked_respawn'))
      add('Linked respawns', await count('map.count_linked_respawns', [guids, own, guids, target]))
  }

  /**
   * Writes the Map editor's changes in one transaction: new spawns get the next guid (the
   * table's auto increment), deleted ones go with the rows that point at them, and each
   * changed path is written whole. Paths are written after the spawns, so a new creature can
   * take a new path.
   */
  async save(edits: WorldEdits): Promise<WorldEditResult> {
    const result: WorldEditResult = { creatures: {}, gameObjects: {}, paths: {} }
    await this.db.transaction(async (conn) => {
      const tables = await existingTables(conn)
      const realGuid = (kind: 'creature' | 'gameobject', guid: number): number =>
        guid >= 0 ? guid : ((kind === 'creature' ? result.creatures : result.gameObjects)[guid] ?? 0)

      for (const d of edits.deleted) {
        if (d.guid < 0) continue
        const isCreature = d.kind === 'creature'
        const table = isCreature ? 'creature' : 'gameobject'
        // The creature's waypoint path(s), read before creature_addon (which names them) goes.
        const paths: number[] = []
        if (isCreature && tables.has('creature_addon') && tables.has('waypoint_data')) {
          const [rows] = await conn.query<RowDataPacket[]>(sql('map.creature_path_ids'), [d.guid])
          for (const r of rows) paths.push(Number(r.path_id))
        }
        await conn.query(sql('map.delete_spawn', { table }), [d.guid])
        for (const [link, column] of isCreature ? CREATURE_LINKS : OBJECT_LINKS) {
          if (tables.has(link)) await conn.query(sql('map.delete_spawn_link', { link, column }), [d.guid])
        }
        // A path another creature still walks stays.
        for (const id of paths) {
          const [users] = await conn.query<RowDataPacket[]>(sql('map.path_other_users'), [id, d.guid])
          if (!Number(users[0]?.n)) await conn.query(sql('map.delete_waypoints'), [id])
        }
        // Pools, spawn groups, linked respawns and scripts written for this one spawn (SmartAI: -guid).
        const type = isCreature ? 0 : 1
        if (tables.has('pool_members')) await conn.query(sql('map.delete_pool_member'), [type, d.guid])
        if (tables.has('spawn_group_spawns')) await conn.query(sql('map.delete_spawn_group_member'), [type, d.guid])
        for (const [link] of TYPED_LINKS)
          if (tables.has(link)) await conn.query(sql('map.delete_typed_spawn_link', { link }), [type, d.guid])
        if (tables.has('smart_scripts')) await conn.query(sql('map.delete_spawn_smart_scripts'), [type, -d.guid])
        if (tables.has('linked_respawn')) {
          // linkType: 0 creature→creature, 1 creature→object, 2 object→object, 3 object→creature.
          const own = isCreature ? [0, 1] : [2, 3]
          const target = isCreature ? [0, 3] : [1, 2]
          await conn.query(sql('map.delete_linked_respawn'), [d.guid, own, d.guid, target])
        }
      }

      for (const edit of edits.spawns) {
        // The zone is the area's outermost parent (AreaTable.dbc), as the server's zoneId is.
        const s =
          edit.areaId !== undefined && edit.zoneId === undefined ? { ...edit, zoneId: this.zoneOf(edit.areaId) } : edit
        if (s.isNew) {
          const guid = await insertSpawn(conn, s)
          if (s.kind === 'creature') result.creatures[s.guid] = guid
          else result.gameObjects[s.guid] = guid
        } else {
          await updateSpawn(conn, s)
        }
      }

      // Verify the whole batch before commit, including updates to rows deleted elsewhere.
      for (const kind of ['creature', 'gameobject'] as const) {
        const spawns = edits.spawns.filter((s) => s.kind === kind)
        if (!spawns.length) continue
        const ids = spawns.map((s) => realGuid(kind, s.guid))
        const [rows] = await conn.query<RowDataPacket[]>(sql('map.verify_spawns', { table: kind }), [ids])
        const byGuid = new Map(rows.map((row) => [Number(row.guid), row]))
        for (const s of spawns) {
          const guid = realGuid(kind, s.guid)
          const row = byGuid.get(guid)
          const mismatch = spawnMismatch(row, s, edits.map)
          if (mismatch)
            throw new Error(
              `Could not verify ${kind} ${s.entry} (GUID ${guid}) on map ${edits.map}. ${mismatch} Changes rolled back.`
            )
        }
      }

      for (const s of edits.creatureScales ?? []) {
        await conn.query(sql('map.update_creature_scale'), [s.scale, s.entry])
      }

      for (const r of edits.removedPaths) {
        await conn.query(sql('map.delete_waypoints'), [r.id])
        const guid = realGuid('creature', r.guid)
        if (guid) await conn.query(sql('map.clear_creature_path'), [guid, r.id])
      }

      for (const p of edits.paths) {
        let id = p.id
        if (id < 0) {
          const [rows] = await conn.query<RowDataPacket[]>(sql('map.next_waypoint_id'))
          id = Number(rows[0]!.next)
          result.paths[p.id] = id
          const guid = realGuid('creature', p.guid)
          if (guid) {
            await conn.query(sql('map.set_creature_path'), [guid, id])
          }
        }
        await conn.query(sql('map.delete_waypoints'), [id])
        if (p.points.length) {
          // A server with a speed and a smooth transition per point (AzerothCore) also takes a point with no facing.
          const smooth = hasQuery('map.save_smooth_waypoints')
          await conn.query(sql(smooth ? 'map.save_smooth_waypoints' : 'map.save_waypoints'), [
            p.points.map((w, i) => [
              id,
              i + 1,
              w.position[0],
              w.position[1],
              w.position[2],
              // The column can be NOT NULL: a point with no facing is saved as 0.
              w.orientation ?? (smooth ? null : 0),
              Math.max(0, Math.round(w.delay)),
              w.moveType,
              w.action ?? 0,
              w.actionChance ?? 100,
              ...(smooth ? [w.velocity ?? 0, w.smooth ? 1 : 0] : [])
            ])
          ])
        }
      }
    })
    return result
  }

  /** The zone an area is in (itself when it's a zone, 0 when unknown). */
  private zoneOf(areaId: number): number {
    try {
      let id = areaId
      for (let depth = 0; id && depth < 8; depth++) {
        const row = this.models.row('AreaTable.dbc', id)
        if (row === undefined) return depth ? id : 0
        const parent = this.models.dbc('AreaTable.dbc').uint(row, 2)
        if (!parent) return id
        id = parent
      }
      return id
    } catch (err) {
      noteProblem('AreaTable.dbc', err)
      return 0
    }
  }

  /** Emote id → the animation it plays and whether it's a state (kept up), from the client's Emotes.dbc. */
  private emoteAnimations(): Map<number, { animation: number; state: boolean }> {
    const out = new Map<number, { animation: number; state: boolean }>()
    try {
      const dbc = this.models.dbc('Emotes.dbc')
      for (let r = 0; r < dbc.records; r++)
        out.set(dbc.uint(r, 0), { animation: dbc.uint(r, 2), state: dbc.uint(r, 4) !== 0 })
    } catch {
      // No client files: creatures just stand.
    }
    return out
  }

  /** A creature as its addon row has it: doing its emote, and on its mount. */
  private posed(
    model: { ref: ModelRef; scale: number } | null,
    addon: RowDataPacket | undefined,
    emotes: Map<number, { animation: number }>
  ): { ref: ModelRef; scale: number } | null {
    const animation = emotes.get(Number(addon?.emote ?? 0))?.animation
    const doing = model && animation ? { ...model, ref: { ...model.ref, animation } } : model
    return this.mounted(doing, Number(addon?.mount ?? 0))
  }

  /**
   * A rider on its mount (a creature display): the mount is what stands and walks, the rider sits on its
   * attachment point 0 in the Mount animation. The model as it is when there is no mount or no model for it.
   */
  private mounted(
    rider: { ref: ModelRef; scale: number } | null,
    displayId: number
  ): { ref: ModelRef; scale: number } | null {
    const mount = rider && this.creatureModel(displayId)
    if (!mount) return rider
    const seat = { point: 0, ref: { ...rider!.ref, animation: ANIM_MOUNT } }
    return { scale: mount.scale, ref: { ...mount.ref, attachments: [...(mount.ref.attachments ?? []), seat] } }
  }

  private creatureModel(displayId: number): { ref: ModelRef; scale: number } | null {
    if (!displayId) return null
    if (!this.creatureModels.has(displayId)) this.creatureModels.set(displayId, this.models.creatureRef(displayId))
    return this.creatureModels.get(displayId) ?? null
  }

  private objectModel(displayId: number): { ref: ModelRef; wmo: boolean } | null {
    if (!displayId) return null
    if (!this.objectModels.has(displayId)) this.objectModels.set(displayId, this.models.gameObjectRef(displayId))
    return this.objectModels.get(displayId) ?? null
  }
}

/** The world database's table names (lower case). */
async function existingTables(conn: PoolConnection): Promise<Set<string>> {
  const [rows] = await conn.query<RowDataPacket[]>(sql('map.show_tables'))
  return new Set(rows.map((r) => String(Object.values(r)[0]).toLowerCase()))
}

/** Keep verification strict and identify the field that failed if the server changed a value. */
function spawnMismatch(row: RowDataPacket | undefined, edit: SpawnEdit, map: number): string | null {
  if (!row) return 'Spawn or template missing.'
  const expected = { id: edit.entry, map, phaseMask: edit.phaseMask, spawnMask: edit.spawnMask }
  for (const [field, value] of Object.entries(expected)) {
    if (value !== undefined && Number(row[field]) !== value) return `${field} expected ${value}, got ${row[field]}.`
  }
  // Older custom query sets may omit orientation. Compare angles across the 0/2pi boundary.
  if (edit.kind === 'creature' && edit.orientation !== undefined && 'orientation' in row) {
    const expectedYaw = normalizeAngle(edit.orientation)
    const delta = Number(row.orientation) - expectedYaw
    if (
      row.orientation == null ||
      !Number.isFinite(delta) ||
      Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) > 1e-5
    )
      return `orientation expected ${expectedYaw}, got ${row.orientation}.`
  }
  for (const [i, value] of (edit.position ?? []).entries()) {
    const field = ['position_x', 'position_y', 'position_z'][i]!
    const stored = Number(row[field])
    if (
      row[field] == null ||
      !Number.isFinite(stored) ||
      Math.abs(stored - value) > Math.max(0.001, Math.abs(value) * 1e-7)
    )
      return `${field} expected ${value}, got ${row[field]}.`
  }
  return null
}

/** A spawn's columns and values for the fields it has. */
function spawnValues(s: SpawnEdit): [string, unknown][] {
  const out: [string, unknown][] = []
  if (s.position) {
    out.push(['position_x', s.position[0]], ['position_y', s.position[1]], ['position_z', s.position[2]])
  }
  if (s.orientation !== undefined) out.push(['orientation', normalizeAngle(s.orientation)])
  for (const [field, column] of SPAWN_COLUMNS) if (s[field] !== undefined) out.push([column, s[field]])
  if (s.kind === 'creature') {
    for (const [field, column] of CREATURE_COLUMNS) if (s[field] !== undefined) out.push([column, s[field]])
  } else {
    if (s.rotation) s.rotation.forEach((v, i) => out.push([`rotation${i}`, v]))
    if (s.state !== undefined) out.push(['state', s.state])
  }
  return out
}

/** Inserts a new spawn; returns its guid. Game objects start as `.gobject add` makes them (ready, animprogress 255). */
async function insertSpawn(conn: PoolConnection, s: SpawnEdit): Promise<number> {
  const table = s.kind === 'creature' ? 'creature' : 'gameobject'
  const values: [string, unknown][] = [['id', s.entry], ['map', s.map], ...spawnValues(s)]
  if (s.kind === 'gameobject') {
    values.push(['animprogress', 255])
    if (s.state === undefined) values.push(['state', 1])
  }
  const [res] = await conn.query<ResultSetHeader>(sql('map.insert_spawn', { table }), [Object.fromEntries(values)])
  if (res.affectedRows !== 1 || !Number.isSafeInteger(res.insertId) || res.insertId <= 0)
    throw new Error(`No valid GUID returned for new ${table} ${s.entry}.`)
  return res.insertId
}

async function updateSpawn(conn: PoolConnection, s: SpawnEdit): Promise<void> {
  const values = spawnValues(s)
  if (!values.length) return
  const table = s.kind === 'creature' ? 'creature' : 'gameobject'
  await conn.query(sql('map.update_spawn', { table }), [Object.fromEntries(values), s.guid])
}

/** An angle in [0, 2π), as the server stores orientations. */
function normalizeAngle(a: number): number {
  const full = Math.PI * 2
  return ((a % full) + full) % full
}
