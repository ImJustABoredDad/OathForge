import { faSackDollar, faTableList, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import type { LookupKind } from '@shared/lookups'
import {
  LOOT_TABLES,
  lootMinEntry,
  lootTableInfo,
  lootTemplate,
  type LootListItem,
  type LootRecord,
  type LootTableId,
  type LootTableInfo
} from '@shared/loot/tables'
import { renderRecordPage, type RecordPageConfig } from '../../components/record/record-page'
import { amountSort, entrySort, nameSort } from '../../components/record/record-list'
import { createTabs } from '../../components/tabs'
import { lootIndex } from '../../data/indexes'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'
import { provider } from '../../plugins/providers'
import { plural } from '@shared/text'

/** Lookups that show loot row counts, refreshed after saving that table. */
const COUNT_LOOKUP: Partial<Record<LootTableId, LookupKind>> = {
  creature: 'creatureLoot',
  pickpocketing: 'pickpocketLoot',
  skinning: 'skinningLoot',
  disenchant: 'disenchantLoot',
  reference: 'referenceLoot'
}

const usedBy = (info: LootTableInfo, users: number, entry: number): string => {
  if (info.entries) {
    const fixed = info.entries.find((e) => e.entry === entry)
    return fixed ? `From ${fixed.from}` : 'Not used by the server'
  }
  return users === 0
    ? `Not used by any ${info.user[0]}`
    : `Used by ${users} ${users === 1 ? info.user[0] : info.user[1]}`
}

/** The Loot page: a tab per *_loot_template table, each with its own list and editor. */
export async function renderLoot(root: HTMLElement): Promise<PageInstance> {
  const saved = (await window.api.settings.get()).lootPage.table
  let current: LootTableId = LOOT_TABLES.some((t) => t.id === saved) ? (saved as LootTableId) : 'creature'
  let page: PageInstance = {}

  const tabs = createTabs(
    LOOT_TABLES.map((t) => ({ id: t.id, label: t.label })),
    (id) => void switchTo(id as LootTableId)
  )
  const subheader = h('div', { class: 'subtabs' }, tabs.el)

  function show(): void {
    page.dispose?.()
    page = renderRecordPage(root, config(current, subheader))
    tabs.select(current)
  }

  async function switchTo(id: LootTableId): Promise<void> {
    if (id === current) return
    if (page.canLeave && !(await page.canLeave())) {
      tabs.select(current)
      return
    }
    current = id
    void window.api.settings.update('lootPage', { table: id }).catch(() => {})
    show()
  }

  show()
  return {
    isDirty: () => page.isDirty?.() ?? false,
    canLeave: () => page.canLeave?.() ?? Promise.resolve(true),
    dispose: () => page.dispose?.()
  }
}

function config(id: LootTableId, subheader: HTMLElement): RecordPageConfig<LootRecord, LootListItem> {
  const info = lootTableInfo(id)
  const api = window.api.loot
  return {
    title: 'Loot',
    icon: faSackDollar,
    noun: `${info.label.toLowerCase()} loot`,
    hasName: false,
    minEntry: lootMinEntry(info),
    entryHint: info.entries && `${info.entries.map((e) => `${e.entry} = ${e.name}`).join(', ')}.`,
    subheader,
    lookupKind: COUNT_LOOKUP[id] ?? 'referenceLoot',
    savedMessage: `Saved. Restart worldserver or use .reload ${info.table} to apply.`,

    list: {
      index: lootIndex(id),
      settingsKey: 'lootList',
      plural: 'entries',
      placeholder: 'Filter by name or entry…',
      sorts: [entrySort(), nameSort(), amountSort('rows', 'Rows', (i) => i.rows)],
      matches: (l, q) => l.name.toLowerCase().includes(q),
      row: (l) => ({
        name: l.name || (id === 'reference' ? 'Reference loot' : `Entry ${l.entry}`),
        sub: usedBy(info, l.users, l.entry),
        meta: [
          { text: `${plural(l.rows, 'row')}` },
          ...(l.users === 0 ? [{ text: 'unused', className: 'list-rank' }] : [])
        ]
      })
    },

    editor: {
      table: lootTemplate,
      main: (r) => ({ Entry: r.entry, name: r.name || (id === 'reference' ? 'Reference loot' : `Entry ${r.entry}`) }),
      tabs: [
        {
          id: 'rows',
          label: 'Rows',
          icon: faTableList,
          render: (ctx) => provider('lootGrid')(ctx),
          isDirty: (draft, original) => JSON.stringify(draft.rows) !== JSON.stringify(original.rows)
        }
      ],
      issues: (r) => provider('lootIssues')(r, id),
      keyValue: (r, key) => {
        const [prefix, index, column] = key.split(':')
        return prefix === 'r' ? r.rows[Number(index)]?.[column!] : undefined
      },
      subtitle: (r) => usedBy(info, r.users, r.entry),
      chips: (r) => [`${plural(r.rows.length, 'row')}`, info.table]
    },

    api: {
      load: (entry) => api.load(id, entry),
      save: (record) => api.save(id, record),
      create: (entry, _name, copyFrom) => api.create(id, entry, copyFrom),
      nextEntry: () => api.nextEntry(id)
    },
    toListItem: (r) => ({ entry: r.entry, name: r.name, rows: r.rows.length, users: r.users }),
    duplicateNote: (r) => `Copies the ${r.rows.length} rows of entry ${r.entry} to a new entry.`,
    prepareDelete: async (entry) => {
      const usage = await api.usage(id, entry)
      const warnings = [
        ...(usage.userCount && info.entries
          ? [`${usage.users.join(', ')}: they will find nothing.`]
          : usage.userCount
            ? [
                `${usedBy(info, usage.userCount, entry)}${usage.users.length ? ` (${usage.users.join(', ')})` : ''}; it will drop nothing.`
              ]
            : []),
        ...usage.referencedBy.map((r) => `${plural(r.rows, 'row')} in ${r.table} include this reference.`)
      ]
      return {
        details: [
          h('p', {}, `Delete entry ${entry} from ${info.table}? This removes all its rows. It cannot be undone.`),
          warnings.length
            ? h(
                'div',
                { class: 'callout warning' },
                fa(faTriangleExclamation),
                h('div', {}, ...warnings.map((w) => h('p', {}, w)))
              )
            : h('p', { class: 'muted' }, 'Nothing uses this entry.')
        ],
        run: async () => {
          await api.delete(id, entry)
          return `Deleted entry ${entry} from ${info.table}.`
        }
      }
    }
  }
}
