/// <reference lib="dom" />
/**
 * The plugin API, given to every plugin script as the global `core`.
 *
 * A plugin is a folder in the plugins folder (Plugins\<id> next to the app, or
 * %APPDATA%\Oath Forge\plugins\<id> when that can't be written to) with a plugin.json
 * (PluginManifest) and a script (plugin.js by default; TypeScript works too, with no build step).
 * The script runs top to bottom when the plugin starts and registers what it adds:
 *
 *   core.pages.register({ title: 'Hello', icon: 'star', render: (root) => root.append('Hi') })
 *   core.pages.registerMenuItem({ title: 'Say hi', icon: 'bolt', onClick: () => core.ui.showToast('Hi') })
 *   core.editors.addButton('creatures', {
 *     label: 'Level +1',
 *     icon: 'arrow-up',
 *     onClick: (editor) => editor.update((r) => { r.template.minlevel++; r.template.maxlevel++ })
 *   })
 *
 * The API is split by purpose: `pages` (sidebar pages, windows, navigation), `editors` (tabs,
 * buttons, validation and save hooks on record editors), `ui` (dialogs and the app's own
 * controls), `services` (everything the app's pages call: creatures, items, loot, spells, the
 * world, settings…), `database` (raw SQL), `lookups`, `schema`, `storage`, `files`, `events`.
 *
 * Everything a plugin registers is removed again when it's turned off or reloaded; there is no
 * cleanup to write (`core.onDeactivate` is there for what the app can't see, such as timers).
 *
 * Top-level code should only register things: the Plugins page's check runs the script with a
 * recording `core` (nothing is added, the database isn't touched) to find mistakes before the
 * plugin is turned on. Do the real work inside the callbacks.
 *
 * Plugins run inside the app with full access: the databases (`core.database`, `core.services`),
 * the page (document), and with a node script (plugin.json "node") the whole computer.
 *
 * "New Plugin" on the Plugins page writes core.d.ts and a types folder next to the script, so
 * editors such as VS Code complete everything below, in JavaScript too.
 */
import type { GraphicsSettings } from './graphics'
import type { Api } from './ipc'
import type { AppearanceSettings } from './settings'
import type { LootTableId } from './loot/tables'
import type { LookupKind, LookupResult } from './lookups'
import type { ModelScene } from './model'
import type {
  AdtDoodad,
  AdtObjects,
  AdtWmo,
  ChunkLiquid,
  GroundEffect,
  MapObject,
  ObjectDetails,
  WorldMapInfo
} from './world'
import type {
  GrayImage,
  LightColorBand,
  LightRecord,
  SkyModel,
  LightPreset,
  NewMapResult,
  SpawnEdit,
  SpawnTemplate,
  WaypointEdit
} from './world-edit'
import type { ColumnType, FieldDef, Option, Row, TableDef, Value } from './schema'

export type { Api, ColumnType, FieldDef, LookupKind, LookupResult, ModelScene, Option, Row, TableDef, Value }

/** plugin.json */
export interface PluginManifest {
  /** Lower case letters, digits and dashes; the folder's name. */
  id: string
  name: string
  version: string
  description?: string
  author?: string
  /** The script, relative to the folder. Default: plugin.js, plugin.ts, index.js or index.ts, whichever is there. */
  main: string
  /**
   * An optional script run in the app's main process with full Node.js access (files,
   * processes, network). It's an ES module (use .mjs) exporting start(context: NodeContext).
   * The page calls its functions with core.nodeScript.invoke(name, ...args).
   */
  node?: string
  /**
   * The Oath Forge release the plugin is made for, written as major.minor.patch. Only the first two numbers count: one
   * made for any 0.5 release runs in every 0.5 release, and an app older than that (0.4) refuses it.
   */
  minAppVersion: string
  /**
   * The plugin's default query set: the file in its queries folder (without .sql) it was written
   * for. Default: the first one.
   */
  defaultQuerySet?: string
  /** Settings the plugin has: added to the Settings page and kept in settings.json (see core.settings). */
  settings?: SettingField[]
  /**
   * An ES module (.mjs) run in the main process and in every world worker, exporting install(engine): it replaces or
   * wraps the app's file readers (DBC definitions, DBC reader and codec, the client's file loader, the world reader).
   * Installed while the plugin is on (a game version plugin: while its version is the one selected).
   */
  engine?: string
  /**
   * Makes the plugin a game version: it shows in Settings → Game Version, and while it is selected its
   * query sets (queries/<core plugin id or app>/<set>.sql in the plugin's folder) are the SQL the app
   * and its core plugins run (the set named by "querySet"; one without it runs 3.3.5's), its engine module is
   * installed, and core.versions.whenSelected runs (table definitions, value lists, providers).
   */
  gameVersion?: { id: string; name: string; querySet?: string }
}

/** Undoes something. Everything a plugin adds is undone for it when it stops. */
export type Dispose = () => void

/** Where a page is listed in the sidebar. */
export type PageGroup = 'Client' | 'Database' | 'Tools' | 'Plugins'

/** A name from core.ui.iconNames: 'star', 'store', 'puzzle-piece'… */
export type IconName = string

/** Builds an element: createElement('div', { class: 'x', onclick: fn }, 'text', child). False/null children are skipped. */
export type ElementBuilder = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | number | undefined | null | ((event: Event) => void)>,
  ...children: (Node | string | number | null | undefined | false)[]
) => HTMLElementTagNameMap[K]

/** Draws a page or view. Return a cleanup function, or nothing. */
export type RenderFn = (root: HTMLElement, args: Record<string, unknown>) => void | Dispose | Promise<void | Dispose>

/** The plugin itself. */
export interface PluginInfo {
  id: string
  name: string
  version: string
  /** The URL of the plugin's folder (plugin://<id>.<nonce>/): files in it are under this. */
  baseUrl: string
}

// ── Pages, menu items, windows ──────────────────────────────────────────

export interface PageDef {
  /** Unique within the plugin (default: from the title). The page's id is "<plugin>.<id>". */
  id?: string
  title: string
  icon?: IconName
  /**
   * Draws into a padded, scrolling area under a header with the title (root). With bare, root is
   * the whole content area and the page draws everything itself.
   */
  bare?: boolean
  /** Opens in a window of its own when its sidebar item is clicked, instead of in the app. */
  window?: PageWindow
  render: RenderFn
}

/** true, or the window's size (default 900 × 700). */
export type PageWindow = boolean | { width?: number; height?: number }

/** A sidebar item that runs a function instead of opening a page (e.g. opens a dialog). */
export interface MenuItemDef {
  id?: string
  title: string
  icon?: IconName
  onClick(): void | Promise<void>
}

/** Content for a window of its own (core.pages.openWindow({ view })). */
export interface ViewDef {
  /** Unique within the plugin. */
  id: string
  title: string
  render: RenderFn
}

export interface WindowOptions {
  /** A view this plugin registered with core.pages.registerView… */
  view?: string
  /** …or any page by id ('creatures', 'my-plugin.page'). */
  page?: string
  title?: string
  width?: number
  height?: number
  /** Passed to the view's render (or the page, e.g. { entry: 123 }). */
  args?: Record<string, unknown>
}

/** What a page is opened with: the record to show, and anything else the page reads. */
export interface PageArgs {
  /** The record to open (entry, id…). */
  entry?: number
  [key: string]: unknown
}

/** A page in the sidebar. */
export interface PageInfo {
  id: string
  title: string
  /** The sidebar heading (none: at the top or pinned to the bottom). */
  group?: PageGroup
  /** The plugin that added it. */
  plugin?: string
  /** A record editor: tabs, buttons, validators and save hooks can be added to it. */
  recordEditor: boolean
}

// ── Dialogs ─────────────────────────────────────────────────────────────

export interface DialogOptions {
  title: string
  /** HTML text or an element. Named inputs, selects and textareas come back in `values`. */
  body: string | Node
  /** Default ['OK']. The last one is the main button (Enter presses it). */
  buttons?: string[]
  width?: number
  /**
   * Called when a button other than the first is pressed (when there are two or more): return
   * an error message to keep the dialog open and show it, or nothing to close.
   */
  validate?(result: DialogResult): string | null | undefined | void | Promise<string | null | undefined | void>
}

export interface DialogResult {
  /** The button pressed; null when closed with Escape or ×. */
  button: string | null
  /** Named fields by name: numbers for type="number", booleans for checkboxes, else text. */
  values: Record<string, string | number | boolean>
  /** The dialog's body, for anything else. */
  root: HTMLElement
}

export interface ConfirmOptions {
  /** Default: the plugin's name. */
  title?: string
  /** Default 'OK'. */
  confirmLabel?: string
  /** A red confirm button, for things that can't be undone. */
  danger?: boolean
}

/** What the user chose when asked about unsaved changes. */
export type UnsavedChangesChoice = 'save' | 'discard' | 'cancel'

// ── Record editors (Items, Creatures… and plugin record editors) ────────

/** The pages built as record editors; plugin record editors are "<plugin>.<id>". */
export type RecordPageId =
  'items' | 'creatures' | 'gameobjects' | 'quests' | 'loot' | 'titles' | 'other' | (string & {})

/** The record open in an editor. */
export interface EditorHandle<R = any> {
  readonly pageId: string
  readonly entry: number
  /** The record as edited: change it, then call markChanged() (or use update()). */
  readonly draft: R
  /** The record as last loaded or saved. */
  readonly original: R
  /** Changes the draft and redraws the open tab. */
  update(change: (draft: R) => void): void
  /** After changing draft directly: runs the validators and updates the "changed" markers. */
  markChanged(): void
}

/** What a plugin tab draws with: the editor plus the app's own field controls. */
export interface TabEditor<R = any> extends EditorHandle<R> {
  /**
   * The app's control for one column (number, select, flags, ref with search…), bound to a row
   * of the record. `row` picks the row out of a record (default: the page's main row).
   */
  field(table: TableDef, column: string, row?: (record: R) => Row, options?: { compact?: boolean }): HTMLElement
  /** A titled panel of fields, as on the app's own tabs. */
  section(
    title: string,
    columns: string[],
    options?: { table?: TableDef; row?: (record: R) => Row; perRow?: number; actions?: Node[] }
  ): HTMLElement
  /** A grid with one line per row of a list in the record (loot rows, vendor items…). */
  grid(options: GridOptions<R>): HTMLElement
  /**
   * The app's loot rows grid (add item / add reference, chance, groups, the real drop chance),
   * for a record whose `rows` hold loot_template rows. Returns the nodes to put on the tab.
   */
  lootGrid(title?: string): Node[]
  /** Runs after every change while the tab is shown. */
  onUpdate(callback: () => void): void
  /** Draws the tab again (after adding or removing rows yourself). */
  rebuild(): void
}

export interface GridOptions<R = any> {
  title?: string
  table: TableDef
  /** The rows, from the record (the draft): changes go straight into it. */
  rows(record: R): Row[]
  /** Columns shown, in order. */
  columns: string[]
  /** Width in px per column; the others share what is left. */
  widths?: Record<string, number>
  /** A new row for the Add button (merged over the table's defaults); null or undefined adds nothing. */
  newRow?(): Row | null | undefined | Promise<Row | null | undefined>
  /** Several new rows for the Add button, e.g. from the app's pick-many dialog (core.lookups.pickMany); used instead of newRow. */
  newRows?(): Row[] | null | undefined | Promise<Row[] | null | undefined>
  addLabel?: string
  /** Up/down buttons on each line. */
  reorder?: boolean
  /** Shown when there are no rows. */
  empty?: string
  /** Extra buttons in the grid's header. */
  actions?: Node[]
}

export interface TabDef<R = any> {
  /** Unique within the page (default: from the label). */
  id?: string
  label: string
  icon?: IconName
  /** Sections of the main row's columns… */
  sections?: { title: string; columns: string[]; perRow?: number }[]
  /** …or your own content. */
  render?(root: HTMLElement, editor: TabEditor<R>): void
  /** The part of the record this tab edits, for its "changed" dot (e.g. r => r.items). */
  dirty?(record: R): unknown
}

/** A problem shown above the editor. Errors block Save. */
export interface Issue {
  /** 'error' blocks Save; anything else is a warning. */
  level?: 'error' | 'warning' | (string & {})
  message: string
  /** The tab it's on (default: the first). */
  tab?: string
  /** The field to focus when the issue is clicked, as core.loot.validate gives for loot rows ("r:<row>:<column>"). */
  key?: string
}

/** What a validator returns: nothing, a message (a warning), an issue, or several. */
export type ValidationResult = string | Issue | (string | Issue)[] | null | undefined | false | void

export interface ButtonDef<R = any> {
  label: string
  icon?: IconName
  /** Tooltip. */
  title?: string
  /** Called with the open record; the button is off while no record is open. */
  onClick(editor: EditorHandle<R>): void | Promise<void>
}

/** A row in a record editor's list. */
export interface ListRow {
  entry: number
  name: string
  /** A second line under the name. */
  sub?: string | null
  /** CSS class for the name, e.g. "quality-4" (item quality colours). */
  nameClass?: string
  /** Short texts on the right. */
  meta?: string[]
  /** Anything else, e.g. for your own sorts. */
  [key: string]: any
}

/** A sort button: the built-in entry or name sort, or your own. */
export type SortSpec = 'entry' | 'name' | { key: string; label: string; value(row: ListRow): number | string }

/** What the Delete confirmation shows. */
export interface DeleteInfo {
  message: string
  /** Shown in a warning box. */
  warnings?: string[]
  /** A box to tick, e.g. "Also delete the spawns"; its state is the third argument of delete. */
  option?: string
}

/**
 * A whole record editor page as the app's own (list on the left, tabs, New, Duplicate, Delete,
 * Save, unsaved changes prompts, Ctrl+S). You supply how records are read and written.
 */
export interface RecordEditorDef<R = any> {
  id?: string
  title: string
  icon?: IconName
  /** Opens in a window of its own when its sidebar item is clicked, instead of in the app. */
  window?: PageWindow
  /** One record, lower case: 'vendor'. */
  noun: string
  /** The record's main row's table; its first key column is the entry. */
  table: TableDef
  /** The main row of a record (default: the record itself). */
  main?(record: R): Row
  list: {
    load(): Promise<ListRow[]>
    placeholder?: string
    /** For the list's footer: 'vendors'. */
    plural?: string
    /** Default ['entry', 'name']. */
    sorts?: SortSpec[]
    /** Extra text filter (the name and entry are always searched); query is lower case. */
    matches?(row: ListRow, query: string): boolean
  }
  load(entry: number): Promise<R | null>
  /** Writes the record (Save) and returns it as saved. */
  save(record: R): Promise<R>
  /** New (copyFrom undefined) and Duplicate. Return the new record (written or not). */
  create(entry: number, name: string, copyFrom?: number): Promise<R>
  /** Deletes and returns a status message. `option` is the ticked box of deleteInfo's `option`. */
  delete(entry: number, name: string, option?: boolean): Promise<string | void>
  /** Shown in the Delete confirmation (default: "Delete <noun> <entry>?"). */
  deleteMessage?(entry: number, name: string): string | Promise<string>
  /** More for the Delete confirmation: warnings, and a box to tick (passed to delete). Replaces deleteMessage. */
  deleteInfo?(entry: number, name: string): DeleteInfo | Promise<DeleteInfo>
  /** The kind of record, so pickers elsewhere refresh after saves and deletes. */
  lookupKind?: LookupKind
  /** The app's preview panel: 'item' (tooltip and model, record.template is an item_template row) or 'gameobject'. */
  preview?: 'item' | 'gameobject'
  /** A CSS class for the editor's title, e.g. "quality-4". */
  titleClass?(record: R): string
  /** The suggested entry for New; without it the box starts empty. */
  nextEntry?(): Promise<number>
  /** Hint under the entry box in New and Duplicate. */
  entryHint?: string
  /** False when records have no name of their own: New only asks for the entry. Default true. */
  hasName?: boolean
  tabs: TabDef<R>[]
  /** Runs after every change; errors block Save. */
  validate?(record: R): ValidationResult
  /** Editor header: title (default: the main row's name), subtitle and chips. */
  heading?(record: R): string
  subtitle?(record: R): string | null
  chips?(record: R): string[]
  /** The list row for a record (after saves); default: entry and name of the main row. */
  toListRow?(record: R): ListRow
  savedMessage?: string
  /** What Duplicate copies, shown in its dialog. */
  duplicateNote?(record: R): string
}

// ── The app's controls (core.ui) ─────────────────────────────────────────

/** Where in the app UI can be added to. Each slot gets a box to fill and what it's about. */
export interface SlotContexts {
  /** The toolbar of every page's header (right side). */
  'page.header': { pageId: string }
  /** Below the editor of a record page. */
  'record.footer': { pageId: string; entry: number | null }
  /** The Settings page, at the end. */
  'settings.section': Record<string, never>
  /** The Editor (map) info panel, under the selected creature or object. */
  'map.selection': { kind: 'creature' | 'gameobject'; guid: number; entry: number }
  /** The sidebar, above Launch Client. */
  'sidebar.bottom': Record<string, never>
}
export type SlotName = keyof SlotContexts

/** Where a standalone field control reads and writes its value. */
export interface FieldBinding {
  get(): Value
  set(value: Value): void
  /** The whole row, for controls that depend on another column. */
  row?(): Row
}

/** A field control made with core.ui.createField. */
export interface FieldControl {
  el: HTMLElement
  field: FieldDef
  /** Reads the value from the binding again (after loading or reverting). */
  refresh(): void
  setError(message: string | null): void
  setChanged(changed: boolean): void
  focus(): void
}

export interface TabItem {
  id: string
  label: string
  icon?: IconName
}

/** A tab bar made with core.ui.createTabs. */
export interface TabBar {
  el: HTMLElement
  active(): string
  select(id: string): void
  /** Dot on the tab: changed (amber) and/or has errors (red). */
  mark(id: string, state: { dirty: boolean; error: boolean }): void
}

export interface FolderInputOptions {
  placeholder?: string
  /** Title of the folder dialog. */
  dialogTitle: string
  /** The path the dialog opens at. */
  current?: () => string
  onChange(path: string): void
  id?: string
}

/** The app's 3D model view (as on the Creatures and Items pages). Put `el` on the page. */
export interface ModelViewer {
  readonly el: HTMLElement
  /** Turns the model slowly. */
  autoRotate: boolean
  /** Shows a scene from core.services.client.creatureScene / itemScene or core.services.displays.scene. */
  show(scene: ModelScene, keepCamera?: boolean): Promise<void>
  /** Plays one of the model's animations (an index into its sequences). */
  playAnimation(sequence: number): Promise<void>
  clear(): void
  resetCamera(): void
  /** The view as a PNG data URL. */
  snapshot(): string
  /** Frees the view; call when the page closes. */
  dispose(): void
}

/** What the world view draws and how (core.ui.createWorldView().setOptions). */
export interface WorldViewOptions {
  viewDistance: number
  /** How much it draws, and how finely (the Editor's Graphics window; all of it is needed). */
  graphics: GraphicsSettings
  showCreatures: boolean
  showObjects: boolean
  showNames: boolean
  showPaths: boolean
  showNavmesh: boolean
  showModels: boolean
  showWmos: boolean
  /** The models placed inside WMOs (furniture, lamps…). */
  showWmoDoodads: boolean
  showWater: boolean
  fog: boolean
  lighting: boolean
  shadows: boolean
  /** Minutes since midnight (0–1440). */
  timeOfDay: number
  /** Only spawns in these phases are drawn (0xffffffff: all). */
  phaseMask: number
  gameEvents: boolean
  /** Chunk and tile edges drawn on the terrain. */
  showGrid: boolean
  /** The terrain's triangle edges drawn over it (textures and models stay). */
  wireframe: boolean
  /** The ground itself (off: only models, buildings, water and spawns). */
  showTerrain: boolean
  /** Height lines: a thin one every 5 yards, a strong one every 25. */
  showContours: boolean
  /** Ground too steep to walk on tinted red. */
  showSlopes: boolean
  /** Each chunk tinted by its zone. Edit mode's Area and Impassable tools show their own tint while active. */
  showAreas: boolean
  /** Impassable chunks tinted (showAreas wins when both are on). */
  showImpass: boolean
  /** The ground effects near the camera: the grass, flowers and stones the client scatters over the ground. */
  showGroundEffects: boolean
}

/** What the world view reports a few times a second (render coordinates: x = −server Y, y = height, z = −server X). */
export interface WorldViewStatus {
  position: { x: number; y: number; z: number }
  yaw: number
  pitch: number
  speed: number
  tile: [number, number] | null
  area: string
  areaId: number
  tilesLoaded: number
  tilesWanted: number
  loading: number
  models: number
  drawn: number
  creatures: number
  objects: number
  objectsLoading: boolean
  fps: number
  drawCalls: number
  triangles: number
}

/**
 * The app's 3D world view, the one the Editor core plugin is built on: a map's terrain, water, models and
 * buildings from the client files, lit by the map's light, with its creatures and game objects. Put `el` on
 * the page, call openMap (core.services.world.map gives the WorldMapInfo), and dispose() when the page closes.
 * The editor's own tools (spawning, gizmo, panels) are not part of it: build them with a plugin, using this,
 * core.services.mapObjects and core.services.serverData.
 */
export interface WorldView {
  readonly el: HTMLElement
  /** The free-fly camera (Noggit's): position (render coordinates), yaw, pitch, speed, mouseDirection. */
  readonly camera: { speed: number; mouseDirection: number; [key: string]: any }
  onStatus: ((status: WorldViewStatus) => void) | null
  /** The camera stopped moving (save its place with cameraState()). */
  onSettled: (() => void) | null
  onNotice: ((text: string | null) => void) | null
  onSelect: ((o: MapObject | null) => void) | null
  onHover: ((o: MapObject | null, clientX: number, clientY: number) => void) | null
  /** The map's creatures and game objects came in from the database. */
  onObjects: ((objects: readonly MapObject[]) => void) | null
  /** An editing tool: gets left-button presses before the view selects anything. */
  tool: {
    down(e: PointerEvent): boolean
    move(e: PointerEvent): void
    up(e: PointerEvent): void
    click(e: PointerEvent): boolean
    /** Something of the tool’s that can be grabbed is at a client position (the cursor shows it). */
    hot?(clientX: number, clientY: number): boolean
  } | null
  /** Which objects can be hovered and clicked (all when null). */
  pickFilter: ((o: MapObject) => boolean) | null
  setOptions(options: Partial<WorldViewOptions>): void
  /** Shows a map; `start`: a camera state from cameraState(), or null for the default start. */
  openMap(info: WorldMapInfo, start: number[] | null): void
  cameraState(): number[]
  /** Puts the camera where a cameraState() was taken (a bookmark). */
  setCameraState(state: readonly number[]): void
  /** Moves the camera over a server position (height: over the ground when omitted). */
  goTo(x: number, y: number, z?: number, above?: number): void
  /** Moves the camera to look north and down at a server position from `above` yards over its ground or water. */
  lookDownAt(x: number, y: number, above: number): void
  readonly selection: MapObject | null
  readonly objects: readonly MapObject[]
  selectObject(o: MapObject | null): void
  pickObject(clientX: number, clientY: number): MapObject | null
  focusObject(o: MapObject): void
  focusPoint(x: number, y: number, z: number): void
  /** The selected creature's waypoint under the cursor (its index in the path), or -1. */
  pickPoint(clientX: number, clientY: number): number
  /** Sends a walking creature back to a point of its path (its index) to walk on from there. */
  playFrom(o: MapObject, point: number): void
  /** The waypoint under the cursor on any drawn path, and the creature walking it (null: none). */
  pickAnyPoint(clientX: number, clientY: number): { creature: MapObject; point: number } | null
  /** Where a render position shows, in client pixels (null: behind the camera). */
  screenPoint(x: number, y: number, z: number): { x: number; y: number } | null
  /** The marked waypoint (-1: none), and marking one. */
  readonly markedPoint: number
  /** Whether the cursor is on the gizmo's handles. */
  readonly gizmoHot: boolean
  highlightPoint(index: number): void
  /** Puts the move or turn gizmo on a render position (null: hides it). */
  setGizmo(at: { x: number; y: number; z: number } | null, yaw?: number, mode?: 'translate' | 'rotate' | 'scale'): void
  addObject(o: MapObject): void
  removeObject(o: MapObject): void
  /** Moves an object to a 4×4 matrix (render space). */
  moveObject(o: MapObject, matrix: number[]): void
  reloadObjects(): Promise<void>
  /** The terrain's height at a render position x, z (null: its tile is not loaded). */
  groundHeight(x: number, z: number): number | null
  /** The floor or terrain something at a render position should stand on (null: none is known). */
  floorHeight(x: number, y: number, z: number): Promise<number | null>
  /** The terrain or building point under a client position. */
  groundPoint(clientX: number, clientY: number): { x: number; y: number; z: number } | null
  /** A group drawn with the scene in render space (the terrain editor's brush ring…); not saved, not picked. */
  readonly overlay: any
  /** Draws a frame now (after changing something in the scene). */
  redraw(): void
  /** The mesh of terrain tile x, y (null: not loaded). Its `tile` holds heights and normals; refresh() sends changes to the screen. */
  terrainOf(
    x: number,
    y: number
  ): {
    tile: {
      heights: Float32Array
      normals: Int8Array | Float32Array
      holes: Uint16Array
      areaIds: Uint32Array
      /** The texture list (paths) and each chunk's layers: 4 indices into it per chunk, 255 = none. */
      textures: string[]
      chunkLayers: Uint8Array
      /** Vertex colours (MCCV, RGBA per vertex, 127 = unchanged) and which chunks have them in the file. */
      colors: Uint8Array
      hasColors: Uint8Array
      /** MCNK flags per chunk (0x2: impassable). */
      chunkFlags: Uint32Array
      /** The placed models (MDDF) and WMOs (MODF) as the file has them; change them, then call view.refreshObjects. */
      objects: AdtObjects
      /** Alpha maps (RGB) and baked shadows (A) of every chunk, 1024 × 1024 RGBA. */
      alpha: Uint8Array
      /** MH2O per chunk (256; null: dry), or null when the file has none. See shared/liquid.ts. */
      water: (ChunkLiquid | null)[] | null
      [key: string]: any
    }
    /** Heights or normals changed: send them to the screen. */
    refresh(): void
    /** Holes changed: make the triangles again. */
    refreshHoles(): void
    /** The index of a texture in the tile's list; one the tile doesn't have is added and loaded. */
    addTexture(path: string): number
    /** Texture layers or alpha maps changed (tile.chunkLayers, tile.alpha): send them to the screen. */
    refreshPaint(chunks?: Iterable<number>): void
    /** Vertex colours changed (tile.colors): send them to the screen. */
    refreshColors(): void
  } | null
  /** Draws a tile's placed models and WMOs again from tile.objects (after changing it). */
  refreshObjects(x: number, y: number): void
  /** The terrain tiles on screen (each with its tile data). */
  terrainTiles(): NonNullable<ReturnType<WorldView['terrainOf']>>[]
  /** Where a placed model or WMO is (render space; `loaded`: from its geometry, else from its file record). */
  placementBox(
    kind: 'doodad' | 'wmo',
    uniqueId: number
  ): {
    box: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }
    loaded: boolean
  } | null
  /** The placed model or WMO under the cursor (null: none, or the ground is in front). */
  pickPlacement(clientX: number, clientY: number): { kind: 'doodad' | 'wmo'; uniqueId: number } | null
  /** The placed models and WMOs whose position is inside a screen rectangle (client coordinates). */
  placementsInRect(x0: number, y0: number, x1: number, y1: number): { kind: 'doodad' | 'wmo'; uniqueId: number }[]
  /** Hides placed models and WMOs in the view (or shows them again); nothing is saved. */
  setPlacementsHidden(refs: { kind: 'doodad' | 'wmo'; uniqueId: number }[], hidden: boolean): void
  showAllPlacements(): void
  readonly hiddenPlacementCount: number
  /** Draws a tile's liquids again from tile.water (after changing it). */
  refreshWater(x: number, y: number): void
  /** The open map's liquid types (LiquidType.dbc): names, kinds (0 water, 1 ocean, 2 magma, 3 slime) and vertex formats (LVF). */
  readonly liquidTypes: {
    names: Readonly<Record<number, string>>
    kinds: Readonly<Record<number, number>>
    formats: Readonly<Record<number, number>>
  }
  /** The direction sunlight travels at the time of day shown (render space). */
  readonly sunDirection: [number, number, number]
  /** The highest terrain of the loaded tiles. */
  readonly terrainTop: number
  /** The terrain textures (paths, each once) of the tiles on screen. */
  terrainTextureNames(): string[]
  /** Keeps a tile loaded however far the camera goes (unsaved terrain changes), or lets it go again. */
  pinTile(x: number, y: number, pinned: boolean): void
  /** Shows (or hides) a colour per area id over the terrain's chunks (the area tool). */
  setAreaTint(on: boolean): void
  /**
   * Lays a colour over the ground: one per area id ('area'), red over impassable chunks ('impass'), over the cells
   * ground effects grow in ('effects': green where one of the ids `effects` grows, blue where another does), or none.
   */
  setChunkTint(mode: 'area' | 'impass' | 'effects' | null, effects?: Iterable<number>): void
  /** Shows the ground effects near the camera whatever the layer (showGroundEffects) says: edit mode's tool for them. */
  showToolEffects(on: boolean): void
  /** The ground effects near the camera are grown again where a tile's layers, effectCells, noEffect or heights changed. */
  refreshGroundEffects(): void
  /** The GroundEffectTexture ids the texture layers of the tiles on screen have. */
  groundEffectIds(): Set<number>
  /**
   * Edit mode's minimap tool: a picture of one tile from straight above (north up), size × size RGBA, top row first
   * (default 256). Moves the camera over the tile so everything on it loads; put it back with restoreCamera.
   * Resolves null when the map has no such tile or `cancelled` says stop.
   */
  renderMinimap(
    x: number,
    y: number,
    options?: {
      size?: number
      models?: boolean
      water?: boolean
      /** 'minimap' (default): even daylight and blue water, like the client's minimaps; 'view': the view's light. */
      light?: 'minimap' | 'view'
      cancelled?: () => boolean
    }
  ): Promise<Uint8Array | null>
  /** Puts the camera back where cameraState() said ([x, y, z, yaw, pitch]). */
  restoreCamera(state: number[]): void
  /** Colours one tile's chunks again after its area ids or impass flags changed. */
  retint(x: number, y: number): void
  /** The name of an AreaTable area ('' when unknown). */
  areaName(id: number): string
  /** The AreaTable id of the terrain chunk at a render position x, z (0: its tile is not loaded). */
  areaAt(x: number, z: number): number
  /** The areas the open map knows (AreaTable id → name). */
  readonly areaNames: Readonly<Record<number, string>>
  /** The open map's id (null: none). */
  readonly mapId: number | null
  /** Reads every loaded tile again from its file (drops unsaved terrain changes). */
  reloadTerrain(): void
  dispose(): void
}

/** What createTerrainEditor needs. */
export interface TerrainEditorOptions {
  view: WorldView
  /** The changes, tool or brush changed: update your panel. */
  onChange: () => void
  setStatus: (text: string, kind?: 'ok' | 'error' | 'busy') => void
}

/**
 * Edit mode's terrain editing on a world view: raise/lower, smooth and flatten brushes over the height grid
 * (tile borders kept equal), per-stroke undo and redo. Nothing touches the client: save() writes the changed
 * tiles to the Maps folder of the export folders (core.services.world.saveTerrain). Turn it on with
 * setActive(true, previousTool); the view's own tool comes back when it is turned off.
 */
export interface TerrainEditor {
  /**
   * The brush: raise / lower, smooth, flatten, stamp (presses `stampShape` in; Shift digs), holes (cut; Shift fills),
   * area (paints `areaId`), impass (MCNK flag 0x2; Shift clears), paint (lays down
   * `paintTexture`; Shift takes it away), effects (grows `groundEffect`; Shift erases), shade (vertex colours toward `shadeColor`; Shift back to neutral), shadow
   * (baked MCSH shadow by `shadowMode`; Shift lights), water (fills with `liquidType` at `waterLevel`; Shift dries),
   * objects, select (adds vertices to the selection; Shift takes them away), copy (Ctrl+click copies the ground under
   * the brush, a click pastes it).
   */
  tool:
    | 'raise'
    | 'smooth'
    | 'flatten'
    | 'stamp'
    | 'holes'
    | 'area'
    | 'impass'
    | 'paint'
    | 'effects'
    | 'shade'
    | 'shadow'
    | 'water'
    | 'objects'
    | 'light'
    | 'sky'
    | 'select'
    | 'copy'
  /** The Lights and Skybox tools (tool 'light', 'sky'): the map's Light.dbc lights, their LightIntBand colours and skies. */
  readonly lights: TerrainLightEditor
  /** The object tool (tool 'objects'): select, move, turn, add and delete placed models and WMOs. */
  readonly objects: TerrainObjectEditor
  /** A key pressed in edit mode: the object tool's (Delete, Escape, Ctrl+C, Ctrl+V, T, R). True when used. */
  key(e: KeyboardEvent): boolean
  /** The stamp's shape; 'image' is the picture given to setStampImage. */
  stampShape: 'cone' | 'dome' | 'mesa' | 'crater' | 'ridge' | 'ripples' | 'hills' | 'image'
  /** Uses a picture as the stamp (RGBA pixels as ImageData has them): brightness is height, transparent no change. */
  setStampImage(rgba: ArrayLike<number>, width: number, height: number, name?: string): void
  /** The name of the picture in use ('' when none). */
  readonly stampImageName: string
  /** The stamp's turn in degrees, and whether each stroke turns it at random first. */
  stampRotation: number
  stampRandomRotation: boolean
  /** 'once': each click presses the shape in, stampHeight yards at its brightest. 'hold': rises while held. */
  stampMode: 'once' | 'hold'
  stampHeight: number
  /** The shading colour, #rrggbb: #808080 changes nothing, lighter brightens, darker darkens. */
  shadeColor: string
  /** Paint shadow by hand, or bake it from the sun at the time of day shown. */
  shadowMode: 'paint' | 'bake'
  /** The LiquidType id the water brush fills with (0: the usual lake water, "Slow Water"). */
  waterType: number
  /** The water type in use (waterType, or the usual lake water when it is 0). */
  readonly liquidType: number
  /** The liquid types (LiquidType id → name). */
  readonly liquidNames: Readonly<Record<number, string>>
  /** The water's height (null: the water where the stroke starts, else the ground there). */
  waterLevel: number | null
  /** The texture the paint brush lays down (a path in the client's archives); null: none picked. */
  paintTexture: string | null
  /** How fast the paint brush works, 1–100. */
  paintFlow: number
  /** A chunk with four textures gives up its faintest for the new texture (else such chunks are left alone). */
  paintReplace: boolean
  /** What the last texture stroke couldn't do (chunks that already have four textures); '' when all of it. */
  readonly paintNotice: string
  /** Chooses the texture the paint brush lays down. */
  pickTexture(path: string): void
  /** The ground effect the effects brush grows (from core.services.world.groundEffects()); null: none picked. */
  readonly groundEffect: GroundEffect | null
  pickGroundEffect(effect: GroundEffect | null): void
  /** A chunk that grows four effects gives up its rarest for the picked one (else such chunks are left alone). */
  effectReplace: boolean
  /** An effects stroke keeps to the texture it starts on. */
  effectOnTexture: boolean
  /** Colours the cells ground effects grow in while the tool is picked. */
  effectCellsShown: boolean
  /** What the last effects stroke couldn't do (chunks that grow four other effects); '' when all of it. */
  readonly effectNotice: string
  /** The GroundEffectTexture ids the tiles on screen use. */
  readonly mapEffectIds: Set<number>
  /** Grows the picked effect on the whole tile (clear: takes them all off), or only where `texture` shows most. */
  fillTileEffects(clear?: boolean, texture?: string | null): boolean
  /** The terrain textures of the tiles on screen. */
  readonly mapTextures: string[]
  /** The area id the area brush paints (AreaTable). */
  areaId: number
  /** The areas the open map knows (AreaTable id → name). */
  readonly areaNames: Readonly<Record<number, string>>
  /** The area id under the pointer (0: none). */
  areaUnderPointer(): number
  /** inner: the share of the radius (0–1) at full strength before the falloff starts (hardness). */
  brush: { radius: number; falloff: 'smooth' | 'linear' | 'plateau' | 'sharp'; speed: number; inner?: number }
  flattenMode: 'both' | 'up' | 'down'
  /** The height flatten works to (null: the height where the stroke began). */
  flattenTarget: number | null
  /** Angled flatten: a ramp this many degrees steep (0: level), rising toward a compass direction (0 north, 90 east). */
  flattenAngle: number
  flattenDirection: number
  /** The texture brush sprays sprayRate dabs a second, each spraySize (0–1) of the brush, at random spots under it. */
  paintSpray: boolean
  sprayRate: number
  spraySize: number
  /** Sloped water: degrees, and the compass direction the surface rises toward. */
  waterAngle: number
  waterDirection: number
  /** The copy tool's paste: turn in degrees, and 'ground' (sits where pasted) or 'absolute' (the copied heights). */
  pasteRotation: number
  pasteMode: 'ground' | 'absolute'
  /** Ground was copied with the copy tool. */
  readonly hasClip: boolean
  /** The tile under the camera, or with the effects tool the one looked at (null: none loaded there); the whole-tile actions below work on it and throw otherwise. */
  readonly currentTile: { x: number; y: number } | null
  /** The view's time of day in minutes (the Lights tool's colours are shown at it). */
  timeOfDay: number
  /** The tool uses the brush (everything but objects and lights). */
  readonly brushTool: boolean
  /** Brush size up (1) or down (−1) a step, as the wheel and [ ] do; strengthenBrush the same for strength. */
  resizeBrush(steps: number): void
  strengthenBrush(steps: number): void
  /** Shows a line in the panel's status. */
  setStatus(text: string, kind?: 'ok' | 'error' | 'busy'): void
  /** Vertices selected with the select tool. */
  readonly selectionSize: number
  clearSelection(): void
  /** One undo step over the selected vertices: raise by yards, level to a height (null: their average), or smooth (0–1). */
  changeSelection(change: { raise: number } | { level: number | null } | { smooth: number }): void
  /** Holes (0: fill all), an area id, or impass (1/0) for every chunk of the tile. False: nothing changed. */
  setTileChunks(field: 'holes' | 'area' | 'impass', value: number): boolean
  /** Fills the tile with the water brush's liquid at waterLevel where the ground is lower, or dries it. */
  setTileWater(dry: boolean): boolean
  /** Gives all the tile's water the water brush's liquid, level, depth, fishing and fatigue. */
  applyTileWater(): boolean
  /** The depth in yards stored with filled water (how strong it looks); null: from the ground under it. */
  waterDepth: number | null
  /** The water brush leaves alone ground that is above the surface. */
  waterBelowGround: boolean
  /** Filled water can be fished in. */
  waterFishable: boolean
  /** Filled water is deep water: swimming in it tires (the fatigue bar). */
  waterFatigue: boolean
  /** The tile's textures, most used first. */
  tileTextures(): string[]
  /** A texture's ground effect (GroundEffectTexture id), MCLY animation bits and how many chunks have it. */
  layerOptions(path: string): { effect: number; animation: number; chunks: number }
  /** Swaps one texture for another over the tile. */
  swapTexture(from: string, to: string): boolean
  /** Covers the tile with one texture only. */
  clearTileTextures(path: string): boolean
  /** Sets a texture's ground effect and/or animation bits (0x40 on, speed << 3, direction 0–7) on the tile; null leaves one. */
  setLayerOptions(path: string, options: { effect?: number | null; animation?: number | null }): boolean
  /** Where a texture shows on the tile, as a 1024 × 1024 grey picture, and a file name for it. */
  weightMapImage(path: string): { image: GrayImage; name: string }
  /** Makes a texture show as a grey picture says (stretched to the tile). */
  applyWeightMap(path: string, image: GrayImage): { chunks: number; full: number }
  /** The tile's heights as a 257 × 257 16-bit grey picture, black `low` and white `high`. */
  heightmapImage(): { image: GrayImage; name: string; low: number; high: number }
  /** Sets the tile's heights from a grey picture, black `low` and white `high` (stretched to the tile). */
  applyHeightmap(image: GrayImage, low: number, high: number): boolean
  /** Deletes every model and WMO on the tile. */
  clearTileObjects(): boolean
  /** How many models and WMOs are hidden in the view. */
  readonly hiddenObjects: number
  readonly active: boolean
  setActive(on: boolean, viewTool: WorldView['tool']): void
  /** Strokes done and not undone. */
  readonly changeCount: number
  readonly canUndo: boolean
  readonly canRedo: boolean
  /** The tiles with unsaved changes, as y * 64 + x. */
  readonly dirtyTiles: number[]
  readonly busy: boolean
  undo(): void
  redo(): void
  /** Writes the edited tiles to the Maps export folder; throws with a readable message. */
  save(): Promise<{ folder: string; files: string[] } | null>
  /** Drops every unsaved change and reads the tiles again. */
  discard(): void
  dispose(): void
}

/**
 * Edit mode's object tool: the models (MDDF) and WMOs (MODF) of the terrain's ADTs. Each change is one undo step of
 * the terrain editor and is saved with it. New ones get a uniqueId above every one on the map
 * (core.services.world.newUniqueIds); spawns are never touched.
 */
export interface TerrainObjectEditor {
  /** The first selected placement (the one the panel shows). */
  readonly selection: { kind: 'doodad' | 'wmo'; uniqueId: number } | null
  /** Every selected placement (Ctrl+click adds, Ctrl+drag selects in a box). */
  readonly selections: readonly { kind: 'doodad' | 'wmo'; uniqueId: number }[]
  select(ref: { kind: 'doodad' | 'wmo'; uniqueId: number } | null): void
  setSelection(refs: readonly { kind: 'doodad' | 'wmo'; uniqueId: number }[]): void
  /** Adds a placement to the selection, or takes it away. */
  toggle(ref: { kind: 'doodad' | 'wmo'; uniqueId: number }): void
  /** The first selection's record (the first copy when a big WMO is listed in several tiles); count: how many are selected. */
  selected(): { record: AdtDoodad | AdtWmo; tile: { x: number; y: number }; copies: number; count: number } | null
  /** What Shift+click places (a path in the client's archives: .m2 or .wmo); null: none. */
  placeModel: string | null
  randomTurn: boolean
  /** New objects lean up to this many degrees each way at random (0: upright). */
  randomTilt: number
  /** New models' size (1: as made), and how much it varies at random (0–0.9, a share each way). */
  placeScale: number
  randomScale: number
  /** Dragging keeps objects at their height above the ground (off: at their height). */
  snapToGround: boolean
  /** Move, turn (all three axes for one, about the up axis for a group) or size (models). */
  gizmoMode: 'translate' | 'rotate' | 'scale'
  setGizmoMode(mode: 'translate' | 'rotate' | 'scale'): void
  /** Changes the selection: position (render space; the group moves with the first), rotation (degrees, as MDDF stores it), size, doodad and name set. */
  edit(change: {
    position?: [number, number, number]
    rotation?: [number, number, number]
    scale?: number
    doodadSet?: number
    nameSet?: number
  }): void
  dropToGround(): void
  /** Gives the selection another model (models a model, WMOs a WMO); how many changed. */
  replaceModel(path: string): number
  /** Hides the selection in the view (not saved), or shows every hidden one again. */
  hideSelected(): void
  showAll(): void
  readonly hasClipboard: boolean
  remove(): void
  copy(): void
  /** Puts a copy of what was copied on the ground under a screen point. */
  paste(clientX: number, clientY: number): Promise<void>
  /** Puts placeModel on the ground under a screen point. */
  place(clientX: number, clientY: number, path?: string | null): Promise<void>
}

/**
 * Edit mode's light editor: the open map's Light.dbc records (read with core.services.world.mapLights) and the
 * colour bands of their clear-weather LightParams. change() shows an edit in the view at once; save() writes
 * Light.dbc and LightIntBand.dbc to the DBC export folder.
 */
export interface TerrainLightEditor {
  /** The lights as edited (the global light first); change them inside change(). */
  lights: LightRecord[]
  /** LightParams id → its 18 bands, as edited. */
  bands: Record<number, LightColorBand[]>
  /** LightParams id → its sky model (null: none), as edited. */
  skies: Record<number, SkyModel | null>
  /** The selected light's sky model; with none selected, the whole map's (null: none). */
  readonly sky: SkyModel | null
  /** Every sky the map's lights have. */
  readonly mapSkies: SkyModel[]
  /** Gives the selected light (none: the whole map) a sky (core.services.world.skyModels()) or takes it away. */
  setSky(sky: SkyModel | null): void
  /**
   * Gives the selected light (none: the whole map) a preset's colours (core.services.world.lightPresets()) as a colour
   * set of its own, and its sky unless withSky is false.
   */
  applyPreset(preset: LightPreset, withSky?: boolean): void
  /** The selected light has exactly this preset's colours. */
  hasPreset(preset: LightPreset): boolean
  /** The local light whose sky shows where the camera is; null: the global light's. */
  strongestHere(): LightRecord | null
  /** Why a change to the selected light doesn't show where the camera is; empty: it does. */
  readonly outOfView: string
  /** Turns the camera to the sky, or back. */
  lookUp(): void
  /** Lets unsaved changes go; the lights are read again when they are shown next. */
  drop(): void
  /** The selected light's index in `lights` (−1: none). */
  selected: number
  readonly dirty: boolean
  readonly mapId: number | null
  select(index: number): void
  /** Runs a change to lights or bands and shows it. */
  change(fn: () => void): void
  /** A new local light at a render position. */
  add(at: { x: number; y: number; z: number }): void
  remove(): void
  /** Reads the open map's lights again (drops unsaved light changes). */
  load(): Promise<void>
  /** Writes the files; writeDbcFolder when the export folder is the DBC folder (ask first). */
  save(writeDbcFolder?: boolean): Promise<string[] | null>
  /** The next click on the map adds a light there, or moves the selected one there (null: neither). */
  placing: 'add' | 'move' | null
  /** Colour sets made by ownColours or add (new LightParams id → the one copied); Save writes them. */
  readonly copies: Record<number, number>
  /** Gives the selected light a copy of its colours (a new LightParams id). */
  ownColours(): void
  /** How many lights use the selected light's colours. */
  readonly sharedBy: number
  readonly canUndo: boolean
  readonly canRedo: boolean
  undo(): void
  redo(): void
  /** Flies the camera to a light (the selected one by default). */
  goTo(index?: number): void
  /** The selected light's colour `band` (0–17) at a time in half-minutes, set (a key there, or a new one). */
  setColorAt(band: number, time: number, color: number): void
  /** The key of a band within 20 minutes of a time (−1: none). */
  keyAt(band: number, time: number): number
  removeKeyAt(band: number, time: number): void
  /** A band of the selected light's colours (null: none). */
  selectedBand(band: number): LightColorBand | null
}

/**
 * Edit mode's panels: a tool strip down the left edge, the picked tool's settings beside it (`el`), a right panel with
 * the texture and model browsers, a light's colours and whole-tile actions (`side`), and Undo, Redo, Discard, Save,
 * Add tiles and Minimap for the map toolbar (`actions`). Put each on the page; they show only in edit mode.
 */
export interface TerrainPanel {
  /** The picked tool's settings (the left panel). */
  readonly el: HTMLElement
  /** The tool strip. */
  readonly strip: HTMLElement
  /** The right panel (hidden when the tool has nothing for it). */
  readonly side: HTMLElement
  /** Undo, Redo, Discard, Save, Add tiles and Minimap buttons. */
  readonly actions: HTMLElement
  refresh(): void
  setStatus(text: string, kind?: 'ok' | 'error' | 'busy' | ''): void
}

/** What createMapEditor needs. */
export interface MapEditorOptions {
  view: WorldView
  /** The open map's id (null: none). */
  mapId: () => number | null
  /** The changes or the mode changed: update your header and panel. */
  onChange: () => void
  /** The selected spawn's values changed (dragged…): show them again. */
  onEdited: () => void
  setStatus: (text: string, kind?: 'ok' | 'error' | 'busy') => void
}

/**
 * The Editor core plugin's editing tools, as a piece to build an editor from: spawn, move, turn, scale and
 * delete creatures and game objects, draw waypoint paths, undo and redo. Install it on a WorldView with
 * `view.tool = editor`. Changes stay here (and show in the view) until save() writes them in one transaction.
 */
export interface MapEditor {
  /** A template being spawned: each click on the ground puts one down. */
  placing: SpawnTemplate | null
  /** Clicks on the ground add waypoints to the selected creature's path. */
  addingPoints: boolean
  gizmoMode: 'translate' | 'rotate' | 'scale'
  setGizmoMode(mode: 'translate' | 'rotate' | 'scale'): void
  /** Puts the gizmo on the selection (call after selecting). */
  syncGizmo(): void
  readonly changeCount: number
  isDirty(): boolean
  readonly saving: boolean
  /** Stops placing and adding points (Esc); true when there was something to stop. */
  stopTool(): boolean
  startPlacing(template: SpawnTemplate): void
  /** The details of a spawn that isn't in the database yet. */
  localDetails(o: MapObject): ObjectDetails | null
  /** Changes a spawn's values (position, orientation, respawn time, phase, movement…). */
  edit(o: MapObject, patch: Partial<SpawnEdit>): void
  spawn(template: SpawnTemplate, at: { x: number; y: number; z: number }): MapObject
  remove(o: MapObject): void
  /** The info panel's editable sections for a spawn; wrap it to add your own. */
  sections(o: MapObject, d: ObjectDetails): HTMLElement[]
  pointsOf(o: MapObject): WaypointEdit[]
  addPath(o: MapObject): void
  removePath(o: MapObject): void
  addPoint(o: MapObject, at: { x: number; y: number; z: number }, fromTemplate: boolean): void
  movePoint(o: MapObject, index: number, at: { x: number; y: number; z: number }, fromTemplate: boolean): void
  editPoint(o: MapObject, index: number, patch: Partial<WaypointEdit>, fromTemplate: boolean): void
  deletePoint(o: MapObject, index: number, fromTemplate: boolean): void
  scaleOf(entry: number): number
  setScale(entry: number, scale: number): void
  /** Writes every change in one transaction; false when it failed (the status says why). */
  save(): Promise<boolean>
  /** Drops every change and reads the spawns again. */
  discard(): Promise<void>
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly undoLabel: string | null
  readonly redoLabel: string | null
  undo(): boolean
  redo(): boolean
  history(): { label: string; at: number; undone: boolean }[]
  /** Jumps to a step of history() (undoing or redoing up to it). */
  goTo(index: number): void
  /** The editor's tool hooks for WorldView.tool. */
  down(e: PointerEvent): boolean
  move(e: PointerEvent): void
  up(e: PointerEvent): void
  click(e: PointerEvent): boolean
  /** Something of the tool’s that can be grabbed is at a client position (the cursor shows it). */
  hot?(clientX: number, clientY: number): boolean
}

/** The panel at the right of the Editor: the selected creature or game object, its template and movement. */
export interface MapInfoPanel {
  readonly el: HTMLElement
  /** Shows an object (null hides the panel); its details are read from the database. */
  show(o: MapObject | null): void
  refresh(): void
  setFollowing(on: boolean): void
  dispose(): void
}

/** The entity tray at the left of the Editor: creature and game object templates as model previews to drag into the world. */
export interface SpawnTray {
  readonly el: HTMLElement
  readonly open: boolean
  setOpen(open: boolean): void
  dispose(): void
}

export interface UiApi {
  /** Builds an element, with functions for on* attributes (onclick: fn). */
  createElement: ElementBuilder
  /** An icon as an SVG element. */
  icon(name: IconName): Element
  /** The icon names for pages, menu items, tabs and buttons. */
  readonly iconNames: readonly string[]

  /** A dialog with the given buttons; resolves with the button pressed and the form's values. */
  showDialog(options: DialogOptions): Promise<DialogResult>
  /** Asks a yes/no question; true when confirmed. */
  showConfirm(message: string, options?: ConfirmOptions): Promise<boolean>
  showToast(message: string, kind?: 'info' | 'success' | 'error'): void
  /** The app's "unsaved changes" question for `what` (e.g. 'Vendor 123'). */
  confirmUnsavedChanges(what: string): Promise<UnsavedChangesChoice>

  /** Fills a slot of the app's UI every time it's shown. */
  addToSlot<S extends SlotName>(
    slot: S,
    render: (box: HTMLElement, context: SlotContexts[S]) => void | Dispose
  ): Dispose
  /**
   * A "back to the top" button for a long scrolling list, put at the end of `into` (the list's footer or toolbar; use a
   * flex row). It is invisible while the list is near the top and shows once it is scrolled down.
   */
  addScrollTop(scroller: HTMLElement, into: HTMLElement): void
  /** A stylesheet from the plugin's folder, for as long as the plugin runs. */
  addStylesheet(path: string): Dispose
  /**
   * The theme ('dark' or 'light') and accent colour (#rrggbb) the app is showing now. A plugin's own
   * styles should use the app's CSS variables (var(--bg-panel), var(--text), var(--accent)…): they
   * follow both.
   */
  getAppearance(): AppearanceSettings
  /** Calls back when the theme or accent colour changes (Settings → Appearance), until the plugin stops. */
  onAppearanceChange(handler: (appearance: AppearanceSettings) => void): Dispose

  /** A page header like the app's: icon, title, then anything on the right. */
  pageHeader(title: string, options?: { icon?: IconName; actions?: Node[] }): HTMLElement
  /** A coloured box with a message: 'warning', 'error' or 'ok'. */
  callout(kind: 'warning' | 'error' | 'ok', ...content: (string | Node)[]): HTMLElement
  /** An (i) icon: hover shows `text`, a click opens it in a dialog. Blank lines split paragraphs. */
  infoTip(title: string, text: string): HTMLElement
  /** A folder path box with a Browse… button. */
  folderInput(options: FolderInputOptions): { input: HTMLInputElement; el: HTMLElement }
  /** A tab bar like the editors'. */
  createTabs(items: TabItem[], onSelect: (id: string) => void): TabBar
  /** The app's control for one column (number, select, flags, ref with search…), outside a record editor. */
  createField(
    field: FieldDef,
    binding: FieldBinding,
    options?: { compact?: boolean; onChange?: () => void }
  ): FieldControl
  /** The app's 3D model view. */
  createModelViewer(): ModelViewer
  /** The app's 3D world view (the map). See WorldView. */
  createWorldView(): WorldView
  /** The Editor's editing tools on a world view (spawning, gizmo, waypoints, undo). See MapEditor. */
  createMapEditor(options: MapEditorOptions): MapEditor
  /** Edit mode's terrain editor on a world view. See TerrainEditor. */
  createTerrainEditor(options: TerrainEditorOptions): TerrainEditor
  /** Its panel; `save`, `discard`, `addTiles` and `minimap` (those two buttons shown when given) are called by the buttons. */
  createTerrainPanel(
    editor: TerrainEditor,
    actions: { save: () => void; discard: () => void; addTiles?: () => void; minimap?: () => void }
  ): TerrainPanel
  /** Edit mode's Minimap dialog for an opened map: picks tiles, draws them with the view and writes them. */
  minimapDialog(view: WorldView, mapId: number, mapName: string): Promise<void>
  /** The map creation wizard (the Editor's New map button): resolves once the files are written, or null when cancelled. */
  newMapDialog(): Promise<NewMapResult | null>
  /** The new-map form on its own (the Maps page shows it): put `el` in a page; `create()` writes the map's files. */
  newMapForm(): Promise<{ el: HTMLElement; create(): Promise<NewMapResult> }>
  /** Edit mode's Add tiles dialog for an opened map (its id, name, WDT tile flags and the ground texture to start with). */
  addTilesDialog(map: { id: number; name: string; tiles: Uint8Array; texture?: string }): Promise<NewMapResult | null>
  /** The Editor's info panel for the selected object. */
  createMapInfoPanel(options: {
    view: WorldView
    editor?: MapEditor
    mapId: () => number | null
    /** Section names folded shut, and a call to keep them. */
    folded: Set<string>
    onFold: (folded: Set<string>) => void
    onCopied: (text: string) => void
  }): MapInfoPanel
  /** The Editor's entity tray. Dropping a tile on the view: read it with readSpawnDrag. */
  createSpawnTray(options?: {
    open?: boolean
    onToggle?: (open: boolean) => void
    onResize?: (width: number, final: boolean) => void
  }): SpawnTray
  /** What a tile of the entity tray carries when dropped (null: not a tray tile). */
  readSpawnDrag(data: DataTransfer | null): { kind: 'creature' | 'gameobject'; entry: number } | null
  /** An item's in-game tooltip from its item_template row (spells, set and icon read from the client). */
  itemTooltip(template: Row): Promise<HTMLElement>
  /** A creature's in-game tooltip from its creature_template row. */
  creatureTooltip(template: Row): Promise<HTMLElement>
  /** A spell icon (SpellIcon.dbc id) drawn on a canvas. */
  spellIcon(id: number, size?: number): HTMLCanvasElement
  /** The app's spell icon picker; null when cancelled. */
  pickSpellIcon(current: number): Promise<number | null>
}

// ── Pages (core.pages) and editors (core.editors) ───────────────────────

export interface PagesApi {
  /** A page of its own under Plugins in the sidebar. */
  register(def: PageDef): Dispose
  /** A whole record editor page like the app's own. */
  registerRecordEditor<R = any>(def: RecordEditorDef<R>): Dispose
  /** A sidebar item that runs a function instead of opening a page. */
  registerMenuItem(def: MenuItemDef): Dispose
  /** Content for a window of its own (openWindow({ view })). */
  registerView(def: ViewDef): Dispose
  /** Opens a page, optionally at a record (asks about unsaved changes first). */
  open(pageId: string, args?: PageArgs): void
  /** Opens a view or page in a window of its own. */
  openWindow(options: WindowOptions): Promise<void>
  /** The id of the page that's open. */
  current(): string
  /** Every page in the sidebar now, the app's and the plugins'. */
  list(): PageInfo[]
  /** Runs every time a page opens ('*': any page), after it has drawn: change it as you like. */
  onOpen(pageId: string, handler: (root: HTMLElement, pageId: string) => void | Dispose): Dispose
}

/** A top-level Items tab. The host supplies the draft editor, preview and transactional insert. */
export interface ItemSeriesDef {
  label: string
  description: string
  count: number
  /** Optional editable percentage applied between successive entries. */
  defaultIncrease?: number
  /** An editable prefix pattern. An empty string turns the prefix off. */
  defaultPrefix?: string
  generate(base: Row, increase?: number, prefix?: string): Row[]
}

export interface ItemModifierDef {
  label: string
  fields: { column: string; label: string; group: string; typeColumn?: string }[]
  scale(column: string, value: number, percent: number): number
}

export interface EditorsApi {
  addItemModifier(def: ItemModifierDef): Dispose
  addItemSeries(def: ItemSeriesDef): Dispose
  addTab<R = any>(pageId: RecordPageId, tab: TabDef<R>): Dispose
  /** A button in the editor's header. */
  addButton<R = any>(pageId: RecordPageId, button: ButtonDef<R>): Dispose
  /** Runs after every change: its issues show above the editor, errors block Save. */
  addValidator<R = any>(pageId: RecordPageId, validate: (record: R) => ValidationResult): Dispose
  /** Runs before every save: change the record, or throw to stop the save with a message. */
  onBeforeSave<R = any>(pageId: RecordPageId, hook: (record: R) => void | R | Promise<void | R>): Dispose
  onAfterSave<R = any>(pageId: RecordPageId, hook: (record: R) => void | Promise<void>): Dispose
  /** Text on the right of each list row (null for none). */
  addListColumn(pageId: RecordPageId, text: (row: ListRow) => string | null | undefined): Dispose
}

// ── Data ────────────────────────────────────────────────────────────────

export interface QueryOptions {
  /** 'world' (default) or 'dbc' (the DBC database, Settings → MySQL). */
  database?: 'world' | 'dbc'
}

/** [query, params]: a statement of a transaction. */
export type SqlStatement = [query: string, params?: unknown[]] | (string | unknown[])[]

/** Values for the {tokens} in a named statement: column lists, table names… */
export type QueryTokens = Record<string, string | number>

export interface NamedQueryOptions extends QueryOptions {
  /** Fills {token}s in the statement (the ? parameters are for values). */
  tokens?: QueryTokens
}

/** [name, params, tokens]: a named statement of a transaction. */
export type NamedStatement = [name: string, params?: unknown[], tokens?: QueryTokens]

/**
 * The plugin's own SQL, kept out of the code: statements by name in the files of its queries
 * folder, one file per server (a "query set"). The set in use is picked in Settings → Plugin
 * Query Sets; a statement it leaves out comes from the plugin's default set, so a set for another
 * server only holds the ones that differ. Results are the same as core.database.query.
 */
export interface NamedQueriesApi {
  /** Runs the statement called `name` (params fill its ?s in order, options.tokens its {tokens}). */
  run(name: string, params?: unknown[], options?: NamedQueryOptions): Promise<any>
  /** Several named statements in one transaction: all or nothing. Resolves to each one's result. */
  transaction(statements: NamedStatement[], options?: QueryOptions): Promise<any[]>
}

/** Raw SQL. SELECTs resolve to rows; other statements to { affectedRows, insertId }. */
export interface DatabaseApi {
  /** Named statements from the plugin's query sets: the way to write SQL that other servers can swap. */
  queries: NamedQueriesApi
  query(sql: string, params?: unknown[], options?: QueryOptions): Promise<any>
  /** Several statements in one transaction: all or nothing. Resolves to each one's result. */
  transaction(statements: SqlStatement[], options?: QueryOptions): Promise<any[]>
}

export interface LookupsApi {
  /** An id's name (null when it doesn't exist). */
  getName(kind: LookupKind, id: number | string): Promise<string | null>
  search(kind: LookupKind, query: string): Promise<LookupResult[]>
  /** The app's search dialog; null when cancelled. */
  pick(kind: LookupKind): Promise<LookupResult | null>
  /**
   * The same dialog for adding many at once: rows are ticked (click, Shift+click for a range), a pasted list of ids
   * ("2488 2489 2490-2495") ticks them all, and the ticks stay while you search and filter. Resolves what is ticked,
   * in the order it was ticked; null when cancelled. `have` marks ids the list already has; `noun` is for the
   * button ("Add 3 items").
   */
  pickMany(
    kind: LookupKind,
    options?: { have?: (id: number | string) => boolean; noun?: string }
  ): Promise<LookupResult[] | null>
  /** Forgets cached names (of one kind, or all), after writing records yourself. */
  invalidate(kind?: LookupKind): void
}

/** Building rows and tables like the app's own (src/shared/schema.ts). */
/** What a plugin changes in a table's definition. Applied in this order: remove, change, add, key. */
export interface TablePatch {
  /** Columns the table no longer has in this version. */
  remove?: string[]
  /** Columns to relabel or re-type: { quality: { label: 'Rarity' } }. */
  change?: Record<string, Partial<FieldDef>>
  /** Columns this version has (a column that is already defined is replaced). */
  add?: FieldDef[]
  /** Insert the added columns after this one (default: at the end). */
  after?: string
  /** The primary key, when this version's differs. */
  key?: string[]
}

/** What a plugin changes in a value list. */
export interface EnumPatch {
  replace?: Option[]
  remove?: (number | string)[]
  /** Values to add; one that exists is replaced. */
  add?: Option[]
}

export interface SchemaApi {
  /** One column: column('maxcount', 'Max count', 'u8', 0, { hint: '…' }). */
  column(column: string, label: string, type: ColumnType, defaultValue: Value, extra?: Partial<FieldDef>): FieldDef
  /** A table: its name, primary key columns and fields. */
  table(name: string, key: string[], fields: FieldDef[]): TableDef
  /** A value list for select and flags controls, from [value, label, hint?] rows. */
  optionList(entries: [value: number | string, label: string, hint?: string][]): Option[]
  /** A row of the table's default values. */
  defaultRow(table: TableDef): Row
  /** Every error in a row, by column. */
  validateRow(table: TableDef, row: Row): Record<string, string>
  /** A value as a number (0 when it isn't one) or text ('' when it isn't text). */
  toNumber(value: Value | undefined): number
  toText(value: Value | undefined): string
  /**
   * Changes a table's definition for as long as the plugin runs (a game version's columns): the editors, validation and
   * field controls follow. Columns it adds that no tab places are listed under "Other columns" with their label and control.
   * `table` is the SQL name ('creature_template'); core.schema.tables lists what the app defines.
   */
  override(table: string, patch: TablePatch): Dispose
  /** Changes a value list ('item.QUALITY': see core.schema.enums) for as long as the plugin runs. */
  overrideEnum(list: string, patch: EnumPatch): Dispose
  /** The SQL names of the tables override() accepts. */
  overridableTables(): string[]
  /** The names of the value lists overrideEnum() accepts. */
  overridableEnums(): string[]
  /** The app's table definitions, by folder of src/shared: tables.creature.creatureTemplate… */
  readonly tables: Record<string, Record<string, any>>
  /** The app's value lists: enums.item.QUALITY… */
  readonly enums: Record<string, Record<string, any>>
}

/**
 * The pieces the app's tools share. No tool uses another tool's code: each asks for the piece by
 * name, so any one can be replaced (or wrapped) by a plugin and every tool that uses it follows.
 *
 *  giverQuestsTab(options)       the Quests tab of a creature / game object editor
 *  giverQuestRows(count, kind)   the Delete dialog's note about those rows
 *  itemPreview()                 the tooltip + 3D preview beside an item editor
 *  gameObjectPreview()           the same for a game object
 *  lootGrid(ctx, title?)         the loot rows grid
 *  lootIssues(record, kind, o?)  the loot checks
 *  worldView()                   a 3D world view
 *  mapEditor(options)            the map editor on a world view
 *  mapInfoPanel(options)         the selected-spawn panel
 *  spawnTray(open, onToggle, onResize?)  the tray of spawns to drag onto the map
 *  readSpawnDrag(event.dataTransfer)     what a tray drag carries
 *  terrainEditor(options)        the terrain editor of edit mode (see TerrainEditor)
 *  terrainPanel(editor, actions) the terrain tools' panel
 *  recordIndex(name)             the in-memory list of a table (see IndexesApi)
 */
export type ProviderName =
  | 'giverQuestsTab'
  | 'giverQuestRows'
  | 'itemPreview'
  | 'gameObjectPreview'
  | 'lootGrid'
  | 'lootIssues'
  | 'worldView'
  | 'mapEditor'
  | 'mapInfoPanel'
  | 'spawnTray'
  | 'readSpawnDrag'
  | 'terrainEditor'
  | 'terrainPanel'
  | 'recordIndex'

export interface ProvidersApi {
  /** Every provider name. */
  names(): ProviderName[]
  /** The piece as it is now (this plugin's and every other plugin's replacements included). */
  get(name: ProviderName): (...args: any[]) => any
  /**
   * Puts your piece on top. `make` gets the piece below (the app's own, or an earlier plugin's) and returns
   * the one to use: call `below` to wrap it, ignore it to replace it. Taken off again when the plugin stops.
   */
  replace(name: ProviderName, make: (below: (...args: any[]) => any) => (...args: any[]) => any): Dispose
}

/** A table's rows kept in memory (what the lists of the app's editors are drawn from). */
export interface RecordIndexApi<T = { entry: number; name: string; [key: string]: unknown }> {
  items(): readonly T[]
  error(): string | null
  isLoading(): boolean
  load(force?: boolean): Promise<void>
  upsert(item: T): void
  remove(entry: number): void
  /** Called whenever the rows or the loading state change. Returns the function that stops it. */
  subscribe(listener: () => void): () => void
}

export interface IndexesApi {
  /** 'creatures' | 'items' | 'gameobjects' | 'quests' | 'titles' | 'professions' | 'spells' | 'npcText' | 'vendors'. */
  get(name: string): RecordIndexApi
}

/**
 * Engine modules (plugin.json "engine"): an ES module (.mjs) run in the main process and in every world worker thread, exporting
 * install(engine). It replaces or wraps the pieces of the app that know a game version's file formats. Each piece has the app's
 * 3.3.5 default; the newest layer wins and `below` is the one under it. A game version plugin's module is installed while its
 * version is selected, any other plugin's while it is on.
 *
 *   export function install(engine) {
 *     engine.replace('dbc.definitions', (below) => () => [...below(), ...mopDefinitions(engine.base.expandDbcMeta)])
 *     engine.replace('client.files', () => (clientPath) => new CascFiles(clientPath()))
 *     engine.schema.override('item_template', { add: [...] })
 *     return () => {}   // optional cleanup
 *   }
 */
export interface EngineDbcDefinition {
  /** "Spell.dbc". */
  file: string
  /** Table name in the DBC database: lower case. */
  table: string
  /** Columns in file order: uint32, int32, float, string (an offset into the string block), int16, uint16, int8, uint8. */
  columns: { name: string; type: string }[]
  /** Size of one record in the file, in bytes. */
  recordSize: number
  primaryKey: string[]
  uniqueKeys: string[][]
  orderBy: { name: string; descending: boolean }[]
}

/** What a DBC reader gives (field numbers are the file's 4-byte fields; a reader of another format maps them). */
export interface EngineDbcReader {
  readonly path: string
  readonly records: number
  readonly fields: number
  uint(record: number, field: number): number
  float(record: number, field: number): number
  string(record: number, field: number): string
  localized(record: number, field: number): string
}

/** The client's files: every file of its Data folder, through its archives in load order (MPQ, CASC, a folder…). */
export interface EngineClientFiles {
  has(file: string): boolean
  /** The file, or null. */
  read(file: string): Uint8Array | null
  /** How many archives are open. */
  count(): number
  /** Archives that could not be opened. */
  problems(): string[]
  close(): void
}

export interface EnginePieces {
  /** () → every DBC definition (file layout): add another version's, or replace them. */
  'dbc.definitions': () => EngineDbcDefinition[]
  /** (path) → a DBC file on disk. */
  'dbc.open': (path: string) => EngineDbcReader
  /** (data, path) → a DBC file in memory (read from an archive). */
  'dbc.from': (data: Uint8Array, path: string) => EngineDbcReader
  /** (data, definition) → { rows: (number|string)[][], problems: string[] }: the import of a DBC file into MySQL. */
  'dbc.parse': (data: Uint8Array, def: EngineDbcDefinition) => { rows: (number | string)[][]; problems: string[] }
  /** (definition, rows) → the bytes of a DBC file: the export. */
  'dbc.build': (def: EngineDbcDefinition, rows: (number | string)[][]) => Uint8Array
  /** (clientPath) → the client's files. */
  'client.files': (clientPath: () => string) => EngineClientFiles
  /**
   * (job, clientPath) → what a world worker reads for the map: job.kind 'tile' (an ADT: terrain, doodads, WMOs), 'model' (an M2),
   * 'wmo', 'texture', 'liquid', 'areas'. The results are the shapes of the Editor's own (TerrainTile, M2Model, WorldWmo… in the types
   * of src/shared), so a reader of another version's files feeds the same renderer.
   */
  'world.run': (job: { kind: string; [key: string]: unknown }, clientPath: string) => unknown
}

export interface EngineModuleContext {
  /** The plugin's id and folder. */
  plugin: string
  folder: string
  /** Puts `make(below)` on top of a piece; returns what takes it off (done for you when the plugin stops). */
  replace<N extends keyof EnginePieces>(name: N, make: (below: EnginePieces[N]) => EnginePieces[N]): () => void
  use<N extends keyof EnginePieces>(name: N): EnginePieces[N]
  /** The same table and value list patches as core.schema.override, for the main process (validation, the SQL that is written). */
  schema: {
    override(table: string, patch: TablePatch): () => void
    overrideEnum(list: string, patch: EnumPatch): () => void
  }
  /** The app's own readers, to build on: the MPQ archive reader, DBCTool meta expansion, the WDBC codec. */
  base: {
    MpqArchive: new (path: string) => { read(file: string): Uint8Array | null | undefined; close(): void }
    expandDbcMeta(meta: unknown): EngineDbcDefinition
    parseWdbc: EnginePieces['dbc.parse']
    buildWdbc: EnginePieces['dbc.build']
  }
  /** Writes to the plugin's log file (in a world worker: only to the terminal). */
  log(...values: unknown[]): void
}

/** The game version the app is set up for (Settings → Game Version). A plugin with "gameVersion" in plugin.json is one of the choices. */
export interface VersionsApi {
  /** The selected version's id: '' for TrinityCore 3.3.5, 'azerothcore' for AzerothCore 3.3.5 (both built in), or a game version plugin's. */
  current(): string
  /** The game versions to choose from: the built-in ones (`plugin` is '') and those of the plugins that are on and declare one. */
  list(): { id: string; name: string; plugin: string }[]
  /**
   * Runs `run` while this plugin's own version is selected (now, if it is) and undoes what it returns when another is picked or
   * the plugin stops: the place for core.schema.override, core.providers.replace and anything else that makes up the version.
   * Only for a plugin with "gameVersion" in plugin.json.
   */
  whenSelected(run: () => void | Dispose): Dispose
  /** Called when another version is picked. */
  onChange(fn: (id: string) => void): Dispose
}

export interface LootApi {
  /** The app's loot checks (LootMgr rules) for loot rows: chances, groups, references, duplicates. */
  validate(
    record: { entry: number; rows: Row[] },
    kind: LootTableId,
    options?: { tab?: string; allowEmpty?: boolean }
  ): Issue[]
}

/** One setting a plugin declares: it gets a control on the Settings page and its value is kept in settings.json. */
export type SettingField = {
  /** Letters, digits, dots, dashes and underscores. The value is read and written by this key. */
  key: string
  label: string
  /** Shown behind the (i) icon on the Settings page. */
  description?: string
  /** Fields with the same group are listed under that heading. */
  group?: string
} & (
  | { type: 'text'; default: string; placeholder?: string; multiline?: boolean }
  | { type: 'password'; default?: string }
  | { type: 'number'; default: number; min?: number; max?: number; step?: number }
  | { type: 'bool'; default: boolean }
  | { type: 'select'; default: string | number; options: { value: string | number; label: string }[] }
  | { type: 'folder'; default?: string }
  | { type: 'color'; default: string }
)

/** A setting's value. */
export type SettingsValue = string | number | boolean | null

/** The app's own settings (core.settings.app): the same object as settings.json's sections. */
export interface AppSettingsApi {
  /** Every section of settings.json (mysql, clientData, exports, appearance, mapView, list sorts…) except the plugins'. */
  get(): Promise<import('./settings').Settings>
  /** Replaces one section (its keys are checked like the Settings page does); resolves with all settings. */
  update<K extends import('./settings').SettingsSection>(
    section: K,
    value: import('./settings').Settings[K]
  ): Promise<import('./settings').Settings>
  /** Calls back after any settings change made in the app (the Settings page, another plugin), until the plugin stops. */
  onChange(handler: (settings: import('./settings').Settings) => void): Dispose
}

/**
 * The plugin's settings. Declare them here or in plugin.json ("settings": [...]) and they appear on the
 * Settings page under the plugin's name, saved with the rest in settings.json (pluginSettings.<id>), so
 * every copy of the app keeps its own. Declared settings disappear from the page when the plugin is off;
 * their values stay in the file.
 */
export interface SettingsApi {
  /** Adds settings to the Settings page (plugin.json's "settings" are added for you). */
  define(fields: SettingField[]): Dispose
  /** The saved value of a declared setting, or its default. */
  get<T extends SettingsValue = SettingsValue>(key: string): T
  /** Every declared setting's value by key. */
  getAll(): Record<string, SettingsValue>
  /** Saves a value now (the Settings page shows it); checked against the field's type. */
  set(key: string, value: SettingsValue): Promise<void>
  /** Calls back when a value changes (key set here or saved on the Settings page), until the plugin stops. */
  onChange(handler: (key: string, value: SettingsValue) => void): Dispose
  /** Another plugin's saved values (read only), e.g. a core plugin's: 'editor'. */
  of(pluginId: string): Record<string, SettingsValue>
  /** The app's own settings: connection, folders, appearance… everything the Settings page edits. */
  readonly app: AppSettingsApi
}

export interface StorageApi {
  /** What the plugin stored (its own JSON file in the app's data folder), or `fallback`. */
  get<T>(fallback: T): Promise<T>
  set(value: unknown): Promise<void>
}

/** Files in the plugin's own folder. */
export interface FilesApi {
  url(path: string): string
  readText(path: string): Promise<string>
  readJson<T = any>(path: string): Promise<T>
  writeText(path: string, text: string): Promise<void>
}

export interface EventsApi {
  /** App events: 'page:open' ({ pageId }), 'record:saved' ({ pageId, entry }), and any a plugin emits. */
  on(event: string, handler: (data: any) => void): Dispose
  /** Sends an event to every plugin in every window. */
  emit(event: string, data?: unknown): void
}

/** The three kinds of entry a log file gets. Values can be anything: errors are written with their stack, objects as JSON. */
export interface LogWriter {
  info(...values: unknown[]): void
  warn(...values: unknown[]): void
  error(...values: unknown[]): void
}

/**
 * Log files, in the logs folder next to the app. The plugin's own log is `logs/plugins/<id>.log`: info, warn and error
 * write to it, to the plugin's log on the Plugins page and to the developer console. Its errors are in the app's log
 * (`logs/OathForge.log`) too. A file that reaches 5 MB is kept as `.1.log` (the one before as `.2.log`) and a new one is
 * started.
 */
export interface LoggerApi {
  /** Writes to the plugin's log. */
  info(...values: unknown[]): void
  /** Something that isn't right but doesn't stop the plugin. */
  warn(...values: unknown[]): void
  /** Something that failed: in the plugin's log and in the app's. Give it the error itself, so its stack is there too. */
  error(...values: unknown[]): void
  /**
   * Another log file of the plugin's own, `logs/plugins/<id>.<name>.log`, made when something is first written to it (an
   * import's report, a trace…). The name: a letter, then letters, digits, dashes and underscores.
   */
  file(name: string): LogWriter
  /** The app's own log, `logs/OathForge.log`: the entries are marked with the plugin's id. */
  readonly app: LogWriter
  /** Opens the logs folder in Explorer. */
  openFolder(): Promise<void>
}

export interface UtilsApi {
  debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void
  /** A readable message from anything thrown. */
  errorMessage(err: unknown): string
  /** Copper as gold, silver and copper: "1g 20s 5c". */
  formatMoney(copper: number): string
}

/** The global `core`. */
export interface PluginApi {
  /** The running Oath Forge release, from package.json. */
  readonly appVersion: string
  readonly plugin: PluginInfo

  /** Sidebar pages, record editor pages, menu items, windows and navigation. */
  readonly pages: PagesApi
  /** Tabs, buttons, validators, save hooks and list columns on any record editor. */
  readonly editors: EditorsApi
  /** Dialogs, toasts, slots, stylesheets and the app's own controls. */
  readonly ui: UiApi

  /**
   * Everything the app's own pages call, the same way: services.creatures.load(30),
   * services.items.save(record), services.world.maps(), services.settings.get()…
   */
  readonly services: Api
  /** Raw SQL on the world and DBC databases. */
  readonly database: DatabaseApi
  readonly lookups: LookupsApi
  readonly schema: SchemaApi
  readonly loot: LootApi
  /** The game version: which one is selected, and what runs while yours is. */
  readonly versions: VersionsApi
  /** Replace or wrap the pieces the app's tools share (a quest tab, a preview, the map editor…). */
  readonly providers: ProvidersApi
  /** The in-memory lists of the app's tables. */
  readonly indexes: IndexesApi
  /** The plugin's own saved data. */
  readonly storage: StorageApi
  /** The plugin's settings (on the Settings page, in settings.json) and the app's own. */
  readonly settings: SettingsApi
  readonly files: FilesApi
  /** The plugin's node script (plugin.json "node"). */
  readonly nodeScript: {
    invoke<T = any>(name: string, ...args: unknown[]): Promise<T>
  }
  readonly events: EventsApi
  readonly logger: LoggerApi
  readonly utils: UtilsApi

  /** Runs when the plugin stops (turned off, reloaded, app closing): clear timers and the like. */
  onDeactivate(fn: () => void): void
}

/** What the node script (plugin.json "node") gets in start(context). */
export interface NodeContext {
  id: string
  /** The plugin's folder. */
  folder: string
  /** A function the page can call with core.nodeScript.invoke(name, ...args). */
  handle(name: string, fn: (...args: any[]) => unknown): void
  /** Raw SQL, as core.database.query. */
  query(sql: string, params?: unknown[], options?: QueryOptions): Promise<any>
  /** Named statements, as core.database.queries. */
  queries: NamedQueriesApi
  /** The plugin's settings as saved on the Settings page (or its plugin.json default, or `fallback`), and the app's own. */
  settings: {
    get<T extends SettingsValue = SettingsValue>(key: string, fallback?: T): T
    /** Another plugin's saved values. */
    of(pluginId: string): Record<string, SettingsValue>
    /** Every app setting (a copy; change them from the page with core.settings.app.update). */
    app(): import('./settings').Settings
  }
  /** The plugin's log files, the same ones as core.logger in the page. */
  logger: Omit<LoggerApi, 'openFolder'>
  /** Short for logger.info. */
  log(...values: unknown[]): void
}
