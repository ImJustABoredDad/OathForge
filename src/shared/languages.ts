import type { Option } from './schema'

/**
 * Chat languages (Languages.dbc ids), as listed in lang_description in ObjectMgr.cpp.
 * The server treats any other value as unknown.
 */
export const LANGUAGE: Option[] = [
  { value: 0, label: 'Universal', hint: 'Understood by everyone' },
  { value: 1, label: 'Orcish' },
  { value: 2, label: 'Darnassian' },
  { value: 3, label: 'Taurahe' },
  { value: 6, label: 'Dwarvish' },
  { value: 7, label: 'Common' },
  { value: 8, label: 'Demonic' },
  { value: 9, label: 'Titan' },
  { value: 10, label: 'Thalassian' },
  { value: 11, label: 'Draconic' },
  { value: 12, label: 'Kalimag' },
  { value: 13, label: 'Gnomish' },
  { value: 14, label: 'Troll' },
  { value: 33, label: 'Gutterspeak' },
  { value: 35, label: 'Draenei' },
  { value: 36, label: 'Zombie' },
  { value: 37, label: 'Gnomish binary' },
  { value: 38, label: 'Goblin binary' }
]
