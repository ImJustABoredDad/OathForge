import type { ValidationResult, EditorHandle, TabDef, TabEditor } from '@shared/plugin-api'
import type { Row, TableDef, Value } from '@shared/schema'
import { provider } from './providers'
import { dataGrid } from '../components/record/data-grid'
import { toast } from '../components/toast'
import type {
  EditorContext,
  EditorIssue,
  EditorTab,
  RecordEditor,
  RecordEditorConfig
} from '../components/record/record-editor'
import type { RowView } from '../components/record/record-list'
import { errorMessage, h } from '../lib/dom'
import { fa } from '../lib/icons'
import { pluginIcon } from './icons'
import { extensionsOf, type Owned } from './registry'

/**
 * Plugins in record editors: their tabs (TabDef → the editor's EditorTab, with the app's field
 * controls), checks, buttons, save hooks and list columns, wired into a record page as it opens
 * (record-page.ts calls recordHooks). Plugin record pages (record-page-plugin.ts) build their
 * own tabs with pluginTab too.
 */

/**
 * Where plugin fields read their values, for the editor's "changed" markers: field keys are
 * "<prefix>:<column>", and each prefix maps to a function picking its row out of a record.
 */
export class FieldKeys<R> {
  private readonly rows = new Map<string, (record: R) => Row | undefined>()

  set(prefix: string, row: (record: R) => Row | undefined): void {
    this.rows.set(prefix, row)
  }

  /** The value behind a key, or undefined when the key isn't a plugin field's. */
  value(record: R, key: string): Value | undefined {
    const colon = key.lastIndexOf(':')
    const row = this.rows.get(key.slice(0, colon))
    if (!row) return undefined
    try {
      return row(record)?.[key.slice(colon + 1)]
    } catch {
      return undefined
    }
  }
}

/** A plugin's TabDef as an editor tab. `id` is the tab's id in the editor. */
export function pluginTab<R>(
  def: TabDef<R>,
  id: string,
  page: { pageId: string; table: TableDef; main: (record: R) => Row; keys: FieldKeys<R>; plugin: string }
): EditorTab<R> {
  const dirty = def.dirty
  return {
    id,
    label: def.label,
    icon: pluginIcon(def.icon),
    sections: def.render ? undefined : def.sections,
    isDirty: dirty
      ? (draft, original) => JSON.stringify(dirty(draft) ?? null) !== JSON.stringify(dirty(original) ?? null)
      : undefined,
    render: def.render
      ? (ctx) => {
          const root = h('div', { class: 'plugin-tab' })
          try {
            def.render!(root, tabEditor(ctx, page, id))
          } catch (err) {
            console.error(`Plugin ${page.plugin}: tab "${def.label}" failed`, err)
            root.replaceChildren(h('div', { class: 'plugin-error' }, `${page.plugin}: ${errorMessage(err)}`))
          }
          return [root]
        }
      : undefined
  }
}

/** What a plugin tab draws with. */
function tabEditor<R>(
  ctx: EditorContext<R>,
  page: { pageId: string; table: TableDef; main: (record: R) => Row; keys: FieldKeys<R> },
  tabId: string
): TabEditor<R> {
  let counter = 0
  /** The key prefix for fields on `row`: the main row's own ("t"), or a new one for any other row. */
  const prefixFor = (table: TableDef, row: ((record: R) => Row | undefined) | undefined): string => {
    if ((!row || row === page.main) && table === page.table) return 't'
    const prefix = `${tabId}#${counter++}`
    page.keys.set(prefix, row ?? page.main)
    return prefix
  }
  const bind = (row: ((record: R) => Row | undefined) | undefined) => (): Row => (row ?? page.main)(ctx.draft()) ?? {}

  return {
    pageId: page.pageId,
    get entry() {
      return ctx.entry()
    },
    get draft() {
      return ctx.draft()
    },
    get original() {
      return ctx.original()
    },
    update(change) {
      change(ctx.draft())
      ctx.rebuild()
    },
    markChanged: () => ctx.recheck(),
    field(table, column, row, options) {
      return ctx.field(table, prefixFor(table, row), column, bind(row), options).el
    },
    section(title, columns, options = {}) {
      const table = options.table ?? page.table
      return ctx.section(
        { title, columns, perRow: options.perRow },
        table,
        prefixFor(table, options.row),
        bind(options.row),
        options.actions
      )
    },
    grid(options) {
      const prefix = `${tabId}#grid${counter++}`
      return dataGrid(ctx, {
        ...options,
        field: (index, column, row) => {
          page.keys.set(`${prefix}.${index}`, row)
          return ctx.field(options.table, `${prefix}.${index}`, column, () => row(ctx.draft()) ?? {}, {
            compact: true
          }).el
        }
      })
    },
    lootGrid(title) {
      // Field keys of loot rows are "r:<index>:<column>".
      for (let i = 0; i < (ctx.draft() as { rows: Row[] }).rows.length; i++)
        page.keys.set(`r:${i}`, (record) => (record as { rows: Row[] }).rows[i])
      return provider('lootGrid')(ctx as unknown as EditorContext<{ rows: Row[] }>, title)
    },
    onUpdate: (callback) => ctx.onUpdate(callback),
    rebuild: () => ctx.rebuild()
  }
}

/** A check's result as editor issues (on `defaultTab` unless it names one of `tabIds`). */
export function toIssues(
  result: ValidationResult,
  defaultTab: string,
  tabIds: (tab: string) => string | null
): EditorIssue[] {
  if (!result) return []
  const list = Array.isArray(result) ? result : [result]
  return list.flatMap((item): EditorIssue[] => {
    if (!item) return []
    if (typeof item === 'string') return [{ level: 'warning', message: item, tab: defaultTab }]
    return [
      {
        level: item.level === 'error' ? 'error' : 'warning',
        message: String(item.message),
        tab: (item.tab && tabIds(item.tab)) || defaultTab,
        key: typeof item.key === 'string' ? item.key : undefined
      }
    ]
  })
}

/** The record open in an editor, for plugin buttons. */
export function editorHandle<R>(editor: RecordEditor<R>, pageId: string): EditorHandle<R> {
  return {
    pageId,
    entry: editor.entry(),
    get draft() {
      return editor.draftRecord()
    },
    get original() {
      return editor.originalRecord()
    },
    update: (change) => editor.edit(change),
    markChanged: () => editor.changed()
  }
}

export interface RecordHooks<R> {
  /** The page's editor config with plugins' tabs, checks and field keys added. */
  editor: RecordEditorConfig<R>
  /** List rows with plugins' columns added. */
  row<L>(base: (item: L) => RowView): (item: L) => RowView
  /** Plugins' header buttons; `editor` is null while no record is open. */
  buttons(editor: () => RecordEditor<R> | null): HTMLButtonElement[]
  /** Runs plugins' beforeSave hooks; throws (with the plugin's name) to stop the save. */
  beforeSave(record: R): Promise<R>
  afterSave(record: R): void
}

/** What plugins added to the record page `pageId`, applied to its config. */
export function recordHooks<R>(pageId: string, editor: RecordEditorConfig<R>): RecordHooks<R> {
  const ext = extensionsOf(pageId)
  const keys = new FieldKeys<R>()
  const page = { pageId, table: editor.table, main: editor.main, keys }
  const tabs = [
    ...editor.tabs,
    ...ext.tabs.map((t) =>
      pluginTab(t.value, `${t.plugin}.${t.value.id ?? slug(t.value.label)}`, { ...page, plugin: t.plugin })
    )
  ]
  const firstTab = tabs[0]?.id ?? ''
  const tabOf =
    (plugin: string) =>
    (tab: string): string | null =>
      tabs.find((t) => t.id === `${plugin}.${tab}`)?.id ?? tabs.find((t) => t.id === tab)?.id ?? null

  const checks = (record: R): EditorIssue[] =>
    ext.checks.flatMap((c) => {
      try {
        return toIssues(c.value(record), firstTab, tabOf(c.plugin))
      } catch (err) {
        return [
          { level: 'warning' as const, message: `${c.plugin}: its check failed: ${errorMessage(err)}`, tab: firstTab }
        ]
      }
    })

  return {
    editor: {
      ...editor,
      tabs,
      issues: ext.checks.length ? (record) => [...editor.issues(record), ...checks(record)] : editor.issues,
      keyValue: (record, key) => keys.value(record, key) ?? editor.keyValue?.(record, key)
    },
    row: (base) =>
      ext.listColumns.length
        ? (item) => {
            const view = base(item)
            const extra = ext.listColumns.flatMap((c) => {
              try {
                const text = c.value(item as never)
                return text ? [{ text: String(text) }] : []
              } catch {
                return []
              }
            })
            return { ...view, meta: [...view.meta, ...extra] }
          }
        : base,
    buttons: (current) =>
      ext.buttons.map(({ plugin, value: def }) => {
        const button = h(
          'button',
          { class: 'btn', title: def.title ?? `${def.label} (${plugin})` },
          def.icon ? fa(pluginIcon(def.icon)) : null,
          def.label
        )
        button.addEventListener('click', async () => {
          const editor = current()
          if (!editor) return
          button.disabled = true
          try {
            await def.onClick(editorHandle(editor, pageId))
          } catch (err) {
            console.error(`Plugin ${plugin}: button "${def.label}" failed`, err)
            toast(`${plugin}: ${errorMessage(err)}`, 'error')
          } finally {
            button.disabled = current() === null
          }
        })
        return button
      }),
    beforeSave: async (record) => {
      let current = record
      for (const hook of ext.beforeSave as Owned<(record: R) => unknown>[]) {
        try {
          const result = await hook.value(current)
          if (result && typeof result === 'object') current = result as R
        } catch (err) {
          throw new Error(`${hook.plugin}: ${errorMessage(err)}`)
        }
      }
      return current
    },
    afterSave: (record) => {
      for (const hook of ext.afterSave)
        void Promise.resolve()
          .then(() => hook.value(structuredClone(record)))
          .catch((err) => console.error(`Plugin ${hook.plugin}: afterSave failed`, err))
    }
  }
}

/** An id from a label: "Vendor items" → "vendor-items". */
export function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item'
  )
}
