/**
 * gameobject_template and gameobject_template_addon, column by column, matching the
 * TrinityCore 3.3.5 world database (sql/base/dev/world_database.sql). Every DataN column is
 * a signed int there (the server reads them with GetInt32: Data1 and Data6 can be -1).
 */
import { ICON_NAME } from '../creature/enums'
import { col, type Control, type FieldDef, type Row, type TableDef } from '../schema'
import * as E from './enums'

export const DATA_COLUMNS = Array.from({ length: 24 }, (_, i) => `Data${i}`)

export const gameobjectTemplate: TableDef = {
  name: 'gameobject_template',
  key: ['entry'],
  fields: [
    col('entry', 'Entry', 'u32', 0, { readonly: true, hint: 'Unique id of the game object' }),
    col('type', 'Type', 'u8', 0, {
      control: { kind: 'select', options: E.GO_TYPE },
      hint: 'What the object does; it decides what Data0–Data23 mean'
    }),
    col('displayId', 'Display', 'u32', 0, {
      control: { kind: 'ref', lookup: 'gameobjectDisplay' },
      hint: 'GameObjectDisplayInfo.dbc id'
    }),
    col('name', 'Name', 'text', '', { maxLength: 100 }),
    col('IconName', 'Cursor', 'text', '', {
      maxLength: 100,
      control: { kind: 'select', options: ICON_NAME },
      hint: 'Mouse cursor shown over the object'
    }),
    col('castBarCaption', 'Cast bar text', 'text', '', {
      maxLength: 100,
      hint: 'Shown in the cast bar while the object is being used'
    }),
    col('unk1', 'Unknown 1', 'text', '', { maxLength: 100, hint: 'Unknown; only sent to the client' }),
    col('size', 'Size', 'float', 1, { hint: 'Model scale. Must be set: 1 = the model’s own size' }),
    ...DATA_COLUMNS.map((c, i) => col(c, `Data${i}`, 'i32', 0, { hint: 'Meaning depends on the type' })),
    col('AIName', 'AI', 'text', '', {
      maxLength: 64,
      control: { kind: 'select', options: E.GO_AI_NAME },
      hint: 'ScriptName overrides this when both are set'
    }),
    col('ScriptName', 'Script name', 'text', '', {
      maxLength: 64,
      control: { kind: 'text', suggest: 'gameobjectScriptName' },
      hint: 'C++ script from the scripting engine'
    }),
    col('StringId', 'String id', 'text', null, {
      maxLength: 64,
      nullable: true,
      hint: 'Name scripts can find this template by'
    }),
    col('VerifiedBuild', 'Verified build', 'i32', null, {
      nullable: true,
      hint: 'TrinityDB marker: 0 = not parsed, >0 = parsed from that client build, -1 = placeholder, negative build = parsed then edited by hand'
    })
  ]
}

export const gameobjectTemplateAddon: TableDef = {
  name: 'gameobject_template_addon',
  key: ['entry'],
  fields: [
    col('entry', 'Entry', 'u32', 0, { readonly: true }),
    col('faction', 'Faction', 'u16', 0, {
      control: { kind: 'ref', lookup: 'faction' },
      hint: 'FactionTemplate.dbc id, if any'
    }),
    col('flags', 'Flags', 'u32', 0, { control: { kind: 'flags', options: E.GO_FLAGS } }),
    col('mingold', 'Min money', 'u32', 0, {
      control: { kind: 'money' },
      hint: 'Copper dropped when used. Only chests and fishing holes'
    }),
    col('maxgold', 'Max money', 'u32', 0, { control: { kind: 'money' }, hint: 'In copper' }),
    ...[0, 1, 2, 3].map((i) =>
      col(`artkit${i}`, `Art kit ${i}`, 'i32', 0, {
        hint: 'GameObjectArtKit.dbc id; shown when a spell activates the object (effect 86, misc value 19–22)'
      })
    )
  ]
}

/** gameobject_template with Data0–Data23 labelled and edited for one type. */
export function dataFieldsFor(type: number): { used: FieldDef[]; unused: FieldDef[] } {
  const defs = E.GO_DATA[type] ?? []
  const base = new Map(gameobjectTemplate.fields.map((f) => [f.column, f]))
  const used: FieldDef[] = []
  const unused: FieldDef[] = []
  for (const d of defs) {
    const field = base.get(`Data${d.n}`)!
    const control: Control | undefined = d.lookup
      ? { kind: 'ref', lookup: d.lookup }
      : d.options
        ? { kind: 'select', options: d.options }
        : d.bool
          ? { kind: 'bool' }
          : undefined
    const view: FieldDef = { ...field, label: `${d.label} (Data${d.n})`, hint: d.hint, control }
    ;(d.unused ? unused : used).push(view)
  }
  return { used, unused }
}

/** A game object with both tables. */
export interface GameObjectRecord {
  template: Row
  /** null when it has no gameobject_template_addon row. */
  addon: Row | null
  /** gameobject_queststarter / gameobject_questender rows of this game object. */
  questStarts: Row[]
  questEnds: Row[]
}

export interface GameObjectListItem {
  entry: number
  name: string
  type: number
  displayId: number
}

export interface GameObjectUsage {
  spawns: number
  /** Rows in gameobject_queststarter and gameobject_questender. */
  quests: number
}

/** Values for a new game object that the server accepts without startup errors. */
export const NEW_GAMEOBJECT_OVERRIDES: Row = {
  type: 5,
  size: 1
}
