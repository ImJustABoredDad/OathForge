import type { Dispose, SettingField, SettingsValue } from '@shared/plugin-api'
import type { PluginSettingValues, Settings } from '@shared/settings'

/**
 * The settings plugins declare and their values. Values live in settings.json (pluginSettings.<id>);
 * this keeps a copy so a plugin reads them at once (core.settings.get), tells whoever listens when one
 * changes, and writes them through the same IPC as the Settings page. The Settings page draws a panel
 * for every plugin with declared fields (fields()).
 */

interface Declared {
  name: string
  fields: SettingField[]
}

const declared = new Map<string, Declared[]>()
let values: PluginSettingValues = {}
let loaded: Promise<void> | null = null
const changeListeners = new Map<string, Set<(key: string, value: SettingsValue) => void>>()
const defsListeners = new Set<() => void>()
const appListeners = new Set<(s: Settings) => void>()
let writing: Promise<unknown> = Promise.resolve()

/** Reads the saved values (once); every plugin start waits for it. */
export function loadPluginSettings(): Promise<void> {
  loaded ??= window.api.settings.get().then((s) => void (values = s.pluginSettings))
  return loaded
}

/** The default of a field (null when it has none). */
export const defaultOf = (field: SettingField): SettingsValue =>
  ('default' in field ? (field.default as SettingsValue | undefined) : undefined) ?? (field.type === 'bool' ? false : field.type === 'number' ? 0 : '')

/** Every field of `plugin`, in the order declared. */
export function fieldsOf(plugin: string): SettingField[] {
  return (declared.get(plugin) ?? []).flatMap((d) => d.fields)
}

/** The plugins that have declared settings now (the Settings page lists them). */
export function pluginsWithSettings(): { id: string; name: string; fields: SettingField[] }[] {
  return [...declared.entries()]
    .map(([id, list]) => ({ id, name: list[0]!.name, fields: list.flatMap((d) => d.fields) }))
    .filter((p) => p.fields.length)
}

/** Adds fields for a plugin; the Settings page draws them. Returns what removes them again. */
export function declareSettings(plugin: string, name: string, fields: SettingField[]): Dispose {
  const entry = { name, fields }
  declared.set(plugin, [...(declared.get(plugin) ?? []), entry])
  defsListeners.forEach((fn) => fn())
  return () => {
    const rest = (declared.get(plugin) ?? []).filter((d) => d !== entry)
    if (rest.length) declared.set(plugin, rest)
    else declared.delete(plugin)
    defsListeners.forEach((fn) => fn())
  }
}

/** The saved value of a setting, its default when it has none saved, null for an undeclared one. */
export function getSetting(plugin: string, key: string): SettingsValue {
  const saved = values[plugin]?.[key]
  if (saved !== undefined) return saved
  const field = fieldsOf(plugin).find((f) => f.key === key)
  return field ? defaultOf(field) : null
}

export function allSettings(plugin: string): Record<string, SettingsValue> {
  const result: Record<string, SettingsValue> = {}
  for (const f of fieldsOf(plugin)) result[f.key] = getSetting(plugin, f.key)
  for (const [k, v] of Object.entries(values[plugin] ?? {})) result[k] ??= v
  return result
}

export const savedValues = (plugin: string): Record<string, SettingsValue> => ({ ...(values[plugin] ?? {}) })

/** Checks a value against its field; returns the problem, or null. */
export function checkSetting(field: SettingField, value: SettingsValue): string | null {
  const bad = (what: string): string => `${field.label}: expected ${what}.`
  switch (field.type) {
    case 'bool':
      return typeof value === 'boolean' ? null : bad('true or false')
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return bad('a number')
      if (field.min !== undefined && value < field.min) return `${field.label}: at least ${field.min}.`
      if (field.max !== undefined && value > field.max) return `${field.label}: at most ${field.max}.`
      return null
    case 'select':
      return field.options.some((o) => o.value === value) ? null : bad('one of the options')
    case 'color':
      return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? null : bad('a colour (#rrggbb)')
    default:
      return typeof value === 'string' ? null : bad('text')
  }
}

/** Saves one value now (core.settings.set). */
export async function setSetting(plugin: string, key: string, value: SettingsValue): Promise<void> {
  await loadPluginSettings()
  const field = fieldsOf(plugin).find((f) => f.key === key)
  if (!field) throw new Error(`core.settings.set: no setting "${key}" is declared (use core.settings.define first).`)
  const problem = checkSetting(field, value)
  if (problem) throw new Error(`core.settings.set: ${problem}`)
  await saveAll({ ...values, [plugin]: { ...(values[plugin] ?? {}), [key]: value } })
}

/** Saves every plugin's values at once (the Settings page's Save), then tells the listeners what changed. */
export function saveAll(next: PluginSettingValues): Promise<void> {
  const task = writing.then(async () => {
    const result = await window.api.settings.update('pluginSettings', next)
    applySettings(result.pluginSettings)
    appListeners.forEach((fn) => fn(result))
  })
  writing = task.catch(() => {})
  return task
}

/** Takes new saved values and calls back for each value that differs from before. */
export function applySettings(next: PluginSettingValues): void {
  const before = values
  values = next
  for (const plugin of new Set([...Object.keys(before), ...Object.keys(next)])) {
    const keys = new Set([...Object.keys(before[plugin] ?? {}), ...Object.keys(next[plugin] ?? {})])
    for (const key of keys) {
      if (before[plugin]?.[key] === next[plugin]?.[key]) continue
      const value = getSetting(plugin, key)
      changeListeners.get(plugin)?.forEach((fn) => fn(key, value))
    }
  }
}

/** Called after any settings change made through the app (appearance, folders, a plugin's settings…). */
export function notifyAppSettings(settings: Settings): void {
  appListeners.forEach((fn) => fn(settings))
}

export function onSettingChange(plugin: string, fn: (key: string, value: SettingsValue) => void): Dispose {
  let set = changeListeners.get(plugin)
  if (!set) changeListeners.set(plugin, (set = new Set()))
  set.add(fn)
  return () => void set.delete(fn)
}

export function onAppSettingsChange(fn: (s: Settings) => void): Dispose {
  appListeners.add(fn)
  return () => void appListeners.delete(fn)
}

/** Called when a plugin declares or drops settings (the Settings page draws its panels again). */
export function onDeclaredChange(fn: () => void): Dispose {
  defsListeners.add(fn)
  return () => void defsListeners.delete(fn)
}
