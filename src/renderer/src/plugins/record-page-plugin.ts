import { faArrowDownShortWide, faArrowDownWideShort } from '@fortawesome/free-solid-svg-icons'
import type { ListRow, RecordEditorDef, SortSpec } from '@shared/plugin-api'
import type { Row } from '@shared/schema'
import type { RecordPreview } from '../components/preview/preview-panel'
import { callout } from '../components/callout'
import { createGameObjectPreview } from '../pages/gameobjects/preview'
import { createItemPreview } from '../pages/items/preview'
import { createRecordIndex } from '../components/record/record-index'
import { collator, entrySort, nameSort, type SortDef } from '../components/record/record-list'
import { renderRecordPage } from '../components/record/record-page'
import { errorMessage, h } from '../lib/dom'
import type { PageArgs } from '../lib/navigation'
import type { PageInstance } from '../pages'
import { FieldKeys, pluginTab, slug, toIssues } from './editor'
import { pluginIcon } from './icons'

type Item = ListRow & { sub: string | null }

/**
 * core.pages.registerRecordEditor: a plugin's RecordEditorDef drawn with the app's own record page (list, tabs,
 * New / Duplicate / Delete / Save). The plugin supplies how records are read and written.
 */
export function pluginRecordPage<R>(
  def: RecordEditorDef<R>,
  plugin: string,
  pageId: string
): (root: HTMLElement, args?: PageArgs) => PageInstance {
  const main = def.main ?? ((record: R) => record as unknown as Row)
  const keyColumn = def.table.key[0]!
  const toItem = (row: ListRow): Item => ({
    ...row,
    entry: Number(row.entry),
    name: String(row.name ?? ''),
    sub: row.sub === undefined || row.sub === null ? null : String(row.sub)
  })
  const sorts = (def.list.sorts ?? ['entry', 'name']).map(toSort)

  return (root, args) => {
    const keys = new FieldKeys<R>()
    const tabs = def.tabs.map((tab) =>
      pluginTab(tab, tab.id ?? slug(tab.label), { pageId, table: def.table, main, keys, plugin })
    )
    const firstTab = tabs[0]?.id ?? ''
    const index = createRecordIndex<Item>(async () => (await def.list.load()).map(toItem))

    return renderRecordPage<R, Item>(root, {
      openEntry: args?.entry,
      title: def.title,
      icon: pluginIcon(def.icon),
      noun: def.noun,
      lookupKind: def.lookupKind,
      preview: (def.preview === 'item'
        ? createItemPreview
        : def.preview === 'gameobject'
          ? createGameObjectPreview
          : undefined) as (() => RecordPreview<R>) | undefined,
      hasName: def.hasName,
      entryHint: def.entryHint,
      savedMessage: def.savedMessage ?? 'Saved.',
      list: {
        index,
        plural: def.list.plural ?? `${def.noun}s`,
        placeholder: def.list.placeholder ?? 'Filter by name or entry…',
        sorts,
        matches: (row, q) =>
          row.name.toLowerCase().includes(q) ||
          (row.sub?.toLowerCase().includes(q) ?? false) ||
          (def.list.matches?.(row, q) ?? false),
        row: (row) => ({
          name: row.name,
          nameClass: typeof row.nameClass === 'string' ? row.nameClass : undefined,
          sub: row.sub,
          meta: (row.meta ?? []).map((text) => ({ text: String(text) }))
        })
      },
      editor: {
        table: def.table,
        main,
        tabs,
        issues: (record) => {
          try {
            return toIssues(def.validate?.(record), firstTab, (tab) => (tabs.some((t) => t.id === tab) ? tab : null))
          } catch (err) {
            return [{ level: 'warning', message: `${plugin}: its check failed: ${errorMessage(err)}`, tab: firstTab }]
          }
        },
        keyValue: (record, key) => keys.value(record, key),
        title: def.heading,
        titleClass: def.titleClass,
        subtitle: def.subtitle,
        chips: (record) => def.chips?.(record) ?? []
      },
      api: {
        load: (entry) => def.load(entry),
        save: (record) => def.save(record),
        create: (entry, name, copyFrom) => def.create(entry, name, copyFrom),
        nextEntry: def.nextEntry && (() => def.nextEntry!())
      },
      toListItem: (record) =>
        toItem(
          def.toListRow?.(record) ?? {
            entry: Number(main(record)[keyColumn]),
            name: String(main(record).name ?? '')
          }
        ),
      duplicateNote: (record) => def.duplicateNote?.(record) ?? `Copies ${def.noun} ${main(record)[keyColumn]}.`,
      prepareDelete: async (entry, name) => {
        const info = def.deleteInfo ? await def.deleteInfo(entry, name) : null
        const message =
          info?.message ??
          (await def.deleteMessage?.(entry, name)) ??
          `Delete ${def.noun} ${entry}${name ? ` "${name}"` : ''}? It cannot be undone.`
        const warnings = (info?.warnings ?? []).filter(Boolean)
        return {
          details: [h('p', {}, message), ...(warnings.length ? [callout('warning', warnings.join(' '))] : [])],
          option: info?.option,
          run: async (option) => (await def.delete(entry, name, option)) || `Deleted ${def.noun} ${entry}.`
        }
      }
    })
  }
}

function toSort(spec: SortSpec): SortDef<Item> {
  if (spec === 'entry') return entrySort()
  if (spec === 'name') return nameSort()
  return {
    key: spec.key,
    label: spec.label,
    ascending: faArrowDownShortWide,
    descending: faArrowDownWideShort,
    compare: (a, b) => {
      const x = spec.value(a)
      const y = spec.value(b)
      const order =
        typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x ?? ''), String(y ?? ''))
      return order || a.entry - b.entry
    }
  }
}
