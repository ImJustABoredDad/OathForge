import {
  faDragon,
  faDungeon,
  faBookmark,
  faEye,
  faGear,
  faCrown,
  faHammer,
  faWandMagicSparkles,
  faMap,
  faSackDollar,
  faShieldHalved,
  faTable,
  faPuzzlePiece,
  faScroll,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import { renderCreatures } from './creatures'
import { renderDbc } from './dbc/index'
import { renderTitles } from './titles/index'
import { renderProfessions } from './professions/index'
import { renderSpells } from './spells/index'
import { renderDisplays } from './displays/index'
import { renderGameObjects } from './gameobjects/index'
import { renderItems } from './items'
import { renderLoot } from './loot'
import { renderQuests } from './quests/index'
import { renderMap } from './map/index'
import { renderOther } from './other/index'
import { renderSettings } from './settings'
import { renderPlugins } from './plugins'
import type { PageArgs } from '../lib/navigation'

/** What an open page can tell the app frame. Everything is optional. */
export interface PageInstance {
  /** True while the page has unsaved changes (checked when the window closes). */
  isDirty?(): boolean
  /** Asked before switching pages; resolve false to stay. */
  canLeave?(): Promise<boolean>
  /** Called when the page is closed: remove global listeners here. */
  dispose?(): void
}

export interface PageDef {
  id: string
  title: string
  icon: IconDefinition
  /** Fills the content area. Called every time the page is opened; `args` says what to open in it. */
  render: (root: HTMLElement, args?: PageArgs) => PageInstance | void | Promise<PageInstance | void>
  /** The sidebar heading it's listed under (none: on its own at the top). */
  group?: PageGroup
  /** Pinned to the bottom of the sidebar. */
  bottom?: boolean
  /**
   * A sidebar item that runs this instead of opening the page here (plugins' core.pages.registerMenuItem, and plugin
   * pages that open in a window of their own). `args`: what core.pages.open asked to open.
   */
  action?: (args?: PageArgs) => void
  /** The name of the plugin that added it: listed under Plugins, with a plugin badge. */
  plugin?: string
}

/**
 * Sidebar headings, in order: the client's files, the world database's editors, then Tools
 * (pages that build or find things across tables and files rather than editing one table). Client
 * also holds the editors of the DBC tables (Spells, Skills, Titles).
 */
export const PAGE_GROUPS = ['Client', 'Database', 'Tools', 'Plugins'] as const
export type PageGroup = (typeof PAGE_GROUPS)[number]

/** Every page in the app, in sidebar order. Add new pages here. */
export const pages: PageDef[] = [
  { id: 'map', title: 'Editor', icon: faMap, render: renderMap },
  { id: 'dbc', title: 'DBC', icon: faTable, render: renderDbc, group: 'Client' },
  { id: 'spells', title: 'Spells', icon: faWandMagicSparkles, render: renderSpells, group: 'Client' },
  { id: 'professions', title: 'Skills', icon: faHammer, render: renderProfessions, group: 'Client' },
  { id: 'titles', title: 'Titles', icon: faCrown, render: renderTitles, group: 'Client' },
  { id: 'items', title: 'Items', icon: faShieldHalved, render: renderItems, group: 'Database' },
  { id: 'creatures', title: 'Creatures', icon: faDragon, render: renderCreatures, group: 'Database' },
  { id: 'gameobjects', title: 'Game Objects', icon: faDungeon, render: renderGameObjects, group: 'Database' },
  { id: 'quests', title: 'Quests', icon: faScroll, render: renderQuests, group: 'Database' },
  { id: 'loot', title: 'Loot', icon: faSackDollar, render: renderLoot, group: 'Database' },
  { id: 'other', title: 'Noteworthy', icon: faBookmark, render: renderOther, group: 'Database' },
  { id: 'displays', title: 'Display IDs', icon: faEye, render: renderDisplays, group: 'Tools' },
  { id: 'plugins', title: 'Plugins', icon: faPuzzlePiece, render: renderPlugins, bottom: true },
  { id: 'settings', title: 'Settings', icon: faGear, render: renderSettings, bottom: true }
]
