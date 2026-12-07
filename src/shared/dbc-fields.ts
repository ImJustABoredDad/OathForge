/**
 * Field helpers for DBC tables in the DBC database (DBCTool's layouts): a localized string is 16
 * locale columns `<name>_enus` … `<name>_unused_4` plus `<name>_flags`.
 */
import { col, type FieldDef } from './schema'
import { TITLE_LOCALES } from './title/tables'

/** The client's own locale flags value, as the stock DBC rows have it. */
export const LOCALE_FLAGS = 16712190

/** The locale columns of one DBC string (`<name>_enus` … `<name>_unused_4`) and its flags column. */
export function localized(name: string, label: string, hint: string, extra: Partial<FieldDef> = {}): FieldDef[] {
  return [
    ...TITLE_LOCALES.map((l, i): FieldDef => ({
      column: `${name}_${l.id}`,
      label: i === 0 ? label : l.label,
      type: 'text',
      default: '',
      hint: i === 0 ? hint : `${label} in the ${l.label} client.`,
      ...(i === 0 ? extra : {})
    })),
    col(`${name}_flags`, `${label} locale flags`, 'u32', LOCALE_FLAGS, {
      hint: 'The string’s locale mask. The client’s own rows use 16712190.'
    })
  ]
}

/** The names of a string's translation columns (every locale but English). */
export const translationColumns = (name: string): string[] => TITLE_LOCALES.slice(1).map((l) => `${name}_${l.id}`)
