import { faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { plural } from '@shared/text'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { callout } from '../callout'
import type { DeletePlan } from './record-page'

/**
 * The Delete dialog of a template the world spawns (creatures, game objects, chests): what
 * goes, a warning when spawns use it, and the "also delete the spawns" option.
 */
export function deleteSpawnedPlan(o: {
  /** "creature 42", as the dialog and status text name it. */
  what: string
  /** The first paragraph: what's deleted. */
  message: string
  spawns: number
  /** The spawn tables, e.g. "creature and creature_addon". */
  spawnTables: string
  /** Noun the warning uses, e.g. "creature". */
  noun: string
  /** Other warnings to show with the spawn one. */
  warnings?: string[]
  remove: (deleteSpawns: boolean) => Promise<void>
}): DeletePlan {
  const { spawns } = o
  const warnings = [
    ...(spawns > 0
      ? [
          `${plural(spawns, 'spawn')} ${spawns === 1 ? 'uses' : 'use'} this ${o.noun}. Without the template the server skips them and logs errors.`
        ]
      : []),
    ...(o.warnings ?? [])
  ]
  return {
    details: [h('p', {}, o.message), warnings.length ? callout('warning', warnings.join(' ')) : h('span', {})],
    option: spawns > 0 ? `Also delete the ${plural(spawns, 'spawn')} (${o.spawnTables} rows)` : undefined,
    run: async (deleteSpawns) => {
      await o.remove(deleteSpawns)
      return `Deleted ${o.what}${deleteSpawns ? ` and ${plural(spawns, 'spawn')}` : ''}.`
    }
  }
}

/** Where a record is still used, for a Delete dialog: a warning listing `uses`, or `none` when there are none. */
export function usageNote(heading: string, uses: string[], none: string): HTMLElement {
  return uses.length
    ? h(
        'div',
        { class: 'callout warning' },
        fa(faTriangleExclamation),
        h('div', {}, h('p', {}, heading), h('ul', { class: 'plain-list' }, ...uses.map((u) => h('li', {}, u))))
      )
    : h('p', { class: 'muted' }, none)
}
