import { faScroll } from '@fortawesome/free-solid-svg-icons'
import { QUEST_TYPE } from '@shared/quest/enums'
import {
  questTemplate,
  type QuestGiverKey,
  type QuestListItem,
  type QuestPartKey,
  type QuestRecord
} from '@shared/quest/tables'
import { asNumber, asText } from '@shared/schema'
import { plural } from '@shared/text'
import { usageNote } from '../../components/record/delete-plans'
import { amountSort, entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { indexOf } from '../../data/indexes'
import { h } from '../../lib/dom'
import type { PageArgs } from '../../lib/navigation'
import type { PageInstance } from '../index'
import { findIssues } from './issues'
import { GIVER_PREFIX, PART_PREFIX, QUEST_TABS } from './layout'

const partOf = Object.fromEntries(Object.entries(PART_PREFIX).map(([k, p]) => [p, k])) as Record<string, QuestPartKey>
const giverOf = Object.fromEntries(Object.entries(GIVER_PREFIX).map(([k, p]) => [p, k])) as Record<
  string,
  QuestGiverKey
>

const levels = (level: number, min: number): string => `Lv ${level < 0 ? 'any' : level}${min ? ` (min ${min})` : ''}`

export function renderQuests(root: HTMLElement, args?: PageArgs): PageInstance {
  return renderRecordPage<QuestRecord, QuestListItem>(root, {
    openEntry: args?.entry,
    title: 'Quests',
    icon: faScroll,
    noun: 'quest',
    lookupKind: 'quest',
    savedMessage: 'Saved. Restart worldserver (or .reload all quest) to apply.',

    list: {
      index: indexOf('quests'),
      settingsKey: 'questList',
      plural: 'quests',
      placeholder: 'Filter by title or ID…',
      sorts: [entrySort('ID'), nameSort('Title'), amountSort('level', 'Level', (q) => q.level)],
      matches: (q, text) => q.name.toLowerCase().includes(text),
      row: (q) => ({ name: q.name || '(no title)', meta: [{ text: levels(q.level, q.minLevel) }] })
    },

    editor: {
      table: questTemplate,
      main: (r) => r.template,
      tabs: QUEST_TABS,
      issues: findIssues,
      title: (r) => asText(r.template.LogTitle) || '(no title)',
      keyValue: (r, key) => {
        const parts = key.split(':')
        const part = partOf[parts[0]!]
        if (part) return r[part]?.[parts[1]!]
        const giver = giverOf[parts[0]!]
        // Givers are compared by position; an added or removed row counts as changed.
        if (giver) return r[giver][Number(parts[1])]?.[parts[2]!]
        return undefined
      },
      chips: (r) => [
        levels(asNumber(r.template.QuestLevel), asNumber(r.template.MinLevel)),
        QUEST_TYPE.find((o) => o.value === r.template.QuestType)?.label ?? `Type ${r.template.QuestType}`
      ]
    },

    api: window.api.quests,
    toListItem: (r) => ({
      entry: asNumber(r.template.ID),
      name: asText(r.template.LogTitle),
      level: asNumber(r.template.QuestLevel),
      minLevel: asNumber(r.template.MinLevel),
      sort: asNumber(r.template.QuestSortID)
    }),
    duplicateNote: (r) =>
      `Copies quest ${r.template.ID} with its addon, texts and emotes, mail sender and its ${plural(
        r.creatureStarters.length + r.objectStarters.length + r.creatureEnders.length + r.objectEnders.length,
        'start/end row'
      )}. The copy starts and ends at the same creatures and objects.`,
    prepareDelete: async (id, name) => {
      const { linked } = await window.api.quests.usage(id)
      return {
        details: [
          h(
            'p',
            {},
            `Delete quest ${id} "${name}"? This removes it from quest_template, quest_template_addon, quest_details, quest_request_items, quest_offer_reward, quest_mail_sender, the quest starter and ender tables, quest_poi(_points) and the quest _locale tables. It cannot be undone.`
          ),
          usageNote(
            'Other quests point at it (they are not changed):',
            linked.map((l) => `${l.id} "${l.title}": ${l.how}`),
            'No other quest points at it.'
          )
        ],
        run: async () => {
          await window.api.quests.delete(id)
          return `Deleted quest ${id}.`
        }
      }
    }
  })
}
