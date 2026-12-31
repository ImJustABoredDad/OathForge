import { faHammer, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons'
import { asNumber, asText } from '@shared/schema'
import { SKILL_CATEGORIES, skillLine, type ProfessionListItem, type ProfessionRecord } from '@shared/profession/tables'
import { plural } from '@shared/text'
import { dbcExport } from '../../components/dbc-export'
import { amountSort, entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { resetSpellIcons, spellIconImage } from '../../components/spell-icon'
import { indexOf } from '../../data/indexes'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { invalidateLookups } from '../../lib/lookup-cache'
import type { PageInstance } from '../index'
import { findProfessionIssues } from './issues'
import { professionKeyValue, professionTabs } from './layout'
import { createState } from './state'

const categoryLabel = (category: number): string =>
  SKILL_CATEGORIES.find((c) => c.value === category)?.label ?? `Category ${category}`

/** Professions first, then secondary skills, then the rest by category. */
const categoryRank = (item: ProfessionListItem): number =>
  item.category === 11 ? 0 : item.category === 9 ? 1 : 2 + item.category

/**
 * Professions: skills and their recipes. SkillLine.dbc, SkillLineAbility.dbc and
 * SkillRaceClassInfo.dbc in the DBC database (imported on the DBC page), edited as one record per
 * skill, with the crafting columns of the recipe spells (what they make and need). Export writes
 * the files.
 */
export function renderProfessions(root: HTMLElement): PageInstance {
  const api = window.api.professions
  const state = createState()
  // Read again: SpellIcon.dbc may have been imported since.
  resetSpellIcons()

  const exporter = dbcExport({
    tables: ['skillline', 'skilllineability', 'skillraceclassinfo', 'spell'],
    files: ['SkillLine.dbc', 'SkillLineAbility.dbc', 'SkillRaceClassInfo.dbc', 'Spell.dbc'],
    noun: 'skill',
    onlyChanged: true,
    isDirty: () => page.isDirty?.() ?? false
  })

  const page = renderRecordPage<ProfessionRecord, ProfessionListItem>(root, {
    title: 'Skills',
    icon: faHammer,
    noun: 'skill',
    headerActions: exporter.actions,
    savedMessage:
      'Saved to the DBC database. Export, then put the DBC files in a client patch (DBFilesClient\\) and in the server’s dbc folder, and restart worldserver. Spell.dbc is only exported when an ability spell changed.',

    list: {
      index: indexOf('professions'),
      settingsKey: 'professionList',
      plural: 'skills',
      placeholder: 'Filter by name or ID…',
      sorts: [
        entrySort('ID'),
        nameSort('Name'),
        amountSort('category', 'Category', categoryRank),
        amountSort('recipes', 'Count', (i) => i.recipes)
      ],
      matches: (p, q) => p.name.toLowerCase().includes(q) || categoryLabel(p.category).toLowerCase().includes(q),
      icon: (p) => spellIconImage(p.icon, 28, 0, true),
      row: (p) => ({
        name: p.name || '(no name)',
        sub: categoryLabel(p.category),
        meta: [
          p.recipes
            ? { text: plural(p.recipes, 'ability', 'abilities') }
            : { text: 'no abilities', className: 'list-rank' }
        ]
      })
    },

    editor: {
      table: skillLine,
      main: (r) => r.skill,
      title: (r) => asText(r.skill.name_enus) || '(no name)',
      subtitle: (r) => categoryLabel(asNumber(r.skill.category)),
      tabs: professionTabs(state),
      issues: (r) => findProfessionIssues(state, r),
      keyValue: professionKeyValue,
      chips: (r) => [
        plural(r.abilities.length, 'ability', 'abilities'),
        'skillline + skilllineability + skillraceclassinfo'
      ]
    },

    api: {
      load: (id) => api.load(id),
      save: async (record) => {
        const saved = await api.save(record)
        // New and changed recipe spells show in the Spells page's list and the spell pickers.
        if (record.spells.length) {
          invalidateLookups('spell')
          void indexOf('spells')
            .load(true)
            .catch(() => {})
        }
        return saved
      },
      create: (id, name, copyFrom) => api.create(id, name, copyFrom),
      nextEntry: () => api.nextEntry()
    },
    toListItem: (r) => ({
      entry: asNumber(r.skill.id),
      name: asText(r.skill.name_enus),
      category: asNumber(r.skill.category),
      recipes: r.abilities.length,
      rules: r.races.length,
      icon: asNumber(r.skill.icon_id)
    }),
    duplicateNote: (r) =>
      `Copies skill ${r.skill.id} with its race/class rows to a new ID. Its ${plural(r.abilities.length, 'ability', 'abilities')} are not copied: a spell belongs to one skill line.`,
    prepareDelete: async (id, name) => {
      const usage = await api.usage(id)
      return {
        details: [
          h(
            'p',
            {},
            `Delete skill ${id} "${name}" with its ${plural(usage.recipes, 'ability', 'abilities')} and ${plural(usage.rules, 'race/class row')} from the DBC database? It cannot be undone. The spells stay. The client and server keep the skill until the DBC files are exported and replaced.`
          ),
          h(
            'div',
            { class: 'callout warning' },
            fa(faTriangleExclamation),
            h(
              'p',
              {},
              'Characters who have the skill, trainers and items that require it (RequiredSkill), and loot or quests that refer to it are not changed here.'
            )
          )
        ],
        run: async () => {
          await api.delete(id)
          return `Deleted skill ${id}. Export the DBC files to apply it.`
        }
      }
    }
  })

  return {
    isDirty: () => page.isDirty?.() ?? false,
    canLeave: () => page.canLeave?.() ?? Promise.resolve(true),
    dispose: () => {
      exporter.dispose()
      page.dispose?.()
    }
  }
}
