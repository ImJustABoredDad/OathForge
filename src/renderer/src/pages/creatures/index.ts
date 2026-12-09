import { faArrowDownShortWide, faArrowDownWideShort, faDragon } from '@fortawesome/free-solid-svg-icons'
import { RANK } from '@shared/creature/enums'
import { creatureTemplate, type CreatureListItem, type CreatureRecord } from '@shared/creature/tables'
import { entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { indexOf } from '../../data/indexes'
import type { PageArgs } from '../../lib/navigation'
import type { PageInstance } from '../index'
import { createCreaturePreview } from './preview'
import { findIssues } from './issues'
import { CREATURE_TABS, EXTRA_PREFIX } from './layout'
import { deleteSpawnedPlan } from '../../components/record/delete-plans'
import { plural } from '@shared/text'
import { provider } from '../../plugins/providers'

const rankLabel = (rank: unknown): string | null => {
  const found = RANK.find((r) => r.value === rank)
  return found && found.value !== 0 ? found.label : null
}

const levels = (min: unknown, max: unknown): string => (min === max ? `${min}` : `${min}–${max}`)

export function renderCreatures(root: HTMLElement, args?: PageArgs): PageInstance {
  return renderRecordPage<CreatureRecord, CreatureListItem>(root, {
    openEntry: args?.entry,
    title: 'Creatures',
    icon: faDragon,
    noun: 'creature',
    lookupKind: 'creature',
    savedMessage: 'Saved. Restart worldserver (or .reload creature_template for template changes) to apply.',

    list: {
      index: indexOf('creatures'),
      settingsKey: 'creatureList',
      plural: 'creatures',
      placeholder: 'Filter by name, subname or entry…',
      sorts: [
        entrySort(),
        nameSort(),
        {
          key: 'level',
          label: 'Level',
          ascending: faArrowDownShortWide,
          descending: faArrowDownWideShort,
          compare: (a, b) => a.maxlevel - b.maxlevel || a.minlevel - b.minlevel || a.entry - b.entry
        }
      ],
      matches: (c, q) => c.name.toLowerCase().includes(q) || (c.subname?.toLowerCase().includes(q) ?? false),
      row: (c) => {
        const rank = rankLabel(c.rank)
        return {
          name: c.name,
          sub: c.subname,
          meta: [
            ...(rank ? [{ text: rank, className: 'list-rank' }] : []),
            { text: `Lv ${levels(c.minlevel, c.maxlevel)}` }
          ]
        }
      }
    },

    editor: {
      table: creatureTemplate,
      main: (r) => r.template,
      tabs: CREATURE_TABS,
      issues: findIssues,
      keyValue: (r, key) => {
        const parts = key.split(':')
        if (parts[0] === 'a') return r.addon?.[parts[1]!]
        const extra = (Object.keys(EXTRA_PREFIX) as (keyof typeof EXTRA_PREFIX)[]).find(
          (k) => EXTRA_PREFIX[k] === parts[0]
        )
        if (extra) return r[extra]?.[parts[1]!]
        if (parts[0] === 'qs') return r.questStarts[Number(parts[1])]?.[parts[2]!]
        if (parts[0] === 'qe') return r.questEnds[Number(parts[1])]?.[parts[2]!]
        // Equipment rows are compared by position; a removed or added set counts as changed.
        if (parts[0] === 'e') return r.equipment[Number(parts[1])]?.[parts[2]!]
        return undefined
      },
      subtitle: (r) => (r.template.subname ? `<${r.template.subname}>` : null),
      chips: (r) => {
        const rank = rankLabel(r.template.rank)
        return [`Level ${levels(r.template.minlevel, r.template.maxlevel)}`, ...(rank ? [rank] : [])]
      }
    },

    preview: createCreaturePreview,
    api: window.api.creatures,
    toListItem: (r) => ({
      entry: Number(r.template.entry),
      name: String(r.template.name ?? ''),
      subname: r.template.subname === null ? null : String(r.template.subname),
      minlevel: Number(r.template.minlevel),
      maxlevel: Number(r.template.maxlevel),
      rank: Number(r.template.rank)
    }),
    loadChips: async (entry) => {
      const { spawns } = await window.api.creatures.usage(entry)
      return [`${plural(spawns, 'spawn')}`]
    },
    duplicateNote: (r) =>
      `Copies creature ${r.template.entry} with its addon row, ${r.equipment.length} equipment set(s), spells, resistances, movement and kill reputation. Spawns and the quests it starts and ends are not copied.`,
    prepareDelete: async (entry, name) => {
      const { spawns, quests } = await window.api.creatures.usage(entry)
      return deleteSpawnedPlan({
        what: `creature ${entry}`,
        message: `Delete creature ${entry} "${name}"? This removes its creature_template, creature_template_addon, creature_equip_template, creature_template_spell, creature_template_resistance, creature_template_movement and creature_onkill_reputation rows${provider('giverQuestRows')(quests, 'creature')}. It cannot be undone.`,
        spawns,
        noun: 'creature',
        spawnTables: 'creature and creature_addon',
        remove: (deleteSpawns) => window.api.creatures.delete(entry, deleteSpawns)
      })
    }
  })
}
