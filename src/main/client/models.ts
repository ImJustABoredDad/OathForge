import type {
  ItemSceneOptions,
  OutfitPiece,
  M2Animation,
  M2Model,
  ModelScene,
  SceneModel,
  SceneResult,
  TextureData,
  TextureRef
} from '@shared/model'
import { readFileSync } from 'node:fs'
import type { ModelRef } from '@shared/world'
import { locateDbc } from '../dbc/client-data'
import { DbcFile } from '../dbc/reader'
import { decodeBlp } from './blp'
import { ClientFilesUnavailable } from './client-files'
import type { ClientFilesLike } from '../engine'
import { M2File } from './m2'
import { readWmo } from './wmo'
import { errorText } from '@shared/text'
import { noteProblem } from '../problems'

/**
 * Builds what the 3D view shows: a creature display (with its character look and
 * equipment) or an item (alone, or worn by a character), from the DBC files and the
 * client's archives. Only reads.
 */

/** A DBC file with its records indexed by id (field 0). */
class Table {
  private byId: Map<number, number> | null = null
  constructor(readonly dbc: DbcFile) {}

  row(id: number): number | undefined {
    if (!this.byId) {
      this.byId = new Map()
      for (let r = 0; r < this.dbc.records; r++) this.byId.set(this.dbc.uint(r, 0), r)
    }
    return this.byId.get(id)
  }
}

/** Equipment slots of CreatureDisplayInfoExtra (NPCItemDisplay), in its field order. */
export const CHARACTER_SLOTS = [
  'head',
  'shoulder',
  'shirt',
  'chest',
  'belt',
  'legs',
  'boots',
  'wrist',
  'gloves',
  'tabard',
  'cape'
] as const
export type CharacterSlot = (typeof CHARACTER_SLOTS)[number]

interface CharacterLook {
  race: number
  gender: number
  skin: number
  face: number
  hairStyle: number
  hairColor: number
  facialHair: number
  /** Textures\BakedNpcTextures file with skin, face and armor already drawn in. */
  bake: string
  /** Player gear has slot-specific textures. NPC displays can contain a complete outfit in one row. */
  equipped?: 'armor' | 'robe'
  /** ItemDisplayInfo ids. */
  items: Partial<Record<CharacterSlot, number>>
}

/** Regions of a character skin texture, in 256 × 256 units (x, y, w, h). */
const REGION = {
  armUpper: [0, 0, 128, 64],
  armLower: [0, 64, 128, 64],
  hand: [0, 128, 128, 32],
  faceUpper: [0, 160, 128, 32],
  faceLower: [0, 192, 128, 64],
  torsoUpper: [128, 0, 128, 64],
  torsoLower: [128, 64, 128, 32],
  legUpper: [128, 96, 128, 64],
  legLower: [128, 160, 128, 64],
  foot: [128, 224, 128, 32]
} as const
type Region = keyof typeof REGION

/** ItemDisplayInfo texture fields 15–22 and the folder and region each one goes to. */
const ITEM_TEXTURES: { field: number; folder: string; region: Region }[] = [
  { field: 15, folder: 'ArmUpperTexture', region: 'armUpper' },
  { field: 16, folder: 'ArmLowerTexture', region: 'armLower' },
  { field: 17, folder: 'HandTexture', region: 'hand' },
  { field: 18, folder: 'TorsoUpperTexture', region: 'torsoUpper' },
  { field: 19, folder: 'TorsoLowerTexture', region: 'torsoLower' },
  { field: 20, folder: 'LegUpperTexture', region: 'legUpper' },
  { field: 21, folder: 'LegLowerTexture', region: 'legLower' },
  { field: 22, folder: 'FootTexture', region: 'foot' }
]

/** The order armor is drawn onto the skin: later slots cover earlier ones. */
const LAYER_ORDER: CharacterSlot[] = ['shirt', 'legs', 'boots', 'chest', 'tabard', 'belt', 'wrist', 'gloves']

// Some display rows contain texture names left over from an entirely different outfit.
// Only the regions belonging to this equipment slot may contribute to the player skin.
const EQUIPMENT_REGIONS: Partial<Record<CharacterSlot, readonly Region[]>> = {
  shirt: ['armUpper', 'armLower', 'torsoUpper', 'torsoLower'],
  chest: ['armUpper', 'armLower', 'torsoUpper', 'torsoLower'],
  legs: ['legUpper', 'legLower'],
  boots: ['legLower', 'foot'],
  belt: ['torsoLower', 'legUpper'],
  wrist: ['armLower'],
  gloves: ['armLower', 'hand'],
  tabard: ['torsoUpper', 'torsoLower']
}

/** Inventory types shown as a model on their own (weapons, shields, held items, ammo). */
const STANDALONE_TYPES = new Set([13, 14, 15, 17, 21, 22, 23, 24, 25, 26, 27, 28])
/** Inventory type → the character slot it's worn in. */
const WORN_SLOT: Record<number, CharacterSlot> = {
  1: 'head',
  3: 'shoulder',
  4: 'shirt',
  5: 'chest',
  6: 'belt',
  7: 'legs',
  8: 'boots',
  9: 'wrist',
  10: 'gloves',
  16: 'cape',
  19: 'tabard',
  20: 'chest'
}

/** Doodads drawn at most for one WMO (furniture, lamps…). */
const WMO_DOODAD_LIMIT = 500

const ATTACH = { shield: 0, rightHand: 1, leftHand: 2, rightShoulder: 5, leftShoulder: 6, helm: 11 }

const m2Path = (name: string): string => name.replace(/\.(mdx|mdl)$/i, '.m2')
const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')))

export class ModelService {
  private models = new Map<string, M2File>()
  private tables = new Map<string, Table>()
  private tablesFor = ''
  /** CharSections.dbc rows by race|gender|section|variation|color (the first of each). */
  private sections: { table: Table; rows: Map<string, number> } | null = null

  constructor(
    private readonly files: ClientFilesLike,
    private readonly dbcPath: () => string
  ) {}

  // ── Public calls ─────────────────────────────────────────────────

  /** The DBC folder in use (caches built from the DBC files are kept per folder). */
  dbcPathKey(): string {
    return this.dbcPath()
  }

  creatureScene(displayId: number, equipment: number[]): SceneResult {
    return this.guard(() => {
      const notes: string[] = []
      const cdi = this.table('CreatureDisplayInfo.dbc')
      const r = cdi.row(displayId)
      if (r === undefined) return { unavailable: `Display ${displayId} is not in CreatureDisplayInfo.dbc.` }
      const modelData = this.table('CreatureModelData.dbc')
      const modelId = cdi.dbc.uint(r, 1)
      const mr = modelData.row(modelId)
      if (mr === undefined) return { unavailable: `Model ${modelId} is not in CreatureModelData.dbc.` }
      const path = m2Path(modelData.dbc.string(mr, 2))
      const extraId = cdi.dbc.uint(r, 3)

      const models: SceneModel[] = []
      if (extraId) {
        const extra = this.table('CreatureDisplayInfoExtra.dbc')
        const er = extra.row(extraId)
        if (er === undefined) return { unavailable: `Extra display ${extraId} is not in CreatureDisplayInfoExtra.dbc.` }
        models.push(...this.character(this.lookOf(er), path, notes))
      } else {
        const file = this.loadModel(path)
        const folder = folderOf(path)
        const textures: Record<number, TextureRef> = {}
        file.model.textures.forEach((t, i) => {
          if (t.type === 0) {
            if (t.file) textures[i] = { path: t.file }
          } else if (t.type >= 11 && t.type <= 13) {
            const name = cdi.dbc.string(r, 6 + t.type - 11)
            if (name) textures[i] = { path: `${folder}\\${name}.blp` }
          }
          // A replaceable texture nothing replaced, that names a file (custom models do): that file.
          if (!textures[i] && t.file) textures[i] = { path: t.file }
        })
        models.push({ model: file.model, textures, geosets: null, scale: 1 })
      }

      // Weapons from creature_equip_template (item entries, shown through Item.dbc as the client does).
      const [mainHand = 0, offHand = 0, ranged = 0] = equipment
      this.attachWeapon(models, mainHand, ATTACH.rightHand, notes)
      this.attachWeapon(models, offHand, ATTACH.leftHand, notes)
      if (!mainHand && !offHand) this.attachWeapon(models, ranged, ATTACH.leftHand, notes)
      return this.finish(models, notes)
    })
  }

  outfitScene(pieces: OutfitPiece[], options: ItemSceneOptions): SceneResult {
    return this.guard(() => {
      const notes: string[] = []
      const idi = this.table('ItemDisplayInfo.dbc')
      const items: CharacterLook['items'] = {}
      for (const { displayId, inventoryType } of pieces) {
        const slot = WORN_SLOT[inventoryType]
        if (!slot || !displayId) continue
        if (idi.row(displayId) === undefined) notes.push('Missing item display ' + displayId + '.')
        else items[slot] = displayId
      }
      if (!Object.keys(items).length) return { unavailable: notes.join(' ') || 'No wearable armor in this set.' }
      const race = this.table('ChrRaces.dbc')
      const rr = race.row(options.race)
      if (rr === undefined) return { unavailable: `Race ${options.race} is not in ChrRaces.dbc.` }
      const name = race.dbc.string(rr, 11)
      const sex = options.gender ? 'Female' : 'Male'
      const path = `Character\\${name}\\${sex}\\${name}${sex}.m2`
      const look: CharacterLook = {
        race: options.race,
        gender: options.gender,
        skin: 0,
        face: 0,
        hairStyle: 1,
        hairColor: 0,
        facialHair: 0,
        bake: '',
        equipped: pieces.some((p) => p.inventoryType === 20 && p.displayId === items.chest) ? 'robe' : 'armor',
        items
      }
      return this.finish(this.character(look, path, notes), notes)
    })
  }

  itemScene(displayId: number, inventoryType: number, options: ItemSceneOptions): SceneResult {
    return this.guard(() => {
      const notes: string[] = []
      const idi = this.table('ItemDisplayInfo.dbc')
      const r = idi.row(displayId)
      if (r === undefined) return { unavailable: `Display ${displayId} is not in ItemDisplayInfo.dbc.` }
      if (WORN_SLOT[inventoryType]) return this.outfitScene([{ displayId, inventoryType }], options)
      const model = idi.dbc.string(r, 1)
      if (!model) {
        return {
          unavailable: STANDALONE_TYPES.has(inventoryType)
            ? 'This display has no model.'
            : 'This kind of item has no 3D model; the game only shows its icon.'
        }
      }
      const scene = this.itemModel(displayId, 0, inventoryType === 14 ? 'Shield' : 'Weapon', notes)
      if (!scene) return { unavailable: notes[0] ?? 'Model not found.' }
      return { ...this.finish([scene], notes), upright: true }
    })
  }

  /**
   * A creature display as the map shows it: its M2 with the skins and the baked body of its
   * display, and the scale. Null when the display isn't in the DBC files.
   */
  creatureRef(displayId: number): { ref: ModelRef; scale: number } | null {
    try {
      const cdi = this.table('CreatureDisplayInfo.dbc')
      const r = cdi.row(displayId)
      if (r === undefined) return null
      const modelData = this.table('CreatureModelData.dbc')
      const mr = modelData.row(cdi.dbc.uint(r, 1))
      if (mr === undefined) return null
      const path = m2Path(modelData.dbc.string(mr, 2))
      const folder = folderOf(path)
      const skins: { type: number; file: string }[] = []
      for (let i = 0; i < 3; i++) {
        const name = cdi.dbc.string(r, 6 + i)
        if (name) skins.push({ type: 11 + i, file: `${folder}\\${name}.blp` })
      }
      const ref: ModelRef = { path, skins }
      const extraId = cdi.dbc.uint(r, 3)
      const er = extraId ? this.table('CreatureDisplayInfoExtra.dbc').row(extraId) : undefined
      if (er !== undefined) {
        // A character: its baked body, hair and cape, and the geosets of its look and armor.
        const look = this.lookOf(er)
        const items = this.knownItems(look.items)
        if (look.bake) skins.push({ type: 1, file: `Textures\\BakedNpcTextures\\${look.bake}` })
        const skinRow = this.charSection(look, 0, 0, look.skin)
        const hair = this.sectionTexture(this.charSection(look, 3, look.hairStyle, look.hairColor), 0)
        if (hair) skins.push({ type: 6, file: hair })
        const fur = this.sectionTexture(skinRow, 1)
        if (fur) skins.push({ type: 8, file: fur })
        const cape = this.capeTexture(items)
        if (cape) skins.push({ type: 2, file: cape })
        ref.geosets = this.characterGeosets(this.loadModel(path).model, look, items)
        // Helm and shoulders are models of their own, carried on the body's attachment points.
        const attachments: NonNullable<ModelRef['attachments']> = []
        if (items.head) {
          const prefix = this.racePrefix(look.race)
          const helm = prefix ? this.itemRef(items.head, 0, 'Head', `_${prefix}${look.gender ? 'F' : 'M'}`) : null
          if (helm) attachments.push({ ref: helm, point: ATTACH.helm })
        }
        if (items.shoulder) {
          const idi = this.table('ItemDisplayInfo.dbc')
          const sr = idi.row(items.shoulder)!
          for (const index of [0, 1]) {
            const name = idi.dbc.string(sr, 1 + index)
            if (!name) continue
            const left = /^l/i.test(name) || (!/^r/i.test(name) && index === 0)
            const shoulder = this.itemRef(items.shoulder, index, 'Shoulder')
            if (shoulder) attachments.push({ ref: shoulder, point: left ? ATTACH.leftShoulder : ATTACH.rightShoulder })
          }
        }
        if (attachments.length) ref.attachments = attachments
      }
      return { ref, scale: cdi.dbc.float(r, 4) || 1 }
    } catch (err) {
      noteProblem(`Creature display ${displayId}`, err)
      return null
    }
  }

  /** A GameObjectDisplayInfo model: an M2, or a WMO (building, ship…) through wmoScene. Null when unknown. */
  gameObjectRef(displayId: number): { ref: ModelRef; wmo: boolean } | null {
    try {
      const godi = this.table('GameObjectDisplayInfo.dbc')
      const r = godi.row(displayId)
      if (r === undefined) return null
      const path = godi.dbc.string(r, 1)
      if (!path) return null
      const wmo = /\.wmo$/i.test(path)
      return { ref: { path: wmo ? path : m2Path(path) }, wmo }
    } catch (err) {
      noteProblem(`Game object display ${displayId}`, err)
      return null
    }
  }

  /** A GameObjectDisplayInfo model: an M2, or a WMO (building, ship…) through wmoScene. */
  gameObjectScene(displayId: number): SceneResult {
    return this.guard(() => {
      const godi = this.table('GameObjectDisplayInfo.dbc')
      const r = godi.row(displayId)
      if (r === undefined) return { unavailable: `Display ${displayId} is not in GameObjectDisplayInfo.dbc.` }
      const name = godi.dbc.string(r, 1)
      if (!name) return { unavailable: 'This display has no model.' }
      if (/\.wmo$/i.test(name)) return this.wmoScene(displayId)
      return this.m2FileScene(name)
    })
  }

  /** Any model (.m2/.mdx) or root WMO in the client's archives, by path (edit mode's object list). */
  fileScene(path: string): SceneResult {
    return /\.wmo$/i.test(path) ? this.wmoFileScene(path) : this.m2FileScene(path)
  }

  private m2FileScene(name: string): SceneResult {
    return this.guard(() => {
      const notes: string[] = []
      const file = this.loadModel(m2Path(name))
      const textures: Record<number, TextureRef> = {}
      let runtime = 0
      file.model.textures.forEach((t, i) => {
        // Game objects have nothing to fill a replaceable texture with: a custom model's own file name is used.
        if (t.file) textures[i] = { path: t.file }
        else if (t.type !== 0) runtime++
      })
      if (runtime) notes.push(`${runtime} texture(s) are chosen by the game at run time and aren't shown.`)
      return this.finish([{ model: file.model, textures, geosets: null, scale: 1 }], notes)
    })
  }

  /**
   * Spell effect models (SpellVisualEffectName files), each at its attachment point on a
   * plain human caster, or all at the origin without one.
   */
  effectScene(effects: { path: string; attachment: number }[], caster: boolean): SceneResult {
    return this.guard(() => {
      const notes: string[] = []
      const models: SceneModel[] = []
      if (caster) {
        const look: CharacterLook = {
          race: 1,
          gender: 0,
          skin: 0,
          face: 0,
          hairStyle: 1,
          hairColor: 0,
          facialHair: 0,
          bake: '',
          items: {}
        }
        models.push(...this.character(look, 'Character\\Human\\Male\\HumanMale.m2', notes))
      }
      const first = models.length
      for (const e of effects) {
        try {
          const file = this.loadModel(m2Path(e.path))
          const textures: Record<number, TextureRef> = {}
          file.model.textures.forEach((t, i) => {
            if (t.type === 0 && t.file) textures[i] = { path: t.file }
          })
          models.push({
            model: file.model,
            textures,
            geosets: null,
            scale: 1,
            effect: true,
            ...(caster && e.attachment >= 0 ? { attach: { parent: 0, attachment: e.attachment } } : {})
          })
        } catch (err) {
          notes.push(errorText(err))
        }
      }
      if (models.length === first) return { unavailable: notes[0] ?? 'None of the effect models were found.' }
      return this.finish(models, notes)
    })
  }

  /** A GameObjectDisplayInfo WMO (building, ship…) with the doodads of its default set. */
  wmoScene(displayId: number): SceneResult {
    return this.guard(() => {
      const godi = this.table('GameObjectDisplayInfo.dbc')
      const r = godi.row(displayId)
      if (r === undefined) return { unavailable: `Display ${displayId} is not in GameObjectDisplayInfo.dbc.` }
      const path = godi.dbc.string(r, 1)
      if (!/\.wmo$/i.test(path)) return { unavailable: 'This display is not a WMO.' }
      return this.wmoFileScene(path)
    })
  }

  private wmoFileScene(path: string): SceneResult {
    return this.guard(() => {
      const root = this.files.read(path)
      if (!root) return { unavailable: `${path} was not found in the client's archives.` }
      const base = path.slice(0, -4)
      const wmo = readWmo(root, path, (i) => this.files.read(`${base}_${String(i).padStart(3, '0')}.wmo`))
      const notes: string[] = []
      if (wmo.missingGroups) notes.push(`${wmo.missingGroups} group file(s) of ${path} were not found.`)
      const textures: Record<number, TextureRef> = {}
      wmo.model.textures.forEach((t, i) => {
        if (t.file) textures[i] = { path: t.file }
      })
      const models: SceneModel[] = [{ model: wmo.model, textures, geosets: null, scale: 1 }]

      let failed = 0
      const doodads = wmo.doodads.slice(0, WMO_DOODAD_LIMIT)
      for (const d of doodads) {
        try {
          const file = this.loadModel(m2Path(d.model))
          const dt: Record<number, TextureRef> = {}
          file.model.textures.forEach((t, i) => {
            if (t.type === 0 && t.file) dt[i] = { path: t.file }
          })
          models.push({ model: file.model, textures: dt, geosets: null, scale: 1, placement: d.matrix })
        } catch (err) {
          noteProblem(`${d.model} in ${path}`, err)
          failed++
        }
      }
      if (wmo.doodads.length > WMO_DOODAD_LIMIT) {
        notes.push(`Showing the first ${WMO_DOODAD_LIMIT} of ${wmo.doodads.length} doodads.`)
      }
      if (failed) notes.push(`${failed} doodad model(s) could not be loaded.`)
      return this.finish(models, notes)
    })
  }

  animation(path: string, sequence: number): M2Animation | null {
    return this.loadModel(path).animation(sequence)
  }

  texture(path: string): TextureData | null {
    const data = this.files.read(path)
    return data ? decodeBlp(data, path) : null
  }

  /** Opens a DBC file: from the DBC folder, or the client's archives if it isn't there. */
  dbc(file: string): DbcFile {
    return this.table(file).dbc
  }

  /** A DBC file's bytes: from the DBC folder, or the client's archives if it isn't there (null: in neither). */
  dbcData(file: string): Buffer | null {
    const folder = this.dbcPath()
    const path = folder ? locateDbc(folder, file) : null
    return path ? readFileSync(path) : this.files.read(`DBFilesClient\\${file}`)
  }

  /** Reads a DBC file again next time it is asked for (it was written to). */
  forgetDbc(file: string): void {
    this.tables.delete(file)
  }

  /** The record index of an id in a DBC file (field 0), or undefined. */
  row(file: string, id: number): number | undefined {
    return this.table(file).row(id)
  }

  // ── Characters ───────────────────────────────────────────────────

  /** The character model with skin, hair, geosets and armor, plus helm and shoulder models. */
  private character(look: CharacterLook, path: string, notes: string[]): SceneModel[] {
    const file = this.loadModel(path)
    const section = (base: number, variation: number, color: number): number | undefined =>
      this.charSection(look, base, variation, color)
    const sectionTexture = (row: number | undefined, index: number): string => this.sectionTexture(row, index)

    const skinRow = section(0, 0, look.skin)
    const hairRow = section(3, look.hairStyle, look.hairColor)
    const items = this.knownItems(look.items)

    // Skin: the baked NPC texture, or composed from the parts and armor.
    let skin: TextureRef | null = null
    if (look.bake) {
      const bakePath = `Textures\\BakedNpcTextures\\${look.bake}`
      if (this.files.has(bakePath)) skin = { path: bakePath }
      else notes.push(`Baked texture ${look.bake} is missing; the skin is put together from its parts.`)
    }
    if (!skin) {
      const composed = this.composeSkin(look, items, sectionTexture(skinRow, 0), section, sectionTexture, notes)
      if (composed) skin = composed
    }

    const textures: Record<number, TextureRef> = {}
    file.model.textures.forEach((t, i) => {
      if (t.type === 0 && t.file) textures[i] = { path: t.file }
      else if (t.type === 1 && skin) textures[i] = skin
      else if (t.type === 6) {
        const hair = sectionTexture(hairRow, 0)
        if (hair) textures[i] = { path: hair }
      } else if (t.type === 8) {
        const fur = sectionTexture(skinRow, 1)
        if (fur) textures[i] = { path: fur }
      } else if (t.type === 2) {
        const cape = this.capeTexture(items)
        if (cape) textures[i] = { path: cape }
      }
    })

    const models: SceneModel[] = [
      { model: file.model, textures, geosets: this.characterGeosets(file.model, look, items), scale: 1 }
    ]

    // Helm and shoulders are models of their own, attached to the character.
    if (items.head) {
      const prefix = this.racePrefix(look.race)
      const helm = prefix ? this.itemModel(items.head, 0, 'Head', notes, `_${prefix}${look.gender ? 'F' : 'M'}`) : null
      if (helm) models.push({ ...helm, attach: { parent: 0, attachment: ATTACH.helm } })
    }
    if (items.shoulder) {
      const idi = this.table('ItemDisplayInfo.dbc')
      const r = idi.row(items.shoulder)!
      for (const index of [0, 1]) {
        const name = idi.dbc.string(r, 1 + index)
        if (!name) continue
        const left = /^l/i.test(name) || (!/^r/i.test(name) && index === 0)
        const shoulder = this.itemModel(items.shoulder, index, 'Shoulder', notes)
        if (shoulder) {
          models.push({
            ...shoulder,
            attach: { parent: 0, attachment: left ? ATTACH.leftShoulder : ATTACH.rightShoulder }
          })
        }
      }
    }
    return models
  }

  /** The look of a CreatureDisplayInfoExtra record. */
  private lookOf(er: number): CharacterLook {
    const d = this.table('CreatureDisplayInfoExtra.dbc').dbc
    const items: CharacterLook['items'] = {}
    CHARACTER_SLOTS.forEach((slot, i) => {
      const id = d.uint(er, 8 + i)
      if (id) items[slot] = id
    })
    return {
      race: d.uint(er, 1),
      gender: d.uint(er, 2),
      skin: d.uint(er, 3),
      face: d.uint(er, 4),
      hairStyle: d.uint(er, 5),
      hairColor: d.uint(er, 6),
      facialHair: d.uint(er, 7),
      bake: d.string(er, 20),
      items
    }
  }

  /** The equipment whose displays are in ItemDisplayInfo.dbc. */
  private knownItems(items: CharacterLook['items']): CharacterLook['items'] {
    const idi = this.table('ItemDisplayInfo.dbc')
    return Object.fromEntries(
      Object.entries(items).filter(([, id]) => id && idi.row(id) !== undefined)
    ) as CharacterLook['items']
  }

  /** The CharSections.dbc row of a look's section (0 skin, 1 face, 3 hair, 4 underwear), if any. */
  private charSection(look: CharacterLook, base: number, variation: number, color: number): number | undefined {
    const table = this.table('CharSections.dbc')
    if (this.sections?.table !== table) {
      const d = table.dbc
      const rows = new Map<string, number>()
      for (let i = d.records - 1; i >= 0; i--) {
        rows.set([1, 2, 3, 8, 9].map((f) => d.uint(i, f)).join('|'), i)
      }
      this.sections = { table, rows }
    }
    return this.sections.rows.get([look.race, look.gender, base, variation, color].join('|'))
  }

  private sectionTexture(row: number | undefined, index: number): string {
    return row === undefined ? '' : this.table('CharSections.dbc').dbc.string(row, 4 + index)
  }

  /** The cape's texture file, if the look wears one. */
  private capeTexture(items: CharacterLook['items']): string {
    if (!items.cape) return ''
    const idi = this.table('ItemDisplayInfo.dbc')
    const name = idi.dbc.string(idi.row(items.cape)!, 3)
    return name ? `Item\\ObjectComponents\\Cape\\${name}.blp` : ''
  }

  /** Which geosets a character shows: hair and facial hair styles, ears, and armor shapes. */
  private characterGeosets(model: M2Model, look: CharacterLook, items: CharacterLook['items']): number[] {
    const value = new Map<number, number>() // geoset group → value (id = group × 100 + value)
    for (let g = 1; g < 30; g++) value.set(g, 1)
    value.set(7, 2) // ears shown

    let hair = 1
    const hairGeosets = this.table('CharHairGeosets.dbc').dbc
    for (let i = 0; i < hairGeosets.records; i++) {
      if (
        hairGeosets.uint(i, 1) === look.race &&
        hairGeosets.uint(i, 2) === look.gender &&
        hairGeosets.uint(i, 3) === look.hairStyle
      ) {
        hair = hairGeosets.uint(i, 4)
        break
      }
    }
    const facial = this.table('CharacterFacialHairStyles.dbc').dbc
    for (let i = 0; i < facial.records; i++) {
      if (
        facial.uint(i, 0) === look.race &&
        facial.uint(i, 1) === look.gender &&
        facial.uint(i, 2) === look.facialHair
      ) {
        // Geoset[0] is the 1xx group, [1] the 3xx group, [2] the 2xx group.
        value.set(1, facial.uint(i, 3) || 1)
        value.set(3, facial.uint(i, 4) || 1)
        value.set(2, facial.uint(i, 5) || 1)
        break
      }
    }

    const idi = this.table('ItemDisplayInfo.dbc')
    const group = (slot: CharacterSlot, index: number): number => {
      const id = items[slot]
      return id ? idi.dbc.uint(idi.row(id)!, 7 + index) : 0
    }
    if (items.gloves) value.set(4, 1 + group('gloves', 0))
    if (items.boots) value.set(5, 1 + group('boots', 0))
    for (const slot of ['shirt', 'chest'] as const) {
      if (items[slot] && group(slot, 0)) value.set(8, 1 + group(slot, 0))
    }
    if (items.chest) {
      value.set(10, 1 + group('chest', 1))
      if (group('chest', 2)) value.set(13, 1 + group('chest', 2))
    }
    if (items.legs) {
      if (group('legs', 0)) value.set(11, 1 + group('legs', 0))
      if (group('legs', 1)) value.set(9, 1 + group('legs', 1))
      if (group('legs', 2) && value.get(13) === 1) value.set(13, 1 + group('legs', 2))
    }
    if (items.tabard) value.set(12, 2)
    // 1501 is the upper back and shoulders with no cape (female models need it); 1502+ are capes.
    if (items.cape) value.set(15, 1 + group('cape', 0))
    if (items.belt && group('belt', 0)) value.set(18, 1 + group('belt', 0))
    // A robe covers the top of the boots.
    if ((value.get(13) ?? 1) > 1) value.set(5, 1)

    let showHair = true
    if (items.head) {
      const visId = idi.dbc.uint(idi.row(items.head)!, look.gender ? 14 : 13)
      const vis = this.table('HelmetGeosetVisData.dbc')
      const vr = visId ? vis.row(visId) : undefined
      if (vr !== undefined) {
        const hides = (i: number): boolean => ((vis.dbc.uint(vr, 1 + i) >>> look.race) & 1) === 1
        if (hides(0)) showHair = false
        if (hides(1)) value.set(1, 1)
        if (hides(2)) value.set(2, 1)
        if (hides(3)) value.set(3, 1)
        if (hides(4)) value.set(7, 1)
      }
    }

    const present = new Set(model.submeshes.map((s) => s.id))
    const show: number[] = [0]
    if (showHair && hair > 0) show.push(hair)
    for (const [g, v] of value) {
      const id = g * 100 + v
      if (present.has(id)) show.push(id)
      else if (v !== 1 && present.has(g * 100 + 1)) show.push(g * 100 + 1)
    }
    return show
  }

  /** Draws the skin, face, hair, underwear and armor textures into one character texture. */
  private composeSkin(
    look: CharacterLook,
    items: CharacterLook['items'],
    base: string,
    section: (base: number, variation: number, color: number) => number | undefined,
    sectionTexture: (row: number | undefined, index: number) => string,
    notes: string[]
  ): TextureRef | null {
    const baseTexture = base ? this.texture(base) : null
    if (!baseTexture) {
      notes.push('The character skin texture was not found.')
      return null
    }
    const canvas: TextureData = {
      width: baseTexture.width,
      height: baseTexture.height,
      rgba: new Uint8Array(baseTexture.rgba)
    }
    const parts: string[] = [base]
    const draw = (file: string, region: Region): void => {
      if (!file) return
      const tex = this.texture(file)
      if (!tex) return
      blit(canvas, tex, REGION[region])
      parts.push(file)
    }
    const face = section(1, look.face, look.skin)
    draw(sectionTexture(face, 0), 'faceLower')
    draw(sectionTexture(face, 1), 'faceUpper')
    const facial = section(2, look.facialHair, look.hairColor)
    draw(sectionTexture(facial, 0), 'faceLower')
    draw(sectionTexture(facial, 1), 'faceUpper')
    const hair = section(3, look.hairStyle, look.hairColor)
    draw(sectionTexture(hair, 1), 'faceLower')
    draw(sectionTexture(hair, 2), 'faceUpper')
    const underwear = section(4, 0, look.skin)
    if (!items.legs && !items.chest) draw(sectionTexture(underwear, 0), 'legUpper')
    if (!items.chest && !items.shirt) draw(sectionTexture(underwear, 1), 'torsoUpper')

    const idi = this.table('ItemDisplayInfo.dbc')
    const sex = look.gender ? 'F' : 'M'
    for (const slot of LAYER_ORDER) {
      const id = items[slot]
      if (!id) continue
      const r = idi.row(id)!
      const hasSkirt = slot === 'chest' && (look.equipped === 'robe' || idi.dbc.uint(r, 9) > 0)
      for (const t of ITEM_TEXTURES) {
        const skirt = hasSkirt && (t.region === 'legUpper' || t.region === 'legLower')
        if (look.equipped && !skirt && !EQUIPMENT_REGIONS[slot]?.includes(t.region)) continue
        const name = idi.dbc.string(r, t.field)
        if (!name) continue
        const folder = `Item\\TextureComponents\\${t.folder}\\`
        // Some Ahn'Qiraj robe rows only contain the prefix of the sleeve filename.
        const robe = /^Robe_AhnQiraj_A_(Purple|Green|Blue)_$/i.exec(name)
        const bases = [name]
        if (robe && (t.region === 'armUpper' || t.region === 'armLower')) {
          bases.push(`Robe_AhnQiraj_A_01${robe[1]}_${t.region === 'armUpper' ? 'Sleeve_AU' : 'AL'}`)
        }
        // Some pieces ship with just one body texture. Prefer the requested or shared one.
        const file = bases
          .flatMap((base) =>
            [`_${sex}`, '_U', '', sex === 'F' ? '_M' : '_F'].map((suffix) => `${folder}${base}${suffix}.blp`)
          )
          .find((f) => this.files.has(f))
        if (file) draw(file, t.region)
        else notes.push(`Texture ${name} (${t.folder}) not found.`)
      }
    }
    return { key: `composed:${parts.join('|')}`, data: canvas }
  }

  private racePrefix(race: number): string {
    const races = this.table('ChrRaces.dbc')
    const r = races.row(race)
    return r === undefined ? '' : races.dbc.string(r, 6)
  }

  // ── Items ────────────────────────────────────────────────────────

  /**
   * One model of an ItemDisplayInfo record (index 0 or 1) with its texture. `folder` is
   * tried first, then the other item folders. Helms add a race and sex suffix.
   */
  /** The M2 file of an item model: `folder` first, then the other item folders ('' when it isn't in the client). */
  private itemPath(base: string, folder: string, suffix: string): string {
    const folders = [folder, ...['Weapon', 'Shield', 'Head', 'Shoulder', 'Quiver', 'Ammo'].filter((f) => f !== folder)]
    for (const f of folders) {
      const candidate = `Item\\ObjectComponents\\${f}\\${base}${suffix}.m2`
      if (this.files.has(candidate)) return candidate
    }
    return ''
  }

  /** An item model as the map draws it (a path and its texture), or null when the client has none. */
  private itemRef(displayId: number, index: number, folder: string, suffix = ''): ModelRef | null {
    const idi = this.table('ItemDisplayInfo.dbc')
    const r = idi.row(displayId)
    const name = r === undefined ? '' : idi.dbc.string(r, 1 + index)
    if (r === undefined || !name) return null
    const path = this.itemPath(m2Path(name).replace(/\.m2$/i, ''), folder, suffix)
    if (!path) return null
    const textureName = idi.dbc.string(r, 3 + index)
    return { path, skins: textureName ? [{ type: 2, file: `${folderOf(path)}\\${textureName}.blp` }] : [] }
  }

  private itemModel(displayId: number, index: number, folder: string, notes: string[], suffix = ''): SceneModel | null {
    const idi = this.table('ItemDisplayInfo.dbc')
    const r = idi.row(displayId)
    if (r === undefined) return null
    const name = idi.dbc.string(r, 1 + index)
    if (!name) return null
    const base = m2Path(name).replace(/\.m2$/i, '')
    const path = this.itemPath(base, folder, suffix)
    if (!path) {
      notes.push(`Model ${base}${suffix}.m2 was not found in the client's archives.`)
      return null
    }
    const file = this.loadModel(path)
    const textureName = idi.dbc.string(r, 3 + index)
    const textures: Record<number, TextureRef> = {}
    file.model.textures.forEach((t, i) => {
      if (t.type === 0 && t.file) textures[i] = { path: t.file }
      else if (t.type === 2 && textureName) textures[i] = { path: `${folderOf(path)}\\${textureName}.blp` }
    })
    return { model: file.model, textures, geosets: null, scale: 1 }
  }

  /**
   * What a creature holds (creature_equip_template's three item entries: main hand, off hand,
   * ranged) as the map draws it: models on the hand and shield attachment points.
   */
  weaponRefs(equipment: number[]): NonNullable<ModelRef['attachments']> {
    const out: NonNullable<ModelRef['attachments']> = []
    try {
      const [mainHand = 0, offHand = 0, ranged = 0] = equipment
      const add = (entry: number, hand: number): void => {
        if (!entry) return
        const items = this.table('Item.dbc')
        const r = items.row(entry)
        if (r === undefined) return
        const shield = items.dbc.uint(r, 6) === 14
        const ref = this.itemRef(items.dbc.uint(r, 5), 0, shield ? 'Shield' : 'Weapon')
        if (ref) out.push({ ref, point: shield ? ATTACH.shield : hand })
      }
      add(mainHand, ATTACH.rightHand)
      add(offHand, ATTACH.leftHand)
      if (!mainHand && !offHand) add(ranged, ATTACH.leftHand)
    } catch {
      // No client files: nothing to hold.
    }
    return out
  }

  /** Puts an item (by item entry, through Item.dbc) in a hand of the first model. */
  private attachWeapon(models: SceneModel[], entry: number, attachment: number, notes: string[]): void {
    if (!entry || !models.length) return
    const items = this.table('Item.dbc')
    const r = items.row(entry)
    if (r === undefined) {
      notes.push(`Equipped item ${entry} is not in Item.dbc, so the client can't show it.`)
      return
    }
    const displayId = items.dbc.uint(r, 5)
    const inventoryType = items.dbc.uint(r, 6)
    const shield = inventoryType === 14
    const model = this.itemModel(displayId, 0, shield ? 'Shield' : 'Weapon', notes)
    if (!model) return
    const parent = models[0]!.model
    const point = shield ? ATTACH.shield : attachment
    if (!parent.attachments.some((a) => a.id === point)) return
    models.push({ ...model, attach: { parent: 0, attachment: point } })
  }

  // ── Loading ──────────────────────────────────────────────────────

  private finish(models: SceneModel[], notes: string[]): ModelScene {
    return { models, notes: [...new Set([...notes, ...this.files.problems()])] }
  }

  private guard(build: () => SceneResult): SceneResult {
    try {
      return build()
    } catch (err) {
      if (err instanceof ClientFilesUnavailable) return { unavailable: err.message }
      throw err
    }
  }

  private loadModel(path: string): M2File {
    const key = path.toLowerCase()
    const cached = this.models.get(key)
    if (cached) {
      this.models.delete(key)
      this.models.set(key, cached)
      return cached
    }
    const data = this.files.read(path)
    if (!data) throw new Error(`${path} was not found in the client's archives.`)
    const base = path.replace(/\.m2$/i, '')
    const skin = this.files.read(`${base}00.skin`)
    // A 2.x model (version below 264) has its views inside, and no .skin.
    if (!skin && data.readUInt32LE(4) >= 264) throw new Error(`${base}00.skin was not found in the client's archives.`)
    const names = this.animationNames()
    const file = new M2File(data, skin, path, names, (id, variation) =>
      this.files.read(`${base}${String(id).padStart(4, '0')}-${String(variation).padStart(2, '0')}.anim`)
    )
    this.models.set(key, file)
    while (this.models.size > 40) this.models.delete(this.models.keys().next().value!)
    return file
  }

  private animationNames(): Map<number, string> {
    const names = new Map<number, string>()
    try {
      const dbc = this.dbc('AnimationData.dbc')
      for (let r = 0; r < dbc.records; r++) names.set(dbc.uint(r, 0), dbc.string(r, 1))
    } catch {
      // Names are only labels.
    }
    return names
  }

  private table(file: string): Table {
    const folder = this.dbcPath()
    if (folder !== this.tablesFor) {
      this.tables.clear()
      this.tablesFor = folder
    }
    let table = this.tables.get(file)
    if (!table) {
      const path = folder ? locateDbc(folder, file) : null
      let dbc: DbcFile
      if (path) dbc = DbcFile.open(path)
      else {
        const data = this.files.read(`DBFilesClient\\${file}`)
        if (!data) throw new Error(`${file} was found neither in the DBC folder nor in the client's archives.`)
        dbc = DbcFile.from(data, file)
      }
      table = new Table(dbc)
      this.tables.set(file, table)
    }
    return table
  }
}

/** Draws `src` into a region (256-unit rect) of `dst`, scaled to fit, blending by alpha. */
function blit(dst: TextureData, src: TextureData, rect: readonly [number, number, number, number]): void {
  const sx = dst.width / 256
  const sy = dst.height / 256
  const x0 = Math.round(rect[0] * sx)
  const y0 = Math.round(rect[1] * sy)
  const w = Math.round(rect[2] * sx)
  const h = Math.round(rect[3] * sy)
  for (let y = 0; y < h; y++) {
    const srcY = Math.min(src.height - 1, Math.floor((y * src.height) / h))
    for (let x = 0; x < w; x++) {
      const srcX = Math.min(src.width - 1, Math.floor((x * src.width) / w))
      const s = (srcY * src.width + srcX) * 4
      const d = ((y0 + y) * dst.width + x0 + x) * 4
      const a = src.rgba[s + 3]! / 255
      if (a === 0) continue
      for (let c = 0; c < 3; c++) dst.rgba[d + c] = src.rgba[s + c]! * a + dst.rgba[d + c]! * (1 - a)
      dst.rgba[d + 3] = Math.max(dst.rgba[d + 3]!, src.rgba[s + 3]!)
    }
  }
}
