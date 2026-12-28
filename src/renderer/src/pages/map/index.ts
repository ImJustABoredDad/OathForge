import type { PageArgs } from '../../lib/navigation'
import {
  faArrowPointer,
  faArrowRotateLeft,
  faArrowRotateRight,
  faArrowsUpDownLeftRight,
  faBookmark,
  faBorderAll,
  faDrawPolygon,
  faTrashCan,
  faClockRotateLeft,
  faBuilding,
  faChevronRight,
  faCube,
  faDragon,
  faFloppyDisk,
  faCircleHalfStroke,
  faKeyboard,
  faLayerGroup,
  faLightbulb,
  faLocationDot,
  faMountain,
  faMagnifyingGlass,
  faMap,
  faPause,
  faPlus,
  faPlay,
  faRotate,
  faRotateLeft,
  faRoute,
  faSmog,
  faSun,
  faTag,
  faCalendarDays,
  faSeedling,
  faTree,
  faUpRightAndDownLeftFromCenter,
  faWater,
  faCouch,
  faMountainSun,
  faWaveSquare,
  faPersonHiking,
  faDiagramProject,
  faBan
} from '@fortawesome/free-solid-svg-icons'
import { defaultSettings, type MapViewSettings } from '@shared/settings'
import { CHUNK_SIZE, TILE_SIZE, ZEROPOINT, type MapListItem, type MapObject, type WorldMapInfo } from '@shared/world'
import type { LightRecord, MapAreas, MapZone } from '@shared/world-edit'
import { confirmModal, unsavedChangesModal } from '../../components/modal'
import { saveLights } from '../../components/map-editor/light-panel'
import { ALL_PHASES, type WorldViewStatus } from '../../components/world/world-view'
import { debounce, errorMessage, h } from '../../lib/dom'
import { noteShown } from '../../lib/log'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'
import { provider } from '../../plugins/providers'
import { MAX_WIDTH, MIN_WIDTH, SPAWN_DRAG_TYPE } from '../../components/map-editor/spawn-panel'
import type { TerrainPanel } from '../../components/map-editor/terrain-panel'
import { addTilesDialog, newMapDialog } from '../../components/map-editor/new-map-dialog'
import { minimapDialog } from '../../components/map-editor/minimap-tool'
import { pageHeader } from '../../components/page-header'
import { clockText } from '@shared/light'
import { plural } from '@shared/text'

/**
 * The Map page: a whole map from the client's archives (terrain, water, models, WMOs) with the
 * creatures and game objects of the world database, streamed around a camera that flies like
 * Noggit's. The last map opened is opened again (map 1, Kalimdor, when there is none), and the
 * camera comes back where it was left on each map. Click a creature or object to see it, find
 * one by name, entry or GUID. Only reads (the client's files, and the database on demand).
 */

const DEFAULT_MAP = 1
/** Browser-profile key: the layer bar is folded to one button (kept per copy of the app). */
const LAYERBAR_FOLDED_KEY = 'map.layerbar.folded'
const VIEW_DISTANCES = [500, 1000, 1500, 2000, 3000, 4000]
const INSTANCE_TYPES = ['', 'Dungeon', 'Raid', 'Battleground', 'Arena']

const CONTROLS: [string, string][] = [
  ['W / S', 'Fly forward / back (where you look)'],
  ['A / D', 'Strafe left / right'],
  ['Q / E', 'Up / down'],
  ['Right mouse', 'Hold and drag to look around'],
  ['L (hold)', 'Look around without a button'],
  ['← → ↑ ↓', 'Turn, look up / down'],
  ['O / P', 'Half / double speed'],
  ['Shift+1…4', 'Speed 15 / 50 / 200 / 800'],
  ['Shift+R', 'Turn around'],
  ['I', 'Invert mouse up / down'],
  ['Home', 'Jump above the point under the cursor']
]

const SELECTION_KEYS: [string, string][] = [
  ['Click', 'Select a creature or object'],
  ['Double click', 'Select it and fly to it'],
  ['F', 'Fly to the selection'],
  ['Esc', 'Clear the selection'],
  ['Ctrl+F', 'Find a creature or object']
]

const EDIT_KEYS: [string, string][] = [
  ['Drag from the panel', 'Spawn a creature or object where it is dropped'],
  ['T / R', 'Move along the axes / turn with the ring or drag the model sideways'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo (Ctrl+Shift+Z redoes too)'],
  ['Drag', 'Move the selected spawn on the ground'],
  ['Ctrl+drag', 'Turn it to face the cursor'],
  ['Del', 'Delete the marked waypoint, else the spawn'],
  ['Ctrl+S', 'Save every change']
]

type Toggle =
  | 'showCreatures'
  | 'showObjects'
  | 'showPaths'
  | 'showNames'
  | 'gameEvents'
  | 'showModels'
  | 'showWmos'
  | 'showWmoDoodads'
  | 'showWater'
  | 'lighting'
  | 'shadows'
  | 'fog'
  | 'showGrid'
  | 'wireframe'
  | 'showTerrain'
  | 'showContours'
  | 'showSlopes'
  | 'showAreas'
  | 'showImpass'
  | 'showGroundEffects'

const GAME_EVENTS_TITLE =
  'Game events (holidays, Darkmoon Faire…): spawns of the events running now only, as in game. ' +
  'Off: as with no event running'

/** The layer bar: what each button shows or hides. */
const LAYERS: { key: Toggle; icon: typeof faMap; title: string }[] = [
  { key: 'showCreatures', icon: faDragon, title: 'Creatures from the creature table, as their models' },
  { key: 'showObjects', icon: faCube, title: 'Game objects from the gameobject table' },
  { key: 'showPaths', icon: faRoute, title: 'Waypoints: every creature’s path (the selected one’s is always shown)' },
  { key: 'showNames', icon: faTag, title: 'Names over the nearest creatures (and the game object under the cursor)' },
  { key: 'gameEvents', icon: faCalendarDays, title: GAME_EVENTS_TITLE },
  { key: 'showModels', icon: faTree, title: 'Models placed by the map: trees, rocks, lamps…' },
  {
    key: 'showGroundEffects',
    icon: faSeedling,
    title: 'Ground effects: the grass, flowers and stones the client scatters over the ground near you'
  },
  { key: 'showWmos', icon: faBuilding, title: 'WMOs: buildings, caves, cities' },
  {
    key: 'showWmoDoodads',
    icon: faCouch,
    title: 'WMO doodads: the furniture, lamps and clutter placed inside buildings'
  },
  { key: 'showWater', icon: faWater, title: 'Water, ocean, lava and slime' },
  {
    key: 'lighting',
    icon: faLightbulb,
    title:
      'Lighting: the map’s sun and ambient light on the ground, models and water. Off: surfaces are drawn as their textures'
  },
  {
    key: 'shadows',
    icon: faCircleHalfStroke,
    title: 'Shadows: the shadows baked into the terrain and the shading painted into buildings. Off: they are left out'
  },
  { key: 'fog', icon: faSmog, title: 'Fog: fade the distance into the fog colour' },
  {
    key: 'showGrid',
    icon: faBorderAll,
    title: 'Grid: chunk edges (green) and ADT tile edges (brighter green) on the terrain'
  },
  {
    key: 'wireframe',
    icon: faDrawPolygon,
    title: 'Wireframe: the terrain’s triangles drawn over it in yellow (textures and models stay)'
  },
  {
    key: 'showTerrain',
    icon: faMountainSun,
    title: 'Terrain: the ground itself. Off: only models, buildings, water and spawns (to work under or inside things)'
  },
  {
    key: 'showContours',
    icon: faWaveSquare,
    title: 'Contours: a blue height line every 5 yards, a wider one every 25'
  },
  { key: 'showSlopes', icon: faPersonHiking, title: 'Slopes: ground too steep to walk on, in red' },
  { key: 'showAreas', icon: faDiagramProject, title: 'Areas: each chunk tinted by its zone (AreaTable)' },
  { key: 'showImpass', icon: faBan, title: 'Impassable: the chunks marked impassable' }
]

/** Layers that tint the chunks: only one at a time. */
const TINT_LAYERS: Toggle[] = ['showAreas', 'showImpass']

/**
 * `args.map`: the map to open (the Maps page's Open in Editor), else the last one. `args.tile`: `[x, y]` of an ADT
 * of that map to start over (the Maps page's Teleport), else where the camera was left.
 */
export async function renderMap(root: HTMLElement, args?: PageArgs): Promise<PageInstance> {
  // Over the defaults: a setting that isn't there yet must read as its default, not undefined.
  let settings: MapViewSettings = { ...defaultSettings.mapView, ...(await window.api.settings.get()).mapView }
  let maps: MapListItem[] = []
  let currentId: number | null = null
  /** The opened map's WDT and names (Add tiles shows its tiles). */
  let currentInfo: WorldMapInfo | null = null
  let ticket = 0
  /** The layer bar's buttons, by what they show (the tint layers turn each other off). */
  const layerButtons = new Map<Toggle, HTMLElement>()

  const save = (): void => {
    // warnDeleteData is set by the delete warning's "Don't ask again", so it's read fresh, not from this copy.
    void window.api.settings
      .get()
      .then(({ mapView }) =>
        window.api.settings.update('mapView', { ...settings, warnDeleteData: mapView.warnDeleteData })
      )
      .catch(() => {})
  }

  // ── Header ───────────────────────────────────────────────────────
  const mapSelect = h('select', { class: 'map-select', title: 'Map (Map.dbc)', disabled: true })
  const newMapBtn = h(
    'button',
    {
      class: 'icon-btn',
      type: 'button',
      title: 'New map: flat tiles and a Map.dbc row, written to the export folders'
    },
    fa(faPlus)
  )
  const status = h('span', { class: 'inline-status', 'data-kind': 'busy' })
  const findInput = h('input', {
    type: 'search',
    class: 'map-find-input',
    placeholder: 'Find creature or object (Ctrl+F)',
    spellcheck: 'false',
    disabled: true
  })
  const findResults = h('div', { class: 'map-find-results panel' })
  findResults.hidden = true
  const find = h(
    'div',
    { class: 'map-find map-spawn-only' },
    fa(faMagnifyingGlass, 'map-find-icon'),
    findInput,
    findResults
  )
  const copyBtn = h(
    'button',
    { class: 'btn small map-status-copy', title: 'Copy a .go xyz command for the camera’s spot (server coordinates)' },
    fa(faLocationDot),
    'Coords'
  )
  const helpBtn = h('button', { class: 'icon-btn', title: 'Controls' }, fa(faKeyboard))
  const bookmarkBtn = h(
    'button',
    { class: 'icon-btn', title: 'Camera bookmarks: spots of this map to fly back to' },
    fa(faBookmark)
  )
  const undoBtn = h('button', { class: 'icon-btn map-spawn-only', title: 'Undo (Ctrl+Z)' }, fa(faArrowRotateLeft))
  const redoBtn = h('button', { class: 'icon-btn map-spawn-only', title: 'Redo (Ctrl+Y)' }, fa(faArrowRotateRight))
  const historyBtn = h('button', { class: 'icon-btn map-spawn-only', title: 'Action History' }, fa(faClockRotateLeft))
  const timeText = h('span', {}, clockText(settings.timeOfDay))
  const timeBtn = h(
    'button',
    { class: 'map-layer map-time-btn', title: 'Time of day: the map’s lights, sky and sun at that time' },
    fa(faSun),
    timeText
  )
  const timePanel = h('div', { class: 'map-popover map-time' })
  timePanel.hidden = true
  const zoneSelect = h('select', { class: 'map-zone-select', title: 'Zone: fly there' })
  const areaSelect = h('select', { class: 'map-area-select', title: 'Area in the zone: fly there' })
  const phaseSelect = h('select', {
    class: 'map-distance map-phase',
    title:
      'Phase: only creatures and objects in it are drawn (their phaseMask has its bit). New spawns go in it. ' +
      'Phases are phaseMask bits: 1, 2, 4, 8…'
  })
  /** The game events layer button (made with the layer bar). */
  let eventsButton: HTMLElement | null = null
  const changesLabel = h('span', { class: 'map-changes map-spawn-only' })
  const discardBtn = h(
    'button',
    { class: 'btn map-spawn-only', title: 'Drop every change and read the map again' },
    fa(faRotateLeft),
    'Discard'
  )
  const saveBtn = h(
    'button',
    { class: 'btn primary map-spawn-only', title: 'Write every change to the world database (Ctrl+S)' },
    fa(faFloppyDisk),
    'Save'
  )

  // ── Body ─────────────────────────────────────────────────────────
  const view = provider('worldView')()
  view.camera.speed = settings.moveSpeed > 0 ? settings.moveSpeed : 200.6
  view.camera.mouseDirection = settings.invertMouse ? -1 : 1
  view.setOptions({
    viewDistance: settings.viewDistance,
    showCreatures: settings.showCreatures,
    showObjects: settings.showObjects,
    gameEvents: settings.gameEvents,
    showNames: settings.showNames,
    showPaths: settings.showPaths,
    showNavmesh: false,
    showModels: settings.showModels,
    showWmos: settings.showWmos,
    showWmoDoodads: settings.showWmoDoodads,
    showWater: settings.showWater,
    lighting: settings.lighting,
    shadows: settings.shadows,
    timeOfDay: settings.timeOfDay,
    fog: settings.fog,
    showGrid: settings.showGrid,
    wireframe: settings.wireframe,
    showTerrain: settings.showTerrain,
    showContours: settings.showContours,
    showSlopes: settings.showSlopes,
    showAreas: settings.showAreas,
    showImpass: settings.showImpass,
    showGroundEffects: settings.showGroundEffects
  })

  const position = h('div', { class: 'map-status-line' })
  const place = h('div', { class: 'map-status-line' })
  const stats = h('div', { class: 'map-status-line muted' })
  /** Edit mode: what is under the cursor (position, height, tile and chunk, area, slope). */
  const cursorLine = h('div', { class: 'map-status-line map-status-cursor', hidden: true })
  const cursorSep = h('span', { class: 'map-status-sep', hidden: true })
  const overlay = h(
    'div',
    { class: 'map-status' },
    position,
    h('span', { class: 'map-status-sep' }),
    place,
    cursorSep,
    cursorLine,
    h('span', { class: 'map-status-sep' }),
    stats,
    h('span', { class: 'spacer' }),
    copyBtn
  )

  const help = h(
    'div',
    { class: 'map-popover map-help panel' },
    h('h2', {}, 'Camera (as in Noggit)'),
    h('dl', {}, ...CONTROLS.flatMap(([key, what]) => [h('dt', {}, key), h('dd', {}, what)])),
    h('p', { class: 'muted' }, 'Mouse look pauses while Shift, Ctrl, Alt or Space is held.'),
    h('h2', {}, 'Creatures and Objects'),
    h('dl', {}, ...SELECTION_KEYS.flatMap(([key, what]) => [h('dt', {}, key), h('dd', {}, what)])),
    h('h2', {}, 'Editing'),
    h('dl', {}, ...EDIT_KEYS.flatMap(([key, what]) => [h('dt', {}, key), h('dd', {}, what)])),
    h('p', { class: 'muted' }, 'Changes are only written when you press Save.')
  )
  help.hidden = true

  const historyList = h('div', { class: 'map-history-list' })
  const historyPanel = h(
    'div',
    { class: 'map-popover map-history panel' },
    h('h2', {}, 'Action History'),
    historyList,
    h('p', { class: 'muted' }, 'Click a step to go back (or forward) to it. Saving or discarding starts a new history.')
  )
  historyPanel.hidden = true

  // Camera bookmarks: named spots per map (settings.mapView.bookmarks).
  const bookmarkList = h('div', { class: 'map-bookmark-list' })
  const bookmarkName = h('input', { type: 'text', placeholder: 'Name of this spot', spellcheck: 'false' })
  const bookmarkAdd = h(
    'button',
    { class: 'btn', type: 'button', title: 'Remember where the camera is' },
    fa(faPlus),
    'Add'
  )
  const bookmarkPanel = h(
    'div',
    { class: 'map-popover map-bookmarks panel' },
    h('h2', {}, 'Camera bookmarks'),
    bookmarkList,
    h('div', { class: 'map-bookmark-add' }, bookmarkName, bookmarkAdd)
  )
  bookmarkPanel.hidden = true
  const bookmarksHere = (): { name: string; camera: number[] }[] =>
    currentId === null ? [] : (settings.bookmarks?.[String(currentId)] ?? [])
  const setBookmarks = (list: { name: string; camera: number[] }[]): void => {
    if (currentId === null) return
    settings = { ...settings, bookmarks: { ...settings.bookmarks, [String(currentId)]: list } }
    save()
    fillBookmarks()
  }
  function fillBookmarks(): void {
    const list = bookmarksHere()
    bookmarkList.replaceChildren(
      ...(list.length
        ? list.map((b, i) => {
            const go = h('button', { class: 'map-bookmark-go', type: 'button', title: 'Fly there' }, b.name)
            go.addEventListener('click', () => view.setCameraState(b.camera))
            const remove = h('button', { class: 'icon-btn', type: 'button', title: 'Forget this spot' }, fa(faTrashCan))
            remove.addEventListener('click', () => setBookmarks(list.filter((_, k) => k !== i)))
            return h('div', { class: 'map-bookmark' }, go, remove)
          })
        : [h('p', { class: 'muted' }, 'No bookmarks on this map yet.')])
    )
    bookmarkAdd.disabled = currentId === null
  }
  const addBookmark = (): void => {
    const list = bookmarksHere()
    const name = bookmarkName.value.trim() || `Spot ${list.length + 1}`
    bookmarkName.value = ''
    setBookmarks([...list, { name, camera: view.cameraState() }])
  }
  bookmarkAdd.addEventListener('click', addBookmark)
  bookmarkName.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Enter') addBookmark()
  })

  const layerBar = layersBar()

  const message = h('div', { class: 'map-message' })
  message.hidden = true
  const tip = h('div', { class: 'map-tip' })
  tip.hidden = true

  // ── Editor ───────────────────────────────────────────────────────
  const editor = provider('mapEditor')({
    view,
    mapId: () => currentId,
    onChange: () => editorChanged(),
    onEdited: () => info.refresh(),
    setStatus: (text, kind) => setStatus(text, kind)
  })
  view.tool = editor
  const selectBtn = h(
    'button',
    { class: 'map-tool active', title: 'Select: click a creature or object to select and edit it' },
    fa(faArrowPointer)
  )
  const gizmoButtons = (
    [
      [
        'translate',
        faArrowsUpDownLeftRight,
        'Move along the axes (T): drag an arrow, or a square to move on its plane'
      ],
      ['rotate', faRotate, 'Turn (R): drag the ring or drag the selected model left or right'],
      [
        'scale',
        faUpRightAndDownLeftFromCenter,
        'Scale a creature: drag the cube. Sets creature_template.scale, so every spawn of it changes size (game objects can’t be scaled per spawn)'
      ]
    ] as const
  ).map(([mode, icon, title]) => {
    const b = h('button', { class: 'map-tool', title }, fa(icon))
    b.addEventListener('click', () => editor.setGizmoMode(mode))
    return { mode, b }
  })
  const editModeBtn = h(
    'button',
    {
      class: 'map-tool map-edit-mode',
      title:
        'Edit mode: edit the map itself (terrain). The creature and object tools are put away, and the terrain can only be changed while this is on'
    },
    fa(faMountain),
    'Edit mode'
  )
  const toolbar = h(
    'div',
    { class: 'map-toolbar panel' },
    selectBtn,
    h('div', { class: 'map-toolbar-sep' }),
    ...gizmoButtons.map((g) => g.b),
    h('div', { class: 'map-toolbar-sep map-edit-mode-sep' }),
    editModeBtn
  )
  const hint = h('div', { class: 'map-hint' })
  hint.hidden = true

  const info = provider('mapInfoPanel')({
    editor,
    view,
    folded: new Set(settings.foldedSections),
    onFold: (folded) => {
      settings = { ...settings, foldedSections: [...folded] }
      save()
    },
    onCopied: (text) => setStatus(`Copied: ${text}`, 'ok'),
    mapId: () => currentId
  })

  const spawns = provider('spawnTray')(
    settings.spawnPanelOpen,
    (open) => {
      settings = { ...settings, spawnPanelOpen: open }
      body.classList.toggle('spawns-open', open)
      save()
    },
    (width, final) => {
      body.style.setProperty('--tray-width', `${width}px`)
      if (final) {
        settings = { ...settings, trayWidth: width }
        save()
      }
    }
  )

  // ── Edit mode: the map's terrain, with the database work put away ────
  let editMode = false
  let terrainPanel: TerrainPanel | null = null
  const terrain = provider('terrainEditor')({
    view,
    onChange: () => terrainPanel?.refresh(),
    setStatus: (text, kind) => terrainPanel?.setStatus(text, kind ?? '')
  })
  terrainPanel = provider('terrainPanel')(terrain, {
    save: () => void saveTerrain(),
    discard: () => {
      void confirmModal({
        title: 'Discard Terrain Changes',
        message: `Drop ${plural(terrain.changeCount, 'unsaved change')} and read the terrain again from its files?`,
        confirmLabel: 'Discard',
        danger: true
      }).then((yes) => {
        if (!yes) return
        terrain.discard()
        terrainPanel?.setStatus('', '')
      })
    },
    addTiles: () => void addTiles(),
    minimap: () => void openMinimap(),
    time: { get: () => minutes, set: (m) => setMinutes(m, true) }
  })
  terrainPanel.el.hidden = true
  toolbar.append(terrainPanel.actions)

  /** Edit mode's minimap tool, on the saved terrain (unsaved changes are saved or dropped first). */
  async function openMinimap(): Promise<void> {
    const info = currentInfo
    if (currentId === null || !info) return
    if (terrain.changeCount) {
      const choice = await unsavedChangesModal('The terrain')
      if (choice === 'cancel') return
      if (choice === 'save' && !(await saveTerrain())) return
      if (choice === 'discard') terrain.discard()
    }
    await minimapDialog(view, info.id, info.name)
  }

  /** Edit mode's Add tiles: new flat tiles for the opened map, then the map opened again with them. */
  async function addTiles(): Promise<void> {
    const info = currentInfo
    if (currentId === null || !info) return
    if (terrain.changeCount) {
      const choice = await unsavedChangesModal('The terrain')
      if (choice === 'cancel') return
      if (choice === 'save' && !(await saveTerrain())) return
      if (choice === 'discard') terrain.discard()
    }
    // The ground texture of a loaded tile, to start with.
    const texture = view.terrainTiles().find((m) => m.tile.textures.length)?.tile.textures[0]
    const result = await addTilesDialog({ id: info.id, name: info.name, tiles: info.tiles, texture })
    if (!result) return
    await open(info.id)
    const tiles = result.files.filter((f) => /\.adt$/i.test(f)).length
    terrainPanel?.setStatus(`Added ${plural(tiles, 'tile')} in ${result.folder}`, 'ok')
  }

  async function saveTerrain(): Promise<boolean> {
    if (!terrain.changeCount) return true
    terrainPanel?.setStatus('Saving…', 'busy')
    try {
      const result = await terrain.save()
      if (!result) return true
      const message = `Saved ${plural(result.files.length, 'tile')} to ${result.folder}`
      terrainPanel?.setStatus(message, 'ok')
      setStatus(message, 'ok')
      return true
    } catch (err) {
      terrainPanel?.setStatus(`Couldn’t save: ${errorMessage(err)}`, 'error')
      return false
    }
  }

  /** Edit mode on or off. Off, the creature and object tools are back as they were; the terrain is only editable while on. */
  function setEditMode(on: boolean): void {
    if (on === editMode) return
    editMode = on
    root.classList.toggle('map-editing', on)
    body.classList.toggle('edit-mode', on)
    editModeBtn.classList.toggle('active', on)
    terrainPanel!.el.hidden = !on
    terrainPanel!.strip.hidden = !on
    if (on) terrainPanel!.refresh()
    else terrainPanel!.side.hidden = true
    if (on) {
      view.selectObject(null)
      view.pickFilter = () => false
      view.setOptions({ showCreatures: false, showObjects: false, showNames: false, showPaths: false })
    } else {
      view.pickFilter = null
      view.setOptions({
        showCreatures: settings.showCreatures,
        showObjects: settings.showObjects,
        showNames: settings.showNames,
        showPaths: settings.showPaths
      })
    }
    terrain.setActive(on, editor)
    cursorLine.hidden = cursorSep.hidden = !on
    cursorLine.textContent = ''
  }

  // ── Cursor readout (edit mode) ───────────────────────────────────
  let cursorAt: { x: number; y: number } | null = null
  let cursorFrame = 0
  const showCursor = (): void => {
    cursorFrame = 0
    if (!editMode || !cursorAt) return
    const p = view.groundPoint(cursorAt.x, cursorAt.y)
    if (!p) {
      cursorLine.textContent = 'Cursor: off the terrain'
      return
    }
    const fileX = p.x + ZEROPOINT
    const fileZ = p.z + ZEROPOINT
    const tx = Math.floor(fileX / TILE_SIZE)
    const ty = Math.floor(fileZ / TILE_SIZE)
    const cx = Math.floor((fileX - tx * TILE_SIZE) / CHUNK_SIZE)
    const cy = Math.floor((fileZ - ty * TILE_SIZE) / CHUNK_SIZE)
    // The steepness from the heights a yard either side.
    const at = (dx: number, dz: number): number => view.groundHeight(p.x + dx, p.z + dz) ?? p.y
    const gx = (at(1, 0) - at(-1, 0)) / 2
    const gz = (at(0, 1) - at(0, -1)) / 2
    const slope = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI
    const areaId = view.areaAt(p.x, p.z)
    const area = areaId ? `${view.areaName(areaId) || 'area'} (${areaId})` : 'no area'
    cursorLine.textContent =
      `Cursor X ${(-p.z).toFixed(1)}  Y ${(-p.x).toFixed(1)}  Z ${p.y.toFixed(1)} · tile ${tx}_${ty} chunk ${cx},${cy}` +
      ` · ${area} · slope ${Math.round(slope)}°`
  }
  view.el.addEventListener('pointermove', (e) => {
    cursorAt = { x: e.clientX, y: e.clientY }
    if (editMode && !cursorFrame) cursorFrame = requestAnimationFrame(showCursor)
  })
  editModeBtn.addEventListener('click', () => {
    void (async () => {
      if (editMode && terrain.changeCount) {
        const choice = await unsavedChangesModal('The terrain')
        if (choice === 'cancel') return
        if (choice === 'save' && !(await saveTerrain())) return
        if (choice === 'discard') terrain.discard()
      }
      setEditMode(!editMode)
    })()
  })

  const body = h(
    'div',
    { class: 'map-body' },
    view.el,
    toolbar,
    terrainPanel.strip,
    terrainPanel.el,
    terrainPanel.side,
    hint,
    overlay,
    tip,
    layerBar,
    help,
    historyPanel,
    bookmarkPanel,
    timePanel,
    message,
    info.el,
    spawns.el
  )
  body.classList.toggle('spawns-open', settings.spawnPanelOpen)
  body.style.setProperty('--tray-width', `${Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, settings.trayWidth))}px`)

  root.replaceChildren(
    pageHeader(
      faMap,
      'Editor',
      mapSelect,
      newMapBtn,
      zoneSelect,
      areaSelect,
      find,
      status,
      h('span', { class: 'spacer' }),
      changesLabel,
      undoBtn,
      redoBtn,
      historyBtn,
      discardBtn,
      saveBtn,
      bookmarkBtn,
      helpBtn
    ),
    body
  )

  // ── Layers ───────────────────────────────────────────────────────
  /** The game events button's tooltip lists the events running now. */
  function showRunningEvents(): void {
    if (!eventsButton) return
    const running = view.gameEvents.filter((e) => e.active).map((e) => `${e.name} (${e.entry})`)
    eventsButton.title = `${GAME_EVENTS_TITLE}.\n\nRunning now: ${running.length ? running.join(', ') : 'none'}`
  }

  function layersBar(): HTMLElement {
    const buttons = LAYERS.map(({ key, icon, title }) => {
      const b = h('button', { class: 'map-layer', title }, fa(icon))
      b.classList.toggle('active', settings[key])
      b.addEventListener('click', () => {
        const on = !settings[key]
        const changes: Partial<Record<Toggle, boolean>> = { [key]: on }
        if (on && TINT_LAYERS.includes(key)) for (const other of TINT_LAYERS) if (other !== key) changes[other] = false
        settings = { ...settings, ...changes }
        for (const k of Object.keys(changes) as Toggle[]) layerButtons.get(k)?.classList.toggle('active', !!settings[k])
        view.setOptions(changes)
        save()
      })
      layerButtons.set(key, b)
      if (key === 'gameEvents') eventsButton = b
      return b
    })
    const distance = h(
      'select',
      { class: 'map-distance', title: 'View distance: how far terrain and models are drawn' },
      ...VIEW_DISTANCES.map((d) => h('option', { value: String(d) }, `${d} yd`))
    )
    if (!VIEW_DISTANCES.includes(settings.viewDistance)) {
      distance.append(h('option', { value: String(settings.viewDistance) }, `${settings.viewDistance} yd`))
    }
    distance.value = String(settings.viewDistance)
    distance.addEventListener('change', () => {
      settings = { ...settings, viewDistance: Number(distance.value) }
      view.setOptions({ viewDistance: settings.viewDistance })
      distance.blur()
      save()
    })
    // Folds to a single button, so the view isn't covered when the layers aren't needed.
    const fold = h('button', { class: 'map-layer map-layerbar-fold', type: 'button' })
    const bar = h(
      'div',
      { class: 'map-layerbar panel' },
      ...buttons.slice(0, 5),
      h('div', { class: 'map-layerbar-sep' }),
      ...buttons.slice(5, 13),
      h('div', { class: 'map-layerbar-sep' }),
      ...buttons.slice(13),
      h('div', { class: 'map-layerbar-sep' }),
      timeBtn,
      distance,
      phaseSelect,
      fold
    )
    const setFolded = (folded: boolean): void => {
      bar.classList.toggle('folded', folded)
      fold.replaceChildren(fa(folded ? faLayerGroup : faChevronRight))
      fold.title = folded ? 'Show the layer bar' : 'Hide the layer bar'
      fold.classList.toggle('active', false)
      if (folded) timePanel.hidden = true
    }
    setFolded(localStorage.getItem(LAYERBAR_FOLDED_KEY) === '1')
    fold.addEventListener('click', () => {
      const folded = !bar.classList.contains('folded')
      localStorage.setItem(LAYERBAR_FOLDED_KEY, folded ? '1' : '0')
      setFolded(folded)
    })
    return bar
  }

  // ── Phase ────────────────────────────────────────────────────────
  // Phase 1 when the page opens. The list holds phase 1, every phase a spawn of the map is in, and "All".
  view.setOptions({ phaseMask: 1 })
  function fillPhases(objects: readonly { phaseMask: number }[]): void {
    let used = 1
    for (const o of objects) used |= o.phaseMask
    const current = view.phaseMask
    if (current !== ALL_PHASES) used |= current
    const options = []
    for (let bit = 0; bit < 32; bit++) {
      const mask = 2 ** bit
      if ((used >>> 0) & mask) options.push(h('option', { value: String(mask) }, `Phase ${mask}`))
    }
    options.push(h('option', { value: String(ALL_PHASES) }, 'All phases'))
    phaseSelect.replaceChildren(...options)
    phaseSelect.value = String(current)
  }
  fillPhases([])
  phaseSelect.addEventListener('change', () => {
    view.setOptions({ phaseMask: Number(phaseSelect.value) })
    phaseSelect.blur()
  })

  function togglePopover(el: HTMLElement, button: HTMLElement | null): void {
    const open = el.hidden === true
    help.hidden = true
    historyPanel.hidden = true
    bookmarkPanel.hidden = true
    timePanel.hidden = true
    timeBtn.classList.remove('active')
    bookmarkBtn.classList.remove('active')
    historyBtn.classList.remove('active')
    helpBtn.classList.remove('active')
    el.hidden = !open
    button?.classList.toggle('active', open)
  }
  helpBtn.addEventListener('click', () => togglePopover(help, helpBtn))
  bookmarkBtn.addEventListener('click', () => {
    togglePopover(bookmarkPanel, bookmarkBtn)
    fillBookmarks()
  })
  historyBtn.addEventListener('click', () => {
    togglePopover(historyPanel, historyBtn)
    fillHistory()
  })
  timeBtn.addEventListener('click', () => togglePopover(timePanel, timeBtn))

  // ── Time of day ──────────────────────────────────────────────────
  let minutes = settings.timeOfDay
  let playing = 0
  const slider = h('input', { type: 'range', min: '0', max: '1439', step: '1', class: 'map-time-slider' })
  const bigClock = h('div', { class: 'map-time-clock' })
  const phaseText = h('div', { class: 'muted' })
  const playBtn = h('button', { class: 'btn small', title: 'Run through the day' }, fa(faPlay), 'Play')
  const phase = (m: number): string => (m < 300 || m >= 1200 ? 'Night' : m < 420 ? 'Dawn' : m < 1020 ? 'Day' : 'Dusk')
  function setMinutes(value: number, persist: boolean): void {
    minutes = ((Math.round(value) % 1440) + 1440) % 1440
    slider.value = String(minutes)
    bigClock.textContent = clockText(minutes)
    timeText.textContent = clockText(minutes)
    phaseText.textContent = phase(minutes)
    view.setOptions({ timeOfDay: minutes })
    if (editMode && (terrain.tool === 'light' || terrain.tool === 'sky')) terrainPanel?.refresh()
    if (persist) {
      settings = { ...settings, timeOfDay: minutes }
      save()
    }
  }
  function stopPlaying(): void {
    if (!playing) return
    window.clearInterval(playing)
    playing = 0
    playBtn.replaceChildren(fa(faPlay), 'Play')
    setMinutes(minutes, true)
  }
  slider.addEventListener('input', () => {
    stopPlaying()
    setMinutes(Number(slider.value), false)
  })
  slider.addEventListener('change', () => setMinutes(Number(slider.value), true))
  playBtn.addEventListener('click', () => {
    if (playing) return stopPlaying()
    playBtn.replaceChildren(fa(faPause), 'Pause')
    // A day in a minute.
    playing = window.setInterval(() => setMinutes(minutes + 1.5, false), 100)
  })
  const presets = (
    [
      ['Dawn', 360],
      ['Noon', 720],
      ['Dusk', 1080],
      ['Night', 0]
    ] as const
  ).map(([name, at]) => {
    const b = h('button', { class: 'btn small', title: clockText(at) }, name)
    b.addEventListener('click', () => {
      stopPlaying()
      setMinutes(at, true)
    })
    return b
  })
  timePanel.replaceChildren(
    h('h2', {}, 'Time of Day'),
    h('div', { class: 'map-time-head' }, bigClock, phaseText),
    slider,
    h('div', { class: 'map-time-presets' }, ...presets, playBtn),
    h(
      'p',
      { class: 'muted' },
      'Colours of the sky, fog, water and light come from the map’s lights (Light.dbc) at this time, blended by where the camera is. The sun’s path is an approximation.'
    )
  )
  setMinutes(minutes, false)

  undoBtn.addEventListener('click', () => editor.undo())
  redoBtn.addEventListener('click', () => editor.redo())

  function fillHistory(): void {
    if (historyPanel.hidden) return
    const steps = editor.history()
    const done = steps.filter((st) => !st.undone).length
    const time = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const start = h(
      'div',
      { class: `map-history-row${done === 0 ? ' current' : ''}` },
      h('span', {}, 'Start'),
      h('span', {}, '')
    )
    start.addEventListener('click', () => editor.goTo(-1))
    historyList.replaceChildren(
      start,
      ...steps.map((st, i) => {
        const row = h(
          'div',
          { class: `map-history-row${st.undone ? ' undone' : ''}${i === done - 1 ? ' current' : ''}` },
          h('span', {}, st.label),
          h('span', { class: 'muted' }, time(st.at))
        )
        row.addEventListener('click', () => editor.goTo(i))
        return row
      })
    )
    historyList.querySelector('.current')?.scrollIntoView({ block: 'nearest' })
  }
  // A click in the view closes the popovers.
  view.el.addEventListener('pointerdown', () => {
    if (!help.hidden) togglePopover(help, helpBtn)
    if (!historyPanel.hidden) togglePopover(historyPanel, historyBtn)
  })

  view.el.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(SPAWN_DRAG_TYPE)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  })
  view.el.addEventListener('drop', (e) => {
    const spawn = provider('readSpawnDrag')(e.dataTransfer)
    if (!spawn) return
    e.preventDefault()
    void dropSpawn(spawn.kind, spawn.entry, e.clientX, e.clientY)
  })

  // ── View events ──────────────────────────────────────────────────
  const saveCamera = (): void => {
    if (currentId === null) return
    settings = { ...settings, cameras: { ...settings.cameras, [String(currentId)]: view.cameraState() } }
    save()
  }
  view.onSettled = saveCamera
  view.onControlsChanged = () => {
    settings = { ...settings, moveSpeed: view.camera.speed, invertMouse: view.camera.mouseDirection < 0 }
    save()
  }
  // The Lights and Skybox tools say whose light the camera sees: again when it flies into or out of a light's circle.
  let skyHere: LightRecord | null = null
  view.onStatus = (status) => {
    showStatus(status)
    if (!editMode || (terrain.tool !== 'sky' && terrain.tool !== 'light')) return
    const here = terrain.lights.strongestHere()
    if (here === skyHere) return
    skyHere = here
    terrainPanel?.refresh()
  }
  view.onNotice = (text) => showMessage(text)
  view.onSelect = (o) => {
    info.show(o)
    editor.syncGizmo()
    syncTools()
  }
  view.onFollowChanged = (on) => info.setFollowing(on)
  view.onObjects = (objects) => {
    findInput.disabled = !objects.length
    if (!objects.length) closeFind()
    fillPhases(objects)
    showRunningEvents()
  }
  view.onHover = (o, x, y) => {
    tip.hidden = !o
    if (!o) return
    const rect = body.getBoundingClientRect()
    tip.replaceChildren(
      h('div', { class: 'map-tip-name' }, o.name || '(no name)'),
      h(
        'div',
        { class: 'muted' },
        `${o.kind === 'creature' ? 'Creature' : 'Game object'} ${o.entry} · ${o.guid < 0 ? 'new, not saved' : `GUID ${o.guid}`}`
      )
    )
    // Beside the cursor, kept inside the view.
    const left = Math.min(x - rect.left + 14, rect.width - tip.offsetWidth - 8)
    const top = Math.min(y - rect.top + 16, rect.height - tip.offsetHeight - 8)
    tip.style.transform = `translate(${Math.max(8, left)}px, ${Math.max(8, top)}px)`
  }

  const onKey = (e: KeyboardEvent): void => {
    if (editor.saving || document.querySelector('.modal-overlay')) return
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement
    if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      if (!findInput.disabled) {
        findInput.focus()
        findInput.select()
        runFind()
      }
      return
    }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (editMode) void saveTerrain()
      else if (editor.isDirty()) void editor.save()
      return
    }
    if (typing) return
    // Edit mode: the keys work the terrain; the creature and object shortcuts are off.
    if (editMode) {
      if (terrain.key(e)) {
        e.preventDefault()
        return
      }
      if (e.ctrlKey && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault()
        if (e.code === 'KeyY' || e.shiftKey) terrain.redo()
        else terrain.undo()
      }
      return
    }
    if (e.ctrlKey && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyY')) {
      e.preventDefault()
      if (e.code === 'KeyY' || e.shiftKey) editor.redo()
      else editor.undo()
      return
    }
    const plain = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
    if (e.key === 'Escape') {
      if (!help.hidden || !historyPanel.hidden || !bookmarkPanel.hidden) {
        help.hidden = historyPanel.hidden = bookmarkPanel.hidden = true
        bookmarkBtn.classList.remove('active')
        helpBtn.classList.remove('active')
        historyBtn.classList.remove('active')
      } else if (editor.stopTool()) {
        // Stopped spawning or adding points.
      } else if (view.markedPoint >= 0) {
        view.highlightPoint(-1)
        info.refresh()
        editor.syncGizmo()
      } else if (view.selection) view.selectObject(null)
    } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.altKey && view.selection) {
      view.focusObject(view.selection)
    } else if (plain && (e.code === 'KeyT' || e.code === 'KeyR')) {
      editor.setGizmoMode(e.code === 'KeyT' ? 'translate' : 'rotate')
    } else if (plain && e.key === 'Delete') {
      const o = view.selection
      if (!o || !editor.edits(o)) return
      if (o.kind === 'creature' && o.path && view.markedPoint >= 0) editor.deletePoint(o, view.markedPoint, false)
      else editor.remove(o)
    }
  }
  document.addEventListener('keydown', onKey)

  copyBtn.addEventListener('click', () => {
    const p = view.camera.position
    const text = `.go xyz ${(-p.z).toFixed(2)} ${(-p.x).toFixed(2)} ${p.y.toFixed(2)} ${currentId ?? ''}`.trim()
    copy(text)
  })
  mapSelect.addEventListener('change', () => {
    const id = Number(mapSelect.value)
    mapSelect.blur()
    void (async () => {
      if (!(await canLeave())) {
        if (currentId !== null) mapSelect.value = String(currentId)
        return
      }
      void open(id)
    })()
  })
  saveBtn.addEventListener('click', () => void editor.save())
  discardBtn.addEventListener('click', () => {
    const n = editor.changeCount
    void confirmModal({
      title: 'Discard Changes',
      message: `Drop ${plural(n, 'unsaved change')} and read the map's spawns again?`,
      confirmLabel: 'Discard',
      danger: true
    }).then((yes) => {
      if (yes) void editor.discard()
    })
  })

  /** Resolves true when it's fine to leave the map (saved, discarded, or nothing to save). */
  async function canLeave(): Promise<boolean> {
    if (editor.saving || terrain.busy) return false
    if (terrain.changeCount) {
      const choice = await unsavedChangesModal('The terrain')
      if (choice === 'cancel') return false
      if (choice === 'save' && !(await saveTerrain())) return false
      if (choice === 'discard') terrain.discard()
    }
    if (terrain.lights.dirty) {
      const choice = await unsavedChangesModal('The lighting')
      if (choice === 'cancel') return false
      if (choice === 'save' && !(await saveLights(terrain))) return false
      if (choice === 'discard') terrain.lights.drop()
    }
    if (!editor.isDirty()) return true
    const choice = await unsavedChangesModal('The map')
    if (choice === 'save') return editor.save()
    if (choice === 'discard') {
      editor.clear()
      editorChanged()
      return true
    }
    return false
  }

  /** A template dropped from the spawn panel: one spawn where it landed on the ground, selected. */
  async function dropSpawn(kind: 'creature' | 'gameobject', entry: number, x: number, y: number): Promise<void> {
    if (editor.saving) return
    const revision = editor.editRevision
    const what = kind === 'creature' ? 'Creature' : 'Game object'
    const at = await view.surfacePoint(x, y)
    if (!at) {
      setStatus('Drop it on the ground: spawns are put on the terrain.', 'error')
      return
    }
    try {
      const template = await window.api.world.spawnTemplate(kind, entry)
      if (editor.saving || revision !== editor.editRevision) return
      if (!template) {
        setStatus(`${what} ${entry} is not in the world database.`, 'error')
        return
      }
      if (!template.model) setStatus('It has no model the client can show: it is spawned, but not drawn.', 'error')
      view.selectObject(editor.spawn(template, at))
    } catch (err) {
      setStatus(`Couldn’t read the template: ${errorMessage(err)}`, 'error')
    }
  }

  /** The editor changed: the toolbar, the header's Save / Discard, the hint and the panel follow. */
  /** The gizmo buttons follow the mode and the selection (no scaling game objects). */
  function syncTools(): void {
    for (const { mode, b } of gizmoButtons) {
      b.classList.toggle('active', editor.gizmoMode === mode)
      if (mode === 'scale') b.disabled = view.selection?.kind === 'gameobject'
    }
  }

  function editorChanged(): void {
    syncTools()
    undoBtn.disabled = !editor.canUndo
    redoBtn.disabled = !editor.canRedo
    undoBtn.title = editor.undoLabel ? `Undo: ${editor.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'
    redoBtn.title = editor.redoLabel ? `Redo: ${editor.redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'
    fillHistory()
    editor.syncGizmo()
    const count = editor.changeCount
    changesLabel.textContent = count ? `${plural(count, 'unsaved change')}` : ''
    saveBtn.hidden = discardBtn.hidden = !count && !editor.saving
    body.inert = editor.saving
    saveBtn.disabled = discardBtn.disabled = editor.saving
    const text = editor.hint()
    hint.hidden = !text
    hint.textContent = text
    body.classList.toggle('placing', !!editor.placing || editor.addingPoints)
    info.refresh()
  }

  // ── Zones and areas ──────────────────────────────────────────────
  let areas: MapAreas | null = null
  let areasFor: number | null = null
  let areasLoading = false
  let areasPromise: Promise<void> | null = null
  /** The zone whose areas the area list shows. */
  let shownZone: MapZone | null = null

  function resetAreas(): void {
    areas = null
    areasFor = null
    shownZone = null
    zoneSelect.replaceChildren(h('option', { value: '' }, 'Zone…'))
    areaSelect.replaceChildren(h('option', { value: '' }, 'Area…'))
    zoneSelect.disabled = areaSelect.disabled = false
  }

  /** Reads the map's zones and areas the first time a list is opened (each ADT is read once). */
  function loadAreas(): Promise<void> {
    const id = currentId
    if (id === null || areasFor === id) return Promise.resolve()
    if (areasLoading && areasPromise) return areasPromise
    areasLoading = true
    zoneSelect.replaceChildren(h('option', { value: '' }, 'Reading zones…'))
    areasPromise = window.api.world
      .areas(id)
      .then((found) => {
        if (currentId !== id) return
        areas = found
        areasFor = id
        if (!found.zones.length) {
          zoneSelect.replaceChildren(h('option', { value: '' }, 'No zones'))
          areaSelect.replaceChildren(h('option', { value: '' }, 'No areas'))
          zoneSelect.disabled = areaSelect.disabled = true
          return
        }
        zoneSelect.replaceChildren(
          h('option', { value: '', disabled: '' }, 'Zone…'),
          ...found.zones.map((z) => h('option', { value: String(z.id) }, z.name))
        )
        syncAreas(view.areaAt(view.camera.position.x, view.camera.position.z), true)
      })
      .catch((err) => {
        if (currentId !== id) return
        zoneSelect.replaceChildren(h('option', { value: '' }, 'Zone…'))
        setStatus(`Couldn’t read the zones: ${errorMessage(err)}`, 'error')
      })
      .finally(() => (areasLoading = false))
    return areasPromise
  }

  function fillAreaList(zone: MapZone | null): void {
    shownZone = zone
    areaSelect.replaceChildren(
      h('option', { value: '' }, zone && !zone.areas.length ? 'No areas' : 'Area…'),
      ...(zone?.areas ?? []).map((a) => h('option', { value: String(a.id) }, a.name))
    )
  }

  /** Shows the zone and area the camera is over (not while a list has the focus). */
  function syncAreas(areaId: number, force = false): void {
    if (!areas) return
    if (!force && (document.activeElement === zoneSelect || document.activeElement === areaSelect)) return
    const zoneId = areas.zoneOf[areaId] ?? 0
    const zone = areas.zones.find((z) => z.id === zoneId) ?? null
    if (zone !== shownZone) fillAreaList(zone)
    zoneSelect.value = zone ? String(zone.id) : ''
    areaSelect.value = zone && zone.areas.some((a) => a.id === areaId) ? String(areaId) : ''
  }

  for (const select of [zoneSelect, areaSelect]) {
    // The list is read the first time it's wanted. Its options can't be swapped while the native
    // popup is open (it opens empty or stale), so the click waits for them and then opens it.
    select.addEventListener('pointerdown', (e) => {
      if (currentId === null || areasFor === currentId) return
      e.preventDefault()
      select.focus()
      void loadAreas().then(() => {
        try {
          select.showPicker()
        } catch {
          // The browser wouldn't open it (no user gesture left): a second click does.
        }
      })
    })
    select.addEventListener('focus', () => void loadAreas())
  }
  zoneSelect.addEventListener('change', () => {
    const zone = areas?.zones.find((z) => String(z.id) === zoneSelect.value)
    zoneSelect.blur()
    if (!zone) return
    fillAreaList(zone)
    flyToArea(zone.x, zone.z, zone.name, true)
  })
  areaSelect.addEventListener('change', () => {
    const area = shownZone?.areas.find((a) => String(a.id) === areaSelect.value)
    areaSelect.blur()
    if (area) flyToArea(area.x, area.z, area.name, false)
  })

  /** Jumps to look down at a spot (render x, z) from the south, high enough that trees and roofs stay below. */
  function flyToArea(x: number, z: number, name: string, zone: boolean): void {
    view.lookDownAt(-z, -x, zone ? 220 : 120)
    setStatus(`Flew to ${name}`, 'ok')
    view.el.querySelector('canvas')?.focus()
  }

  function copy(text: string): void {
    void navigator.clipboard.writeText(text).then(
      () => setStatus(`Copied: ${text}`, 'ok'),
      () => setStatus('Couldn’t copy.', 'error')
    )
  }

  function setStatus(text: string, kind: 'ok' | 'error' | 'busy' = 'busy'): void {
    if (kind === 'error') noteShown(text)
    status.textContent = text
    status.dataset.kind = kind
    status.title = text
  }

  function showMessage(text: string | null): void {
    message.hidden = !text
    message.textContent = text ?? ''
  }

  // ── Find ─────────────────────────────────────────────────────────
  let found: MapObject[] = []
  let active = -1

  function runFind(): void {
    const query = findInput.value.trim().toLowerCase()
    if (!query) {
      closeFind()
      return
    }
    const id = /^\d+$/.test(query) ? Number(query) : null
    const cam = view.camera.position
    const distance = (o: MapObject): number => Math.hypot(o.matrix[12]! - cam.x, o.matrix[14]! - cam.z)
    const matches: { o: MapObject; rank: number; d: number }[] = []
    for (const o of view.objects) {
      let rank = -1
      if (id !== null) {
        if (o.guid === id) rank = 0
        else if (o.entry === id) rank = 1
      }
      if (rank < 0) {
        const name = o.name.toLowerCase()
        if (name === query) rank = 2
        else if (name.startsWith(query)) rank = 3
        else if (name.includes(query)) rank = 4
      }
      if (rank >= 0) matches.push({ o, rank, d: distance(o) })
    }
    matches.sort((a, b) => a.rank - b.rank || a.d - b.d)
    found = matches.map((m) => m.o)
    active = found.length ? 0 : -1
    const rows = found.map((o, i) => {
      const row = h(
        'button',
        { class: 'map-find-row', type: 'button' },
        fa(o.kind === 'creature' ? faDragon : faCube, 'map-find-kind'),
        h('span', { class: 'map-find-name' }, o.name || '(no name)'),
        h('span', { class: 'map-find-meta' }, `${o.entry} · ${o.guid}`),
        h('span', { class: 'map-find-distance' }, formatDistance(distance(o)))
      )
      row.title = `${o.kind === 'creature' ? 'Creature' : 'Game object'} entry ${o.entry}, GUID ${o.guid}`
      row.addEventListener('pointerdown', (e) => e.preventDefault()) // keep the input's focus
      row.addEventListener('click', () => pick(i))
      return row
    })
    findResults.replaceChildren(
      ...(rows.length ? rows : [h('div', { class: 'map-find-empty muted' }, 'Nothing on this map matches.')])
    )
    findResults.hidden = false
    markActive()
  }

  function markActive(): void {
    const rows = findResults.querySelectorAll('.map-find-row')
    rows.forEach((r, i) => r.classList.toggle('active', i === active))
    rows[active]?.scrollIntoView({ block: 'nearest' })
  }

  function pick(i: number): void {
    const o = found[i]
    if (!o) return
    closeFind()
    findInput.blur()
    view.focusObject(o)
  }

  function closeFind(): void {
    findResults.hidden = true
    found = []
    active = -1
  }

  // Every keystroke scans every object on the map: wait for a pause in typing.
  findInput.addEventListener('input', debounce(runFind, 120))
  findInput.addEventListener('focus', () => {
    if (findInput.value.trim()) runFind()
  })
  findInput.addEventListener('blur', () => closeFind())
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!found.length) return
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length
      markActive()
    } else if (e.key === 'Enter') {
      e.preventDefault()
      pick(Math.max(0, active))
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeFind()
      findInput.blur()
    }
  })

  // ── Maps ─────────────────────────────────────────────────────────
  /** `tile`: the ADT to put the camera over ([x, y]), else where it was left on the map. */
  async function open(id: number, tile?: unknown): Promise<void> {
    const mine = ++ticket
    if (currentId !== null) saveCamera()
    setStatus('Opening…')
    showMessage(null)
    try {
      const mapInfo = await window.api.world.map(id)
      if (mine !== ticket) return
      if ('unavailable' in mapInfo) {
        showMessage(mapInfo.unavailable)
        setStatus('')
        return
      }
      currentId = id
      currentInfo = mapInfo
      if (!bookmarkPanel.hidden) fillBookmarks()
      editor.clear()
      resetAreas()
      editorChanged()
      mapSelect.value = String(id)
      settings = { ...settings, mapId: id }
      save()
      findInput.value = ''
      view.openMap(mapInfo, settings.cameras[String(id)] ?? null)
      if (editMode) terrainPanel?.refresh()
      if (!mapInfo.tileCount && !mapInfo.wmo) showMessage(`${mapInfo.name} has no terrain and no WMO to show.`)
      setStatus('')
      view.el.querySelector('canvas')?.focus()
      if (Array.isArray(tile)) {
        const [x, y] = tile.map(Number) as [number, number]
        if (mapInfo.tiles[y * 64 + x]) {
          const middle = (t: number): number => (t + 0.5) * TILE_SIZE - ZEROPOINT
          flyToArea(middle(x), middle(y), `tile ${x}_${y}`, false)
        }
      }
    } catch (err) {
      if (mine !== ticket) return
      setStatus(`Couldn’t open map ${id}: ${errorMessage(err)}`, 'error')
    }
  }

  function showStatus(s: WorldViewStatus): void {
    const x = -s.position.z
    const y = -s.position.x
    const z = s.position.y
    // Server orientation: 0 faces north (+X), turning left increases it.
    const o = (((((s.yaw + 180) * Math.PI) / 180) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
    position.textContent = `X ${x.toFixed(1)}   Y ${y.toFixed(1)}   Z ${z.toFixed(1)}   O ${o.toFixed(2)}`
    syncAreas(s.areaId)
    const map = maps.find((m) => m.id === currentId)
    place.textContent = [map ? `${map.name} (${map.id})` : '', s.tile ? `tile ${s.tile[0]}_${s.tile[1]}` : '', s.area]
      .filter(Boolean)
      .join(' · ')
    const objects = s.objectsLoading
      ? 'reading creatures…'
      : s.creatures || s.objects
        ? `${s.creatures} creatures (${s.moving} moving) · ${s.objects} objects`
        : ''
    stats.textContent = [
      `${Math.round(s.speed * 10) / 10} yd/s${s.invertMouse ? ' · mouse inverted' : ''}`,
      s.loading ? `loading ${s.loading}` : `${s.tilesLoaded} tiles`,
      `${s.drawn} models`,
      objects,
      `${s.fps} fps`
    ]
      .filter(Boolean)
      .join(' · ')
    stats.title = `${s.drawCalls} draw calls · ${s.animated} models posed · ${s.emitters} emitters`
  }

  newMapBtn.addEventListener('click', () => {
    void (async () => {
      if (!(await canLeave())) return
      const result = await newMapDialog()
      if (!result) return
      await loadMaps()
      setStatus(`Created map ${result.id} in ${result.folder}`, 'ok')
      void open(result.id)
    })()
  })

  /** Fills the map list; true when there are maps. */
  async function loadMaps(): Promise<boolean> {
    const list = await window.api.world.maps()
    if ('unavailable' in list) {
      showMessage(list.unavailable)
      return false
    }
    if (!list.length) {
      showMessage('No maps with a WDT were found in the client’s archives.')
      return false
    }
    maps = list
    // Name first, so typing a name in the closed list jumps to it.
    mapSelect.replaceChildren(
      ...list.map((m) =>
        h(
          'option',
          { value: String(m.id) },
          `${m.name} (${m.id}${INSTANCE_TYPES[m.instanceType] ? `, ${INSTANCE_TYPES[m.instanceType]}` : ''})`
        )
      )
    )
    mapSelect.disabled = false
    if (currentId !== null) mapSelect.value = String(currentId)
    return true
  }

  // Map list, then the last map opened (or map 1).
  try {
    if (await loadMaps()) {
      const start =
        maps.find((m) => m.id === args?.map) ??
        maps.find((m) => m.id === settings.mapId) ??
        maps.find((m) => m.id === DEFAULT_MAP) ??
        maps[0]!
      void open(start.id, start.id === args?.map ? args.tile : undefined)
      // Once: when the page is drawn again with the same args, the camera stays where it was left.
      if (args) delete args.tile
    }
  } catch (err) {
    showMessage(`Couldn’t read the map list: ${errorMessage(err)}`)
  }

  resetAreas()
  editorChanged()

  return {
    isDirty: () => editor.isDirty() || terrain.changeCount > 0 || terrain.lights.dirty,
    canLeave,
    dispose() {
      cancelAnimationFrame(cursorFrame)
      window.clearInterval(playing)
      ticket++
      document.removeEventListener('keydown', onKey)
      terrain.dispose()
      info.dispose()
      spawns.dispose()
      saveCamera()
      view.dispose()
    }
  }
}

function formatDistance(d: number): string {
  return d >= 1000 ? `${(d / 1000).toFixed(1)}k yd` : `${Math.round(d)} yd`
}
