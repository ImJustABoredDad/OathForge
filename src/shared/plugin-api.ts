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
import type { Api } from './ipc'
import type { AppearanceSettings } from './settings'
import type { LootTableId } from './loot/tables'
import type { LookupKind, LookupResult } from './lookups'
import type { ModelScene } from './model'
import type { ColumnType, FieldDef, Option, Row, TableDef, Value } from './schema'

export type { Api, ColumnType, FieldDef, LookupKind, LookupResult, ModelScene, Option, Row, TableDef, Value }

/** The plugin API version this app has. Raised when something plugins use stops working. */
export const PLUGIN_API_VERSION = 3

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
  /** The plugin API version it was written for (PLUGIN_API_VERSION). */
  apiVersion?: number
  /**
   * The plugin's default query set: the file in its queries folder (without .sql) it was written
   * for. Default: the first one.
   */
  defaultQuerySet?: string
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
  /** The sidebar, above Launch WoW. */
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

export interface EditorsApi {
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
  /** Forgets cached names (of one kind, or all), after writing records yourself. */
  invalidate(kind?: LookupKind): void
}

/** Building rows and tables like the app's own (src/shared/schema.ts). */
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
  /** The app's table definitions, by folder of src/shared: tables.creature.creatureTemplate… */
  readonly tables: Record<string, Record<string, any>>
  /** The app's value lists: enums.item.QUALITY… */
  readonly enums: Record<string, Record<string, any>>
}

export interface LootApi {
  /** The app's loot checks (LootMgr rules) for loot rows: chances, groups, references, duplicates. */
  validate(
    record: { entry: number; rows: Row[] },
    kind: LootTableId,
    options?: { tab?: string; allowEmpty?: boolean }
  ): Issue[]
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

export interface LoggerApi {
  /** Logs to the Plugins page (and the developer console). */
  info(...values: unknown[]): void
  warn(...values: unknown[]): void
  error(...values: unknown[]): void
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
  /** PLUGIN_API_VERSION. */
  readonly apiVersion: number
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
  /** The plugin's own saved data. */
  readonly storage: StorageApi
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
  log(...values: unknown[]): void
}
