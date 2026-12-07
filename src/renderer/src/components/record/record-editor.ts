import { faCircleExclamation, faTriangleExclamation, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { fieldOf, type Row, type TableDef, type Value } from '@shared/schema'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { createField, type FieldOptions, type FieldView } from '../fields'
import { createTabs, type Tabs } from '../tabs'

export interface SectionDef {
  title: string
  columns: string[]
  /** Fixed number of fields per row, for repeated groups (stat type + value…). Default: as many as fit. */
  perRow?: number
}

export interface EditorIssue {
  level: 'error' | 'warning'
  message: string
  tab: string
  /** Field key to focus: `t:<column>` for the main table, or a key the config understands. */
  key?: string
}

/** Lets a custom tab build its content with the same field sections. */
export interface EditorContext<R> {
  draft(): R
  original(): R
  entry(): number
  section(def: SectionDef, table: TableDef, prefix: string, row: () => Row, extraHeader?: Node[]): HTMLElement
  /** One field on its own (e.g. a grid cell); its key is `<prefix>:<column>`. */
  field(table: TableDef, prefix: string, column: string, row: () => Row, options?: FieldOptions): FieldView
  /** Runs after every change while this tab is shown (e.g. to update computed values). */
  onUpdate(callback: () => void): void
  /** Runs the checks again without re-rendering (e.g. once data the checks use has loaded). */
  recheck(): void
  /** Re-renders the tab after a structural change (a row added or removed) and updates everything. */
  rebuild(): void
}

export interface EditorTab<R> {
  id: string
  label: string
  icon: IconDefinition
  /** Sections of the main table. */
  sections?: SectionDef[]
  /** Custom content instead of sections (e.g. creature addon and equipment). */
  render?: (ctx: EditorContext<R>) => Node[]
  /** Whether a custom tab has changes. Section tabs work it out from their columns. */
  isDirty?: (draft: R, original: R) => boolean
}

export interface RecordEditorConfig<R> {
  /** The main table; its fields use keys `t:<column>`. */
  table: TableDef
  main(record: R): Row
  tabs: EditorTab<R>[]
  issues(record: R): EditorIssue[]
  /** Values for keys other than `t:<column>`, for "changed" markers on custom tabs. */
  keyValue?(record: R, key: string): Value | undefined
  /** The header title, when the main row has no name column (default: its name). */
  title?(record: R): string
  /** Shown next to the name in the header, e.g. the creature's <subname>. */
  subtitle?(record: R): string | null
  /** Chips at the right of the header. */
  chips(record: R): string[]
  /** Extra class on the header title (item quality colour). */
  titleClass?(record: R): string
}

/** Tabbed editor for one record: header, tabs, issue list and field sections. */
export class RecordEditor<R> {
  readonly el: HTMLElement
  private original!: R
  private draft!: R
  private extraChips: string[] = []
  private readonly tabs: Tabs
  private readonly header = h('div', { class: 'editor-header' })
  private readonly issuesBar = h('div', { class: 'issues' })
  private readonly content = h('div', { class: 'editor-content' })
  private views = new Map<string, FieldView>()
  private currentIssues: EditorIssue[] = []
  /** Registered by the current tab through ctx.onUpdate; cleared when the tab is re-rendered. */
  private updateCallbacks: (() => void)[] = []
  private readonly context: EditorContext<R>

  constructor(
    private readonly config: RecordEditorConfig<R>,
    private readonly onChange: () => void
  ) {
    this.tabs = createTabs(
      config.tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon })),
      () => this.renderTab()
    )
    this.el = h('div', { class: 'editor' }, this.header, this.tabs.el, this.issuesBar, this.content)
    this.context = {
      draft: () => this.draft,
      original: () => this.original,
      entry: () => this.entry(),
      section: (def, table, prefix, row, extraHeader) => this.section(def, table, prefix, row, extraHeader),
      field: (table, prefix, column, row, options) => this.field(table, prefix, column, row, options),
      onUpdate: (callback) => this.updateCallbacks.push(callback),
      recheck: () => this.update(),
      rebuild: () => {
        this.renderTab()
        this.update()
      }
    }
  }

  /** Shows a record. `extraChips` are added to the header (e.g. "3 spawns"). */
  load(record: R, extraChips: string[] = []): void {
    this.original = structuredClone(record)
    this.draft = structuredClone(record)
    this.extraChips = extraChips
    this.renderTab()
    this.update()
  }

  entry(): number {
    return Number(this.config.main(this.original)[this.config.table.key[0]!])
  }

  name(): string {
    return this.config.title?.(this.original) ?? String(this.config.main(this.original).name ?? '')
  }

  record(): R {
    return structuredClone(this.draft)
  }

  isDirty(): boolean {
    return JSON.stringify(this.draft) !== JSON.stringify(this.original)
  }

  issues(): EditorIssue[] {
    return this.currentIssues
  }

  revert(): void {
    this.load(this.original, this.extraChips)
  }

  /** The draft itself, not a copy (plugins change it, then call changed()). */
  draftRecord(): R {
    return this.draft
  }

  originalRecord(): R {
    return this.original
  }

  /** Changes the draft, draws the open tab again and runs the checks. */
  edit(change: (draft: R) => void): void {
    change(this.draft)
    this.renderTab()
    this.update()
  }

  /** After the draft was changed directly: re-reads the fields and runs the checks. */
  changed(): void {
    this.update()
    this.refreshViews(true)
  }

  /** Opens the issue's tab and focuses its field. */
  showIssue(issue: EditorIssue): void {
    if (this.tabs.active() !== issue.tab) {
      this.tabs.select(issue.tab)
      this.renderTab()
    }
    const view = issue.key ? this.views.get(issue.key) : undefined
    if (view) {
      view.el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      view.focus()
    }
  }

  // ── Rendering ────────────────────────────────────────────────────

  private renderTab(): void {
    const tab = this.config.tabs.find((t) => t.id === this.tabs.active())!
    this.views = new Map()
    this.updateCallbacks = []
    const nodes = tab.render
      ? tab.render(this.context)
      : (tab.sections ?? []).map((s) => this.section(s, this.config.table, 't', () => this.config.main(this.draft)))
    this.content.replaceChildren(...nodes)
    this.content.scrollTop = 0
    this.refreshViews(true)
  }

  private section(
    def: SectionDef,
    table: TableDef,
    prefix: string,
    row: () => Row,
    extraHeader: Node[] = []
  ): HTMLElement {
    const fields = def.columns.map((column) => this.field(table, prefix, column, row).el)
    const grid = h('div', { class: 'panel-body field-grid' }, ...fields)
    if (def.perRow) {
      grid.classList.add('fixed')
      grid.style.gridTemplateColumns = `repeat(${def.perRow}, minmax(0, 1fr))`
    }
    return h(
      'section',
      { class: 'panel' },
      h('header', { class: 'panel-header' }, h('h2', {}, def.title), h('span', { class: 'spacer' }), ...extraHeader),
      grid
    )
  }

  private field(table: TableDef, prefix: string, column: string, row: () => Row, options?: FieldOptions): FieldView {
    const view = createField(
      fieldOf(table, column),
      {
        get: () => row()[column] ?? null,
        set: (value: Value) => {
          row()[column] = value
        },
        row
      },
      () => this.update(),
      options
    )
    this.views.set(`${prefix}:${column}`, view)
    return view
  }

  // ── State ────────────────────────────────────────────────────────

  private update(): void {
    this.currentIssues = this.config.issues(this.draft)
    this.refreshViews(false)
    this.updateCallbacks.forEach((callback) => callback())
    this.renderHeader()
    this.renderIssues()
    this.markTabs()
    this.onChange()
  }

  /** Updates errors and "changed" markers. Re-reads values when asked, and always for dependent fields. */
  private refreshViews(reread: boolean): void {
    const errors = new Map(
      this.currentIssues.filter((i) => i.key && i.level === 'error').map((i) => [i.key!, i.message])
    )
    for (const [key, view] of this.views) {
      if (reread || view.field.control?.kind === 'dependentSelect') view.refresh()
      view.setError(errors.get(key) ?? null)
      view.setChanged(this.valueOf(this.draft, key) !== this.valueOf(this.original, key))
    }
  }

  private valueOf(record: R, key: string): Value | undefined {
    if (key.startsWith('t:')) return this.config.main(record)[key.slice(2)]
    return this.config.keyValue?.(record, key)
  }

  private markTabs(): void {
    for (const tab of this.config.tabs) {
      const dirty = tab.isDirty
        ? tab.isDirty(this.draft, this.original)
        : (tab.sections ?? []).some((s) =>
            s.columns.some((c) => this.config.main(this.draft)[c] !== this.config.main(this.original)[c])
          )
      const error = this.currentIssues.some((i) => i.tab === tab.id && i.level === 'error')
      this.tabs.mark(tab.id, { dirty, error })
    }
  }

  private renderHeader(): void {
    const main = this.config.main(this.draft)
    const subtitle = this.config.subtitle?.(this.draft)
    this.header.replaceChildren(
      h('span', { class: 'entry-badge' }, `#${main[this.config.table.key[0]!]}`),
      h(
        'span',
        { class: `editor-title ${this.config.titleClass?.(this.draft) ?? ''}` },
        this.config.title?.(this.draft) ?? String(main.name || '(no name)')
      ),
      subtitle ? h('span', { class: 'editor-subname' }, subtitle) : '',
      h('span', { class: 'spacer' }),
      ...[...this.config.chips(this.draft), ...this.extraChips].map((chip) => h('span', { class: 'chip' }, chip))
    )
  }

  private renderIssues(): void {
    this.issuesBar.replaceChildren(
      ...this.currentIssues.map((issue) => {
        const item = h(
          'button',
          { class: `issue ${issue.level}` },
          fa(issue.level === 'error' ? faCircleExclamation : faTriangleExclamation),
          issue.message
        )
        item.addEventListener('click', () => this.showIssue(issue))
        return item
      })
    )
  }
}

/** The main-table tab a column is on. */
export function tabOfColumn<R>(tabs: EditorTab<R>[], column: string): string {
  return tabs.find((t) => t.sections?.some((s) => s.columns.includes(column)))?.id ?? tabs[0]!.id
}
