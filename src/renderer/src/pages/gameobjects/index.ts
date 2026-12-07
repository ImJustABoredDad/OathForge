import { faDungeon } from '@fortawesome/free-solid-svg-icons'
import { gameobjectTemplate, type GameObjectListItem, type GameObjectRecord } from '@shared/gameobject/tables'
import { amountSort, entrySort, nameSort } from '../../components/record/record-list'
import { renderRecordPage } from '../../components/record/record-page'
import { gameobjectIndex } from '../../data/indexes'
import type { PageArgs } from '../../lib/navigation'
import type { PageInstance } from '../index'
import { findIssues } from './issues'
import { GAMEOBJECT_TABS, typeLabel } from './layout'
import { createGameObjectPreview } from './preview'
import { deleteSpawnedPlan } from '../../components/record/delete-plans'
import { plural } from '@shared/text'
import { questRows } from '../quests/giver-tab'

export function renderGameObjects(root: HTMLElement, args?: PageArgs): PageInstance {
  return renderRecordPage<GameObjectRecord, GameObjectListItem>(root, {
    openEntry: args?.entry,
    title: 'Game Objects',
    icon: faDungeon,
    noun: 'game object',
    lookupKind: 'gameobject',
    savedMessage: 'Saved. Restart worldserver to apply; players may need to clear their WDB cache.',

    list: {
      index: gameobjectIndex,
      settingsKey: 'gameobjectList',
      plural: 'game objects',
      placeholder: 'Filter by name, type or entry…',
      sorts: [entrySort(), nameSort(), amountSort('type', 'Type', (i) => i.type)],
      matches: (g, q) => g.name.toLowerCase().includes(q) || typeLabel(g.type).toLowerCase().includes(q),
      row: (g) => ({
        name: g.name,
        sub: typeLabel(g.type),
        meta: [{ text: g.displayId ? `Display ${g.displayId}` : 'No display', className: 'muted' }]
      })
    },

    editor: {
      table: gameobjectTemplate,
      main: (r) => r.template,
      tabs: GAMEOBJECT_TABS,
      issues: findIssues,
      keyValue: (r, key) => {
        const parts = key.split(':')
        if (parts[0] === 'a') return r.addon?.[parts[1]!]
        if (parts[0] === 'qs') return r.questStarts[Number(parts[1])]?.[parts[2]!]
        if (parts[0] === 'qe') return r.questEnds[Number(parts[1])]?.[parts[2]!]
        return undefined
      },
      subtitle: () => null,
      chips: (r) => [typeLabel(r.template.type)]
    },

    preview: createGameObjectPreview,
    api: window.api.gameobjects,
    toListItem: (r) => ({
      entry: Number(r.template.entry),
      name: String(r.template.name ?? ''),
      type: Number(r.template.type),
      displayId: Number(r.template.displayId)
    }),
    loadChips: async (entry) => {
      const { spawns } = await window.api.gameobjects.usage(entry)
      return [`${plural(spawns, 'spawn')}`]
    },
    duplicateNote: (r) =>
      `Copies game object ${r.template.entry}${r.addon ? ' with its addon row' : ''}. Spawns and the quests it starts and ends are not copied.`,
    prepareDelete: async (entry, name) => {
      const { spawns, quests } = await window.api.gameobjects.usage(entry)
      return deleteSpawnedPlan({
        what: `game object ${entry}`,
        message: `Delete game object ${entry} "${name}"? This removes its gameobject_template and gameobject_template_addon rows${questRows(quests, 'gameobject')}. It cannot be undone.`,
        spawns,
        noun: 'game object',
        spawnTables: 'gameobject and gameobject_addon',
        remove: (deleteSpawns) => window.api.gameobjects.delete(entry, deleteSpawns)
      })
    }
  })
}
