/**
 * CharTitles.dbc as imported into the DBC database (table `chartitles`, DBCTool's layout):
 * the titles a character can pick. Layout: CharTitlesEntry in DBCStructure.h (3.3.5).
 */
import type { FieldDef, Row, TableDef } from '../schema'

/** Locale columns of a DBC string, in file order (DBCTool's names). */
export const TITLE_LOCALES: { id: string; label: string }[] = [
  { id: 'enus', label: 'English' },
  { id: 'kokr', label: 'Korean' },
  { id: 'frfr', label: 'French' },
  { id: 'dede', label: 'German' },
  { id: 'zhcn', label: 'Chinese (simplified)' },
  { id: 'zhtw', label: 'Chinese (traditional)' },
  { id: 'eses', label: 'Spanish (Spain)' },
  { id: 'esmx', label: 'Spanish (Mexico)' },
  { id: 'ruru', label: 'Russian' },
  { id: 'jajp', label: 'Japanese' },
  { id: 'ptpt', label: 'Portuguese' },
  { id: 'itit', label: 'Italian' },
  { id: 'unused_1', label: 'Unused 1' },
  { id: 'unused_2', label: 'Unused 2' },
  { id: 'unused_3', label: 'Unused 3' },
  { id: 'unused_4', label: 'Unused 4' }
]

/** The locale flags the client's own titles use (as in the user's example row). */
export const TITLE_LOCALE_FLAGS = 16712190

/** PLAYER__FIELD_KNOWN_TITLES holds 3 × 64 bits (MAX_TITLE_INDEX in Player.h), so mask_id is 0–191. */
export const TITLE_MASK_LIMIT = 192

export type TitleGender = 'male' | 'female'

export const titleColumn = (gender: TitleGender, locale: string): string => `${gender}_${locale}`

/** The translation columns of one gender (every locale but English). */
export const translationColumns = (gender: TitleGender): string[] =>
  TITLE_LOCALES.slice(1).map((l) => titleColumn(gender, l.id))

function genderFields(gender: TitleGender): FieldDef[] {
  const Gender = gender === 'male' ? 'Male' : 'Female'
  return [
    ...TITLE_LOCALES.map((l, i): FieldDef => ({
      column: titleColumn(gender, l.id),
      label: i === 0 ? `${Gender} title` : l.label,
      type: 'text',
      default: '',
      hint:
        i === 0
          ? `Shown for ${gender} characters. %s is where the character’s name goes, e.g. "Private %s" or "%s the Explorer".`
          : `${Gender} title in the ${l.label} client.`
    })),
    {
      column: `${gender}_flags`,
      label: `${Gender} locale flags`,
      type: 'u32',
      default: TITLE_LOCALE_FLAGS,
      hint: `The string’s locale mask. The client’s own titles use ${TITLE_LOCALE_FLAGS}.`
    }
  ]
}

export const charTitles: TableDef = {
  name: 'chartitles',
  key: ['id'],
  fields: [
    {
      column: 'id',
      label: 'ID',
      type: 'u32',
      default: 0,
      readonly: true,
      hint: 'The title id: quest_template.RewardTitle, achievement rewards and .title add use it.'
    },
    {
      column: 'condition',
      label: 'Condition',
      type: 'u32',
      default: 0,
      hint: 'CharTitles.dbc field 1. TrinityCore doesn’t read it (DBCStructure.h leaves it out).'
    },
    ...genderFields('male'),
    ...genderFields('female'),
    {
      column: 'mask_id',
      label: 'Bit index',
      type: 'u32',
      default: 0,
      hint: `Which bit of the character’s known titles this is (PLAYER__FIELD_KNOWN_TITLES), 0–${TITLE_MASK_LIMIT - 1}. Every title needs its own.`
    }
  ]
}

export interface CharTitleRecord {
  template: Row
}

export interface CharTitleListItem {
  entry: number
  /** The male English title. */
  name: string
  female: string
  mask: number
}
