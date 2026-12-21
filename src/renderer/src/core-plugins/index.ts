import {
  faBolt,
  faBookmark,
  faCrown,
  faDragon,
  faDungeon,
  faEarthEurope,
  faEye,
  faHammer,
  faMap,
  faSackDollar,
  faScroll,
  faShieldHalved,
  faTable,
  faWandMagicSparkles
} from '@fortawesome/free-solid-svg-icons'
import { CORE_PLUGIN_META } from '@shared/core-plugins'
import type { Dispose } from '@shared/plugin-api'
import { indexOf } from '../data/indexes'
import { renderClientNoteworthy } from '../pages/client-noteworthy'
import { renderCreatures } from '../pages/creatures'
import { renderDbc } from '../pages/dbc/index'
import { renderDisplays } from '../pages/displays/index'
import { renderGameObjects } from '../pages/gameobjects/index'
import { renderItems } from '../pages/items'
import { renderLoot } from '../pages/loot'
import { renderMap } from '../pages/map/index'
import { renderMaps } from '../pages/maps/index'
import { renderOther } from '../pages/other/index'
import { renderProfessions } from '../pages/professions/index'
import { renderQuests } from '../pages/quests/index'
import { renderSpells } from '../pages/spells/index'
import { renderTitles } from '../pages/titles/index'
import { activateSmartAi, renderSmartAi } from './smart-ai'
import type { PageDef } from '../pages'

/**
 * Core plugins: the app's own tools. The app is a shell (sidebar, Plugins, Settings, the plugin
 * API and the database); every tool in it, the Editor included, is a plugin that adds its page
 * while it is on. They behave like any plugin (turned on and off on the Plugins page, their
 * pages and everything they add go away when off, other plugins can extend their editors) and
 * differ in three ways: they ship inside the app, they're on by default, and they are marked
 * with a star.
 *
 * Each owns the SQL of its tables: its statements are the ones whose names start with its prefixes
 * (shared/core-plugins.ts), and it picks its query set on its own (Plugins page), so one tool can follow another server's schema without touching the others.
 */
export interface CorePlugin {
  /** Lower case letters, digits and dashes. The plugin's page ids stay what they were, so hooks written for them still work. */
  id: string
  name: string
  description: string
  /** The pages it adds (the sidebar lists them in this order, under each page's group). */
  pages: Omit<PageDef, 'plugin' | 'core'>[]
  /** Runs when it is turned on; what it returns runs when it is turned off. */
  activate?(): void | Dispose
}

/** In sidebar order. Add a new tool here: a core plugin is a plugin, so nothing else needs to know of it. */
const PLUGINS: Omit<CorePlugin, 'name'>[] = [
  {
    id: 'editor',
    description:
      'The 3D map editor: terrain, models, water and lights from the client files, with the creatures and game objects of the world database placed, moved and given waypoint paths. Turn it off to build your own editor with a plugin.',
    pages: [{ id: 'map', title: 'Editor', icon: faMap, render: renderMap, group: 'Tools' }]
  },
  {
    id: 'dbc',
    description:
      'Imports the client’s DBC files into MySQL and exports them back, and fixes the red “?” icon of custom items.',
    pages: [{ id: 'dbc', title: 'DBC', icon: faTable, render: renderDbc, group: 'Client' }]
  },
  {
    id: 'spells',
    description: 'Edits Spell.dbc through its table in the DBC database.',
    pages: [{ id: 'spells', title: 'Spells', icon: faWandMagicSparkles, render: renderSpells, group: 'Client' }]
  },
  {
    id: 'skills',
    description:
      'Edits skills, their abilities (recipes) and who can learn them: SkillLine, SkillLineAbility and SkillRaceClassInfo.',
    pages: [{ id: 'professions', title: 'Skills', icon: faHammer, render: renderProfessions, group: 'Client' }]
  },
  {
    id: 'titles',
    description: 'Edits CharTitles.dbc through its table in the DBC database.',
    pages: [{ id: 'titles', title: 'Titles', icon: faCrown, render: renderTitles, group: 'Client' }]
  },
  {
    id: 'maps',
    description:
      'Lists every map of the client and makes new ones: flat terrain with a ground texture, or a single building. Writes to the export folders.',
    pages: [{ id: 'maps', title: 'Maps', icon: faEarthEurope, render: renderMaps, group: 'Client' }]
  },
  {
    id: 'client-noteworthy',
    description:
      'Edits ItemSet.dbc (set pieces and bonuses) and ItemExtendedCost.dbc (vendor prices) through their tables in the DBC database.',
    pages: [
      {
        id: 'client-noteworthy',
        title: 'Noteworthy',
        icon: faBookmark,
        render: renderClientNoteworthy,
        group: 'Client'
      }
    ]
  },
  {
    id: 'creatures',
    description: 'Edits creature_template and the tables around it, with the quests the creature starts and ends.',
    pages: [{ id: 'creatures', title: 'Creatures', icon: faDragon, render: renderCreatures, group: 'Database' }],
    activate: () => void indexOf('creatures').load()
  },
  {
    id: 'gameobjects',
    description: 'Edits gameobject_template and gameobject_template_addon.',
    pages: [{ id: 'gameobjects', title: 'Game Objects', icon: faDungeon, render: renderGameObjects, group: 'Database' }]
  },
  {
    id: 'smart-ai',
    description:
      'Edits and checks SmartAI scripts (smart_scripts) of creatures, game objects, area triggers and timed action lists.',
    pages: [{ id: 'smart-ai.scripts', title: 'Smart AI', icon: faBolt, render: renderSmartAi, group: 'Database' }],
    activate: activateSmartAi
  },
  {
    id: 'loot',
    description: 'Edits the twelve *_loot_template tables.',
    pages: [{ id: 'loot', title: 'Loot', icon: faSackDollar, render: renderLoot, group: 'Database' }]
  },
  {
    id: 'quests',
    description: 'Edits a quest and every table around it in one transaction.',
    pages: [{ id: 'quests', title: 'Quests', icon: faScroll, render: renderQuests, group: 'Database' }]
  },
  {
    id: 'items',
    description: 'Edits item_template.',
    pages: [{ id: 'items', title: 'Items', icon: faShieldHalved, render: renderItems, group: 'Database' }],
    activate: () => void indexOf('items').load()
  },
  {
    id: 'noteworthy',
    description: 'Tables that need no page of their own: NPC text and vendors.',
    pages: [{ id: 'other', title: 'Noteworthy', icon: faBookmark, render: renderOther, group: 'Database' }]
  },
  {
    id: 'display-ids',
    description: 'Preview creatures, items, armor sets, game objects and spell visuals, and copy their display IDs.',
    pages: [{ id: 'displays', title: 'Viewer', icon: faEye, render: renderDisplays, group: 'Tools' }]
  }
]

/** The core plugins; their names come from shared/core-plugins.ts, which the main process reads too. */
export const CORE_PLUGINS: CorePlugin[] = PLUGINS.map((p) => ({ ...p, name: CORE_PLUGIN_META[p.id]!.name }))

/** Every page a core plugin can add, on or off (page ids that are valid for hooks). */
export const corePageDefs = (): Omit<PageDef, 'plugin' | 'core'>[] => CORE_PLUGINS.flatMap((p) => p.pages)
