import {
  faBorderAll,
  faBroom,
  faCircleXmark,
  faDownload,
  faFill,
  faRightLeft,
  faUpload,
  faWater,
  faFillDrip
} from '@fortawesome/free-solid-svg-icons'
import type { GrayImage } from '@shared/world-edit'
import { errorMessage, h } from '../../lib/dom'
import { confirmModal } from '../modal'
import { fa } from '../../lib/icons'
import type { TerrainEditor } from './terrain-editor'

/**
 * The terrain panel's boxes for the tools that work on a whole tile or a selection: the vertex selection, copy and
 * paste of ground, heightmap export and import, a tile's textures (swap, cover, ground effect,
 * animation, alpha map export and import), filling or drying a tile's water and setting a tile's holes, area or
 * impass at once. Each works on the tile under the camera.
 */

type Status = (text: string, kind: 'ok' | 'error' | 'busy' | '') => void
/** A slider row (see terrain-panel.ts); `show` draws its value again. */
type Slider = (
  label: string,
  min: number,
  max: number,
  step: number,
  get: () => number,
  set: (v: number) => void,
  unit: string
) => HTMLElement

export interface ToolBoxes {
  select: HTMLElement
  copy: HTMLElement
  heights: HTMLElement
  textures: HTMLElement
  /** The water brush's slope (with the tool's settings). */
  waterSlope: HTMLElement
  /** Fill or dry the whole tile. */
  water: HTMLElement
  chunks: HTMLElement
  /** Sliders to draw again on refresh. */
  sliders: HTMLElement[]
  refresh(): void
  dispose(): void
}

const button = (label: string, title: string, icon?: Parameters<typeof fa>[0], kind = ''): HTMLButtonElement =>
  h('button', { class: `btn ${kind}`.trim(), type: 'button', title }, icon ? fa(icon) : null, label)

const numberInput = (title: string, step = '1', placeholder = ''): HTMLInputElement =>
  h('input', { type: 'number', step, title, placeholder }) as HTMLInputElement

const numberOf = (input: HTMLInputElement): number | null =>
  input.value.trim() !== '' && Number.isFinite(Number(input.value)) ? Number(input.value) : null

const row = (label: string, ...children: (Node | string)[]): HTMLElement =>
  h('label', { class: 'terrain-row' }, h('span', {}, label), ...children)

const shortName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/** MCLY's animation bits: 0x40 on, speed in bits 3–5, direction (45° steps) in bits 0–2. */
export const animationBits = (on: boolean, speed: number, direction: number): number =>
  on ? 0x40 | ((speed & 7) << 3) | (direction & 7) : 0

export function createToolBoxes(editor: TerrainEditor, setStatus: Status, slider: Slider): ToolBoxes {
  /** Runs a tile action: its message, or the error it threw. */
  const run = (action: () => string | false): void => {
    try {
      const done = action()
      setStatus(done === false ? 'Nothing changed.' : done, 'ok')
    } catch (err) {
      setStatus(errorMessage(err), 'error')
    }
  }
  const tileName = (): string => {
    const t = editor.currentTile
    return t ? `tile ${t.x}_${t.y}` : 'the tile'
  }

  // ── Select ────────────────────────────────────────────────────────
  const selectCount = h('div', { class: 'muted terrain-area-name' })
  const raiseBy = numberInput('Yards to raise the selection by (negative lowers it)', '0.5')
  raiseBy.value = '1'
  const levelTo = numberInput('The height to level the selection to; empty: their average', '0.5', 'Average')
  const raiseBtn = button('Raise', 'Raise (or lower) every selected vertex by this much')
  raiseBtn.addEventListener('click', () => {
    const v = numberOf(raiseBy)
    if (v !== null) editor.changeSelection({ raise: v })
  })
  const levelBtn = button('Level', 'Set every selected vertex to this height (empty: their average)')
  levelBtn.addEventListener('click', () => editor.changeSelection({ level: numberOf(levelTo) }))
  const smoothBtn = button('Smooth', 'Move each selected vertex halfway toward the ones around it')
  smoothBtn.addEventListener('click', () => editor.changeSelection({ smooth: 0.5 }))
  const clearBtn = button('Clear', 'Forget the selection', faCircleXmark)
  clearBtn.addEventListener('click', () => editor.clearSelection())
  const select = h(
    'div',
    { class: 'terrain-group' },
    selectCount,
    h(
      'label',
      { class: 'terrain-row' },
      h('span', {}, 'Raise by'),
      h('span', { class: 'terrain-inline' }, raiseBy, raiseBtn)
    ),
    h(
      'label',
      { class: 'terrain-row' },
      h('span', {}, 'Level to'),
      h('span', { class: 'terrain-inline' }, levelTo, levelBtn)
    ),
    h('div', { class: 'terrain-actions object-actions' }, smoothBtn, clearBtn)
  )

  // ── Copy and paste ────────────────────────────────────────────────
  const copyNote = h('div', { class: 'muted terrain-area-name' })
  const pasteRotation = slider(
    'Turn',
    0,
    359,
    1,
    () => editor.pasteRotation,
    (v) => (editor.pasteRotation = v),
    '°'
  )
  const pasteMode = h(
    'select',
    { title: 'Where the pasted ground sits' },
    h('option', { value: 'ground' }, 'On the ground where pasted'),
    h('option', { value: 'absolute' }, 'At the copied heights')
  )
  pasteMode.addEventListener('change', () => (editor.pasteMode = pasteMode.value as 'ground' | 'absolute'))
  const copy = h('div', { class: 'terrain-group' }, copyNote, row('Paste', pasteMode), pasteRotation)

  // ── Heightmap ─────────────────────────────────────────────────────
  const exportHeights = button('Export', 'Save the tile’s heights as a 16-bit grey PNG (257 × 257)', faDownload)
  const importHeights = button('Import…', 'Set the tile’s heights from a grey PNG (any size)', faUpload)
  const low = numberInput('The height black stands for', '1')
  const high = numberInput('The height white stands for', '1')
  const pendingName = h('div', { class: 'muted terrain-area-name' })
  const applyHeights = button('Apply', 'Set the tile’s heights from the picture', undefined, 'primary')
  const cancelHeights = button('Cancel', 'Forget the picture')
  const pendingBox = h(
    'div',
    { class: 'terrain-group' },
    pendingName,
    row('Black', low),
    row('White', high),
    h('div', { class: 'terrain-actions object-actions' }, applyHeights, cancelHeights)
  )
  pendingBox.hidden = true
  let pending: GrayImage | null = null
  exportHeights.addEventListener('click', () => {
    try {
      const { image, name, low: lo, high: hi } = editor.heightmapImage()
      void window.api.dialog.saveImage('Export heightmap', name, image).then((path) => {
        if (path) setStatus(`Saved ${shortName(path)}: black is ${lo.toFixed(2)}, white ${hi.toFixed(2)} yards.`, 'ok')
      })
    } catch (err) {
      setStatus(errorMessage(err), 'error')
    }
  })
  importHeights.addEventListener('click', () => {
    void window.api.dialog
      .openImage('Import heightmap')
      .then((image) => {
        if (!image) return
        pending = image
        const lo = Number(image.text?.['OathForge:low'])
        const hi = Number(image.text?.['OathForge:high'])
        let range: { low: number; high: number } | null = null
        try {
          const now = editor.heightmapImage()
          range = { low: now.low, high: now.high }
        } catch {
          range = null
        }
        low.value = String(Number.isFinite(lo) ? lo : Math.round(range?.low ?? 0))
        high.value = String(Number.isFinite(hi) ? hi : Math.round(range?.high ?? 100))
        pendingName.textContent = `${image.name} (${image.width} × ${image.height}, ${image.bits}-bit) for ${tileName()}`
        pendingBox.hidden = false
      })
      .catch((err) => setStatus(errorMessage(err), 'error'))
  })
  applyHeights.addEventListener('click', () => {
    const image = pending
    const lo = numberOf(low)
    const hi = numberOf(high)
    if (!image || lo === null || hi === null) return
    run(() => editor.applyHeightmap(image, lo, hi) && `The heights of ${tileName()} come from the picture now.`)
    pending = null
    pendingBox.hidden = true
  })
  cancelHeights.addEventListener('click', () => {
    pending = null
    pendingBox.hidden = true
  })
  const heights = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Tile heights'),
    h('div', { class: 'terrain-actions object-actions' }, exportHeights, importHeights),
    pendingBox
  )

  // ── Textures of the tile ──────────────────────────────────────────
  const tileTexture = h('select', { title: 'A texture of the tile under the camera' })
  const usage = h('div', { class: 'muted terrain-area-name' })
  const swap = button('Swap', 'Use the picked texture instead of this one all over the tile', faRightLeft)
  const cover = button('Cover tile', 'Cover the whole tile with the picked texture (every other layer goes)', faFill)
  const effect = numberInput('GroundEffectTexture id: the grass and pebbles growing on it (0: none)')
  const animate = h('input', { type: 'checkbox' }) as HTMLInputElement
  const animSpeed = h(
    'select',
    { title: 'How fast it flows' },
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((v) => h('option', { value: String(v) }, `Speed ${v}`))
  )
  const animDir = h(
    'select',
    { title: 'The way it flows' },
    ...['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((d, i) => h('option', { value: String(i) }, d))
  )
  const applyLayer = button('Set', 'Give the texture this ground effect and flow on the whole tile')
  const exportAlpha = button('Export', 'Save where this texture shows as a grey PNG (1024 × 1024)', faDownload)
  const importAlpha = button('Import…', 'Make this texture show as a grey PNG says (white: fully)', faUpload)
  let listedTextures = ''
  const chosenTexture = (): string | null => tileTexture.value || null
  function showLayer(): void {
    const path = chosenTexture()
    for (const el of [swap, applyLayer, exportAlpha, importAlpha]) el.disabled = !path
    cover.disabled = !editor.paintTexture
    swap.disabled ||= !editor.paintTexture || editor.paintTexture === path
    if (!path) {
      usage.textContent = editor.currentTile ? 'The tile has no textures.' : 'Move the camera over a loaded tile.'
      return
    }
    const o = editor.layerOptions(path)
    usage.textContent = `On ${o.chunks} of 256 chunks`
    if (document.activeElement !== effect) effect.value = String(o.effect)
    animate.checked = (o.animation & 0x40) !== 0
    animSpeed.value = String((o.animation >> 3) & 7)
    animDir.value = String(o.animation & 7)
  }
  tileTexture.addEventListener('change', showLayer)
  swap.addEventListener('click', () => {
    const from = chosenTexture()
    const to = editor.paintTexture
    if (from && to)
      run(() => editor.swapTexture(from, to) && `${shortName(from)} is ${shortName(to)} on ${tileName()} now.`)
    refresh()
  })
  cover.addEventListener('click', async () => {
    const to = editor.paintTexture
    if (!to) return
    const yes = await confirmModal({
      title: 'Cover Tile',
      message: `Cover ${tileName()} with ${shortName(to)} only? Undo brings the other textures back.`,
      confirmLabel: 'Cover it'
    })
    if (!yes) return
    run(() => editor.clearTileTextures(to) && `${tileName()} has only ${shortName(to)} now.`)
    refresh()
  })
  applyLayer.addEventListener('click', () => {
    const path = chosenTexture()
    const id = numberOf(effect)
    if (!path) return
    run(
      () =>
        editor.setLayerOptions(path, {
          effect: id === null ? null : Math.max(0, Math.round(id)),
          animation: animationBits(animate.checked, Number(animSpeed.value), Number(animDir.value))
        }) && `${shortName(path)} on ${tileName()} has the new ground effect and flow.`
    )
  })
  exportAlpha.addEventListener('click', () => {
    const path = chosenTexture()
    if (!path) return
    try {
      const { image, name } = editor.weightMapImage(path)
      void window.api.dialog.saveImage('Export alpha map', name, image).then((saved) => {
        if (saved) setStatus(`Saved ${shortName(saved)}.`, 'ok')
      })
    } catch (err) {
      setStatus(errorMessage(err), 'error')
    }
  })
  importAlpha.addEventListener('click', () => {
    const path = chosenTexture()
    if (!path) return
    void window.api.dialog
      .openImage(`Import alpha map for ${shortName(path)}`)
      .then((image) => {
        if (!image) return
        run(() => {
          const { chunks, full } = editor.applyWeightMap(path, image)
          return `${shortName(path)} follows ${image.name} on ${chunks} chunks${full ? ` (${full} already had four textures and were left)` : ''}.`
        })
        refresh()
      })
      .catch((err) => setStatus(errorMessage(err), 'error'))
  })
  const textures = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Textures of the tile'),
    tileTexture,
    usage,
    h('div', { class: 'terrain-actions object-actions' }, swap, cover),
    row('Effect', effect),
    h(
      'div',
      { class: 'terrain-row' },
      h('label', { class: 'terrain-check' }, animate, h('span', {}, 'Flow')),
      h('span', { class: 'terrain-inline' }, animSpeed, animDir)
    ),
    applyLayer,
    h('div', { class: 'terrain-actions object-actions' }, exportAlpha, importAlpha)
  )

  // ── Water of the tile ─────────────────────────────────────────────
  const waterAngle = slider(
    'Slope',
    0,
    45,
    1,
    () => editor.waterAngle,
    (v) => {
      editor.waterAngle = v
      waterDirection.hidden = v === 0
    },
    '°'
  )
  const waterDirection = slider(
    'Rises to',
    0,
    359,
    1,
    () => editor.waterDirection,
    (v) => (editor.waterDirection = v),
    '°'
  )
  const fillTile = button(
    'Fill tile',
    'Fill the tile with the liquid at the level, wherever the ground is lower',
    faWater
  )
  fillTile.addEventListener('click', () => run(() => editor.setTileWater(false) && `${tileName()} is filled.`))
  const dryTile = button('Dry tile', 'Take every liquid off the tile', faBroom)
  dryTile.addEventListener('click', async () => {
    const yes = await confirmModal({
      title: 'Dry Tile',
      message: `Take all liquid off ${tileName()}? Undo brings it back.`,
      confirmLabel: 'Dry it',
      danger: true
    })
    if (!yes) return
    run(() => editor.setTileWater(true) && `${tileName()} is dry.`)
  })
  const applyTile = button(
    'Apply to water',
    'Give all the tile’s water the liquid, level, depth, fishing and fatigue set on the left',
    faFillDrip
  )
  applyTile.addEventListener('click', () =>
    run(() => editor.applyTileWater() && `${tileName()}’s water has the settings now.`)
  )
  const waterSlope = h('div', { class: 'terrain-group' }, waterAngle, waterDirection)
  const water = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Whole tile'),
    h('div', { class: 'terrain-actions object-actions' }, fillTile, dryTile),
    h('div', { class: 'terrain-actions object-actions' }, applyTile)
  )

  // ── Holes, area and impass of the tile ───────────────────────────
  const chunkA = button('', '', faBorderAll)
  const chunkB = button('', '')
  chunkA.addEventListener('click', () => {
    if (editor.tool === 'holes') run(() => editor.setTileChunks('holes', 0) && `${tileName()} has no holes now.`)
    else if (editor.tool === 'area')
      run(() => editor.setTileChunks('area', editor.areaId) && `All of ${tileName()} is area ${editor.areaId} now.`)
    else run(() => editor.setTileChunks('impass', 1) && `All of ${tileName()} is impassable now.`)
  })
  chunkB.addEventListener('click', () => run(() => editor.setTileChunks('impass', 0) && `${tileName()} is passable.`))
  const chunks = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Whole tile'),
    h('div', { class: 'terrain-actions object-actions' }, chunkA, chunkB)
  )

  function refresh(): void {
    const tool = editor.tool
    select.hidden = tool !== 'select'
    copy.hidden = tool !== 'copy'
    heights.hidden = !['raise', 'smooth', 'flatten', 'select', 'stamp', 'copy'].includes(tool)
    textures.hidden = tool !== 'paint'
    water.hidden = waterSlope.hidden = tool !== 'water'
    waterDirection.hidden = editor.waterAngle === 0
    chunks.hidden = tool !== 'holes' && tool !== 'area' && tool !== 'impass'
    if (tool === 'select') {
      const n = editor.selectionSize
      selectCount.textContent = n
        ? `${n.toLocaleString()} vertices selected (Shift+drag takes some away).`
        : 'Drag over the ground to select vertices; Shift+drag takes them away.'
      for (const b of [raiseBtn, levelBtn, smoothBtn, clearBtn]) b.disabled = !n
    }
    if (tool === 'copy') {
      copyNote.textContent = editor.hasClip
        ? 'Click to paste the copied ground; Ctrl+click copies again.'
        : 'Ctrl+click to copy the ground under the brush.'
      pasteMode.value = editor.pasteMode
    }
    if (tool === 'paint') {
      const paths = editor.tileTextures()
      const key = paths.join('|')
      if (key !== listedTextures) {
        const was = tileTexture.value
        listedTextures = key
        tileTexture.replaceChildren(...paths.map((p) => h('option', { value: p, title: p }, shortName(p))))
        if (paths.includes(was)) tileTexture.value = was
      }
      tileTexture.disabled = !paths.length
      showLayer()
    }
    if (!chunks.hidden) {
      chunkB.hidden = tool !== 'impass'
      const label = tool === 'holes' ? 'Fill all holes' : tool === 'area' ? 'Area for tile' : 'Tile impassable'
      chunkA.lastChild!.textContent = label
      chunkA.title =
        tool === 'holes'
          ? 'Fill every hole of the tile under the camera'
          : tool === 'area'
            ? 'Give every chunk of the tile under the camera the area above'
            : 'Mark every chunk of the tile under the camera impassable'
      chunkB.textContent = 'Tile passable'
      chunkB.title = 'Make every chunk of the tile under the camera passable'
    }
  }

  return {
    select,
    copy,
    heights,
    textures,
    waterSlope,
    water,
    chunks,
    sliders: [pasteRotation, waterAngle, waterDirection],
    refresh,
    dispose: () => {}
  }
}
