import {
  faArrowUpRightFromSquare,
  faCrosshairs,
  faCube,
  faDragon,
  faLocationArrow,
  faLocationDot,
  faXmark
} from '@fortawesome/free-solid-svg-icons'
import { MOVEMENT_TYPE, NPC_FLAGS, RANK } from '@shared/creature/enums'
import { GO_TYPE } from '@shared/gameobject/enums'
import type { Option } from '@shared/schema'
import type { MapObject, ObjectDetails } from '@shared/world'
import type { WorldView } from '../world/world-view'
import { errorMessage, h } from '../../lib/dom'
import { copyText } from '../../lib/clipboard'
import { fa } from '../../lib/icons'
import { resolveLookup } from '../../lib/lookup-cache'
import { navigate } from '../../lib/navigation'
import { fillSlot } from '../../plugins/registry'

/**
 * The Map page's panel for the selected creature or game object: what the world database says
 * about the spawn and its template (read when it's selected), what it's doing now, and its
 * waypoints. Values can be copied with a click; the template opens in its editor.
 */

/** waypoint_data.move_type (WaypointDefines.h). */
const MOVE_TYPES = ['Walk', 'Run', 'Land', 'Take off']
/** gameobject.state (SharedDefines.h, GOState). */
const GO_STATES = ['Active (open)', 'Ready (closed)', 'Destroyed']
/** Creatures' base walk and run speeds, yards per second (Unit.cpp, baseMoveSpeed). */
const WALK_SPEED = 2.5
const RUN_SPEED = 7
/** How often what the creature is doing is shown again (ms). */
const LIVE_MS = 200

const labelOf = (list: Option[], value: number | undefined): string =>
  String(list.find((o) => o.value === value)?.label ?? value ?? '')

function formatDuration(seconds: number): string {
  if (!seconds) return '0 s'
  const parts: string[] = []
  const d = Math.floor(seconds / 86400)
  const hrs = Math.floor((seconds % 86400) / 3600)
  const min = Math.floor((seconds % 3600) / 60)
  const sec = seconds % 60
  if (d) parts.push(`${d} d`)
  if (hrs) parts.push(`${hrs} h`)
  if (min) parts.push(`${min} min`)
  if (sec && !d) parts.push(`${sec} s`)
  return parts.join(' ')
}

const formatWait = (ms: number): string => (!ms ? '' : ms < 1000 ? `${ms} ms` : `${Math.round(ms / 100) / 10} s`)

type Row = [label: string, value: string | HTMLElement | undefined, copy?: string]

export interface InfoPanelOptions {
  view: WorldView
  /** Section names folded shut (kept in settings). */
  folded: Set<string>
  onFold: (folded: Set<string>) => void
  onCopied: (text: string) => void
  mapId: () => number | null
  /** The Map editor: its sections replace the read-only spawn, movement and waypoint ones while it edits the object. */
  editor?: {
    edits(o: MapObject): boolean
    sections(o: MapObject, d: ObjectDetails): HTMLElement[]
    /** Details of a spawn that isn't in the database yet (not read from it). */
    localDetails(o: MapObject): ObjectDetails | null
  }
}

export class InfoPanel {
  readonly el: HTMLElement
  private object: MapObject | null = null
  private details: ObjectDetails | null = null
  private ticket = 0
  private timer = 0
  private followBtn: HTMLButtonElement | null = null
  private liveLine: HTMLElement | null = null
  private waypointRows: HTMLElement[] = []
  /** The waypoint picked in the table (its index), marked in the view while the mouse isn't over another. */
  private pickedPoint = -1

  constructor(private readonly options: InfoPanelOptions) {
    this.el = h('aside', { class: 'map-info panel' })
    this.el.hidden = true
  }

  /** Shows an object (null: hides the panel). Its details are read from the database now. */
  show(o: MapObject | null): void {
    const mine = ++this.ticket
    this.object = o
    this.details = null
    this.pickedPoint = -1
    this.waypointRows = []
    this.liveLine = null
    this.followBtn = null
    window.clearInterval(this.timer)
    if (!o) {
      this.el.hidden = true
      this.el.replaceChildren()
      return
    }
    this.el.hidden = false
    const local = this.options.editor?.localDetails(o)
    if (local) {
      this.details = local
      this.render(o, local)
      return
    }
    this.el.replaceChildren(this.head(o, null), h('div', { class: 'muted map-info-note' }, 'Reading…'))
    window.api.world
      .objectDetails(o.kind, o.guid)
      .then((details) => {
        if (mine !== this.ticket) return
        if (!details) {
          this.el.replaceChildren(
            this.head(o, null),
            h('div', { class: 'muted map-info-note' }, 'It is not in the world database any more.')
          )
          return
        }
        this.details = details
        this.render(o, details)
      })
      .catch((err) => {
        if (mine === this.ticket) {
          this.el.replaceChildren(
            this.head(o, null),
            h('div', { class: 'muted map-info-note' }, `Couldn’t read it: ${errorMessage(err)}`)
          )
        }
      })
  }

  /** Builds the panel again from what was read (the editor changed something, or the mode changed). */
  refresh(): void {
    const o = this.object
    if (!o) return
    const local = this.options.editor?.localDetails(o)
    if (local) this.details = local
    if (!this.details) return
    // Keeps the scroll position and the focused field's place.
    const scroll = this.el.scrollTop
    window.clearInterval(this.timer)
    this.waypointRows = []
    this.liveLine = null
    this.followBtn = null
    this.render(o, this.details)
    this.el.scrollTop = scroll
  }

  setFollowing(on: boolean): void {
    this.followBtn?.classList.toggle('active', on)
  }

  dispose(): void {
    window.clearInterval(this.timer)
    this.ticket++
  }

  // ── Building ─────────────────────────────────────────────────────

  /** Plugins' 'map.selection' slot, at the end of the panel. */
  private pluginSlot(o: MapObject): HTMLElement {
    return fillSlot('map.selection', { kind: o.kind, guid: o.guid, entry: o.entry }, 'map.selection')
  }

  private render(o: MapObject, d: ObjectDetails): void {
    const parts: HTMLElement[] = [this.head(o, d), this.actions(o, d)]
    const editor = this.options.editor
    this.el.classList.toggle('editing', !!editor?.edits(o))
    // What a moving creature is doing now (walking, or waiting at a point), while editing it too.
    if (o.kind === 'creature' && this.options.view.selection === o && this.moves(d)) {
      this.liveLine = h('div', { class: 'map-info-live' })
      parts.push(this.liveLine)
    }
    if (editor?.edits(o)) {
      parts.push(...editor.sections(o, d))
      if (d.kind === 'creature') parts.push(this.creatureSections(d)[1]!)
      else parts.push(this.objectSections(d)[1]!)
      parts.push(this.pluginSlot(o))
      this.el.replaceChildren(...parts)
      this.startLive()
      return
    }
    parts.push(...(d.kind === 'creature' ? this.creatureSections(d) : this.objectSections(d)))
    if (d.path) parts.push(this.waypoints(d))
    parts.push(this.pluginSlot(o))
    this.el.replaceChildren(...parts)
    this.startLive()
  }

  private startLive(): void {
    if (!this.liveLine && !this.waypointRows.length) return
    this.updateLive()
    this.timer = window.setInterval(() => this.updateLive(), LIVE_MS)
  }

  private moves(d: ObjectDetails): boolean {
    return (d.movementType === 2 && !!d.path?.waypoints.length) || (d.movementType === 1 && !!d.wanderDistance)
  }

  private head(o: MapObject, d: ObjectDetails | null): HTMLElement {
    const close = h('button', { class: 'icon-btn', title: 'Close (Esc)' }, fa(faXmark))
    close.addEventListener('click', () => this.options.view.selectObject(null))
    const kind = o.kind === 'creature' ? 'Creature' : 'Game object'
    const sub = d?.subname ? `<${d.subname}>` : kind
    return h(
      'div',
      { class: 'map-info-head' },
      h('span', { class: `map-info-icon ${o.kind}` }, fa(o.kind === 'creature' ? faDragon : faCube)),
      h(
        'div',
        { class: 'map-info-title' },
        h('div', { class: 'map-info-name' }, (d?.name ?? o.name) || '(no name)'),
        h('div', { class: 'muted' }, sub)
      ),
      close
    )
  }

  private actions(o: MapObject, d: ObjectDetails): HTMLElement {
    const view = this.options.view
    const button = (icon: typeof faLocationDot, text: string, title: string, click: () => void): HTMLButtonElement => {
      const b = h('button', { class: 'btn small', title }, fa(icon), text)
      b.addEventListener('click', click)
      return b
    }
    const buttons: HTMLElement[] = [
      button(faCrosshairs, 'Fly To', 'Move the camera to it (F)', () => view.focusObject(o))
    ]
    if (o.kind === 'creature' && this.moves(d)) {
      this.followBtn = button(faLocationArrow, 'Follow', 'Move the camera along with it', () =>
        view.setFollow(!view.isFollowing)
      )
      this.followBtn.classList.toggle('active', view.isFollowing)
      buttons.push(this.followBtn)
    }
    buttons.push(
      button(
        faArrowUpRightFromSquare,
        'Template',
        `Open ${o.kind === 'creature' ? 'creature' : 'game object'} ${d.entry} in its editor`,
        () => navigate(o.kind === 'creature' ? 'creatures' : 'gameobjects', { entry: d.entry })
      ),
      button(faLocationDot, 'Coords', 'Copy a .go xyz command to its spawn point', () => {
        const [x, y, z] = d.position
        this.copy(`.go xyz ${x.toFixed(2)} ${y.toFixed(2)} ${z.toFixed(2)} ${this.options.mapId() ?? ''}`.trim())
      })
    )
    return h('div', { class: 'map-info-actions' }, ...buttons)
  }

  private spawnRows(d: ObjectDetails): Row[] {
    const [x, y, z] = d.position
    const radians = (d.orientation * Math.PI) / 180
    const normalized = ((d.orientation % 360) + 360) % 360
    return [
      ['GUID', String(d.guid), String(d.guid)],
      ['Position', `${x.toFixed(2)}  ${y.toFixed(2)}  ${z.toFixed(2)}`, `${x} ${y} ${z}`],
      ['Facing', `${radians.toFixed(3)} rad  (${Math.round(normalized)}°)`, radians.toFixed(4)],
      ['Respawn', formatDuration(d.spawnTime)],
      ['Phase mask', String(d.phaseMask)],
      ['Spawn mask', String(d.spawnMask)]
    ]
  }

  private creatureSections(d: ObjectDetails): HTMLElement[] {
    const [minLevel = 0, maxLevel = 0] = d.level ?? []
    const flags = NPC_FLAGS.filter((f) => typeof f.value === 'number' && (d.npcFlags ?? 0) & f.value)
      .map((f) => f.label)
      .join(', ')
    // The faction's name comes in after the panel is shown.
    const faction = h('span', {}, String(d.faction ?? ''))
    if (d.faction) {
      void resolveLookup('faction', d.faction).then((s) => {
        if (s.label) faction.textContent = `${d.faction} · ${s.label}`
      })
    }
    const speed = (multiplier: number | undefined, base: number): string | undefined =>
      multiplier === undefined ? undefined : `${multiplier} × = ${(multiplier * base).toFixed(2)} yd/s`
    const template: Row[] = [
      ['Entry', String(d.entry), String(d.entry)],
      ['Level', minLevel ? (minLevel === maxLevel ? `${minLevel}` : `${minLevel}–${maxLevel}`) : undefined],
      ['Rank', labelOf(RANK, d.rank)],
      ['Faction', d.faction ? faction : undefined],
      ['NPC flags', d.npcFlags ? `${flags || '—'} (0x${d.npcFlags.toString(16)})` : 'None'],
      ['Display', d.displayId ? String(d.displayId) : undefined, d.displayId ? String(d.displayId) : undefined],
      ['Model', d.modelPath, d.modelPath],
      ['Scale', d.scale ? d.scale.toFixed(2) : undefined]
    ]
    const movement: Row[] = [
      ['Type', `${labelOf(MOVEMENT_TYPE, d.movementType)} (${d.movementType})`],
      ['Wander', d.wanderDistance ? `${d.wanderDistance} yd` : undefined],
      ['Walk speed', speed(d.speedWalk, WALK_SPEED)],
      ['Run speed', speed(d.speedRun, RUN_SPEED)],
      [
        'Path',
        d.path ? `${d.path.id} (${d.path.waypoints.length} points)` : undefined,
        d.path ? String(d.path.id) : undefined
      ]
    ]
    return [
      this.section('spawn', 'Spawn', this.spawnRows(d)),
      this.section('template', 'Template', template),
      this.section('movement', 'Movement', movement)
    ]
  }

  private objectSections(d: ObjectDetails): HTMLElement[] {
    const template: Row[] = [
      ['Entry', String(d.entry), String(d.entry)],
      [
        'Type',
        d.gameObjectType === undefined ? undefined : `${labelOf(GO_TYPE, d.gameObjectType)} (${d.gameObjectType})`
      ],
      ['Display', d.displayId ? String(d.displayId) : undefined, d.displayId ? String(d.displayId) : undefined],
      ['Model', d.modelPath, d.modelPath],
      ['Size', d.size ? d.size.toFixed(2) : undefined]
    ]
    const spawn = this.spawnRows(d)
    spawn.push(['State', GO_STATES[d.state ?? -1] ? `${GO_STATES[d.state!]} (${d.state})` : String(d.state ?? '')])
    return [this.section('spawn', 'Spawn', spawn), this.section('template', 'Template', template)]
  }

  /** A section that folds (remembered between selections and sessions). */
  private section(name: string, title: string, rows: Row[], ...extra: HTMLElement[]): HTMLElement {
    const details = h(
      'details',
      { class: 'map-info-section' },
      h('summary', {}, title),
      h('dl', { class: 'map-info-fields' }, ...rows.flatMap(([label, value, copy]) => this.field(label, value, copy))),
      ...extra
    )
    details.open = !this.options.folded.has(name)
    details.addEventListener('toggle', () => {
      if (details.open) this.options.folded.delete(name)
      else this.options.folded.add(name)
      this.options.onFold(this.options.folded)
    })
    return details
  }

  private field(label: string, value: string | HTMLElement | undefined, copy?: string): HTMLElement[] {
    if (value === undefined || value === '') return []
    if (!copy || typeof value !== 'string') return [h('dt', {}, label), h('dd', {}, value)]
    const button = h('button', { class: 'map-copy-value', title: `Copy ${copy}` }, value)
    button.addEventListener('click', () => this.copy(copy))
    return [h('dt', {}, label), h('dd', {}, button)]
  }

  private waypoints(d: ObjectDetails): HTMLElement {
    const path = d.path!
    const view = this.options.view
    const selectedHasPath = view.selection?.kind === 'creature' && view.selection.path === path.id
    // Only on a server that has them (AzerothCore).
    const extras = path.waypoints.some((w) => w.velocity !== undefined)
    this.waypointRows = path.waypoints.map((w, i) => {
      const [x, y, z] = w.position
      const facing = w.orientation === null ? '' : ((w.orientation * Math.PI) / 180).toFixed(2)
      const row = h(
        'tr',
        { title: 'Click to fly to this point' },
        h('td', {}, String(w.point)),
        h('td', {}, x.toFixed(1)),
        h('td', {}, y.toFixed(1)),
        h('td', {}, z.toFixed(1)),
        h('td', {}, formatWait(w.delay)),
        h('td', {}, MOVE_TYPES[w.moveType] ?? String(w.moveType)),
        h('td', {}, facing),
        ...(extras ? [h('td', {}, w.velocity ? w.velocity.toFixed(1) : '–'), h('td', {}, w.smooth ? 'Yes' : '–')] : [])
      )
      if (selectedHasPath) {
        row.addEventListener('mouseenter', () => view.highlightPoint(i))
        row.addEventListener('click', () => {
          this.pickedPoint = i
          for (const r of this.waypointRows) r.classList.toggle('picked', r === row)
          view.highlightPoint(i)
          view.focusPoint(x, y, z)
        })
      }
      return row
    })
    const body = h('tbody', {}, ...this.waypointRows)
    if (selectedHasPath) body.addEventListener('mouseleave', () => view.highlightPoint(this.pickedPoint))
    const note = path.walked
      ? 'Walked: the creature follows this path, and goes round again after the last point.'
      : 'Stored only: the creature’s MovementType isn’t 2, so it doesn’t walk it.'
    return this.section(
      'waypoints',
      `Waypoints · path ${path.id}`,
      [],
      h('div', { class: 'muted map-info-note' }, note),
      h(
        'div',
        { class: 'map-waypoints' },
        h(
          'table',
          {},
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ...['#', 'X', 'Y', 'Z', 'Wait', 'Move', 'Facing', ...(extras ? ['Speed', 'Smooth'] : [])].map((title) =>
                h('th', {}, title)
              )
            )
          ),
          body
        )
      )
    )
  }

  /** What the creature is doing now, and its current point in the table. */
  private updateLive(): void {
    const view = this.options.view
    const d = this.details
    if (!d || view.selection !== this.object) return
    const progress = view.progress()
    let current = -1
    if (this.liveLine) {
      let text: string
      if (!progress) text = 'Starts moving once its model is in.'
      else if (d.movementType === 2 && d.path) {
        const point = d.path.waypoints[progress.point]?.point ?? progress.point + 1
        current = progress.point
        text = progress.moving
          ? `${progress.running ? 'Running' : 'Walking'} to point ${point}`
          : `Waiting at point ${point}${progress.waitLeft > 0.05 ? ` · ${progress.waitLeft.toFixed(1)} s left` : ''}`
      } else {
        text = progress.moving
          ? 'Wandering'
          : `Resting${progress.waitLeft > 0.05 ? ` · ${progress.waitLeft.toFixed(1)} s left` : ''}`
      }
      this.liveLine.textContent = text
      this.liveLine.dataset.moving = progress?.moving ? 'yes' : 'no'
    }
    this.waypointRows.forEach((r, i) => r.classList.toggle('current', i === current))
  }

  private copy(text: string): void {
    void copyText(text).then((ok) => ok && this.options.onCopied(text))
  }
}
