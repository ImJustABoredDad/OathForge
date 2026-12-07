import { faBolt, faIdCard, faListOl } from '@fortawesome/free-solid-svg-icons'
import { GO_DATA, GO_TYPE } from '@shared/gameobject/enums'
import {
  DATA_COLUMNS,
  dataFieldsFor,
  gameobjectTemplate,
  gameobjectTemplateAddon,
  type GameObjectRecord
} from '@shared/gameobject/tables'
import { type TableDef } from '@shared/schema'
import type { EditorContext, EditorTab, SectionDef } from '../../components/record/record-editor'
import { addonTab } from '../../components/record/addon-tab'
import { h } from '../../lib/dom'
import { GAMEOBJECT_QUEST_TABLES, GAMEOBJECT_TYPE_QUESTGIVER } from '@shared/quest/tables'
import { giverQuestsTab } from '../quests/giver-tab'

export const typeLabel = (type: unknown): string =>
  GO_TYPE.find((t) => t.value === type)?.label ?? `Type ${String(type)}`

/**
 * Where every column appears. Data0–Data23 are on the Data tab, labelled for the object's
 * type; the addon has its own tab. entry is shown in the editor header.
 */
export const GAMEOBJECT_TABS: EditorTab<GameObjectRecord>[] = [
  {
    id: 'general',
    label: 'General',
    icon: faIdCard,
    sections: [
      { title: 'Name', columns: ['name', 'castBarCaption', 'IconName', 'unk1'] },
      { title: 'Type & Model', columns: ['type', 'displayId', 'size'] },
      { title: 'AI & Scripts', columns: ['AIName', 'ScriptName', 'StringId', 'VerifiedBuild'] }
    ]
  },
  {
    id: 'data',
    label: 'Data',
    icon: faListOl,
    render: dataTab,
    isDirty: (draft, original) => DATA_COLUMNS.some((c) => draft.template[c] !== original.template[c])
  },
  {
    id: 'addon',
    label: 'Addon',
    icon: faBolt,
    render: renderAddon,
    isDirty: (draft, original) => JSON.stringify(draft.addon) !== JSON.stringify(original.addon)
  },
  giverQuestsTab<GameObjectRecord>({
    tables: GAMEOBJECT_QUEST_TABLES,
    noun: 'game object',
    problem: (r) => (Number(r.template.type) === GAMEOBJECT_TYPE_QUESTGIVER ? null : GAMEOBJECT_NOT_GIVER)
  })
]

/** Shown when a game object has quests but isn't a quest giver. */
export const GAMEOBJECT_NOT_GIVER =
  'It isn’t of type Quest giver (2) (General → Type), so it won’t offer or take these quests.'

/** Data0–Data23 for the current type: what the server uses, what only the client gets, and leftovers. */
function dataTab(ctx: EditorContext<GameObjectRecord>): Node[] {
  const template = (): GameObjectRecord['template'] => ctx.draft().template
  const type = Number(template().type)
  const { used, unused } = dataFieldsFor(type)
  const defined = new Set((GO_DATA[type] ?? []).map((d) => `Data${d.n}`))
  // Columns the type doesn't define, shown only when they hold a value (so it can be cleared).
  const leftovers = DATA_COLUMNS.filter((c) => !defined.has(c) && Number(template()[c] ?? 0) !== 0)
  const table: TableDef = {
    ...gameobjectTemplate,
    fields: [...used, ...unused, ...gameobjectTemplate.fields.filter((f) => leftovers.includes(f.column))]
  }
  const intro = h(
    'p',
    { class: 'tab-intro muted' },
    `What Data0–Data23 mean depends on the type (General tab). This is a ${typeLabel(type)} (type ${type}).`
  )
  const nodes: Node[] = [intro]
  if (used.length) {
    nodes.push(
      ctx.section({ title: `${typeLabel(type)} data`, columns: used.map((f) => f.column) }, table, 't', template)
    )
  }
  if (unused.length) {
    nodes.push(
      ctx.section({ title: 'Only Sent to the Client', columns: unused.map((f) => f.column) }, table, 't', template)
    )
  }
  if (leftovers.length) {
    nodes.push(ctx.section({ title: 'Not Used by This Type', columns: leftovers }, table, 't', template))
  }
  if (!used.length && !unused.length && !leftovers.length) {
    nodes.push(h('div', { class: 'empty-state' }, h('p', {}, `A ${typeLabel(type)} has no data fields.`)))
  }
  return nodes
}

const ADDON_SECTIONS: SectionDef[] = [
  { title: 'Faction & Money', columns: ['faction', 'mingold', 'maxgold'] },
  { title: 'Flags', columns: ['flags'] },
  { title: 'Art Kits', columns: ['artkit0', 'artkit1', 'artkit2', 'artkit3'] }
]

/** gameobject_template_addon. */
function renderAddon(ctx: EditorContext<GameObjectRecord>): Node[] {
  return addonTab(ctx, {
    table: gameobjectTemplateAddon,
    sections: ADDON_SECTIONS,
    noun: 'game object',
    intro:
      'gameobject_template_addon applies to every spawn of this object. A spawn’s own gameobject_addon row can override parts of it.'
  })
}
