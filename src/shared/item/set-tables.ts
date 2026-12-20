import { asNumber, asText, col, type Row, type TableDef } from '../schema'
import { TITLE_LOCALES, TITLE_LOCALE_FLAGS } from '../title/tables'

export const memberColumns = Array.from({ length: 17 }, (_, index) => 'item_' + (index + 1))
export const bonusSlots = Array.from({ length: 8 }, (_, index) => ({
  spell: 'effect_spell_id_' + (index + 1),
  pieces: 'effect_item_count_' + (index + 1)
}))
export const setNameColumns = TITLE_LOCALES.map(({ id }) => 'name_' + id)

export const itemSetTable: TableDef = {
  name: 'itemset',
  key: ['id'],
  fields: [
    col('id', 'ID', 'u32', 0, { readonly: true }),
    ...TITLE_LOCALES.map(({ id, label }) => col('name_' + id, id === 'enus' ? 'Set name' : label, 'text', '')),
    col('name_flags', 'Locale flags', 'u32', TITLE_LOCALE_FLAGS),
    ...memberColumns.map((column, index) =>
      col(column, 'Item ' + (index + 1), 'u32', 0, { control: { kind: 'ref', lookup: 'lootItem' } })
    ),
    ...bonusSlots.flatMap(({ spell, pieces }, index) => [
      col(pieces, 'Pieces required', 'u32', 0),
      col(spell, 'Bonus spell ' + (index + 1), 'u32', 0, { control: { kind: 'ref', lookup: 'spell' } })
    ]),
    col('req_skill_id', 'Required skill', 'u32', 0, { control: { kind: 'ref', lookup: 'skill' } }),
    col('req_skill_rank', 'Required skill rank', 'u32', 0)
  ]
}

export interface ItemSetRecord {
  template: Row
}

export interface ItemSetListItem {
  entry: number
  name: string
  pieces: number
  bonuses: number
}

export const setMembers = (row: Row): number[] => memberColumns.map((column) => asNumber(row[column])).filter(Boolean)

export function describeItemSet(row: Row): ItemSetListItem {
  const entry = asNumber(row.id)
  return {
    entry,
    name: setNameColumns.map((column) => asText(row[column]).trim()).find(Boolean) ?? 'Set ' + entry,
    pieces: setMembers(row).length,
    bonuses: bonusSlots.filter(({ spell }) => asNumber(row[spell]) > 0).length
  }
}

export function itemSetErrors(row: Row): [string, string][] {
  const errors: [string, string][] = []
  const used = new Set<number>()
  for (const column of memberColumns) {
    const item = asNumber(row[column])
    if (item && used.has(item)) errors.push([column, 'Each item can appear only once in a set.'])
    if (item) used.add(item)
  }
  for (const { spell, pieces } of bonusSlots) {
    const required = asNumber(row[pieces])
    if (row[spell] && (required < 1 || required > memberColumns.length))
      errors.push([pieces, 'Enter a threshold from 1 to 17 pieces.'])
    if (required && !row[spell]) errors.push([spell, 'Choose a spell for this bonus.'])
  }
  if (row.req_skill_rank && !row.req_skill_id) errors.push(['req_skill_id', 'Choose a skill for this rank.'])
  return errors
}
