import { faTriangleExclamation, faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons'
import { asNumber, asText } from '@shared/schema'
import { AURA_TYPES, SPELL_EFFECTS } from '@shared/spell/enums'
import { craftedItem, spell, type SpellListItem, type SpellRecord } from '@shared/spell/tables'
import { plural } from '@shared/text'
import { dbcExport } from '../../components/dbc-export'
import { amountSort, entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { resetSpellIcons, spellIconImage, spellIcons } from '../../components/spell-icon'
import { loadSpellLists, resetSpellLists } from '../../components/spell-lists'
import { indexOf } from '../../data/indexes'
import { h } from '../../lib/dom'
import type { PageArgs } from '../../lib/navigation'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'
import { findSpellIssues } from './issues'
import { spellTabs } from './layout'

const label = (options: { value: number | string; label: string }[], value: number): string =>
  options.find((o) => Number(o.value) === value)?.label ?? String(value)

/**
 * Spells: Spell.dbc in the DBC database (imported on the DBC page), edited one spell at a time.
 * The editor has the spell's text with the
 * tooltip as the client writes it, base values, the three effects, items, requirements,
 * interrupts and procs, attributes and the icon. Export writes Spell.dbc.
 */
export async function renderSpells(root: HTMLElement, args?: PageArgs): Promise<PageInstance> {
  const api = window.api.spells

  // The small tables behind the dropdowns and the description tags, and the icon names.
  resetSpellLists()
  resetSpellIcons()
  const lists = await loadSpellLists()
  const icons = await spellIcons()

  const exporter = dbcExport({
    tables: ['spell'],
    files: ['Spell.dbc'],
    noun: 'spell',
    onlyChanged: true,
    isDirty: () => page.isDirty?.() ?? false
  })

  const { tabs, keyValue } = spellTabs(lists, () => icons)

  const page = renderRecordPage<SpellRecord, SpellListItem>(root, {
    title: 'Spells',
    icon: faWandMagicSparkles,
    noun: 'spell',
    lookupKind: 'spell',
    headerActions: exporter.actions,
    openEntry: args?.entry,
    savedMessage:
      'Saved to the DBC database. Export Spell.dbc, then put it in a client patch (DBFilesClient\\Spell.dbc) and in the server’s dbc folder, and restart worldserver.',

    list: {
      index: indexOf('spells'),
      settingsKey: 'spellList',
      plural: 'spells',
      placeholder: 'Filter by name, rank or ID…',
      sorts: [entrySort('ID'), nameSort('Name'), amountSort('family', 'Family', (s) => s.family)],
      matches: (s, q) => s.name.toLowerCase().includes(q) || s.rank.toLowerCase().includes(q),
      icon: (s) => spellIconImage(s.icon, 28, s.item, true),
      row: (s) => ({
        name: s.name || '(no name)',
        sub: s.rank || null,
        meta: [
          {
            text: s.effects[0] ? label(SPELL_EFFECTS, s.effects[0]) : 'no effect',
            className: s.effects[0] ? undefined : 'list-rank'
          },
          ...(s.auras[0] ? [{ text: label(AURA_TYPES, s.auras[0]), className: 'list-rank' }] : [])
        ]
      })
    },

    editor: {
      table: spell,
      main: (r) => r.template,
      title: (r) => asText(r.template.spell_name_enus) || '(no name)',
      subtitle: (r) => asText(r.template.spell_subtext_enus) || null,
      tabs,
      issues: (r) => findSpellIssues(r, icons),
      keyValue,
      chips: (r) => [label(SPELL_EFFECTS, asNumber(r.template.effect_1)), 'spell']
    },

    api: {
      load: (id) => api.load(id),
      save: (record) => api.save(record),
      create: (id, name, copyFrom) => api.create(id, name, copyFrom),
      nextEntry: () => api.nextEntry()
    },
    toListItem: (r) => ({
      entry: asNumber(r.template.id),
      name: asText(r.template.spell_name_enus),
      rank: asText(r.template.spell_subtext_enus),
      effects: [1, 2, 3].map((i) => asNumber(r.template[`effect_${i}`])),
      auras: [1, 2, 3].map((i) => asNumber(r.template[`effect_apply_aura_name_${i}`])),
      family: asNumber(r.template.spell_class_set),
      icon: asNumber(r.template.spell_icon_id),
      item: craftedItem(
        asNumber(r.template.attributes),
        asNumber(r.template.effect_1),
        asNumber(r.template.effect_item_type_1)
      )
    }),
    duplicateNote: (r) => `Copies spell ${r.template.id} to a new ID, with its text, effects and every translation.`,
    prepareDelete: async (id, name) => {
      const usage = await api.usage(id)
      return {
        details: [
          h(
            'p',
            {},
            `Delete spell ${id} "${name}" from the DBC database? It cannot be undone. The client and server keep it until Spell.dbc is exported and replaced.`
          ),
          h(
            'div',
            { class: 'callout warning' },
            fa(faTriangleExclamation),
            h(
              'p',
              {},
              `${usage.recipes ? `It is ${plural(usage.recipes, 'ability', 'abilities')} of a skill line. ` : ''}Items, trainers, quests, creatures and other spells that use it are not changed here.`
            )
          )
        ],
        run: async () => {
          await api.delete(id)
          return `Deleted spell ${id}. Export Spell.dbc to apply it.`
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
