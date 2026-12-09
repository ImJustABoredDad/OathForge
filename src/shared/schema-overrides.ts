import type { Dispose, EnumPatch, TablePatch } from './plugin-api'
import type { FieldDef, Option, TableDef } from './schema'

/**
 * Table definitions and value lists are shared constants the whole UI reads (the editors, validation, the field
 * controls). A plugin (a game version) changes them here: every change is a layer over the app's own definition,
 * recomputed in place whenever a layer comes or goes, so the pages that hold the definition see it at once and a plugin
 * that stops puts the 3.3.5 definition back. The renderer and the main process each hold their own copy of the definitions, so a game
 * version plugin applies its changes in both (core.versions.whenSelected in the page, engine.schema in its engine module).
 */

const tableModules = import.meta.glob<Record<string, unknown>>('./*/tables.ts', { eager: true })
const enumModules = import.meta.glob<Record<string, unknown>>('./*/enums.ts', { eager: true })

const folderOf = (path: string): string =>
  path
    .split('/')
    .at(-2)!
    .replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase())

const isTable = (v: unknown): v is TableDef =>
  !!v && typeof v === 'object' && typeof (v as TableDef).name === 'string' && Array.isArray((v as TableDef).fields)

interface TableState {
  def: TableDef
  baseFields: FieldDef[]
  baseKey: string[]
  layers: TablePatch[]
}
const tables = new Map<string, TableState>()
let scanned = false

function scan(): void {
  if (scanned) return
  scanned = true
  for (const module of Object.values(tableModules))
    for (const value of Object.values(module))
      if (isTable(value) && !tables.has(value.name))
        tables.set(value.name, { def: value, baseFields: [...value.fields], baseKey: [...value.key], layers: [] })
}

/** The names of the tables a plugin can override (their SQL names). */
export function overridableTables(): string[] {
  scan()
  return [...tables.keys()].sort()
}

function applyTable(state: TableState): void {
  let fields = [...state.baseFields]
  let key = [...state.baseKey]
  for (const layer of state.layers) {
    if (layer.remove?.length) fields = fields.filter((f) => !layer.remove!.includes(f.column))
    for (const [column, change] of Object.entries(layer.change ?? {}))
      fields = fields.map((f) => (f.column === column ? { ...f, ...change } : f))
    if (layer.add?.length) {
      const added = layer.add.map((f): FieldDef => ({ ...f, custom: true }))
      fields = fields.filter((f) => !added.some((a) => a.column === f.column))
      const at = layer.after ? fields.findIndex((f) => f.column === layer.after) : -1
      fields.splice(at >= 0 ? at + 1 : fields.length, 0, ...added)
    }
    if (layer.key) key = [...layer.key]
  }
  state.def.fields.splice(0, state.def.fields.length, ...fields)
  state.def.key.splice(0, state.def.key.length, ...key)
}

/** Changes a table's definition (columns added, removed or changed; key) until the returned function is called. */
export function overrideTable(table: string, patch: TablePatch): Dispose {
  scan()
  const state = tables.get(table)
  if (!state) throw new Error(`There is no table "${table}". Tables: ${overridableTables().join(', ')}.`)
  state.layers.push(patch)
  applyTable(state)
  return () => {
    state.layers = state.layers.filter((l) => l !== patch)
    applyTable(state)
  }
}

interface EnumState {
  list: Option[]
  base: Option[]
  layers: EnumPatch[]
}
const enums = new Map<string, EnumState>()
let enumsScanned = false

function scanEnums(): void {
  if (enumsScanned) return
  enumsScanned = true
  for (const [path, module] of Object.entries(enumModules))
    for (const [name, value] of Object.entries(module))
      if (Array.isArray(value) && value.every((o) => o && typeof o === 'object' && 'value' in o && 'label' in o))
        enums.set(`${folderOf(path)}.${name}`, { list: value as Option[], base: [...(value as Option[])], layers: [] })
}

/** The value lists a plugin can override: 'item.QUALITY'… */
export function overridableEnums(): string[] {
  scanEnums()
  return [...enums.keys()].sort()
}

function applyEnum(state: EnumState): void {
  let list = [...state.base]
  for (const layer of state.layers) {
    if (layer.replace) list = [...layer.replace]
    if (layer.remove?.length) list = list.filter((o) => !layer.remove!.includes(o.value))
    if (layer.add?.length) {
      list = list.filter((o) => !layer.add!.some((a) => a.value === o.value))
      list.push(...layer.add)
    }
  }
  state.list.splice(0, state.list.length, ...list)
}

/** Changes a value list ('item.QUALITY': values added, removed, relabelled or all replaced) until the returned function is called. */
export function overrideEnum(path: string, patch: EnumPatch): Dispose {
  scanEnums()
  const state = enums.get(path)
  if (!state) throw new Error(`There is no value list "${path}". Lists: ${overridableEnums().join(', ')}.`)
  state.layers.push(patch)
  applyEnum(state)
  return () => {
    state.layers = state.layers.filter((l) => l !== patch)
    applyEnum(state)
  }
}
