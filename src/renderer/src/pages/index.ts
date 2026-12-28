import { faGear, faPuzzlePiece, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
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
  /** The sidebar group it's listed in (none: always shown, at the top). */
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
  /** Added by a core plugin (one of the app's own tools): shown with a star instead of the plugin badge. */
  core?: boolean
}

/**
 * Sidebar groups, in order (icons over the list, one shown at a time): Tools (the Editor, and pages that build or find things across tables
 * and files rather than editing one table), the client's files, the world database's editors, then
 * the pages of plugins. Client also holds the editors of the DBC tables (Spells, Skills, Titles).
 */
export const PAGE_GROUPS = ['Tools', 'Client', 'Database', 'Plugins'] as const
export type PageGroup = (typeof PAGE_GROUPS)[number]

/**
 * The pages that belong to the shell itself: Plugins and Settings, pinned to the bottom. Every
 * tool (the Editor, Items, Creatures…) is a core plugin (src/renderer/src/core-plugins) and adds
 * its page while it is on.
 */
export const pages: PageDef[] = [
  { id: 'plugins', title: 'Plugins', icon: faPuzzlePiece, render: renderPlugins, bottom: true },
  { id: 'settings', title: 'Settings', icon: faGear, render: renderSettings, bottom: true }
]
