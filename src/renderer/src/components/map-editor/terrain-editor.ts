import { BufferAttribute, BufferGeometry, LineBasicMaterial, LineLoop, Points, PointsMaterial } from 'three'
import { TILE_SIZE, ZEROPOINT, type TerrainTile } from '@shared/world'
import type { GrayImage, TerrainEdit, TerrainSaveResult } from '@shared/world-edit'
import { errorMessage } from '../../lib/dom'
import {
  HALF_UNIT,
  clipHeight,
  falloff,
  keyX,
  keyZ,
  Sculptor,
  TerrainField,
  type TerrainClip,
  type Brush,
  type FieldTile,
  type Falloff,
  type SculptOp,
  type Stroke,
  type StrokeEdit
} from '../world/terrain-sculpt'
import { ChunkPainter, IMPASS_FLAG, type ChunkEdit, type ChunkStroke, type ChunkTile } from '../world/terrain-chunks'
import { cellEffect, TexturePainter, type PaintEdit, type PaintStroke, type PaintTile } from '../world/terrain-paint'
import {
  TerrainShader,
  type ColorEdit,
  type ShadeStroke,
  type ShadeTile,
  type ShadowEdit
} from '../world/terrain-shade'
import { clientGroundEffects, effectsById } from '../world/ground-effects'
import { WaterPainter, type WaterBrush, type WaterEdit, type WaterStroke, type WaterTile } from '../world/terrain-water'
import { makeStamp, sampleStamp, stampFromPixels, type StampMap, type StampShape } from '../world/terrain-stamp'
import type { AdtObjects, ChunkLiquid, GroundEffect } from '@shared/world'
import { MODEL_DRAG_TYPE, ObjectEditor, type ObjectEdit } from './object-editor'
import { LightEditor } from './light-editor'
import type { ViewTool, WorldView } from '../world/world-view'

/**
 * Edit mode's terrain editing: the brushes (raise and lower, smooth, flatten, stamp, holes, area ids, impass,
 * textures, vertex shading, shadows, water) on the world view, a ring showing
 * where and how big the brush is, undo and redo, and Save (the edited tiles go to the Maps export folder as ADT
 * files; the client's own files are never touched). It only edits while it is `active`: the Editor turns it on
 * with edit mode and off again, and outside edit mode the terrain can't be changed.
 */

export type TerrainTool =
  | 'raise'
  | 'smooth'
  | 'flatten'
  | 'stamp'
  | 'holes'
  | 'area'
  | 'impass'
  | 'paint'
  | 'effects'
  | 'shade'
  | 'shadow'
  | 'water'
  | 'objects'
  | 'light'
  | 'sky'
  | 'select'
  | 'copy'

/**
 * What the ground effects brush does: grows the picked one, puts it in the place of another only (swapFrom), clears
 * what grows, or picks what is under the cursor.
 */
export type EffectMode = 'grow' | 'swap' | 'erase' | 'pick'

/** The number keys that pick a tool in edit mode. */
export const TOOL_KEYS: Readonly<Record<string, TerrainTool>> = {
  Digit1: 'raise',
  Digit2: 'smooth',
  Digit3: 'flatten',
  Digit4: 'paint',
  Digit5: 'shade',
  Digit6: 'holes',
  Digit7: 'area',
  Digit8: 'water',
  Digit9: 'objects',
  Digit0: 'light'
}

export interface TerrainEditorOptions {
  view: WorldView
  /** Something the panel shows changed (changes counted, tool settings). */
  onChange: () => void
  setStatus: (text: string, kind?: 'ok' | 'error' | 'busy') => void
}

/**
 * One undoable stroke and the tiles (y * 64 + x) it changed: heights (edit), chunk values (chunks), layers (paint),
 * vertex colours (colors), shadows or liquids (water).
 */
interface Step {
  edit?: StrokeEdit
  chunks?: ChunkEdit[]
  paint?: PaintEdit[]
  colors?: ColorEdit[]
  shadows?: ShadowEdit[]
  water?: WaterEdit[]
  objects?: ObjectEdit[]
  tiles: number[]
}

/** The shading brush's colour picker value (grey #808080 = unchanged) → MCCV (127 = unchanged), and back. */
export function shadeToVertex(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace('#', ''), 16) || 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.min(254, Math.round((c * 127) / 128))) as [
    number,
    number,
    number
  ]
}
export function vertexToShade(rgb: readonly number[]): string {
  return `#${rgb
    .slice(0, 3)
    .map((v) =>
      Math.min(255, Math.round((v * 128) / 127))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}

/** Compass degrees (0 north, 90 east) as a direction in render space (north is −z). */
const compass = (degrees: number): { dx: number; dz: number } => ({
  dx: Math.sin((degrees * Math.PI) / 180),
  dz: -Math.cos((degrees * Math.PI) / 180)
})

const RING_SEGMENTS = 96
const RING_COLOR = 0xffb454
/** The ground effects brush while it erases, and while it picks what is under the cursor. */
const RING_ERASE = 0xff6b6b
const RING_PICK = 0x5ee0ff
/** A brush dab lasts at most this long (seconds), so a stalled frame doesn't make a huge stroke. */
const MAX_DT = 0.1

export class TerrainEditor {
  /** The brush in use. Area paints on top of a colour per area id, so the view shows that while it is chosen. */
  get tool(): TerrainTool {
    return this._tool
  }
  set tool(tool: TerrainTool) {
    this._tool = tool
    this.syncTint()
    this.objects.setActive(this.on && tool === 'objects')
    if (tool !== 'light') this.lights.placing = null
    this.lights.setActive(this.on && this.lightTool)
    this.placeRing()
    this.options.onChange()
  }
  private _tool: TerrainTool = 'raise'
  /** The area id the area brush paints (0: none). */
  areaId = 0
  /** The texture the paint brush lays down (a path in the client's archives); null: none picked yet. */
  paintTexture: string | null = null
  /** How fast the paint brush works, 1–100. */
  paintFlow = 40
  /** A chunk with four textures gives up its faintest one for the new texture (else such chunks are left alone). */
  paintReplace = true
  /**
   * Where the paint brush may paint (Noggit's slope and height limits): only ground this steep (degrees) and/or
   * this high (yards). The brush fades out over a few degrees or yards past each limit.
   */
  paintLimit = { slope: false, slopeMin: 0, slopeMax: 45, height: false, heightMin: 0, heightMax: 100 }
  /** What the last texture stroke couldn't do (chunks that already have four textures); '' when it did everything. */
  paintNotice = ''
  /** The ground effect the effects brush grows (null: none picked yet). */
  groundEffect: GroundEffect | null = null
  /** A chunk that grows four effects already gives up its rarest for the new one (else it is left alone). */
  effectReplace = true
  /** The effects brush keeps to the texture the stroke starts on. */
  effectOnTexture = false
  /** What the left button does with the effects brush; Shift erases and Ctrl picks whatever it is. */
  get effectMode(): EffectMode {
    return this._effectMode
  }
  set effectMode(mode: EffectMode) {
    this._effectMode = mode
    this.syncTint()
    this.placeRing()
    this.options.onChange()
  }
  private _effectMode: EffectMode = 'grow'
  /** What the swap brush takes out, wherever it grows under it (null: not chosen yet). */
  get swapFrom(): GroundEffect | null {
    return this._swapFrom
  }
  set swapFrom(effect: GroundEffect | null) {
    this._swapFrom = effect
    this.syncTint()
    this.options.onChange()
  }
  private _swapFrom: GroundEffect | null = null
  /** The effect ids the stroke under way may change (null: any). */
  private effectOnly: ReadonlySet<number> | null = null
  /** The keys held over the map, as the effects brush reads them. */
  private effectKeys: EffectMode | null = null
  /** What the effects brush would do now, with the keys held over the map. */
  get effectModeNow(): EffectMode {
    return this.effectKeys ?? this._effectMode
  }
  /** The ground effect under the cursor (its GroundEffectTexture id; 0: none, null: the cursor isn't on the ground). */
  effectUnder: number | null = null
  /** The panel's: `effectUnder` is another now. */
  onEffectUnder: (() => void) | null = null
  /** Colour the cells ground effects grow in while the tool is picked (green: the picked one, blue: others). */
  get effectCellsShown(): boolean {
    return this._effectCellsShown
  }
  set effectCellsShown(on: boolean) {
    this._effectCellsShown = on
    this.syncTint()
    this.options.onChange()
  }
  private _effectCellsShown = true
  /** What the last ground effect stroke couldn't do; '' when it did everything. */
  effectNotice = ''
  /** The client's ground effects by id, once read (rows that scatter nothing aren't in it). */
  private effectIds: Map<number, GroundEffect> | null = null
  private readonly scatters = (id: number): number => (this.effectIds ? (this.effectIds.get(id)?.id ?? 0) : id)
  /** The texture the effects stroke started on (when it keeps to it). */
  private effectTexture: string | null = null
  /** The shading brush's colour (#808080 leaves the ground as it is; lighter brightens, darker darkens). */
  shadeColor = '#606060'
  /** The shadow brush: paint shadow (Shift: light), or bake it from the sun at the view's time of day. */
  shadowMode: 'paint' | 'bake' = 'paint'
  /** The liquid the water brush fills with (LiquidType id; 0: the usual lake water, see liquidType). */
  waterType = 0
  /** The height of the water the brush fills; null: the water where the stroke starts, else the ground there. */
  waterLevel: number | null = null
  /** The depth in yards stored with filled water (how strong it looks); null: from the ground under it. */
  waterDepth: number | null = null
  /** The water brush leaves alone ground that is above the surface. */
  waterBelowGround = false
  /** Filled water can be fished in. */
  waterFishable = true
  /** Filled water is deep water: swimming in it tires (the fatigue bar). */
  waterFatigue = false
  /** The stamp brush's shape ('image': the picture given to setStampImage). */
  get stampShape(): StampShape {
    return this._stampShape
  }
  set stampShape(shape: StampShape) {
    this._stampShape = shape
    if (shape !== 'image') this.stampMap = makeStamp(shape)
    else if (this.stampPicture) this.stampMap = this.stampPicture
    this.placeRing()
    this.options.onChange()
  }
  private _stampShape: StampShape = 'dome'
  private stampMap: StampMap = makeStamp('dome')
  private stampPicture: StampMap | null = null
  /** The name of the picture the stamp uses ('' when none was loaded). */
  stampImageName = ''
  /** The stamp's turn in degrees (clockwise seen from above). */
  stampRotation = 0
  /** Each stroke turns the stamp to a random angle first. */
  stampRandomRotation = false
  /** 'hold': raises (Shift: lowers) while the button is held, like Raise / Lower. 'once': each click presses the shape in once, stampHeight yards high at its brightest. */
  stampMode: 'hold' | 'once' = 'once'
  /** How high (yards) one click of the stamp raises its brightest point. */
  stampHeight = 10
  brush: Brush = { radius: 15, falloff: 'smooth' as Falloff, speed: 10 }
  flattenMode: 'both' | 'up' | 'down' = 'both'
  /** Flatten's target height; null: the terrain height where the stroke starts. */
  flattenTarget: number | null = null
  /** Angled flatten: the slope in degrees (0: level) and the compass direction it rises toward. */
  flattenAngle = 0
  flattenDirection = 0
  /** Where the picked target height is (Ctrl+click); the slope runs through it. Null: where the stroke starts. */
  private flattenOrigin: { x: number; z: number } | null = null
  /** The texture brush sprays small dabs at random spots under it instead of painting all of it. */
  paintSpray = false
  /** Spray: dabs per second, and their size as a share of the brush. */
  sprayRate = 30
  spraySize = 0.15
  /** Sloped water: degrees, and the compass direction the surface rises toward (0: level). */
  waterAngle = 0
  waterDirection = 0
  /** The vertex selection (lattice keys): the Select tool's brush adds to it, its buttons work on all of it. */
  private readonly selection = new Set<number>()
  /** Copied ground (Copy tool, Ctrl+click), and the height of its centre. */
  private clip: TerrainClip | null = null
  private clipBase = 0
  /** Paste: turn (degrees), and 'ground' (sits on the ground where pasted) or 'absolute' (the copied heights). */
  pasteRotation = 0
  pasteMode: 'ground' | 'absolute' = 'ground'

  private readonly view: WorldView
  private readonly sculptor: Sculptor
  private readonly painter: ChunkPainter
  private chunkStroke: ChunkStroke | null = null
  private readonly texturePainter: TexturePainter
  private paintStroke: PaintStroke | null = null
  private paintErase = false
  private readonly shader: TerrainShader
  private colorStroke: ShadeStroke<ColorEdit> | null = null
  private shadowStroke: ShadeStroke<ShadowEdit> | null = null
  private readonly waterPainter: WaterPainter
  private waterStroke: WaterStroke | null = null
  private strokeLevel = 0
  private readonly ring: LineLoop
  /** The brush's hard core (where it works at full strength), fainter, inside the ring; shown when hardness > 0. */
  private readonly innerRing: LineLoop
  private readonly selectionPoints: Points
  private selecting: { add: boolean } | null = null
  /** The object tool: placed models and WMOs. */
  readonly objects: ObjectEditor
  /** The Lights tool: the map's Light.dbc lights and their colours. */
  readonly lights: LightEditor
  private on = false
  private undoStack: Step[] = []
  private redoStack: Step[] = []
  private stroke: Stroke | null = null
  private strokeTiles = new Set<number>()
  private strokeTarget = 0
  private pointer: { x: number; y: number } | null = null
  private frame = 0
  private lastFrame = 0
  private saving = false

  constructor(private readonly options: TerrainEditorOptions) {
    this.view = options.view
    this.sculptor = new Sculptor(new TerrainField((x, y) => this.view.terrainOf(x, y)?.tile as FieldTile | undefined))
    this.painter = new ChunkPainter((x, y) => this.view.terrainOf(x, y)?.tile as ChunkTile | undefined)
    this.texturePainter = new TexturePainter(
      (x, y) => this.view.terrainOf(x, y)?.tile as PaintTile | undefined,
      (tile, path) => this.view.terrainOf(tile.x, tile.y)!.addTexture(path)
    )
    this.shader = new TerrainShader((x, y) => this.view.terrainOf(x, y)?.tile as ShadeTile | undefined)
    this.waterPainter = new WaterPainter(
      (x, y) => this.view.terrainOf(x, y)?.tile as WaterTile | undefined,
      (type) => (this.view.liquidTypes.kinds[type] === 1 ? 2 : (this.view.liquidTypes.formats[type] ?? 0)),
      (x, z) => this.view.groundHeight(x, z)
    )
    this.objects = new ObjectEditor({
      view: this.view,
      commit: (edits) => {
        this.undoStack.push({ objects: edits, tiles: edits.map((e) => e.tile) })
        this.redoStack = []
        this.pinDirty()
        this.options.onChange()
      },
      changed: () => this.options.onChange(),
      setStatus: (text, kind) => this.options.setStatus(text, kind)
    })
    this.lights = new LightEditor({
      view: this.view,
      changed: () => this.options.onChange(),
      setStatus: (text, kind) => this.options.setStatus(text, kind)
    })
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3))
    this.ring = new LineLoop(
      geometry,
      new LineBasicMaterial({ color: RING_COLOR, depthTest: false, transparent: true })
    )
    this.ring.frustumCulled = false
    this.ring.renderOrder = 10
    this.ring.visible = false
    this.view.overlay.add(this.ring)
    const innerGeometry = new BufferGeometry()
    innerGeometry.setAttribute('position', new BufferAttribute(new Float32Array((RING_SEGMENTS + 1) * 3), 3))
    this.innerRing = new LineLoop(
      innerGeometry,
      new LineBasicMaterial({ color: RING_COLOR, depthTest: false, transparent: true, opacity: 0.45 })
    )
    this.innerRing.frustumCulled = false
    this.innerRing.renderOrder = 10
    this.innerRing.visible = false
    this.view.overlay.add(this.innerRing)
    this.selectionPoints = new Points(
      new BufferGeometry(),
      new PointsMaterial({ color: RING_COLOR, size: 4, sizeAttenuation: false, depthTest: false, transparent: true })
    )
    this.selectionPoints.frustumCulled = false
    this.selectionPoints.renderOrder = 10
    this.selectionPoints.visible = false
    this.view.overlay.add(this.selectionPoints)
    this.view.el.addEventListener('pointermove', this.onPointerMove)
    this.view.el.addEventListener('pointerleave', this.onPointerLeave)
    // The wheel sizes the brush (Ctrl: its strength); with Shift it is the camera's speed.
    this.view.el.addEventListener(
      'wheel',
      (e) => {
        if (!this.on || !this.brushTool || e.shiftKey || !e.deltaY) return
        e.preventDefault()
        if (e.ctrlKey) this.strengthenBrush(e.deltaY < 0 ? 1 : -1)
        else this.resizeBrush(e.deltaY < 0 ? 1 : -1)
      },
      { passive: false }
    )
    // Before the view's own double click (it flies to a spawn).
    this.view.el.addEventListener(
      'dblclick',
      (e) => {
        if (!this.on || this.saving || this._tool !== 'objects' || e.button !== 0) return
        e.stopPropagation()
        if (e.ctrlKey || e.shiftKey || e.altKey) return
        const hit = this.view.pickPlacement(e.clientX, e.clientY)
        if (hit) void this.objects.selectSame(hit)
      },
      { capture: true }
    )
    // A model or WMO dragged from the browser is placed where it is let go.
    this.view.el.addEventListener('dragover', (e) => {
      if (!this.on || !e.dataTransfer?.types.includes(MODEL_DRAG_TYPE)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = this.view.groundPoint(e.clientX, e.clientY) ? 'copy' : 'none'
    })
    this.view.el.addEventListener('drop', (e) => {
      const path = this.on ? e.dataTransfer?.getData(MODEL_DRAG_TYPE) : ''
      if (!path) return
      e.preventDefault()
      this.objects.placeModel = path
      if (this._tool !== 'objects') this.tool = 'objects'
      void this.objects.place(e.clientX, e.clientY, path)
    })
  }

  get active(): boolean {
    return this.on
  }

  /** Turns terrain editing on or off (edit mode). Off: the view's own tool is back and the ring is gone. */
  setActive(on: boolean, viewTool: ViewTool | null): void {
    if (on === this.on) return
    this.on = on
    this.view.tool = on ? this.viewTool : viewTool
    this.ring.visible = this.innerRing.visible = false
    this.selectionPoints.visible = on && this.selection.size > 0
    if (!on) this.endStroke()
    this.objects.setActive(on && this._tool === 'objects')
    this.lights.setActive(on && this.lightTool)
    this.syncTint()
    this.view.redraw()
    this.options.onChange()
  }

  private syncTint(): void {
    const effects = this.on && this._tool === 'effects'
    this.view.showToolEffects(effects)
    if (effects && !this.effectIds)
      void clientGroundEffects()
        .then((list) => (this.effectIds = effectsById(list)))
        .catch(() => {})
    // Swapping, the green is what goes: where there is something to swap.
    const shown = this._effectMode === 'swap' ? this._swapFrom : this.groundEffect
    if (effects) this.view.setChunkTint(this._effectCellsShown ? 'effects' : null, shown?.ids)
    else
      this.view.setChunkTint(
        this.on && (this._tool === 'area' || this._tool === 'impass') ? (this._tool as 'area' | 'impass') : null
      )
  }

  /**
   * How many cells grow each ground effect (by GroundEffectTexture id): on the loaded tiles, or only on the one
   * looked at (currentTile).
   */
  effectUse(everyTile: boolean): Map<number, number> {
    const out = new Map<number, number>()
    const here = this.currentTile
    const tiles = everyTile
      ? [...this.view.terrainTiles()].map((m) => m.tile)
      : [here && this.view.terrainOf(here.x, here.y)?.tile]
    for (const tile of tiles) {
      if (!tile) continue
      for (let chunk = 0; chunk < 256; chunk++)
        for (let cell = 0; cell < 64; cell++) {
          const id = cellEffect(tile, chunk, cell)
          if (id) out.set(id, (out.get(id) ?? 0) + 1)
        }
    }
    return out
  }

  /** Which tiles are loaded, as text: another one when a tile came or went. */
  get loadedTiles(): string {
    return [...this.view.terrainTiles()].map(({ tile }) => tile.y * 64 + tile.x).join()
  }

  /** Chooses the ground effect the effects brush grows. */
  pickGroundEffect(effect: GroundEffect | null): void {
    this.groundEffect = effect
    this.syncTint()
    this.options.onChange()
  }

  /** The ground effect ids the layers of the tiles on screen have. */
  get mapEffectIds(): Set<number> {
    return this.view.groundEffectIds()
  }

  /** The names of the areas the open map knows (AreaTable id → name). */
  get areaNames(): Readonly<Record<number, string>> {
    return this.view.areaNames
  }

  /** Chooses the texture the paint brush lays down. */
  pickTexture(path: string): void {
    this.paintTexture = path
    this.options.onChange()
  }

  /** The terrain textures of the tiles on screen. */
  get mapTextures(): string[] {
    return this.view.terrainTextureNames()
  }

  /** The liquid types the water brush can fill with (LiquidType id → name). */
  get liquidNames(): Readonly<Record<number, string>> {
    return this.view.liquidTypes.names
  }

  /** The liquid the water brush uses: the one chosen, else the lakes' and rivers' usual one ("Slow Water", else "Water"). */
  get liquidType(): number {
    if (this.waterType) return this.waterType
    const { names, kinds } = this.view.liquidTypes
    const water = Object.keys(names)
      .map(Number)
      .filter((id) => kinds[id] === 0)
    return (
      water.find((id) => /^slow water$/i.test(names[id] ?? '')) ??
      water.find((id) => /^water$/i.test(names[id] ?? '')) ??
      water[0] ??
      1
    )
  }

  /**
   * Gives the stamp a picture (RGBA pixels, as ImageData has them): brightness is height, transparent is no change.
   * The stamp's shape becomes 'image'.
   */
  setStampImage(rgba: ArrayLike<number>, width: number, height: number, name = ''): void {
    if (width < 1 || height < 1 || rgba.length < width * height * 4) throw new Error('The picture has no pixels.')
    this.stampPicture = stampFromPixels(rgba, width, height)
    this.stampImageName = name
    this.stampShape = 'image'
  }

  /** The area id under the pointer's last position (0: none). */
  areaUnderPointer(): number {
    const at = this.pointer ? this.view.groundPoint(this.pointer.x, this.pointer.y) : null
    return at ? this.painter.areaAt(at.x, at.z) : 0
  }

  /** Steps that can be saved: the strokes done and not undone. */
  get changeCount(): number {
    return this.undoStack.length
  }

  /** Undo and redo work on the light changes while the Lights or Skybox tool is picked (they are saved apart). */
  get canUndo(): boolean {
    if (this.on && this.lightTool) return this.lights.canUndo
    return this.undoStack.length > 0 && !this.stroking
  }

  get canRedo(): boolean {
    if (this.on && this.lightTool) return this.lights.canRedo
    return this.redoStack.length > 0 && !this.stroking
  }

  /** A stroke of any brush is going on. */
  private get stroking(): boolean {
    return !!(
      this.stroke ||
      this.chunkStroke ||
      this.paintStroke ||
      this.colorStroke ||
      this.shadowStroke ||
      this.waterStroke ||
      this.selecting ||
      this.objects.dragging
    )
  }

  /** The tiles with unsaved changes, as y * 64 + x. */
  get dirtyTiles(): number[] {
    const out = new Set<number>()
    for (const step of this.undoStack) for (const t of step.tiles) out.add(t)
    return [...out]
  }

  get busy(): boolean {
    return this.saving
  }

  // ── Undo and redo ─────────────────────────────────────────────────

  undo(): void {
    if (this.on && this.lightTool) return this.lights.undo()
    if (this.stroking) return
    const step = this.undoStack.pop()
    if (!step) return
    this.redoStack.push(step)
    this.restoreStep(step, 'before')
    this.pinDirty()
    this.options.onChange()
  }

  redo(): void {
    if (this.on && this.lightTool) return this.lights.redo()
    if (this.stroking) return
    const step = this.redoStack.pop()
    if (!step) return
    this.undoStack.push(step)
    this.restoreStep(step, 'after')
    this.pinDirty()
    this.options.onChange()
  }

  private restoreStep(step: Step, which: 'before' | 'after'): void {
    if (step.edit) this.show(this.sculptor.restore(step.edit, which))
    if (step.chunks) this.showChunks(this.painter.restore(step.chunks, which), step.chunks)
    if (step.paint) this.showPaint(this.texturePainter.restore(step.paint, which))
    if (step.colors) this.showColors(this.shader.restoreColors(step.colors, which))
    if (step.shadows) this.showPaint(this.shader.restoreShadows(step.shadows, which))
    if (step.water) this.showWater(this.waterPainter.restore(step.water, which))
    if (step.objects) this.objects.restore(step.objects, which)
  }

  /** Sends changed vertex colours to the screen. */
  private showColors(tiles: Iterable<ShadeTile>): void {
    for (const tile of tiles) this.view.terrainOf(tile.x, tile.y)?.refreshColors()
    this.view.redraw()
  }

  /** Draws changed liquids again. */
  private showWater(tiles: Iterable<WaterTile>): void {
    for (const tile of tiles) this.view.refreshWater(tile.x, tile.y)
  }

  /** Sends changed texture layers and alpha maps (and shadows, which share the atlas) to the screen. */
  private showPaint(tiles: Iterable<{ x: number; y: number }>): void {
    for (const tile of tiles) {
      this.view.terrainOf(tile.x, tile.y)?.refreshPaint()
      if (this._tool === 'effects') this.view.retint(tile.x, tile.y)
    }
    this.view.refreshGroundEffects()
    this.view.redraw()
  }

  /** Sends changed holes and area ids to the screen. */
  private showChunks(tiles: Set<ChunkTile>, edits: readonly ChunkEdit[]): void {
    const holes = edits.some((e) => e.field === 'holes')
    for (const tile of tiles) {
      if (holes) this.view.terrainOf(tile.x, tile.y)?.refreshHoles()
      this.view.retint(tile.x, tile.y)
    }
    if (holes) this.view.refreshGroundEffects()
    this.view.redraw()
  }

  // ── Save and discard ──────────────────────────────────────────────

  /** Writes the edited tiles to the Maps export folder. Resolves with what was written; throws with a readable message. */
  async save(): Promise<TerrainSaveResult | null> {
    const mapId = this.view.mapId
    const tiles = this.dirtyTiles
    if (mapId === null || !tiles.length || this.saving) return null
    // New or moved WMOs get their extents from their geometry: wait for it to load.
    const placedTiles = tiles
      .filter((index) => this.undoStack.some((s) => s.objects?.some((e) => e.tile === index)))
      .map((index) => this.view.terrainOf(index % 64, Math.floor(index / 64))?.tile)
      .filter((t): t is NonNullable<typeof t> => !!t) as unknown as Parameters<ObjectEditor['ready']>[0]
    if (placedTiles.length) {
      // Nothing may change while it waits.
      this.saving = true
      this.options.onChange()
      const ready = await this.objects.ready(placedTiles).finally(() => (this.saving = false))
      if (!ready)
        throw new Error(
          'A placed WMO hasn’t finished loading, so its size can’t be measured yet: save again in a moment.'
        )
    }
    const edits: TerrainEdit[] = []
    for (const index of tiles) {
      const x = index % 64
      const y = Math.floor(index / 64)
      const mesh = this.view.terrainOf(x, y)
      if (!mesh) throw new Error(`Tile ${x}_${y} is no longer loaded: its changes can't be saved.`)
      const kinds = this.chunkFieldsOf(index)
      const painted = this.paintedChunks(index)
      const shaded = this.chunksOf(index, 'colors')
      const shadowed = this.chunksOf(index, 'shadows')
      const tile = mesh.tile as typeof mesh.tile & ShadeTile
      const placed = this.undoStack.some((s) => s.objects?.some((e) => e.tile === index))
      if (placed) this.objects.finish(mesh.tile as typeof mesh.tile & { objects: AdtObjects })
      edits.push({
        x,
        y,
        heights: new Float32Array(mesh.tile.heights),
        normals: new Int8Array(mesh.tile.normals),
        ...(kinds.has('holes') ? { holes: new Uint16Array(mesh.tile.holes) } : {}),
        ...(kinds.has('area') ? { areaIds: new Uint32Array(mesh.tile.areaIds) } : {}),
        ...(kinds.has('impass')
          ? { impass: Uint8Array.from(mesh.tile.chunkFlags, (f) => ((f & IMPASS_FLAG) !== 0 ? 1 : 0)) }
          : {}),
        ...(painted.length
          ? {
              paint: {
                textures: [...mesh.tile.textures],
                chunks: painted.map((chunk) => TexturePainter.chunkEdit(mesh.tile as PaintTile, chunk))
              }
            }
          : {}),
        ...(shaded.length
          ? {
              colors: shaded.map((chunk) => ({
                chunk,
                colors: tile.colors.slice(chunk * 145 * 4, (chunk + 1) * 145 * 4)
              }))
            }
          : {}),
        ...(shadowed.length
          ? { shadows: shadowed.map((chunk) => ({ chunk, shadow: TerrainShader.shadowBits(tile, chunk) })) }
          : {}),
        ...(this.undoStack.some((s) => s.water?.some((e) => e.tile === index))
          ? { water: mesh.tile.water ?? new Array<ChunkLiquid | null>(256).fill(null) }
          : {}),
        ...(placed ? { objects: mesh.tile.objects } : {})
      })
    }
    this.saving = true
    this.options.onChange()
    try {
      const result = await window.api.world.saveTerrain(mapId, edits)
      this.clearHistory()
      this.objects.clearTouched()
      return result
    } catch (err) {
      throw new Error(errorMessage(err))
    } finally {
      this.saving = false
      this.options.onChange()
    }
  }

  /** Which chunk values (holes, area ids) the unsaved steps changed on a tile. */
  private chunkFieldsOf(tile: number): Set<string> {
    const out = new Set<string>()
    for (const step of this.undoStack) for (const c of step.chunks ?? []) if (c.tile === tile) out.add(c.field)
    return out
  }

  /** The chunks of a tile whose texture layers the unsaved steps changed. */
  private paintedChunks(tile: number): number[] {
    const out = new Set<number>()
    for (const step of this.undoStack) for (const e of step.paint ?? []) if (e.tile === tile) out.add(e.chunk)
    return [...out]
  }

  /** The chunks of a tile whose vertex colours or shadows the unsaved steps changed. */
  private chunksOf(tile: number, kind: 'colors' | 'shadows'): number[] {
    const out = new Set<number>()
    for (const step of this.undoStack) for (const e of step[kind] ?? []) if (e.tile === tile) out.add(e.chunk)
    return [...out]
  }

  /** Drops every unsaved change: the tiles are read again from their files. */
  discard(): void {
    this.endStroke()
    this.clearHistory()
    this.objects.clearTouched()
    this.objects.select(null)
    this.view.reloadTerrain()
  }

  private clearHistory(): void {
    this.undoStack = []
    this.redoStack = []
    this.pinDirty()
    this.options.onChange()
  }

  private pinned = new Set<number>()

  /** Keeps exactly the tiles with unsaved changes loaded, and those Redo would change again. */
  private pinDirty(): void {
    const keep = new Set([...this.undoStack, ...this.redoStack].flatMap((step) => step.tiles))
    for (const t of this.pinned) if (!keep.has(t)) this.view.pinTile(t % 64, Math.floor(t / 64), false)
    for (const t of keep) this.view.pinTile(t % 64, Math.floor(t / 64), true)
    this.pinned = keep
  }

  // ── The view tool ─────────────────────────────────────────────────

  private readonly viewTool: ViewTool = {
    down: (e) => {
      if (!this.on || this.saving || e.button !== 0) return false
      this.pointer = { x: e.clientX, y: e.clientY }
      // The map takes the keys from here on (a panel box that had them would keep Delete, Ctrl+Z…).
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.edit-pane'))
        document.activeElement.blur()
      if (this._tool === 'objects') return this.objects.down(e)
      if (this.lightTool) return this.lights.down(e, this._tool === 'sky')
      this.shift = e.shiftKey
      const at = this.view.groundPoint(e.clientX, e.clientY)
      if (this.tool === 'flatten' && e.ctrlKey) {
        // Ctrl+click picks the target height instead of painting.
        if (at) {
          this.flattenTarget = Math.round(at.y * 100) / 100
          this.flattenOrigin = { x: at.x, z: at.z }
          this.options.onChange()
        }
        return true
      }
      if (this._tool === 'copy' && e.ctrlKey) {
        // Ctrl+click copies the ground under the brush.
        if (at) this.copyGround(at)
        return true
      }
      if (this._tool === 'paint' && e.ctrlKey) {
        // Ctrl+click picks the texture under the cursor as the one to paint.
        if (at) {
          this.paintTexture = this.texturePainter.textureAt(at.x, at.z) ?? this.paintTexture
          this.options.onChange()
        }
        return true
      }
      if (this._tool === 'effects' && (e.ctrlKey || (this._effectMode === 'pick' && !e.shiftKey))) {
        // Ctrl+click (or Pick) takes the ground effect under the cursor.
        if (at) void this.pickEffectAt(at)
        return true
      }
      if (this._tool === 'shade' && e.ctrlKey) {
        // Ctrl+click picks the colour under the cursor.
        const color = at ? this.shader.colorAt(at.x, at.z) : null
        if (color) {
          this.shadeColor = vertexToShade(color)
          this.options.onChange()
        }
        return true
      }
      if (this._tool === 'water' && e.ctrlKey) {
        // Ctrl+click picks the water's level and type under the cursor (the ground's height where it is dry).
        if (at) {
          const water = this.waterPainter.waterAt(at.x, at.z)
          this.waterLevel = water ? water.level : Math.round(at.y * 100) / 100
          if (water) this.waterType = water.type
          this.options.onChange()
        }
        return true
      }
      if (this._tool === 'area' && e.ctrlKey) {
        // Ctrl+click picks the area under the cursor as the one to paint.
        if (at) {
          this.areaId = this.painter.areaAt(at.x, at.z)
          this.options.onChange()
        }
        return true
      }
      if (!at) return true
      this.lastFrame = performance.now()
      this.strokeOrigin = { x: at.x, z: at.z, y: at.y }
      if (this._tool === 'select') {
        this.selecting = { add: !e.shiftKey }
        this.selectDab(at)
        this.frame = requestAnimationFrame(this.tick)
        return true
      }
      if (this._tool === 'copy') {
        if (!this.clip) {
          this.options.setStatus('Ctrl+click to copy the ground under the brush first.', 'error')
          return true
        }
        this.stroke = this.sculptor.begin()
        this.strokeTiles = new Set()
        const touched = this.sculptor.apply(
          this.stroke,
          at.x,
          at.z,
          { ...this.brush, radius: this.clip.radius },
          this.pasteOp(at),
          1
        )
        for (const tile of touched) this.strokeTiles.add(tile.y * 64 + tile.x)
        this.show(touched)
        this.showSelection()
        return true
      }
      if (this._tool === 'holes' || this._tool === 'area' || this._tool === 'impass') {
        this.chunkStroke = this.painter.begin()
        this.paintChunks(at)
      } else if (this._tool === 'paint') {
        if (!this.paintTexture) {
          this.options.setStatus('Pick a texture to paint with first.', 'error')
          return true
        }
        this.paintStroke = this.texturePainter.begin()
        this.paintNotice = ''
        this.paintErase = e.shiftKey
        this.paintDab(at, 1 / 60)
      } else if (this._tool === 'effects') {
        const erase = e.shiftKey || this._effectMode === 'erase'
        const swap = !erase && this._effectMode === 'swap'
        if (swap && !this.readySwap(at)) return true
        if (!this.groundEffect && !erase) {
          this.options.setStatus('Choose what to grow on the right first.', 'error')
          return true
        }
        this.options.setStatus('')
        this.paintStroke = this.texturePainter.begin()
        this.effectNotice = ''
        this.paintErase = erase
        this.effectOnly = swap ? new Set(this._swapFrom!.ids) : null
        this.effectTexture = this.effectOnTexture ? this.texturePainter.textureAt(at.x, at.z) : null
        this.effectDab(at)
      } else if (this._tool === 'shade') {
        this.colorStroke = this.shader.begin()
        this.paintErase = e.shiftKey
        this.shadeDab(at, 1 / 60)
      } else if (this._tool === 'shadow') {
        this.shadowStroke = this.shader.begin()
        this.paintErase = e.shiftKey
        this.shadowDab(at)
      } else if (this._tool === 'water') {
        this.waterStroke = this.waterPainter.begin()
        this.paintErase = e.shiftKey
        this.strokeLevel = this.waterLevel ?? this.waterPainter.waterAt(at.x, at.z)?.level ?? at.y
        this.waterDab(at)
      } else {
        this.stroke = this.sculptor.begin()
        this.strokeTiles = new Set()
        this.strokeTarget = this.flattenTarget ?? at.y
        if (this._tool === 'stamp') {
          if (this.stampRandomRotation) {
            this.stampRotation = Math.floor(Math.random() * 360)
            this.options.onChange()
          }
          if (this.stampMode === 'once') {
            // One press: the whole shape at once, stampHeight yards at its brightest.
            const touched = this.sculptor.apply(
              this.stroke,
              at.x,
              at.z,
              { ...this.brush, speed: this.stampHeight },
              this.op(e.shiftKey),
              1
            )
            for (const tile of touched) this.strokeTiles.add(tile.y * 64 + tile.x)
            this.show(touched)
            this.placeRing()
            return true
          }
        }
      }
      this.frame = requestAnimationFrame(this.tick)
      return true
    },
    move: (e) => {
      this.pointer = { x: e.clientX, y: e.clientY }
      this.shift = e.shiftKey
      if (this.selecting) this.selecting.add = !e.shiftKey
      if (this._tool === 'objects') this.objects.move(e)
      if (this.lightTool) this.lights.move(e)
    },
    up: () => {
      if (this._tool === 'objects') this.objects.up()
      this.lights.up()
      this.endStroke()
    },
    click: () => this.on,
    hot: (x, y) => this.on && this.lightTool && this.lights.iconAt(x, y) >= 0
  }

  /** The brush's operation for the keys held now. */
  private op(shift: boolean): SculptOp {
    if (this.tool === 'raise') return { kind: 'raise', direction: shift ? -1 : 1 }
    if (this.tool === 'smooth') return { kind: 'smooth' }
    if (this.tool === 'stamp') {
      const map = this.stampMap
      const radius = this.brush.radius
      const rotation = this.stampRotation
      return {
        kind: 'stamp',
        direction: shift ? -1 : 1,
        weight: (dx, dz) => sampleStamp(map, dx, dz, radius, rotation)
      }
    }
    const origin = this.flattenTarget !== null && this.flattenOrigin ? this.flattenOrigin : this.strokeOrigin
    return {
      kind: 'flatten',
      target: this.strokeTarget,
      mode: this.flattenMode,
      ...(this.flattenAngle > 0 && origin
        ? {
            plane: {
              x: origin.x,
              z: origin.z,
              ...compass(this.flattenDirection),
              grade: Math.tan((Math.min(85, this.flattenAngle) * Math.PI) / 180)
            }
          }
        : {})
    }
  }

  /** Where the current stroke started (render position and ground height). */
  private strokeOrigin: { x: number; z: number; y: number } | null = null

  /** Pasting the copied ground at a point: it blends in at the edge by the falloff (and hardness). */
  private pasteOp(at: { x: number; y: number; z: number }): SculptOp {
    const clip = this.clip!
    const base = this.pasteMode === 'absolute' ? this.clipBase : at.y
    const turn = (this.pasteRotation * Math.PI) / 180
    const brush = { ...this.brush, radius: clip.radius }
    return {
      kind: 'custom',
      height: (p) => {
        const rel = clipHeight(clip, p.x - at.x, p.z - at.z, turn)
        if (rel === null) return p.height
        const w = falloff(brush.falloff, p.distance / clip.radius, brush.inner)
        return p.height + (base + rel - p.height) * w
      }
    }
  }

  // ── Whole-tile changes (the tile the camera is over; each is one undo step) ──

  /** The loaded tile the camera is over, or null. */
  /** Shows a line in the panel's status (kind: ok, error or busy). */
  setStatus(text: string, kind?: 'ok' | 'error' | 'busy'): void {
    this.options.setStatus(text, kind)
  }

  /** The ground in the middle of the view (where the camera looks), or null over the sky. */
  groundAhead(): { x: number; y: number; z: number } | null {
    const rect = this.view.el.getBoundingClientRect()
    return this.view.groundPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
  }

  /** The view's time of day (minutes since midnight); the Lights tool's colours are shown at it. */
  get timeOfDay(): number {
    return this.view.timeOfDay
  }
  set timeOfDay(minutes: number) {
    this.view.setOptions({ timeOfDay: ((Math.round(minutes) % 1440) + 1440) % 1440 })
  }

  /** The open map's id (null: none). */
  get mapId(): number | null {
    return this.view.mapId
  }

  /** How many models and WMOs are hidden in the view (H on the object tool). */
  get hiddenObjects(): number {
    return this.view.hiddenPlacementCount
  }

  get currentTile(): { x: number; y: number } | null {
    // The ground effect tool works on the ground looked at (what it grows is drawn there too), not what is under the camera.
    const p = this._tool === 'effects' ? this.view.effectCentre() : this.view.camera.position
    const x = Math.floor((p.x + ZEROPOINT) / TILE_SIZE)
    const y = Math.floor((p.z + ZEROPOINT) / TILE_SIZE)
    return this.view.terrainOf(x, y) ? { x, y } : null
  }

  private tileHere(): TerrainTile {
    if (this.stroking || this.saving) throw new Error('Finish what is going on first.')
    const at = this.currentTile
    const mesh = at ? this.view.terrainOf(at.x, at.y) : undefined
    if (!mesh) throw new Error('The camera is not over a loaded tile.')
    return mesh.tile
  }

  /** Holes (0 fills them all), an area id, or impass (1 on, 0 off) for every chunk of the tile. False: nothing changed. */
  setTileChunks(field: 'holes' | 'area' | 'impass', value: number): boolean {
    const tile = this.tileHere()
    const stroke = this.painter.begin()
    if (!this.painter.wholeTile(stroke, tile as unknown as ChunkTile, field, value)) return false
    const edits = this.painter.finish(stroke)
    if (!edits) return false
    this.showChunks(new Set([tile as unknown as ChunkTile]), edits)
    this.pushStep({ chunks: edits, tiles: [tile.y * 64 + tile.x] })
    return true
  }

  /** Fills the tile with the water brush's liquid at its level (where the ground is lower), or dries it. */
  setTileWater(dry: boolean): boolean {
    const tile = this.tileHere()
    if (!dry && this.waterLevel === null)
      throw new Error('Type a level first (or Ctrl+click water on the map to pick its level).')
    const stroke = this.waterPainter.begin()
    const centre = {
      x: tile.x * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2,
      z: tile.y * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2
    }
    this.strokeOrigin = { ...centre, y: this.waterLevel ?? 0 }
    this.strokeLevel = this.waterLevel ?? 0
    this.waterPainter.paintTile(stroke, tile as unknown as WaterTile, this.waterBrush(), dry)
    const edits = this.waterPainter.finish(stroke)
    if (!edits) return false
    this.showWater([tile as unknown as WaterTile])
    this.pushStep({ water: edits, tiles: [tile.y * 64 + tile.x] })
    return true
  }

  /** Gives all the tile's water the brush's liquid, level, depth, fishing and fatigue. */
  applyTileWater(): boolean {
    const tile = this.tileHere()
    if (this.waterLevel === null)
      throw new Error('Type a level first (or Ctrl+click water on the map to pick its level).')
    this.strokeOrigin = {
      x: tile.x * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2,
      z: tile.y * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2,
      y: this.waterLevel
    }
    this.strokeLevel = this.waterLevel
    const stroke = this.waterPainter.begin()
    this.waterPainter.applyToTile(stroke, tile as unknown as WaterTile, this.waterBrush())
    const edits = this.waterPainter.finish(stroke)
    if (!edits) return false
    this.showWater([tile as unknown as WaterTile])
    this.pushStep({ water: edits, tiles: [tile.y * 64 + tile.x] })
    return true
  }

  /** The textures the tile's chunks use, most used first. */
  tileTextures(): string[] {
    const at = this.currentTile
    const tile = at ? this.view.terrainOf(at.x, at.y)?.tile : undefined
    if (!tile) return []
    const count = new Map<number, number>()
    for (let i = 0; i < 1024; i++) {
      const id = tile.chunkLayers[i]!
      if (id !== 255) count.set(id, (count.get(id) ?? 0) + 1)
    }
    return [...count.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => tile.textures[id]!)
      .filter(Boolean)
  }

  /** How a texture is used on the tile: ground effect, animation bits and the chunks that have it. */
  layerOptions(path: string): { effect: number; animation: number; chunks: number } {
    const at = this.currentTile
    const tile = at ? this.view.terrainOf(at.x, at.y)?.tile : undefined
    return tile ? this.texturePainter.layerOptions(tile as PaintTile, path) : { effect: 0, animation: 0, chunks: 0 }
  }

  private paintTileStep(change: (stroke: PaintStroke, tile: PaintTile) => void): boolean {
    const tile = this.tileHere() as PaintTile
    const stroke = this.texturePainter.begin()
    change(stroke, tile)
    const done = this.texturePainter.finish(stroke)
    if (!done) return false
    this.showPaint(done.tiles)
    this.pushStep({ paint: done.edits, tiles: [...new Set(done.edits.map((e) => e.tile))] })
    return true
  }

  /** Swaps one texture for another on the whole tile. */
  swapTexture(from: string, to: string): boolean {
    return this.paintTileStep((stroke, tile) => this.texturePainter.swapTexture(stroke, tile, from, to))
  }

  /** Covers the whole tile with one texture (every other layer goes). */
  clearTileTextures(path: string): boolean {
    return this.paintTileStep((stroke, tile) => this.texturePainter.clearTile(stroke, tile, path))
  }

  /** Sets the ground effect and/or the animation bits of a texture's layers on the tile. */
  setLayerOptions(path: string, options: { effect?: number | null; animation?: number | null }): boolean {
    return this.paintTileStep((stroke, tile) => this.texturePainter.setLayerOptions(stroke, tile, path, options))
  }

  /** How much a texture shows over the tile, as a 1024 × 1024 grey picture, and a file name for it. */
  weightMapImage(path: string): { image: GrayImage; name: string } {
    const tile = this.tileHere() as PaintTile
    const data = Uint16Array.from(this.texturePainter.weightMap(tile, path))
    const short = (path.split(/[\\/]/).pop() ?? 'texture').replace(/\.blp$/i, '')
    return {
      image: { width: 1024, height: 1024, bits: 8, data, text: { 'OathForge:texture': path } },
      name: `${tile.x}_${tile.y}_${short}.png`
    }
  }

  /** Makes a texture show over the tile as a grey picture says (any size: it is stretched to the tile). */
  applyWeightMap(path: string, image: GrayImage): { chunks: number; full: number } {
    const max = image.bits === 16 ? 65535 : 255
    const map = new Uint8Array(1024 * 1024)
    for (let y = 0; y < 1024; y++)
      for (let x = 0; x < 1024; x++)
        map[y * 1024 + x] = Math.round((sampleImage(image, x / 1023, y / 1023) / max) * 255)
    let chunks = 0
    let full = 0
    this.paintTileStep((stroke, t) => {
      chunks = this.texturePainter.setWeightMap(stroke, t, path, map)
      full = stroke.full.size
    })
    return { chunks, full }
  }

  /**
   * The tile's heights as a 257 × 257 16-bit grey picture (every lattice point of the tile, edges included), from
   * its lowest (black) to its highest point (white); the two heights are stored in the file.
   */
  heightmapImage(): { image: GrayImage; name: string; low: number; high: number } {
    const tile = this.tileHere()
    const field = this.sculptor.field
    const gx0 = tile.x * 256
    const gz0 = tile.y * 256
    const values = new Float32Array(257 * 257)
    let low = Infinity
    let high = -Infinity
    for (let j = 0; j <= 256; j++)
      for (let i = 0; i <= 256; i++) {
        const gx = gx0 + i
        const gz = gz0 + j
        let h = field.height(gx, gz)
        if (h === undefined) {
          // Between vertices: the average of the ones around.
          let sum = 0
          let n = 0
          for (const [dx, dz] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1]
          ] as const) {
            const v = field.height(gx + dx, gz + dz)
            if (v === undefined) continue
            sum += v
            n++
          }
          h = n ? sum / n : 0
        }
        values[j * 257 + i] = h
        low = Math.min(low, h)
        high = Math.max(high, h)
      }
    const range = high - low || 1
    const data = Uint16Array.from(values, (h) => Math.round(((h - low) / range) * 65535))
    return {
      image: {
        width: 257,
        height: 257,
        bits: 16,
        data,
        text: { 'OathForge:low': String(low), 'OathForge:high': String(high) }
      },
      name: `${tile.x}_${tile.y}_heights.png`,
      low,
      high
    }
  }

  /** Sets the tile's heights from a grey picture: black is `low`, white `high` (any size: stretched to the tile). */
  applyHeightmap(image: GrayImage, low: number, high: number): boolean {
    const tile = this.tileHere()
    if (!Number.isFinite(low) || !Number.isFinite(high))
      throw new Error('The lowest and highest heights must be numbers.')
    const max = image.bits === 16 ? 65535 : 255
    const gx0 = tile.x * 256
    const gz0 = tile.y * 256
    const keys = this.sculptor
      .pointsUnder(
        tile.x * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2,
        tile.y * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2,
        TILE_SIZE
      )
      .filter((k) => keyX(k) >= gx0 && keyX(k) <= gx0 + 256 && keyZ(k) >= gz0 && keyZ(k) <= gz0 + 256)
    const stroke = this.sculptor.begin()
    const touched = this.sculptor.applyToPoints(
      stroke,
      keys,
      (_h, k) => low + (sampleImage(image, (keyX(k) - gx0) / 256, (keyZ(k) - gz0) / 256) / max) * (high - low)
    )
    this.show(touched)
    const edit = this.sculptor.finish(stroke)
    if (!edit) return false
    this.pushStep({ edit, tiles: [...new Set([...touched].map((t) => t.y * 64 + t.x))] })
    return true
  }

  /** Deletes every model and WMO placed on the tile. */
  clearTileObjects(): boolean {
    const tile = this.tileHere()
    return this.objects.clearTile(tile as unknown as Parameters<ObjectEditor['clearTile']>[0])
  }

  // ── Copy and paste of ground ──────────────────────────────────────

  /** Copies the ground under the brush (Copy tool, Ctrl+click). */
  copyGround(at: { x: number; y: number; z: number }): void {
    const clip = this.sculptor.copyArea(at.x, at.z, this.brush.radius)
    if (!clip) return this.options.setStatus('There is no loaded ground there to copy.', 'error')
    this.clip = clip
    this.clipBase = at.y
    this.options.setStatus(`Copied ${Math.round(clip.radius)} yards of ground: click to paste it.`, 'ok')
    this.options.onChange()
  }

  get hasClip(): boolean {
    return !!this.clip
  }

  // ── Vertex selection ──────────────────────────────────────────────

  get selectionSize(): number {
    return this.selection.size
  }

  private selectDab(at: { x: number; z: number }): void {
    if (!this.selecting) return
    const keys = this.sculptor.pointsUnder(at.x, at.z, this.brush.radius)
    for (const k of keys) {
      if (this.selecting.add) this.selection.add(k)
      else this.selection.delete(k)
    }
    this.showSelection()
  }

  /** Forgets the vertex selection. */
  clearSelection(): void {
    this.selection.clear()
    this.showSelection()
    this.options.onChange()
  }

  /**
   * Works on every selected vertex as one undo step: raise (yards, negative lowers), level (to a height; null: their
   * average) or smooth (each toward the ones around it, `amount` 0–1).
   */
  changeSelection(change: { raise: number } | { level: number | null } | { smooth: number }): void {
    if (!this.selection.size || this.stroking || this.saving) return
    let height: (h: number, key: number) => number
    if ('raise' in change) height = (h) => h + change.raise
    else if ('level' in change) {
      let target = change.level
      if (target === null) {
        let sum = 0
        for (const k of this.selection) sum += this.sculptor.field.height(keyX(k), keyZ(k)) ?? 0
        target = sum / this.selection.size
      }
      const t = target
      height = () => t
    } else {
      const amount = Math.max(0, Math.min(1, change.smooth))
      const around = new Map<number, number>()
      for (const k of this.selection) around.set(k, this.sculptor.around(k))
      height = (h, k) => h + (around.get(k)! - h) * amount
    }
    const stroke = this.sculptor.begin()
    const touched = this.sculptor.applyToPoints(stroke, this.selection, height)
    this.show(touched)
    const edit = this.sculptor.finish(stroke)
    if (edit) this.pushStep({ edit, tiles: [...new Set([...touched].map((t) => t.y * 64 + t.x))] })
    this.showSelection()
  }

  /** Draws the selected vertices (dots on the ground). */
  private showSelection(): void {
    const keys = [...this.selection]
    const positions = new Float32Array(keys.length * 3)
    let n = 0
    for (const k of keys) {
      const h = this.sculptor.field.height(keyX(k), keyZ(k))
      if (h === undefined) continue
      positions[n * 3] = keyX(k) * HALF_UNIT - ZEROPOINT
      positions[n * 3 + 1] = h + 0.2
      positions[n * 3 + 2] = keyZ(k) * HALF_UNIT - ZEROPOINT
      n++
    }
    const geometry = this.selectionPoints.geometry
    geometry.setAttribute('position', new BufferAttribute(positions.subarray(0, n * 3), 3))
    geometry.computeBoundingSphere()
    this.selectionPoints.visible = this.on && n > 0
    this.view.redraw()
  }

  /** One undo step done: redo is gone, the tiles stay loaded until saved. */
  private pushStep(step: Step): void {
    this.undoStack.push(step)
    this.redoStack = []
    this.pinDirty()
    this.options.onChange()
  }

  private lastTick = 0

  /** Shift is held (from the pointer's events): the raise brush lowers. */
  private shift = false

  /** One frame of a stroke: the brush works for the time since the last frame, where the pointer is. */
  private readonly tick = (now: number): void => {
    // About 60 steps a second whatever the frame rate: in shorter ones a soft brush's change would round to nothing.
    if (now - this.lastTick < 15) {
      this.frame = requestAnimationFrame(this.tick)
      return
    }
    this.lastTick = now
    if (this.selecting) {
      const at = this.pointer ? this.view.groundPoint(this.pointer.x, this.pointer.y) : null
      if (at) this.selectDab(at)
      this.frame = requestAnimationFrame(this.tick)
      return
    }
    if (this.chunkStroke) {
      const at = this.pointer ? this.view.groundPoint(this.pointer.x, this.pointer.y) : null
      if (at) this.paintChunks(at)
      this.frame = requestAnimationFrame(this.tick)
      return
    }
    if (this.colorStroke || this.shadowStroke || this.waterStroke) {
      const dt = Math.min(MAX_DT, (now - this.lastFrame) / 1000)
      this.lastFrame = now
      const at = this.pointer ? this.view.groundPoint(this.pointer.x, this.pointer.y) : null
      if (at && this.colorStroke && dt > 0) this.shadeDab(at, dt)
      if (at && this.shadowStroke) this.shadowDab(at)
      if (at && this.waterStroke) this.waterDab(at)
      this.frame = requestAnimationFrame(this.tick)
      return
    }
    if (this.paintStroke) {
      const dt = Math.min(MAX_DT, (now - this.lastFrame) / 1000)
      this.lastFrame = now
      const at = this.pointer ? this.view.groundPoint(this.pointer.x, this.pointer.y) : null
      if (at && this._tool === 'effects') this.effectDab(at)
      else if (at && dt > 0) this.paintDab(at, dt)
      this.frame = requestAnimationFrame(this.tick)
      return
    }
    if (!this.stroke) return
    const dt = Math.min(MAX_DT, (now - this.lastFrame) / 1000)
    this.lastFrame = now
    const at = this.pointer ? this.view.groundPoint(this.pointer.x, this.pointer.y) : null
    if (at && dt > 0) {
      const touched = this.sculptor.apply(this.stroke, at.x, at.z, this.brush, this.op(this.shift), dt)
      for (const tile of touched) this.strokeTiles.add(tile.y * 64 + tile.x)
      this.show(touched)
    }
    this.frame = requestAnimationFrame(this.tick)
  }

  /** The paint brush's limits as a mask (undefined: none on). */
  private paintMask(): ((x: number, z: number) => number) | undefined {
    const l = this.paintLimit
    if (!l.slope && !l.height) return undefined
    const SLOPE_FADE = 3
    const HEIGHT_FADE = 2
    // 1 inside [min, max], fading to 0 over `fade` past either end.
    const within = (v: number, min: number, max: number, fade: number): number =>
      Math.max(0, Math.min(1, 1 - (min - v) / fade, 1 - (v - max) / fade))
    return (x, z) => {
      const y = this.view.groundHeight(x, z)
      if (y === null) return 0
      let f = l.height ? within(y, l.heightMin, l.heightMax, HEIGHT_FADE) : 1
      if (f > 0 && l.slope) {
        const at = (dx: number, dz: number): number => this.view.groundHeight(x + dx, z + dz) ?? y
        const gx = (at(1, 0) - at(-1, 0)) / 2
        const gz = (at(0, 1) - at(0, -1)) / 2
        const degrees = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI
        f *= within(degrees, l.slopeMin, l.slopeMax, SLOPE_FADE)
      }
      return f
    }
  }

  /** One frame of the texture brush: it moves the textures toward the picked one by how long the frame was. */
  private paintDab(at: { x: number; z: number }, dt: number): void {
    const stroke = this.paintStroke
    if (!stroke || !this.paintTexture) return
    const touched = new Set<PaintTile>()
    const mask = this.paintMask()
    if (this.paintSpray) {
      // Small dabs at random spots under the brush, about sprayRate a second.
      const count = Math.floor(this.sprayRate * dt + Math.random())
      const radius = Math.max(1, this.brush.radius * this.spraySize)
      const amount = 1 - Math.exp(-(this.paintFlow / 100) * 8 * 0.25)
      for (let i = 0; i < count; i++) {
        const r = this.brush.radius * Math.sqrt(Math.random())
        const a = Math.random() * Math.PI * 2
        for (const t of this.texturePainter.paint(
          stroke,
          at.x + Math.cos(a) * r,
          at.z + Math.sin(a) * r,
          { ...this.brush, radius, replaceWeakest: this.paintReplace, mask },
          this.paintTexture,
          amount,
          this.paintErase
        ))
          touched.add(t)
      }
    } else {
      const amount = 1 - Math.exp(-(this.paintFlow / 100) * 8 * dt)
      for (const t of this.texturePainter.paint(
        stroke,
        at.x,
        at.z,
        { ...this.brush, replaceWeakest: this.paintReplace, mask },
        this.paintTexture,
        amount,
        this.paintErase
      ))
        touched.add(t)
    }
    if (touched.size) this.showPaint(touched)
    const chunks = (n: number): string => (n === 1 ? 'A chunk' : `${n} chunks`)
    if (stroke.full.size)
      this.paintNotice = `${chunks(stroke.full.size)} here ${stroke.full.size === 1 ? 'has' : 'have'} four textures that all show, so ${stroke.full.size === 1 ? 'it was' : 'they were'} left alone: take one away first (Shift), or let full chunks give up their faintest texture.`
    else if (stroke.replaced.size)
      this.paintNotice = `${chunks(stroke.replaced.size)} had four textures: the faintest of each was replaced.`
  }

  /** One dab of the effects brush: the picked effect grows in the cells under it (Shift: nothing does). */
  private effectDab(at: { x: number; z: number }): void {
    const stroke = this.paintStroke
    if (!stroke) return
    const effect = this.groundEffect
    const touched = this.texturePainter.paintEffect(
      stroke,
      at.x,
      at.z,
      {
        radius: this.brush.radius,
        same: effect?.ids,
        scatters: this.scatters,
        replaceRarest: this.effectReplace,
        onlyTexture: this.effectTexture,
        onlyEffects: this.effectOnly
      },
      this.paintErase ? null : effect!.id
    )
    if (touched.size) this.showPaint(touched)
    this.effectNotice = this.fullNotice(stroke)
  }

  private fullNotice(stroke: PaintStroke): string {
    const n = stroke.full.size
    const gone = stroke.replaced.size
    const squares = (count: number): string => (count === 1 ? 'One map square' : `${count} map squares`)
    if (stroke.whole?.size)
      return `${squares(stroke.whole.size)} grew four kinds, the most there can be: swapped in the whole square there, so the others could stay.`
    if (!n && gone) return `${squares(gone)} grew four kinds already: the rarest there made room.`
    return n
      ? `${squares(n)} ${n === 1 ? 'grows' : 'grow'} four kinds already, so nothing was planted there. Erase one first, or turn on “Make room”.`
      : ''
  }

  /**
   * Before a swap stroke: a click on something other than what goes in or out makes it what goes out. True when both
   * are chosen and the stroke can start.
   */
  private readySwap(at: { x: number; z: number }): boolean {
    const here = this.effectIds?.get(this.texturePainter.effectAt(at.x, at.z))
    this.options.setStatus('')
    if (here && here.id !== this._swapFrom?.id && here.id !== this.groundEffect?.id) {
      this.swapFrom = here
      return false
    }
    if (!this._swapFrom) {
      this.options.setStatus(
        here
          ? 'That is what goes in already: click the plants to take out.'
          : 'Nothing grows there: click some plants.',
        'error'
      )
      return false
    }
    if (!this.groundEffect || this.groundEffect.id === this._swapFrom.id) {
      this.options.setStatus('Now choose what to put in, on the right.', 'error')
      return false
    }
    return true
  }

  /** Picks the ground effect that grows at a place on the map. */
  private async pickEffectAt(at: { x: number; z: number }): Promise<void> {
    const id = this.texturePainter.effectAt(at.x, at.z)
    if (!id) return this.options.setStatus('Nothing grows there.', 'error')
    try {
      const found = effectsById(await clientGroundEffects()).get(id)
      if (!found) return this.options.setStatus('Nothing grows there.', 'error')
      this.options.setStatus('')
      // Swapping, it is what goes in.
      if (this._effectMode !== 'swap') this._effectMode = 'grow'
      this.placeRing()
      this.pickGroundEffect(found)
    } catch (err) {
      this.options.setStatus(errorMessage(err), 'error')
    }
  }

  /**
   * Grows the picked ground effect on the whole tile (or takes every one off it: `clear`); `texture`: only in the
   * cells where that texture shows most. False: nothing changed.
   */
  fillTileEffects(clear = false, texture: string | null = null): boolean {
    const effect = this.groundEffect
    if (!clear && !effect) throw new Error('Pick a ground effect in the list first.')
    this.effectNotice = ''
    return this.paintTileStep((stroke, tile) => {
      this.texturePainter.fillEffect(stroke, tile, clear ? null : effect!.id, {
        same: effect?.ids,
        scatters: this.scatters,
        replaceRarest: this.effectReplace,
        onlyTexture: texture
      })
      this.effectNotice = this.fullNotice(stroke)
    })
  }

  /**
   * Swaps one ground effect for another on the tile looked at, or on every loaded tile (one undo step).
   * False: nothing had it.
   */
  swapGroundEffect(from: GroundEffect, to: GroundEffect, everyTile: boolean): boolean {
    const tiles = everyTile
      ? [...this.view.terrainTiles()].map((m) => m.tile as PaintTile)
      : [this.tileHere() as PaintTile]
    const stroke = this.texturePainter.begin()
    for (const tile of tiles) this.texturePainter.swapEffect(stroke, tile, from.ids, to.id)
    const done = this.texturePainter.finish(stroke)
    if (!done) return false
    this.effectNotice = ''
    this.showPaint(done.tiles)
    this.pushStep({ paint: done.edits, tiles: [...new Set(done.edits.map((e) => e.tile))] })
    return true
  }

  /** One frame of the shading brush: the vertex colours move toward the picked colour (Shift: back to neutral). */
  private shadeDab(at: { x: number; z: number }, dt: number): void {
    if (!this.colorStroke) return
    const amount = 1 - Math.exp(-(this.paintFlow / 100) * 8 * dt)
    const touched = this.shader.shade(
      this.colorStroke,
      at.x,
      at.z,
      this.brush,
      shadeToVertex(this.shadeColor),
      amount,
      this.paintErase
    )
    if (touched.size) this.showColors(touched)
  }

  /** One dab of the shadow brush: shadow, light (Shift), or baked from the sun. */
  private shadowDab(at: { x: number; z: number }): void {
    if (!this.shadowStroke) return
    const mode = this.shadowMode === 'bake' ? 'bake' : this.paintErase ? 'light' : 'shadow'
    const touched = this.shader.shadow(this.shadowStroke, at.x, at.z, this.brush, mode, {
      direction: this.view.sunDirection,
      groundAt: (x, z) => this.view.groundHeight(x, z),
      top: this.view.terrainTop
    })
    if (touched.size) this.showPaint(touched)
  }

  /** One dab of the water brush: fills the cells under it at the stroke's level (Shift: dries them). */
  private waterDab(at: { x: number; z: number }): void {
    if (!this.waterStroke) return
    const touched = this.waterPainter.paint(this.waterStroke, at.x, at.z, this.waterBrush(), this.paintErase)
    if (touched.size) this.showWater(touched)
  }

  /** The water brush now: level, liquid, and a slope through where the stroke started. */
  private waterBrush(): WaterBrush {
    const origin = this.strokeOrigin
    return {
      radius: this.brush.radius,
      type: this.liquidType,
      level: this.strokeLevel,
      belowGround: this.waterBelowGround,
      fishable: this.waterFishable,
      deep: this.waterFatigue,
      ...(this.waterDepth === null ? {} : { depth: this.waterDepth }),
      ...(this.waterAngle > 0 && origin
        ? {
            slope: {
              x: origin.x,
              z: origin.z,
              ...compass(this.waterDirection),
              grade: Math.tan((Math.min(60, this.waterAngle) * Math.PI) / 180)
            }
          }
        : {})
    }
  }

  /** One dab of the holes or area brush: Shift fills the holes back in. */
  private paintChunks(at: { x: number; z: number }): void {
    const stroke = this.chunkStroke
    if (!stroke) return
    const touched =
      this._tool === 'holes'
        ? this.painter.holes(stroke, at.x, at.z, this.brush.radius, !this.shift)
        : this._tool === 'impass'
          ? this.painter.impass(stroke, at.x, at.z, this.brush.radius, !this.shift)
          : this.painter.area(stroke, at.x, at.z, this.brush.radius, this.areaId)
    const field = this._tool === 'holes' ? 'holes' : this._tool === 'impass' ? 'impass' : 'area'
    if (touched.size)
      this.showChunks(
        touched,
        [...stroke.edits.values()].filter((e) => e.field === field)
      )
  }

  private endStroke(): void {
    cancelAnimationFrame(this.frame)
    if (this.selecting) {
      this.selecting = null
      this.options.onChange()
    }
    const chunks = this.chunkStroke
    this.chunkStroke = null
    if (chunks) {
      const edits = this.painter.finish(chunks)
      if (edits) {
        this.undoStack.push({ chunks: edits, tiles: [...new Set(edits.map((e) => e.tile))] })
        this.redoStack = []
        this.pinDirty()
      }
      this.options.onChange()
    }
    const painted = this.paintStroke
    this.paintStroke = null
    if (painted) {
      const done = this.texturePainter.finish(painted)
      if (done) {
        this.showPaint(done.tiles)
        this.undoStack.push({ paint: done.edits, tiles: [...new Set(done.edits.map((e) => e.tile))] })
        this.redoStack = []
        this.pinDirty()
      }
      this.options.onChange()
    }
    const colored = this.colorStroke
    this.colorStroke = null
    const shadowed = this.shadowStroke
    this.shadowStroke = null
    const watered = this.waterStroke
    this.waterStroke = null
    const step = (kind: 'colors' | 'shadows' | 'water', edits: (ColorEdit | ShadowEdit | WaterEdit)[] | null): void => {
      if (edits) {
        this.undoStack.push({ [kind]: edits, tiles: [...new Set(edits.map((e) => e.tile))] } as Step)
        this.redoStack = []
        this.pinDirty()
      }
      this.options.onChange()
    }
    if (colored) step('colors', this.shader.finishColors(colored))
    if (shadowed) step('shadows', this.shader.finishShadows(shadowed))
    if (watered) step('water', this.waterPainter.finish(watered))
    const stroke = this.stroke
    this.stroke = null
    if (!stroke) return
    const edit = this.sculptor.finish(stroke)
    if (edit) {
      this.undoStack.push({ edit, tiles: [...this.strokeTiles] })
      this.redoStack = []
      this.pinDirty()
    }
    this.options.onChange()
  }

  /** Sends changed tiles to the screen. */
  private show(tiles: Set<FieldTile>): void {
    for (const tile of tiles) this.view.terrainOf(tile.x, tile.y)?.refresh()
    if (this.selection.size && tiles.size) this.showSelection()
    this.view.refreshGroundEffects()
    this.view.redraw()
  }

  // ── The brush ring ────────────────────────────────────────────────

  private readonly onPointerMove = (e: PointerEvent): void => {
    this.shift = e.shiftKey
    if (!this.on) return
    this.pointer = { x: e.clientX, y: e.clientY }
    if (this._tool === 'objects') this.objects.hover(e)
    if (this._tool === 'effects') {
      const keys = e.ctrlKey ? 'pick' : e.shiftKey ? 'erase' : null
      if (keys !== this.effectKeys) {
        this.effectKeys = keys
        this.onEffectUnder?.()
      }
    }
    this.placeRing()
  }

  /** The ground effect at a spot under the cursor, for the panel. */
  private hoverEffect(at: { x: number; z: number } | null): void {
    const id = at ? this.scatters(this.texturePainter.effectAt(at.x, at.z)) : null
    if (id === this.effectUnder) return
    this.effectUnder = id
    this.onEffectUnder?.()
  }

  private readonly onPointerLeave = (): void => {
    if (this.stroking) return
    this.ring.visible = this.innerRing.visible = false
    this.effectKeys = null
    if (this._tool === 'effects') this.hoverEffect(null)
    this.view.redraw()
  }

  /** Lays the ring on the terrain around the pointer, each point at the ground's height there. */
  placeRing(): void {
    if (!this.on || !this.pointer) return
    if (!this.brushTool) {
      this.ring.visible = this.innerRing.visible = false
      return void this.view.redraw()
    }
    const at = this.view.groundPoint(this.pointer.x, this.pointer.y)
    this.ring.visible = !!at
    const doing = this._tool === 'effects' ? this.effectModeNow : 'grow'
    ;(this.ring.material as LineBasicMaterial).color.setHex(
      doing === 'erase' ? RING_ERASE : doing === 'pick' ? RING_PICK : RING_COLOR
    )
    if (this._tool === 'effects') this.hoverEffect(at)
    const inner = this.brush.inner ?? 0
    this.innerRing.visible = !!at && inner > 0.02 && inner < 0.98 && this._tool !== 'select' && this._tool !== 'effects'
    if (!at) return void this.view.redraw()
    const position = (this.ring.geometry.attributes.position as BufferAttribute).array as Float32Array
    const square = this._tool === 'stamp'
    const turn = (this.stampRotation * Math.PI) / 180
    for (let i = 0; i <= RING_SEGMENTS; i++) {
      let x: number
      let z: number
      if (square) {
        // The stamp's square, turned: walk its four sides.
        const t = ((i % RING_SEGMENTS) / RING_SEGMENTS) * 4
        const side = Math.floor(t)
        const f = (t - side) * 2 - 1
        const [u, v] = side === 0 ? [f, -1] : side === 1 ? [1, f] : side === 2 ? [-f, 1] : [-1, -f]
        const r = this.brush.radius
        x = at.x + (u * Math.cos(turn) - v * Math.sin(turn)) * r
        z = at.z + (u * Math.sin(turn) + v * Math.cos(turn)) * r
      } else {
        const angle = (i / RING_SEGMENTS) * Math.PI * 2
        x = at.x + Math.cos(angle) * this.brush.radius
        z = at.z + Math.sin(angle) * this.brush.radius
      }
      position[i * 3] = x
      position[i * 3 + 1] = (this.view.groundHeight(x, z) ?? at.y) + 0.3
      position[i * 3 + 2] = z
    }
    ;(this.ring.geometry.attributes.position as BufferAttribute).needsUpdate = true
    if (this.innerRing.visible) {
      const ring = (this.innerRing.geometry.attributes.position as BufferAttribute).array as Float32Array
      const r = this.brush.radius * inner
      for (let i = 0; i <= RING_SEGMENTS; i++) {
        // Inside the stamp's square the core is the same square, smaller; else a circle.
        const k = i * 3
        const x = at.x + (position[k]! - at.x) * inner
        const z = at.z + (position[k + 2]! - at.z) * inner
        ring[k] = square ? x : at.x + Math.cos((i / RING_SEGMENTS) * Math.PI * 2) * r
        ring[k + 2] = square ? z : at.z + Math.sin((i / RING_SEGMENTS) * Math.PI * 2) * r
        ring[k + 1] = (this.view.groundHeight(ring[k]!, ring[k + 2]!) ?? at.y) + 0.3
      }
      ;(this.innerRing.geometry.attributes.position as BufferAttribute).needsUpdate = true
    }
    this.view.redraw()
  }

  /** The tool works with the brush (its ring shows): everything but objects, lights and the skybox. */
  get brushTool(): boolean {
    return this._tool !== 'objects' && !this.lightTool
  }

  /** Lights or Skybox: both work on the map's lights (LightEditor). */
  private get lightTool(): boolean {
    return this._tool === 'light' || this._tool === 'sky'
  }

  /** Brush size by a step (the wheel, [ and ]): about a tenth bigger or smaller, 1–150 yards. */
  resizeBrush(steps: number): void {
    const r = this.brush.radius
    const next = steps > 0 ? Math.max(r + 1, Math.round(r * 1.1)) : Math.min(r - 1, Math.round(r / 1.1))
    this.brush.radius = Math.max(1, Math.min(150, next))
    this.placeRing()
    this.options.onChange()
  }

  /** Brush strength by a step (Ctrl+wheel), 1–60. */
  strengthenBrush(steps: number): void {
    this.brush.speed = Math.max(1, Math.min(60, this.brush.speed + Math.sign(steps)))
    this.options.onChange()
  }

  /**
   * A key pressed in edit mode (not in a text box): 1–9 and 0 pick a tool (TOOL_KEYS), the object tool's keys, [ and ]
   * for the brush size, Escape to stop placing a light. True when it was used.
   */
  key(e: KeyboardEvent): boolean {
    if (!this.on || this.stroking) return false
    const picked = TOOL_KEYS[e.code] ?? (/^[0-9]$/.test(e.key) ? TOOL_KEYS[`Digit${e.key}`] : undefined)
    if (picked && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !e.repeat) {
      this.tool = picked
      return true
    }
    if (this._tool === 'objects') return this.objects.key(e)
    if (e.key === 'Escape' && this._tool === 'light' && this.lights.placing) {
      this.lights.placing = null
      this.options.onChange()
      return true
    }
    if (this.brushTool && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '[' || e.key === ']')) {
      this.resizeBrush(e.key === ']' ? 1 : -1)
      return true
    }
    return false
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    this.objects.dispose()
    this.lights.dispose()
    this.view.el.removeEventListener('pointermove', this.onPointerMove)
    this.view.el.removeEventListener('pointerleave', this.onPointerLeave)
    this.view.overlay.remove(this.ring)
    this.view.overlay.remove(this.innerRing)
    this.innerRing.geometry.dispose()
    ;(this.innerRing.material as LineBasicMaterial).dispose()
    this.view.overlay.remove(this.selectionPoints)
    this.selectionPoints.geometry.dispose()
    ;(this.selectionPoints.material as PointsMaterial).dispose()
    this.ring.geometry.dispose()
    ;(this.ring.material as LineBasicMaterial).dispose()
  }
}

/** A grey picture's value at (u, v), 0–1 across it, read between its pixels. */
function sampleImage(image: GrayImage, u: number, v: number): number {
  const x = Math.max(0, Math.min(1, u)) * (image.width - 1)
  const y = Math.max(0, Math.min(1, v)) * (image.height - 1)
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const x1 = Math.min(image.width - 1, x0 + 1)
  const y1 = Math.min(image.height - 1, y0 + 1)
  const at = (px: number, py: number): number => image.data[py * image.width + px] ?? 0
  const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * (x - x0)
  const bottom = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * (x - x0)
  return top + (bottom - top) * (y - y0)
}
