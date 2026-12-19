import type { Facets } from './item/facets'
/**
 * Models and textures read from the client's MPQ archives, as the main process sends them
 * to the 3D view. Typed arrays survive IPC as they are.
 */

export interface TextureData {
  width: number
  height: number
  /** width × height × 4 bytes, top row first. */
  rgba: Uint8Array
}

/** A texture by its path in the MPQs, or pixels made by the main process (a composed character skin). */
export type TextureRef = { path: string } | { key: string; data: TextureData }

/** The keys of one animated value (bone translation, rotation or scale) for one sequence. */
export interface KeyTrack {
  /** 0 none (step), 1 linear, 2 hermite, 3 bezier (tangents are dropped; played as linear). */
  interpolation: number
  /** ≥0: plays on that global sequence's clock instead of the animation's. */
  globalSequence: number
  /** Milliseconds. */
  times: Uint32Array
  /** 3 floats per key (translation, scale) or 4 (rotation quaternion x, y, z, w). */
  values: Float32Array
}

export interface BoneTracks {
  translation?: KeyTrack
  rotation?: KeyTrack
  scale?: KeyTrack
}

export interface M2Bone {
  parent: number
  flags: number
  pivot: [number, number, number]
}

export interface M2Sequence {
  /** AnimationData.dbc id (0 Stand, 4 Walk…). */
  id: number
  variation: number
  duration: number
  /** AnimationData.dbc name, e.g. "Stand". */
  name: string
}

export interface M2Submesh {
  /** Geoset id (0 body, 401 bare hands…). */
  id: number
  /** Range in M2Model.indices. */
  start: number
  count: number
}

export interface M2Batch {
  submesh: number
  /** Index into M2Model.textures; -1 when the batch has no texture. */
  texture: number
  /** 0 opaque, 1 alpha key, 2 alpha blend, 3 no alpha add, 4 additive, 5 modulate, 6 modulate 2x. */
  blend: number
  /** Render flags: 0x1 unlit, 0x4 two-sided, 0x10 no depth write. */
  flags: number
  /** Texture weight × color alpha at the first frame, 0–1. */
  opacity: number
  /** Draw order among transparent batches. */
  priority: number
  /** Uses sphere environment mapping instead of texture coordinates. */
  envMap: boolean
  /** Animated values: index of the M2 color, texture weight and texture transform (-1 none). */
  colorIndex?: number
  weightIndex?: number
  uvAnim?: number
  /** A second texture multiplied into the first (glow masks, flowing fire…); -1 none. */
  texture2?: number
  /** Texture coordinates of the second texture: 0 or 1 (M2Model.uvs / uvs2), -1 environment map. */
  uvSet2?: number
  uvAnim2?: number
  /** The batch's shader value; for two textures its low bits pick how they combine (see layers.ts). */
  shader?: number
}

export interface M2Texture {
  /** 0: the file below; otherwise replaced at run time (1 character skin, 2 item/cape, 6 hair, 11–13 creature skins…). */
  type: number
  /** 0x1 wrap horizontally, 0x2 wrap vertically. */
  flags: number
  file: string
}

export interface M2Attachment {
  /** 0 shield, 1 right hand, 2 left hand, 5 right shoulder, 6 left shoulder, 11 helm… */
  id: number
  bone: number
  position: [number, number, number]
}

/** A value over a particle's life: `times` are 0–1 fractions, `values` hold `width` floats per key. */
export interface LifeCurve {
  times: Float32Array
  values: Float32Array
  width: number
}

/** One M2 particle emitter (the fixed part; animated parameters are in EmitterTracks). */
export interface ParticleEmitter {
  flags: number
  bone: number
  position: [number, number, number]
  /** Index into M2Model.textures. */
  texture: number
  /** 0 opaque, 1 alpha key, 2 alpha blend, 3 and 4 additive. */
  blend: number
  /** 1 plane, 2 sphere, 3 spline. */
  emitterType: number
  particleType: number
  /** 0 head, 1 tail, 2 both. */
  headOrTail: number
  rows: number
  cols: number
  lifespanVary: number
  rateVary: number
  /** RGB 0–255. */
  color: LifeCurve
  /** 0–1. */
  alpha: LifeCurve
  /** Width and height in yards. */
  scale: LifeCurve
  scaleVary: number
  headCell: LifeCurve
  tailLength: number
  drag: number
  baseSpin: number
  baseSpinVary: number
  spin: number
  spinVary: number
  wind: [number, number, number]
}

/** Animated emitter parameters for one sequence (single-float tracks). */
export interface EmitterTracks {
  speed?: KeyTrack
  speedVariation?: KeyTrack
  verticalRange?: KeyTrack
  horizontalRange?: KeyTrack
  gravity?: KeyTrack
  lifespan?: KeyTrack
  emissionRate?: KeyTrack
  areaLength?: KeyTrack
  areaWidth?: KeyTrack
  zSource?: KeyTrack
  /** 0 = not emitting. */
  enabled?: KeyTrack
}

/** Animated values other than bones, for one sequence (or the global sequences). */
export interface ExtraTracks {
  emitters: EmitterTracks[]
  /** Texture coordinate animation (translation, rotation as float quaternion, scale), per M2 texture transform. */
  uv: BoneTracks[]
  /** Per M2 color: RGB 0–1 and alpha 0–1. */
  colors: { color?: KeyTrack; alpha?: KeyTrack }[]
  /** Per texture weight (transparency), 0–1. */
  weights: (KeyTrack | undefined)[]
}

/** Bone tracks of one sequence. */
export interface M2Animation {
  sequence: number
  bones: BoneTracks[]
  extra?: ExtraTracks
}

export interface M2Model {
  path: string
  /** Per vertex: 3 floats. */
  positions: Float32Array
  normals: Float32Array
  /** Per vertex: 2 floats. */
  uvs: Float32Array
  /** The second set of texture coordinates (2 floats per vertex), used by second textures. */
  uvs2?: Float32Array
  /** WMOs only: per vertex RGBA. RGB is the MOCV paint colour (127 neutral, 255 = ×2); A is 255 for indoor groups. */
  colors?: Uint8Array
  /** Per vertex: 4 bone indices and 4 weights (0–255). */
  boneIndices: Uint8Array
  boneWeights: Uint8Array
  indices: Uint32Array
  submeshes: M2Submesh[]
  batches: M2Batch[]
  textures: M2Texture[]
  bones: M2Bone[]
  sequences: M2Sequence[]
  attachments: M2Attachment[]
  /** Global sequence lengths (ms). */
  globalLoops: number[]
  /** Bone tracks that run on a global sequence (they are the same in every animation). */
  globalTracks: BoneTracks[]
  /** Particle emitters (spell effects, fire, smoke…). */
  particles?: ParticleEmitter[]
  /** Other animated values on global sequences (see M2Animation.extra). */
  globalExtra?: ExtraTracks
  /** The first animation (normally Stand), so the model can be shown without another call. */
  animation: M2Animation | null
  bounds: { min: [number, number, number]; max: [number, number, number] }
}

/** One model of a scene: the creature or item, or something attached to it (helm, weapon). */
export interface SceneModel {
  model: M2Model
  /** Texture per M2Model.textures index; missing ones are drawn untextured. */
  textures: Record<number, TextureRef>
  /** Geoset ids to draw; null draws every submesh. */
  geosets: number[] | null
  /** Attached to another model of the scene (index) at one of its attachment points. */
  attach?: { parent: number; attachment: number }
  /** A spell effect: textures without alpha on blended batches get alpha from their brightness. */
  effect?: boolean
  /** Placed in the scene by this column-major 4×4 matrix (WMO doodads). */
  placement?: number[]
  scale: number
}

export interface ModelScene {
  models: SceneModel[]
  /** An item on its own: turned so its longest side stands upright (weapons lie along the forward axis). */
  upright?: boolean
  /** Things that couldn't be shown (missing files…), listed under the view. */
  notes: string[]
}

export interface ItemSceneOptions {
  /** ChrRaces id and 0 male / 1 female, for armor shown on a character. */
  race: number
  gender: number
  /** Spell visuals: which part to show. */
  part?: string
}

/** Why there's nothing to show; the view shows it as a message. */
export interface SceneUnavailable {
  unavailable: string
}

export type SceneResult = ModelScene | SceneUnavailable

// ── Tooltips ─────────────────────────────────────────────────────

export interface SpellText {
  name: string
  /** Description with $s1, $d… filled in. */
  text: string
}

export interface ItemSetInfo {
  name: string
  items: number[]
  bonuses: { pieces: number; text: string }[]
}

/** What an item tooltip needs from the DBC files besides item_template (names come from lookups). */
export interface ItemTooltipInfo {
  /** Interface\Icons path of the icon, or null. */
  icon: string | null
  spells: Record<number, SpellText>
  set: ItemSetInfo | null
}

export interface ItemTooltipRequest {
  displayId: number
  spells: number[]
  itemSet: number
}

export type Reaction = 'friendly' | 'neutral' | 'hostile'

/** How a creature's faction treats Alliance and Horde players (FactionTemplate.dbc). */
export interface CreatureTooltipInfo {
  alliance: Reaction
  horde: Reaction
}

// ── Display ID Finder ────────────────────────────────────────────

export type DisplayKind = 'creature' | 'item' | 'gameobject' | 'wmo' | 'spell'

/** One CreatureDisplayInfo or ItemDisplayInfo record, as the Display ID Finder lists it. */
export interface DisplayListItem {
  entry: number
  /** Model file name without folder and extension, or the first texture name. */
  name: string
  /** Textures (creatures), or the icon (items). */
  sub: string
  /** What it is, e.g. "Human Female", "Helm", "Chest", "Icon only". */
  label: string
  /** Items: the inventory type it's shown as (0: nothing to show). Creatures: always 1. */
  showAs: number
  /** Creatures: CreatureModelScale. */
  scale?: number
  /** Items: the type, subtype and slot of the items that use this display (from the world database). */
  facets?: Facets
}

/** Everything about one display that the finder shows next to the model. */
export interface DisplayDetails {
  entry: number
  fields: [label: string, value: string][]
  icon?: string
  /** Spell visuals: the parts that have models (precast, cast, missile…). */
  parts?: { value: string; label: string }[]
}

/** A creature, item or game object that uses a display (world database). */
export interface DisplayUser {
  entry: number
  name: string
  /** Items: quality, for the name colour. */
  quality?: number
}

export interface SetPiece {
  /** Item entry (item_template.entry or Item.dbc ID). */
  entry: number
  name: string
  displayId: number
  inventoryType: number
  level?: number
  quality?: number
  icon?: string
}

/** A robe and a chest piece occupy the same armor slot. */
export const armorSlot = (type: number): number => (type === 20 ? 5 : type)

export type ArmorSlot = 'head' | 'shoulders' | 'chest' | 'waist' | 'legs' | 'feet' | 'wrists' | 'hands' | 'back'

export interface EquippedSetPiece extends SetPiece {
  /** Equipment slot. Robes use chest and retain inventoryType 20. */
  slot: ArmorSlot
}

export interface DisplaySet {
  /** Unique Oath Forge appearance ID for displays.getSet(). */
  entry: number
  /** Original ItemSet.dbc ID or item_template.itemset, shared by recolors. */
  sourceSetId: number
  name: string
  /** Distinguishes appearances with the same source set. */
  variant: string
  /** One item per occupied armor slot. */
  pieces: EquippedSetPiece[]
}

export interface SetCatalog {
  sets: DisplaySet[]
  warning?: string
}

export type OutfitPiece = Pick<SetPiece, 'displayId' | 'inventoryType'>
