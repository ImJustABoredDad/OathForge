import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DbcCheckResult } from '@shared/ipc'
import { craftedItem } from '@shared/spell/tables'
import { DbcFile } from './reader'
import { engineVersion } from '../engine'

/** Raised when the DBC folder isn't set or a file is missing; shown to the user as a hint, not an error. */
export class ClientDataUnavailable extends Error {}

/**
 * Where a DBC file is in the folder: itself, or (a table that later versions keep as a DB2 file, an empty
 * placeholder beside it included) its .db2 twin. Null when neither is there.
 */
export function locateDbc(folder: string, file: string): string | null {
  const path = join(folder, file)
  const filled = (p: string): boolean => {
    try {
      return statSync(p).size > 0
    } catch {
      return false
    }
  }
  if (filled(path)) return path
  const db2 = path.replace(/\.dbc$/i, '.db2')
  if (db2 !== path && filled(db2)) return db2
  return existsSync(path) ? path : null
}

export interface NamedEntry {
  label: string
  detail?: string
  /** Texture of the row's icon, without .blp (spells). */
  icon?: string
}

export type NamedMap = Map<number, NamedEntry>

/** Every DBC file the app reads (3.3.5a, build 12340). */
export const REQUIRED_DBC_FILES = [
  'Faction.dbc',
  'FactionTemplate.dbc',
  'Spell.dbc',
  'Emotes.dbc',
  'CreatureDisplayInfo.dbc',
  'CreatureModelData.dbc',
  'Item.dbc',
  'ItemDisplayInfo.dbc',
  'GameObjectDisplayInfo.dbc',
  'ItemSet.dbc',
  'SkillLine.dbc',
  'Map.dbc',
  'AreaTable.dbc',
  'SpellItemEnchantment.dbc',
  'GemProperties.dbc',
  'TotemCategory.dbc',
  'ItemLimitCategory.dbc',
  'Holidays.dbc',
  'HolidayNames.dbc'
]

/** Item.dbc has no names; these describe what an item is instead. */
const WEAPON_SUBCLASS: Record<number, string> = {
  0: 'Axe (1H)',
  1: 'Axe (2H)',
  2: 'Bow',
  3: 'Gun',
  4: 'Mace (1H)',
  5: 'Mace (2H)',
  6: 'Polearm',
  7: 'Sword (1H)',
  8: 'Sword (2H)',
  10: 'Staff',
  13: 'Fist weapon',
  14: 'Miscellaneous weapon',
  15: 'Dagger',
  16: 'Thrown',
  17: 'Spear',
  18: 'Crossbow',
  19: 'Wand',
  20: 'Fishing pole'
}

const INVENTORY_TYPE: Record<number, string> = {
  0: 'Not equippable',
  1: 'Head',
  2: 'Neck',
  3: 'Shoulder',
  4: 'Shirt',
  5: 'Chest',
  6: 'Waist',
  7: 'Legs',
  8: 'Feet',
  9: 'Wrist',
  10: 'Hands',
  11: 'Finger',
  12: 'Trinket',
  13: 'One-hand',
  14: 'Shield',
  15: 'Ranged',
  16: 'Back',
  17: 'Two-hand',
  18: 'Bag',
  19: 'Tabard',
  20: 'Robe',
  21: 'Main hand',
  22: 'Off hand',
  23: 'Held in off-hand',
  24: 'Ammo',
  25: 'Thrown',
  26: 'Ranged (gun/wand)',
  27: 'Quiver',
  28: 'Relic'
}

/**
 * Names from the client's DBC files, each table loaded on first use and cached until the
 * DBC folder setting changes. Field positions are for 3.3.5a.
 */
export class ClientData {
  private cachedPath = ''
  private cachedEngine = -1
  private cache = new Map<string, NamedMap>()

  constructor(private readonly dbcPath: () => string) {}

  static check(path: string): DbcCheckResult {
    if (!path) return { ok: false, missing: REQUIRED_DBC_FILES, error: 'No folder set.' }
    if (!existsSync(path)) return { ok: false, missing: REQUIRED_DBC_FILES, error: 'The folder does not exist.' }
    const missing = REQUIRED_DBC_FILES.filter((file) => !locateDbc(path, file))
    return { ok: missing.length === 0, missing }
  }

  /** FactionTemplate id → faction name. */
  factionTemplates(): NamedMap {
    return this.cached('factionTemplates', () => {
      const factions = this.factions()
      return this.read('FactionTemplate.dbc', (dbc, r) => {
        const factionId = dbc.uint(r, 1)
        return { label: factions.get(factionId)?.label || `Faction ${factionId}`, detail: `Faction ${factionId}` }
      })
    })
  }

  /** Faction id → name. */
  factions(): NamedMap {
    return this.cached('factions', () => this.read('Faction.dbc', (dbc, r) => ({ label: dbc.localized(r, 23) })))
  }

  spells(): NamedMap {
    return this.cached('spells', () => {
      const icons = this.spellIconPaths()
      const items = this.itemIconPaths()
      return this.read('Spell.dbc', (dbc, r) => {
        const icon = dbc.uint(r, 133)
        const made = items.get(craftedItem(dbc.uint(r, 4), dbc.uint(r, 71), dbc.uint(r, 107)))
        return {
          label: dbc.localized(r, 136),
          detail: dbc.localized(r, 153) || undefined,
          icon: made ?? icons.get(icon)
        }
      })
    })
  }

  /** Item id → its icon's texture path (no extension), from Item.dbc; empty when the files aren't there. */
  private itemIconPaths(): Map<number, string> {
    const paths = new Map<number, string>()
    try {
      const icons = new Map<number, string>()
      const displays = this.open('ItemDisplayInfo.dbc')
      for (let r = 0; r < displays.records; r++) icons.set(displays.uint(r, 0), displays.string(r, 5))
      const items = this.open('Item.dbc')
      for (let r = 0; r < items.records; r++) {
        const icon = icons.get(items.uint(r, 5))
        if (icon) paths.set(items.uint(r, 0), `Interface\\Icons\\${icon}`)
      }
    } catch {
      // Without them the crafting spells keep the icon Spell.dbc gives them.
    }
    return paths
  }

  /** SpellIcon id → texture path; empty when SpellIcon.dbc isn't there. */
  private spellIconPaths(): Map<number, string> {
    const paths = new Map<number, string>()
    try {
      const dbc = this.open('SpellIcon.dbc')
      for (let r = 0; r < dbc.records; r++) {
        const path = dbc.string(r, 1)
        if (path) paths.set(dbc.uint(r, 0), path)
      }
    } catch {
      // No SpellIcon.dbc: the rows just have no picture.
    }
    return paths
  }

  emotes(): NamedMap {
    return this.cached('emotes', () => this.read('Emotes.dbc', (dbc, r) => ({ label: dbc.string(r, 1) })))
  }

  /** CreatureDisplayInfo id → model name (and texture), e.g. "Wolf (WolfSkinGrey)". */
  creatureDisplays(): NamedMap {
    return this.cached('creatureDisplays', () => {
      const models = new Map<number, string>()
      const modelData = this.open('CreatureModelData.dbc')
      for (let r = 0; r < modelData.records; r++) models.set(modelData.uint(r, 0), modelData.string(r, 2))
      return this.read('CreatureDisplayInfo.dbc', (dbc, r) => {
        const path = models.get(dbc.uint(r, 1)) ?? ''
        const name =
          path
            .split('\\')
            .pop()
            ?.replace(/\.(mdx|m2)$/i, '') || 'Unknown model'
        const texture = dbc.string(r, 6)
        return { label: texture ? `${name} (${texture})` : name, detail: path || undefined }
      })
    })
  }

  /** Item.dbc id → what the item is, e.g. "Sword (1H)". Covers client-only items missing from item_template. */
  items(): NamedMap {
    return this.cached('items', () =>
      this.read('Item.dbc', (dbc, r) => {
        const itemClass = dbc.uint(r, 1)
        const subclass = dbc.uint(r, 2)
        const kind =
          itemClass === 2
            ? (WEAPON_SUBCLASS[subclass] ?? 'Weapon')
            : itemClass === 4 && subclass === 6
              ? 'Shield'
              : (INVENTORY_TYPE[dbc.uint(r, 6)] ?? 'Item')
        return { label: kind, detail: 'Client-only item (no name)' }
      })
    )
  }

  /** ItemDisplayInfo id → icon name, e.g. "INV_Sword_04". */
  itemDisplays(): NamedMap {
    return this.cached('itemDisplays', () =>
      this.read('ItemDisplayInfo.dbc', (dbc, r) => ({
        label: dbc.string(r, 5) || dbc.string(r, 1) || 'No icon',
        detail: dbc.string(r, 1) || undefined
      }))
    )
  }

  /** GameObjectDisplayInfo id → model file name. */
  gameObjectDisplays(): NamedMap {
    return this.cached('gameObjectDisplays', () =>
      this.read('GameObjectDisplayInfo.dbc', (dbc, r) => {
        const path = dbc.string(r, 1)
        const name =
          path
            .split('\\')
            .pop()
            ?.replace(/\.(mdx|m2|wmo)$/i, '') || 'No model'
        return { label: name, detail: path || undefined }
      })
    )
  }

  itemSets(): NamedMap {
    return this.cached('itemSets', () => this.read('ItemSet.dbc', (dbc, r) => ({ label: dbc.localized(r, 1) })))
  }

  skills(): NamedMap {
    return this.cached('skills', () => this.read('SkillLine.dbc', (dbc, r) => ({ label: dbc.localized(r, 3) })))
  }

  maps(): NamedMap {
    return this.cached('maps', () =>
      this.read('Map.dbc', (dbc, r) => ({ label: dbc.localized(r, 5), detail: dbc.string(r, 1) }))
    )
  }

  areas(): NamedMap {
    return this.cached('areas', () => this.read('AreaTable.dbc', (dbc, r) => ({ label: dbc.localized(r, 11) })))
  }

  enchantments(): NamedMap {
    return this.cached('enchantments', () =>
      this.read('SpellItemEnchantment.dbc', (dbc, r) => ({ label: dbc.localized(r, 14) }))
    )
  }

  /** GemProperties id → the gem's enchantment name. */
  gemProperties(): NamedMap {
    return this.cached('gemProperties', () => {
      const enchantments = this.enchantments()
      return this.read('GemProperties.dbc', (dbc, r) => {
        const enchant = dbc.uint(r, 1)
        return { label: enchantments.get(enchant)?.label || `Enchantment ${enchant}`, detail: `Enchantment ${enchant}` }
      })
    })
  }

  totemCategories(): NamedMap {
    return this.cached('totemCategories', () =>
      this.read('TotemCategory.dbc', (dbc, r) => ({ label: dbc.localized(r, 1) }))
    )
  }

  itemLimitCategories(): NamedMap {
    return this.cached('itemLimitCategories', () =>
      this.read('ItemLimitCategory.dbc', (dbc, r) => ({
        label: dbc.localized(r, 1),
        detail: `Max ${dbc.uint(r, 18)}`
      }))
    )
  }

  /** Holidays id → holiday name (HolidayNames.dbc). */
  holidays(): NamedMap {
    return this.cached('holidays', () => {
      const names = this.read('HolidayNames.dbc', (dbc, r) => ({ label: dbc.localized(r, 1) }))
      return this.read('Holidays.dbc', (dbc, r) => {
        const nameId = dbc.uint(r, 49)
        return { label: names.get(nameId)?.label || `Holiday ${dbc.uint(r, 0)}` }
      })
    })
  }

  /** QuestSort.dbc: the quest log headings that aren't zones (professions, classes, holidays). */
  questSorts(): NamedMap {
    return this.cached('questSorts', () => this.read('QuestSort.dbc', (dbc, r) => ({ label: dbc.localized(r, 1) })))
  }

  /** MailTemplate.dbc id → the mail's subject. */
  mailTemplates(): NamedMap {
    return this.cached('mailTemplates', () =>
      this.read('MailTemplate.dbc', (dbc, r) => ({ label: dbc.localized(r, 1) || `Mail ${dbc.uint(r, 0)}` }))
    )
  }

  /**
   * ItemExtendedCost.dbc id → what it costs: honor, arena points, items (by id) and the arena
   * rating needed. Fields: 1 honor, 2 arena points, 4–8 items, 9–13 their counts, 14 rating.
   */
  extendedCosts(): NamedMap {
    return this.cached('extendedCosts', () =>
      this.read('ItemExtendedCost.dbc', (dbc, r) => {
        const parts: string[] = []
        const honor = dbc.uint(r, 1)
        const arena = dbc.uint(r, 2)
        if (honor) parts.push(`${honor} honor`)
        if (arena) parts.push(`${arena} arena points`)
        for (let i = 0; i < 5; i++) {
          const item = dbc.uint(r, 4 + i)
          if (item) parts.push(`${dbc.uint(r, 9 + i)}× item ${item}`)
        }
        const rating = dbc.uint(r, 14)
        return {
          label: parts.join(', ') || 'No cost',
          detail: rating ? `Needs ${rating} arena rating` : undefined
        }
      })
    )
  }

  // ── Loading ──────────────────────────────────────────────────────

  /** Reads every record of a file; field 0 is the id. */
  private read(file: string, entry: (dbc: DbcFile, record: number) => NamedEntry): NamedMap {
    const dbc = this.open(file)
    const result: NamedMap = new Map()
    for (let r = 0; r < dbc.records; r++) result.set(dbc.uint(r, 0), entry(dbc, r))
    return result
  }

  private cached(key: string, load: () => NamedMap): NamedMap {
    const path = this.dbcPath()
    // A new folder, or a plugin that replaced the DBC reader: what was read is read again.
    if (path !== this.cachedPath || this.cachedEngine !== engineVersion()) {
      this.cache.clear()
      this.cachedPath = path
      this.cachedEngine = engineVersion()
    }
    let value = this.cache.get(key)
    if (!value) {
      value = load()
      this.cache.set(key, value)
    }
    return value
  }

  private open(file: string): DbcFile {
    const folder = this.dbcPath()
    if (!folder)
      throw new ClientDataUnavailable('Set the DBC folder under Settings → Data Settings to see these names.')
    const path = locateDbc(folder, file)
    if (!path) throw new ClientDataUnavailable(`${file} was not found in the DBC folder.`)
    return DbcFile.open(path)
  }
}
