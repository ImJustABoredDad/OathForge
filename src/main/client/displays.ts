import type {
  DisplayDetails,
  SetCatalog,
  SetPiece,
  DisplayKind,
  DisplayListItem,
  DisplayUser,
  ItemSceneOptions,
  SceneResult
} from '@shared/model'
import type { ModelService } from './models'
import { SpellVisuals } from './spell-visuals'
import { modelName } from '@shared/text'
import { buildSetCatalog } from './item-sets'

/**
 * The Display ID Finder's lists: every CreatureDisplayInfo and ItemDisplayInfo record,
 * with a name and a guess of how to show it. Reads the DBC files only.
 */

/** ItemDisplayInfo texture fields 15–22 (arm upper … foot). */
const TEXTURE_FIELDS = [15, 16, 17, 18, 19, 20, 21, 22]

/** Inventory types and the word the list shows for them. */
const SLOT_LABEL: Record<number, string> = {
  0: 'Icon only',
  1: 'Helm',
  3: 'Shoulders',
  4: 'Shirt',
  5: 'Chest',
  6: 'Belt',
  7: 'Legs',
  8: 'Boots',
  9: 'Wrists',
  10: 'Gloves',
  14: 'Shield',
  16: 'Cape',
  19: 'Tabard',
  20: 'Robe',
  21: 'Weapon',
  23: 'Held item'
}

/** Armor icons (Interface\Icons) and the inventory type they stand for. */
const ICON_TYPES: [RegExp, number][] = [
  [/^inv_robe/i, 20],
  [/^inv_(shirt_guildtabard|tabard)/i, 19],
  [/^inv_shirt/i, 4],
  [/^inv_chest/i, 5],
  [/^inv_pants/i, 7],
  [/^inv_belt/i, 6],
  [/^inv_boots/i, 8],
  [/^inv_(gauntlets|glove)/i, 10],
  [/^inv_bracer/i, 9],
  [/^inv_misc_cape/i, 16]
]

/**
 * How the game would show an item display (its inventory type isn't in the DBC): from the
 * model name, else the icon, else the armor texture names. NPC outfits often mix textures
 * of several items, so the icon comes before the texture names.
 */
function guessItemType(
  model: string,
  model2: string,
  texture: string,
  textures: string[],
  icon: string,
  robe: boolean
): number {
  // Shoulders are two models (left and right). Other displays with a second model (thrown weapons: the same
  // model twice) are weapons.
  if (/shoulder/i.test(model) || /shoulder/i.test(model2)) return 3
  if (model) {
    if (/^helm/i.test(model)) return 1
    if (/^(shield|buckler)/i.test(model)) return 14
    if (/^(misc|offhand|book|lantern|orb)/i.test(model)) return 23
    return 21
  }
  const parts = textures.filter(Boolean)
  if (!parts.length) return texture ? 16 : 0
  const byIcon = ICON_TYPES.find(([re]) => re.test(icon))?.[1]
  if (byIcon) return byIcon === 5 && robe ? 20 : byIcon
  const names = parts.join(' ')
  if (/robe/i.test(names)) return 20
  if (/tabard/i.test(names)) return 19
  if (/(chest|shirt|sleeve)/i.test(names)) return robe ? 20 : 5
  if (/pant/i.test(names)) return 7
  if (/boot/i.test(names)) return 8
  if (/glove|hand/i.test(names)) return 10
  if (/bracer|wrist/i.test(names)) return 9
  if (/belt/i.test(names)) return 6
  // By the regions it covers: arm upper / torso → chest, leg upper → legs, foot → boots…
  const has = (i: number): boolean => !!textures[i]
  if (has(0) || has(3) || has(4)) return 5
  if (has(5)) return 7
  if (has(7)) return 8
  if (has(2)) return 10
  if (has(1)) return 9
  return 7
}

export class DisplayCatalog {
  private lists = new Map<DisplayKind, { key: string; items: DisplayListItem[]; byId?: Map<number, DisplayListItem> }>()
  private readonly spells: SpellVisuals

  constructor(
    private readonly models: ModelService,
    private readonly dbcPath: () => string
  ) {
    this.spells = new SpellVisuals(models, dbcPath)
  }

  sets(readItems: (ids: number[]) => Promise<(SetPiece & { setId: number })[]>): Promise<SetCatalog> {
    return buildSetCatalog(this.models, readItems)
  }

  /** Spells (Spell.dbc) using a spell visual. */
  spellUsers(id: number): DisplayUser[] {
    return this.spells.users(id)
  }

  list(kind: DisplayKind): DisplayListItem[] {
    if (kind === 'spell') return this.spells.list()
    const key = this.dbcPath()
    const hit = this.lists.get(kind)
    if (hit && hit.key === key) return hit.items
    const items =
      kind === 'creature' ? this.creatures() : kind === 'item' ? this.items() : this.gameObjects(kind === 'wmo')
    this.lists.set(kind, { key, items })
    return items
  }

  /** One display of the list, looked up by id (the list is indexed the first time). */
  private find(kind: Exclude<DisplayKind, 'spell'>, id: number): DisplayListItem | undefined {
    this.list(kind)
    const cached = this.lists.get(kind)!
    cached.byId ??= new Map(cached.items.map((i) => [i.entry, i]))
    return cached.byId.get(id)
  }

  details(kind: DisplayKind, id: number): DisplayDetails | null {
    if (kind === 'spell') return this.spells.details(id)
    if (kind === 'creature') return this.creatureDetails(id)
    return kind === 'item' ? this.itemDetails(id) : this.gameObjectDetails(id)
  }

  /** The model of a display; items are shown alone or worn, as their file names suggest. */
  scene(kind: DisplayKind, id: number, options: ItemSceneOptions): SceneResult {
    if (kind === 'creature') return this.models.creatureScene(id, [])
    if (kind === 'gameobject') return this.models.gameObjectScene(id)
    if (kind === 'wmo') return this.models.wmoScene(id)
    if (kind === 'spell') return this.spells.scene(id, options.part)
    return this.itemScene(id, options)
  }

  private itemScene(id: number, options: ItemSceneOptions): SceneResult {
    const item = this.find('item', id)
    if (!item) return { unavailable: `Display ${id} is not in ItemDisplayInfo.dbc.` }
    if (!item.showAs)
      return { unavailable: 'This display has no model or armor textures; the game only shows its icon.' }
    return this.models.itemScene(id, item.showAs, options)
  }

  // ── Creatures ────────────────────────────────────────────────────

  private creatures(): DisplayListItem[] {
    const cdi = this.models.dbc('CreatureDisplayInfo.dbc')
    const modelData = this.models.dbc('CreatureModelData.dbc')
    const extra = this.models.dbc('CreatureDisplayInfoExtra.dbc')
    const races = this.models.dbc('ChrRaces.dbc')
    const raceName = new Map<number, string>()
    for (let r = 0; r < races.records; r++) raceName.set(races.uint(r, 0), races.string(r, 11))

    const items: DisplayListItem[] = []
    for (let r = 0; r < cdi.records; r++) {
      const mr = this.models.row('CreatureModelData.dbc', cdi.uint(r, 1))
      const path = mr === undefined ? '' : modelData.string(mr, 2)
      const extraId = cdi.uint(r, 3)
      const er = extraId ? this.models.row('CreatureDisplayInfoExtra.dbc', extraId) : undefined
      let sub = [6, 7, 8]
        .map((f) => cdi.string(r, f))
        .filter(Boolean)
        .join(', ')
      let label = ''
      if (er !== undefined) {
        label = `${raceName.get(extra.uint(er, 1)) ?? 'Race ' + extra.uint(er, 1)} ${extra.uint(er, 2) ? 'Female' : 'Male'}`
        sub = extra.string(er, 20) || 'Character look'
      }
      const scale = cdi.float(r, 4)
      items.push({
        entry: cdi.uint(r, 0),
        name: path ? modelName(path) : '(no model)',
        sub,
        label,
        showAs: path ? 1 : 0,
        scale: scale > 0 ? Math.round(scale * 100) / 100 : 1
      })
    }
    return items
  }

  private creatureDetails(id: number): DisplayDetails | null {
    const r = this.models.row('CreatureDisplayInfo.dbc', id)
    if (r === undefined) return null
    const cdi = this.models.dbc('CreatureDisplayInfo.dbc')
    const modelId = cdi.uint(r, 1)
    const mr = this.models.row('CreatureModelData.dbc', modelId)
    const fields: [string, string][] = [
      ['Display ID', String(id)],
      ['Model', mr === undefined ? `${modelId} (missing)` : this.models.dbc('CreatureModelData.dbc').string(mr, 2)],
      ['Model ID', String(modelId)],
      ['Scale', String(Math.round(cdi.float(r, 4) * 1000) / 1000)]
    ]
    const textures = [6, 7, 8].map((f) => cdi.string(r, f)).filter(Boolean)
    if (textures.length) fields.push(['Textures', textures.join(', ')])
    const extraId = cdi.uint(r, 3)
    const er = extraId ? this.models.row('CreatureDisplayInfoExtra.dbc', extraId) : undefined
    if (er !== undefined) {
      const extra = this.models.dbc('CreatureDisplayInfoExtra.dbc')
      fields.push(['Character look', String(extraId)])
      const bake = extra.string(er, 20)
      if (bake) fields.push(['Baked texture', bake])
    }
    return { entry: id, fields }
  }

  // ── Game objects ─────────────────────────────────────────────────

  /** GameObjectDisplayInfo records: the WMOs (buildings, ships…), or everything else. */
  private gameObjects(wmos: boolean): DisplayListItem[] {
    const godi = this.models.dbc('GameObjectDisplayInfo.dbc')
    const items: DisplayListItem[] = []
    for (let r = 0; r < godi.records; r++) {
      const path = godi.string(r, 1)
      if (/\.wmo$/i.test(path) !== wmos) continue
      items.push({
        entry: godi.uint(r, 0),
        name: path ? modelName(path).replace(/\.wmo$/i, '') : '(no model)',
        sub: path.replace(/[\\/][^\\/]*$/, ''),
        label: '',
        showAs: path ? 1 : 0
      })
    }
    return items
  }

  private gameObjectDetails(id: number): DisplayDetails | null {
    const r = this.models.row('GameObjectDisplayInfo.dbc', id)
    if (r === undefined) return null
    const godi = this.models.dbc('GameObjectDisplayInfo.dbc')
    const round = (f: number): string => String(Math.round(godi.float(r, f) * 100) / 100)
    const fields: [string, string][] = [
      ['Display ID', String(id)],
      ['Model', godi.string(r, 1) || '(none)'],
      ['Box min', [12, 13, 14].map(round).join(', ')],
      ['Box max', [15, 16, 17].map(round).join(', ')]
    ]
    const sounds = Array.from({ length: 10 }, (_, i) => godi.uint(r, 2 + i))
    if (sounds.some(Boolean)) fields.push(['Sounds', sounds.join(', ')])
    return { entry: id, fields }
  }

  // ── Items ────────────────────────────────────────────────────────

  private items(): DisplayListItem[] {
    const idi = this.models.dbc('ItemDisplayInfo.dbc')
    const items: DisplayListItem[] = []
    for (let r = 0; r < idi.records; r++) {
      const model = idi.string(r, 1)
      const textures = TEXTURE_FIELDS.map((f) => idi.string(r, f))
      const texture = idi.string(r, 3)
      // Geoset group 3 of a chest is the robe skirt.
      const showAs = guessItemType(model, idi.string(r, 2), texture, textures, idi.string(r, 5), idi.uint(r, 9) > 0)
      const name = model ? modelName(model) : textures.find(Boolean) || texture || idi.string(r, 5) || '(empty)'
      items.push({
        entry: idi.uint(r, 0),
        name,
        sub: idi.string(r, 5),
        label: SLOT_LABEL[showAs] ?? '',
        showAs
      })
    }
    return items
  }

  private itemDetails(id: number): DisplayDetails | null {
    const r = this.models.row('ItemDisplayInfo.dbc', id)
    if (r === undefined) return null
    const idi = this.models.dbc('ItemDisplayInfo.dbc')
    const fields: [string, string][] = [['Display ID', String(id)]]
    const add = (label: string, value: string): void => {
      if (value) fields.push([label, value])
    }
    add('Model', idi.string(r, 1))
    add('Model 2', idi.string(r, 2))
    add('Model texture', idi.string(r, 3))
    add('Model texture 2', idi.string(r, 4))
    add('Icon', idi.string(r, 5))
    const names = ['Arm upper', 'Arm lower', 'Hand', 'Torso upper', 'Torso lower', 'Leg upper', 'Leg lower', 'Foot']
    TEXTURE_FIELDS.forEach((f, i) => add(names[i]!, idi.string(r, f)))
    const groups = [7, 8, 9].map((f) => idi.uint(r, f))
    if (groups.some(Boolean)) fields.push(['Geoset groups', groups.join(', ')])
    const icon = idi.string(r, 5)
    return { entry: id, fields, icon: icon ? `Interface\\Icons\\${icon}.blp` : undefined }
  }
}
