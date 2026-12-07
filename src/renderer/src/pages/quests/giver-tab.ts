import { faScroll } from '@fortawesome/free-solid-svg-icons'
import type { GiverQuestKey } from '@shared/quest/tables'
import type { Row, TableDef } from '@shared/schema'
import { callout } from '../../components/callout'
import type { EditorContext, EditorTab } from '../../components/record/record-editor'
import { rowList } from '../../components/record/row-list'
import { h } from '../../lib/dom'
import { plural } from '@shared/text'

/** Key prefixes of the two lists; rows are `<prefix>:<index>:quest`. */
export const GIVER_QUEST_PREFIX: Record<GiverQuestKey, string> = { questStarts: 'qs', questEnds: 'qe' }

type WithQuests = { template: Row } & Record<GiverQuestKey, Row[]>

/**
 * A Quests tab for the Creatures and Game Objects pages: the quests the record starts and ends
 * (creature_/gameobject_queststarter and _questender), saved with it. `problem` says why the
 * record can't give quests (no quest giver flag, wrong type), or null.
 */
export function giverQuestsTab<R extends WithQuests>(o: {
  tables: Record<GiverQuestKey, TableDef>
  noun: string
  problem: (record: R) => string | null
}): EditorTab<R> {
  return {
    id: 'quests',
    label: 'Quests',
    icon: faScroll,
    isDirty: (draft, original) =>
      JSON.stringify([draft.questStarts, draft.questEnds]) !==
      JSON.stringify([original.questStarts, original.questEnds]),
    render: (ctx: EditorContext<R>) => {
      const note = h('div', {})
      const update = (): void => {
        const draft = ctx.draft()
        const problem = draft.questStarts.length || draft.questEnds.length ? o.problem(draft) : null
        note.replaceChildren(...(problem ? [callout('warning', problem)] : []))
      }
      ctx.onUpdate(update)
      update()
      const list = (key: GiverQuestKey, title: string): HTMLElement =>
        rowList(ctx, {
          title,
          rows: () => ctx.draft()[key],
          table: o.tables[key],
          column: 'quest',
          prefix: GIVER_QUEST_PREFIX[key],
          addLabel: 'Add Quest',
          newRow: () => ({ id: ctx.entry() }),
          opens: 'quests'
        })
      return [
        h(
          'p',
          { class: 'tab-intro muted' },
          `The quests this ${o.noun} offers and takes back (${o.tables.questStarts.name}, ${o.tables.questEnds.name}). Saved with the ${o.noun}; Open goes to the quest.`
        ),
        note,
        list('questStarts', 'Starts'),
        list('questEnds', 'Ends')
      ]
    }
  }
}

/** For a Delete dialog: ", and its 3 creature_queststarter/_questender rows (the quests it starts and ends)". */
export function questRows(count: number, prefix: 'creature' | 'gameobject'): string {
  return count
    ? `, and its ${plural(count, `${prefix}_queststarter/_questender row`)} (the quests it starts and ends; the quests stay)`
    : ''
}
