import {
  faArrowRotateLeft,
  faArrowRotateRight,
  faArrowsUpDown,
  faBan,
  faBorderNone,
  faBullseye,
  faClone,
  faCloudSun,
  faCubes,
  faObjectGroup,
  faDrawPolygon,
  faFloppyDisk,
  faImage,
  faLightbulb,
  faMoon,
  faPaintbrush,
  faPalette,
  faRotateLeft,
  faRulerHorizontal,
  faSeedling,
  faStamp,
  faWater,
  faPlus,
  faMap,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import { plural } from '@shared/text'
import { h } from '../../lib/dom'
import { noteShown } from '../../lib/log'
import { fa } from '../../lib/icons'
import { FALLOFFS, type Falloff } from '../world/terrain-sculpt'
import { areaColor } from '../world/world-view'
import { STAMP_SHAPES, type StampShape } from '../world/terrain-stamp'
import { createTexturePicker } from './terrain-textures'
import { createObjectBox } from './object-panel'
import { createEffectBox } from './effect-panel'
import { createToolBoxes } from './terrain-panel-tools'
import { createLightBox, type LightTime } from './light-panel'
import { createSkyBox } from './sky-panel'
import { TOOL_KEYS, type TerrainEditor, type TerrainTool } from './terrain-editor'

/**
 * Edit mode's layout over the map, after Noggit's: a tool strip down the left edge (tools in groups), the picked
 * tool's settings beside it (brush size, strength, hardness and the tool's own), a right panel with what the tool
 * works from (texture and model browsers with pictures, a light's colours) and its whole-tile actions, and Undo,
 * Redo, Discard and Save in the map's toolbar next to Edit mode.
 */

/** The strip's groups, top to bottom. */
const GROUPS: TerrainTool[][] = [
  ['raise', 'smooth', 'flatten', 'stamp'],
  ['select', 'copy'],
  ['paint', 'effects', 'shade', 'shadow'],
  ['holes', 'area', 'impass'],
  ['water'],
  ['objects', 'light', 'sky']
]

/**
 * Each tool's mouse and keys, shown under its name: [input, what it does]. The list of every shortcut (key-list.ts)
 * has them too, or `keys` where the panel shows them another way.
 */
export const TOOLS: {
  id: TerrainTool
  label: string
  icon: IconDefinition
  hint: [string, string][]
  keys?: [string, string][]
}[] = [
  {
    id: 'raise',
    label: 'Raise / Lower',
    icon: faArrowsUpDown,
    hint: [
      ['Drag', 'Raise the ground'],
      ['Shift+drag', 'Lower it']
    ]
  },
  {
    id: 'smooth',
    label: 'Smooth',
    icon: faBullseye,
    hint: [['Drag', 'Even out bumps']]
  },
  {
    id: 'flatten',
    label: 'Flatten',
    icon: faRulerHorizontal,
    hint: [
      ['Drag', 'Level to the target (empty: the height where you start)'],
      ['Ctrl+click', 'Pick the target height'],
      ['Slope', 'Makes a ramp through that point']
    ]
  },
  {
    id: 'select',
    label: 'Select',
    icon: faObjectGroup,
    hint: [
      ['Drag', 'Select ground points'],
      ['Shift+drag', 'Take them away'],
      ['Then', 'Raise, level or smooth them all below']
    ]
  },
  {
    id: 'copy',
    label: 'Copy',
    icon: faClone,
    hint: [
      ['Ctrl+click', 'Copy the ground under the brush'],
      ['Click', 'Paste it, blended in at the edge']
    ]
  },
  {
    id: 'stamp',
    label: 'Stamp',
    icon: faStamp,
    hint: [
      ['Click', 'Press the shape in'],
      ['Shift+click', 'Dig it in'],
      ['Picture', 'Bright is high; dark and clear leave the ground']
    ]
  },
  {
    id: 'holes',
    label: 'Holes',
    icon: faBorderNone,
    hint: [
      ['Drag', 'Cut holes (caves, tunnel mouths)'],
      ['Shift+drag', 'Fill them'],
      ['Note', 'Holes come in 2 × 2 cell squares']
    ]
  },
  {
    id: 'area',
    label: 'Area',
    icon: faDrawPolygon,
    hint: [
      ['Drag', 'Give the ground the area below'],
      ['Ctrl+click', 'Pick the area under the cursor']
    ]
  },
  {
    id: 'impass',
    label: 'Impass',
    icon: faBan,
    hint: [
      ['Drag', 'Mark it impassable (red)'],
      ['Shift+drag', 'Passable again']
    ]
  },
  {
    id: 'paint',
    label: 'Texture',
    icon: faPaintbrush,
    hint: [
      ['Drag', 'Paint the picked texture'],
      ['Shift+drag', 'Take it away'],
      ['Ctrl+click', 'Pick the texture under the cursor'],
      ['Note', 'A chunk holds four textures']
    ]
  },
  {
    id: 'effects',
    label: 'Ground effects',
    icon: faSeedling,
    // Its Grow, Erase and Pick buttons say it.
    hint: [],
    keys: [
      ['Drag', 'Grow the picked effect, or swap one for it'],
      ['Shift+drag', 'Clear whatever grows there'],
      ['Ctrl+click', 'Pick what grows under the cursor']
    ]
  },
  {
    id: 'shade',
    label: 'Shading',
    icon: faPalette,
    hint: [
      ['Drag', 'Tint the ground (grey changes nothing)'],
      ['Shift+drag', 'Take the tint away'],
      ['Ctrl+click', 'Pick the colour under the cursor']
    ]
  },
  {
    id: 'shadow',
    label: 'Shadows',
    icon: faMoon,
    hint: [
      ['Drag', 'Paint shadow (or bake it from the sun)'],
      ['Shift+drag', 'Light the ground again'],
      ['Note', 'Shows while Shadows is on in the view options']
    ]
  },
  {
    id: 'water',
    label: 'Water',
    icon: faWater,
    hint: [
      ['Drag', 'Fill with the liquid at the level'],
      ['Shift+drag', 'Dry it'],
      ['Ctrl+click', 'Pick the level and liquid under the cursor']
    ]
  },
  {
    id: 'objects',
    label: 'Objects',
    icon: faCubes,
    // The object tool lists its mouse and keys in its own panel, folded away.
    hint: []
  },
  {
    id: 'light',
    label: 'Lights',
    icon: faLightbulb,
    hint: [
      ['Click', 'Select a light: its bulb icon or circle'],
      ['Drag', 'Move it by its icon (Ctrl: up and down)'],
      ['Shift+click', 'Move the selected light there'],
      ['Esc', 'Stop placing a new light'],
      ['Colours', 'On the right, at the time of day shown']
    ]
  },
  {
    id: 'sky',
    label: 'Skybox',
    icon: faCloudSun,
    hint: [
      ['On the right', 'Click a sky to put it up'],
      ['Click the map', 'Pick the light there, for a sky over that area only']
    ]
  }
]

export interface TerrainPanel {
  /** The picked tool's settings (the left panel). */
  el: HTMLElement
  /** The tool strip down the left edge. */
  strip: HTMLElement
  /** The right panel: browsers, colours and whole-tile actions (hidden when the tool has none). */
  side: HTMLElement
  /** Undo, Redo, Discard, Save, Add tiles and Minimap, for the map's toolbar. */
  actions: HTMLElement
  /** Draws the panel again from the editor (tool, counts, buttons). */
  refresh(): void
  /** Shows a message under the buttons (the last save or error). */
  setStatus(text: string, kind: 'ok' | 'error' | 'busy' | ''): void
}

export function createTerrainPanel(
  editor: TerrainEditor,
  actions: {
    save: () => void
    discard: () => void
    addTiles?: () => void
    minimap?: () => void
    /** The view's time of day, when the page keeps a clock of it (else set on the view directly). */
    time?: LightTime
  }
): TerrainPanel {
  const toolButtons = TOOLS.map((t) => {
    const code = Object.keys(TOOL_KEYS).find((k) => TOOL_KEYS[k] === t.id)
    const keyName = code?.replace('Digit', '')
    const b = h(
      'button',
      {
        class: 'map-tool edit-tool',
        type: 'button',
        title: keyName ? `${t.label} (${keyName})` : t.label,
        'aria-label': t.label
      },
      fa(t.icon),
      keyName ? h('span', { class: 'edit-tool-key' }, keyName) : null
    )
    b.addEventListener('click', () => {
      editor.tool = t.id
      refresh()
    })
    return { tool: t, b }
  })
  const strip = h('div', { class: 'edit-strip panel edit-pane' })
  GROUPS.forEach((group, i) => {
    if (i) strip.append(h('div', { class: 'edit-strip-sep' }))
    for (const id of group) strip.append(toolButtons.find((t) => t.tool.id === id)!.b)
  })
  const titleIcon = h('span', { class: 'edit-pane-icon' })
  const titleName = h('span', {})
  const title = h('h2', { class: 'edit-pane-title' }, titleIcon, titleName)
  const hint = h('dl', { class: 'terrain-keys' })

  const slider = (
    label: string,
    min: number,
    max: number,
    step: number,
    get: () => number,
    set: (v: number) => void,
    unit: string
  ): HTMLElement => {
    const input = h('input', {
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      class: 'terrain-slider',
      'aria-label': label
    }) as HTMLInputElement
    // The value can be typed too (kept between min and max, rounded to the step).
    const typed = h('input', {
      type: 'number',
      min: String(min),
      max: String(max),
      step: String(step),
      class: 'terrain-number',
      title: `${label} (${min}–${max}${unit ? ` ${unit}` : ''})`
    }) as HTMLInputElement
    const value = h('span', { class: 'terrain-value' }, typed, unit ? h('span', { class: 'terrain-unit' }, unit) : null)
    const show = (): void => {
      input.value = String(get())
      if (document.activeElement !== typed) typed.value = String(get())
    }
    const apply = (v: number): void => {
      if (!Number.isFinite(v)) return
      const snapped = Math.round(Math.min(max, Math.max(min, v)) / step) * step
      set(Number(snapped.toFixed(4)))
      show()
      editor.placeRing()
    }
    input.addEventListener('input', () => apply(Number(input.value)))
    typed.addEventListener('input', () => {
      if (typed.value.trim() !== '' && Number(typed.value) >= min && Number(typed.value) <= max)
        apply(Number(typed.value))
    })
    typed.addEventListener('change', () => {
      apply(typed.value.trim() === '' ? get() : Number(typed.value))
      typed.value = String(get())
    })
    typed.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') typed.blur()
    })
    // The wheel over the slider moves it a step at a time.
    input.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        // With Shift held, Chromium on Windows calls it a sideways turn.
        apply(get() + ((e.deltaY || e.deltaX) < 0 ? step : -step) * (e.shiftKey ? 10 : 1))
      },
      { passive: false }
    )
    show()
    const row = h('div', { class: 'terrain-row' }, h('span', {}, label), input, value)
    ;(row as HTMLElement & { show?: () => void }).show = show
    return row
  }
  const radius = slider(
    'Size',
    1,
    150,
    1,
    () => editor.brush.radius,
    (v) => (editor.brush.radius = v),
    'yd'
  )
  const speed = slider(
    'Strength',
    1,
    60,
    1,
    () => editor.brush.speed,
    (v) => (editor.brush.speed = v),
    ''
  )

  const falloff = h(
    'select',
    { title: 'How the brush fades from its centre to its edge' },
    ...FALLOFFS.map((f) => h('option', { value: f.id }, f.label))
  )
  falloff.value = editor.brush.falloff
  falloff.addEventListener('change', () => {
    editor.brush.falloff = falloff.value as Falloff
  })

  const flow = slider(
    'Flow',
    1,
    100,
    1,
    () => editor.paintFlow,
    (v) => (editor.paintFlow = v),
    '%'
  )
  const replace = h('input', { type: 'checkbox' })
  replace.addEventListener('change', () => {
    editor.paintReplace = replace.checked
  })
  const replaceRow = h(
    'label',
    {
      class: 'terrain-check',
      title:
        'A chunk holds four textures at most. On: a full chunk gives up its faintest texture for the new one. Off: full chunks are left alone unless one of their textures is hardly seen.'
    },
    replace,
    h('span', {}, 'Full chunks give up their faintest texture')
  )
  const picker = createTexturePicker(editor)
  const objectBox = createObjectBox(editor, slider)
  const effectBox = createEffectBox(editor, (text, kind) => setStatus(text, kind))
  const paintNotice = h('div', { class: 'terrain-status', 'data-kind': 'error' })
  const paintBox = h('div', { class: 'terrain-group' }, picker.chosen, replaceRow)
  const lightBox = createLightBox(
    editor,
    slider,
    actions.time ?? { get: () => editor.timeOfDay, set: (m) => (editor.timeOfDay = m) }
  )
  const skyBox = createSkyBox(editor)
  const boxes = createToolBoxes(editor, (text, kind) => setStatus(text, kind), slider)

  const hardness = slider(
    'Hardness',
    0,
    95,
    5,
    () => Math.round((editor.brush.inner ?? 0) * 100),
    (v) => (editor.brush.inner = v / 100),
    '%'
  )
  hardness.title = 'How much of the brush works at full strength before the falloff starts'
  const falloffRow = h('label', { class: 'terrain-row' }, h('span', {}, 'Falloff'), falloff)
  const brushBox = h('div', { class: 'terrain-group' }, radius, speed, flow, falloffRow, hardness)

  const spray = h('input', { type: 'checkbox' })
  spray.addEventListener('change', () => {
    editor.paintSpray = spray.checked
    refresh()
  })
  const sprayRate = slider(
    'Dabs',
    1,
    120,
    1,
    () => editor.sprayRate,
    (v) => (editor.sprayRate = v),
    '/s'
  )
  const spraySize = slider(
    'Dab size',
    5,
    50,
    1,
    () => Math.round(editor.spraySize * 100),
    (v) => (editor.spraySize = v / 100),
    '%'
  )
  const sprayBox = h(
    'div',
    { class: 'terrain-group' },
    h(
      'label',
      { class: 'terrain-check', title: 'Paint in small dabs at random spots under the brush' },
      spray,
      h('span', {}, 'Spray')
    ),
    sprayRate,
    spraySize
  )

  // Paint only on ground this steep or this high (Noggit's slope and height limits).
  const limit = editor.paintLimit
  const limitCheck = (label: string, title: string, get: () => boolean, set: (on: boolean) => void): HTMLElement => {
    const box = h('input', { type: 'checkbox' })
    box.checked = get()
    box.addEventListener('change', () => {
      set(box.checked)
      refresh()
    })
    return h('label', { class: 'terrain-check', title }, box, h('span', {}, label))
  }
  const slopeCheck = limitCheck(
    'Only on slopes',
    'Paint only where the ground is between these steepnesses (e.g. rock on cliffs, grass on the flat)',
    () => limit.slope,
    (on) => (limit.slope = on)
  )
  const slopeMin = slider(
    'From',
    0,
    90,
    1,
    () => limit.slopeMin,
    (v) => (limit.slopeMin = v),
    '°'
  )
  const slopeMax = slider(
    'To',
    0,
    90,
    1,
    () => limit.slopeMax,
    (v) => (limit.slopeMax = v),
    '°'
  )
  const heightCheck = limitCheck(
    'Only at heights',
    'Paint only where the ground is between these heights (e.g. snow above a line, sand at the shore)',
    () => limit.height,
    (on) => (limit.height = on)
  )
  const heightMin = slider(
    'From',
    -500,
    2000,
    1,
    () => limit.heightMin,
    (v) => (limit.heightMin = v),
    'yd'
  )
  const heightMax = slider(
    'To',
    -500,
    2000,
    1,
    () => limit.heightMax,
    (v) => (limit.heightMax = v),
    'yd'
  )
  const limitBox = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Paint only where'),
    slopeCheck,
    slopeMin,
    slopeMax,
    heightCheck,
    heightMin,
    heightMax
  )

  const shadeColor = h('input', { type: 'color', title: 'The colour to shade with; grey (#808080) changes nothing' })
  shadeColor.addEventListener('input', () => {
    editor.shadeColor = shadeColor.value
  })
  const neutral = h('button', { class: 'btn', type: 'button', title: 'Grey: shading with it takes tints away' }, 'Grey')
  neutral.addEventListener('click', () => {
    editor.shadeColor = '#808080'
    refresh()
  })
  const shadeBox = h(
    'div',
    { class: 'terrain-group' },
    h(
      'label',
      { class: 'terrain-row' },
      h('span', {}, 'Colour'),
      h('span', { class: 'terrain-inline' }, shadeColor, neutral)
    )
  )

  const shadowMode = h(
    'select',
    { title: 'Paint shadow by hand, or work it out from the sun' },
    h('option', { value: 'paint' }, 'Paint by hand'),
    h('option', { value: 'bake' }, 'Bake from the sun')
  )
  shadowMode.addEventListener('change', () => {
    editor.shadowMode = shadowMode.value as 'paint' | 'bake'
  })
  const shadowBox = h(
    'div',
    { class: 'terrain-group' },
    h('label', { class: 'terrain-row' }, h('span', {}, 'Brush'), shadowMode)
  )

  const waterType = h('select', { title: 'The liquid to fill with (LiquidType.dbc)' })
  waterType.addEventListener('change', () => {
    editor.waterType = Number(waterType.value)
  })
  let typesListed = ''
  const waterLevel = h('input', {
    type: 'number',
    step: '0.5',
    placeholder: 'Where the stroke starts',
    title: 'The height of the surface; empty: the water where you start the stroke, else the ground there'
  })
  waterLevel.addEventListener('input', () => {
    editor.waterLevel =
      waterLevel.value.trim() === '' || Number.isNaN(Number(waterLevel.value)) ? null : Number(waterLevel.value)
    for (const b of nudges) b.disabled = editor.waterLevel === null
  })
  const nudges = [-1, -0.25, 0.25, 1].map((by) => {
    const b = h(
      'button',
      { class: 'btn', type: 'button', title: `${by < 0 ? 'Lower' : 'Raise'} the level by ${Math.abs(by)} yd` },
      `${by < 0 ? '−' : '+'}${Math.abs(by)}`
    ) as HTMLButtonElement
    b.addEventListener('click', () => {
      if (editor.waterLevel === null) return
      editor.waterLevel = Math.round((editor.waterLevel + by) * 100) / 100
      waterLevel.value = String(editor.waterLevel)
    })
    return b
  })
  const waterDepth = h('input', {
    type: 'number',
    step: '1',
    min: '0',
    max: '28',
    placeholder: 'From the ground',
    title: 'How deep filled water looks, in yards (0 clear, 28 the strongest); empty: as deep as the ground under it'
  })
  waterDepth.addEventListener('input', () => {
    const v = Number(waterDepth.value)
    editor.waterDepth = waterDepth.value.trim() === '' || Number.isNaN(v) ? null : Math.max(0, Math.min(28, v))
  })
  const waterCheck = (
    label: string,
    title: string,
    set: (on: boolean) => void
  ): { el: HTMLElement; box: HTMLInputElement } => {
    const box = h('input', { type: 'checkbox' }) as HTMLInputElement
    box.addEventListener('change', () => set(box.checked))
    return { el: h('label', { class: 'terrain-check', title }, box, h('span', {}, label)), box }
  }
  const belowGround = waterCheck(
    'Only where the ground is lower',
    'The brush leaves alone ground that is above the surface',
    (on) => (editor.waterBelowGround = on)
  )
  const fishable = waterCheck('Fishing allowed', 'Filled water can be fished in', (on) => (editor.waterFishable = on))
  const fatigue = waterCheck(
    'Deep water (fatigue)',
    'Swimming in filled water brings up the fatigue bar (the server needs new map files)',
    (on) => (editor.waterFatigue = on)
  )
  const waterBox = h(
    'div',
    { class: 'terrain-group' },
    h('label', { class: 'terrain-row' }, h('span', {}, 'Liquid'), waterType),
    h('label', { class: 'terrain-row' }, h('span', {}, 'Level'), waterLevel),
    h('div', { class: 'water-nudges' }, ...nudges),
    belowGround.el,
    h('label', { class: 'terrain-row' }, h('span', {}, 'Depth look'), waterDepth),
    fishable.el,
    fatigue.el
  )
  const stampShape = h(
    'select',
    { title: 'The shape the stamp presses in' },
    ...STAMP_SHAPES.map((s) => h('option', { value: s.id }, s.label))
  )
  const stampFile = h('input', { type: 'file', accept: 'image/*', hidden: '' })
  const stampName = h('div', { class: 'muted terrain-area-name' })
  const pickPicture = h(
    'button',
    { class: 'btn', type: 'button', title: 'Use a picture as the stamp: bright is high, dark is low' },
    fa(faImage),
    'Picture'
  )
  pickPicture.addEventListener('click', () => stampFile.click())
  stampShape.addEventListener('change', () => {
    if (stampShape.value === 'image' && !editor.stampImageName) {
      stampShape.value = editor.stampShape
      stampFile.click()
      return
    }
    editor.stampShape = stampShape.value as StampShape
  })
  stampFile.addEventListener('change', () => {
    const file = stampFile.files?.[0]
    stampFile.value = ''
    if (!file) return
    void createImageBitmap(file)
      .then((bitmap) => {
        const canvas = document.createElement('canvas')
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        const context = canvas.getContext('2d')!
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        editor.setStampImage(pixels.data, pixels.width, pixels.height, file.name)
        refresh()
      })
      .catch(() => setStatus(`${file.name} couldn't be read as a picture.`, 'error'))
  })
  const stampRotation = slider(
    'Rotation',
    0,
    359,
    1,
    () => editor.stampRotation,
    (v) => (editor.stampRotation = v),
    '°'
  )
  const stampRandom = h('input', { type: 'checkbox' })
  stampRandom.addEventListener('change', () => {
    editor.stampRandomRotation = stampRandom.checked
  })
  const stampMode = h(
    'select',
    { title: 'Press the whole shape in with each click, or let it rise while the button is held' },
    h('option', { value: 'once' }, 'Press once per click'),
    h('option', { value: 'hold' }, 'Rise while held')
  )
  stampMode.addEventListener('change', () => {
    editor.stampMode = stampMode.value as 'once' | 'hold'
    refresh()
  })
  const stampHeight = h('input', {
    type: 'number',
    step: '1',
    min: '0',
    title: 'How many yards one click raises the brightest part of the shape'
  })
  stampHeight.addEventListener('input', () => {
    const v = Number(stampHeight.value)
    if (stampHeight.value.trim() !== '' && Number.isFinite(v) && v >= 0) editor.stampHeight = v
  })
  const stampHeightRow = h('label', { class: 'terrain-row' }, h('span', {}, 'Height'), stampHeight)
  const stampBox = h(
    'div',
    { class: 'terrain-group' },
    h(
      'label',
      { class: 'terrain-row' },
      h('span', {}, 'Shape'),
      h('span', { class: 'terrain-inline' }, stampShape, pickPicture)
    ),
    stampName,
    stampFile,
    h('label', { class: 'terrain-row' }, h('span', {}, 'Mode'), stampMode),
    stampHeightRow,
    stampRotation,
    h(
      'label',
      { class: 'terrain-check', title: 'Each click or stroke turns the stamp to a random angle first' },
      stampRandom,
      h('span', {}, 'Random rotation each time')
    )
  )
  // The area: an id box and the picked area on the left, this map's areas (in their colours) on the right.
  const areaInput = h('input', {
    type: 'number',
    min: '0',
    step: '1',
    title: 'The area id to paint (AreaTable.dbc); pick one in the list on the right, or Ctrl+click the map'
  }) as HTMLInputElement
  const areaChosen = h('div', { class: 'area-chosen' })
  areaInput.addEventListener('input', () => {
    const id = Number(areaInput.value)
    if (Number.isInteger(id) && id >= 0) {
      editor.areaId = id
      refresh()
    }
  })
  const areaBox = h(
    'div',
    { class: 'terrain-group' },
    h('label', { class: 'terrain-row' }, h('span', {}, 'Area id'), areaInput),
    areaChosen
  )
  const swatch = (id: number): HTMLElement => {
    const rgb = areaColor(id)
    const el = h('span', { class: 'area-swatch' })
    // The colour the view tints the area with (data, not a theme colour).
    if (rgb) el.style.background = `rgb(${rgb.join(',')})`
    return el
  }
  const areaSearch = h('input', {
    type: 'search',
    placeholder: 'Search this map’s areas',
    title: 'Search by name or id'
  })
  const areaRows = h('div', { class: 'area-list' })
  const areaNote = h('div', { class: 'muted terrain-textures-note' })
  const areaBrowser = h(
    'div',
    { class: 'terrain-group asset-browser' },
    h('h2', {}, 'Areas of this map'),
    areaSearch,
    areaRows,
    areaNote
  )
  let areasKey = ''
  areaSearch.addEventListener('input', () => {
    areasKey = ''
    refresh()
  })
  function drawAreas(): void {
    const names = editor.areaNames
    const words = areaSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const key = `${Object.keys(names).length}|${areaSearch.value}`
    if (key !== areasKey) {
      areasKey = key
      const all = Object.entries(names)
        .map(([id, name]) => ({ id: Number(id), name }))
        .sort((a, b) => a.name.localeCompare(b.name))
      const found = all.filter((a) => words.every((w) => `${a.name} ${a.id}`.toLowerCase().includes(w)))
      areaRows.replaceChildren(
        ...found.map((a) => {
          const row = h(
            'button',
            { type: 'button', class: 'pick-row', title: `Paint ${a.name} (${a.id})` },
            swatch(a.id),
            h('span', { class: 'pick-row-name' }, a.name),
            h('span', { class: 'muted' }, String(a.id))
          )
          row.dataset.id = String(a.id)
          row.addEventListener('click', () => {
            editor.areaId = a.id
            refresh()
          })
          return row
        })
      )
      areaNote.textContent = all.length
        ? `${found.length} of ${all.length} areas`
        : 'This map has no areas in AreaTable.dbc: type an id on the left.'
    }
    for (const row of areaRows.children as HTMLCollectionOf<HTMLElement>)
      row.classList.toggle('active', Number(row.dataset.id) === editor.areaId)
  }

  const mode = h(
    'select',
    { title: 'Which way flatten may move the ground' },
    h('option', { value: 'both' }, 'Raise and lower'),
    h('option', { value: 'up' }, 'Only raise'),
    h('option', { value: 'down' }, 'Only lower')
  )
  mode.addEventListener('change', () => {
    editor.flattenMode = mode.value as 'both' | 'up' | 'down'
  })
  const target = h('input', {
    type: 'number',
    step: '0.5',
    placeholder: 'Where the stroke starts',
    title: 'The height flatten levels to; empty: the height where you start the stroke'
  })
  target.addEventListener('input', () => {
    editor.flattenTarget =
      target.value.trim() === '' || Number.isNaN(Number(target.value)) ? null : Number(target.value)
  })
  const flattenAngle = slider(
    'Slope',
    0,
    60,
    1,
    () => editor.flattenAngle,
    (v) => {
      editor.flattenAngle = v
      flattenDirection.hidden = v === 0
    },
    '°'
  )
  flattenAngle.title = 'Flatten to a ramp this steep (0: level), through the target point'
  const flattenDirection = slider(
    'Rises to',
    0,
    359,
    1,
    () => editor.flattenDirection,
    (v) => (editor.flattenDirection = v),
    '°'
  )
  flattenDirection.title = 'The compass direction the ramp rises toward (0: north, 90: east)'
  const flattenBox = h(
    'div',
    { class: 'terrain-group' },
    h('label', { class: 'terrain-row' }, h('span', {}, 'Moves'), mode),
    h('label', { class: 'terrain-row' }, h('span', {}, 'Target'), target),
    flattenAngle,
    flattenDirection
  )

  const tool = (title: string, icon: IconDefinition): HTMLButtonElement =>
    h('button', { class: 'map-tool', type: 'button', title, 'aria-label': title }, fa(icon)) as HTMLButtonElement
  const undoBtn = tool('Undo the last stroke (Ctrl+Z)', faArrowRotateLeft)
  const redoBtn = tool('Redo (Ctrl+Y)', faArrowRotateRight)
  const discardBtn = tool('Discard: drop every unsaved terrain change', faRotateLeft)
  const saveLabel = h('span', {}, 'Save')
  const saveBtn = h(
    'button',
    { class: 'btn primary edit-save', type: 'button' },
    fa(faFloppyDisk),
    saveLabel
  ) as HTMLButtonElement
  undoBtn.addEventListener('click', () => editor.undo())
  redoBtn.addEventListener('click', () => editor.redo())
  discardBtn.addEventListener('click', actions.discard)
  saveBtn.addEventListener('click', actions.save)
  const mapButton = (label: string, title: string, icon: IconDefinition, run?: () => void): HTMLElement | null => {
    if (!run) return null
    const b = tool(`${label}: ${title}`, icon)
    b.addEventListener('click', run)
    return b
  }
  const mapButtons = [
    mapButton('Add tiles…', 'New flat tiles where the map has none', faPlus, actions.addTiles),
    mapButton('Minimap…', 'Draw the in-game minimap of edited tiles', faMap, actions.minimap)
  ].filter((b): b is HTMLElement => !!b)

  const status = h('div', { class: 'terrain-status' })
  const el = h(
    'div',
    { class: 'terrain-panel panel edit-pane' },
    title,
    hint,
    effectBox.head,
    brushBox,
    sprayBox,
    limitBox,
    flattenBox,
    boxes.select,
    boxes.copy,
    stampBox,
    areaBox,
    paintBox,
    shadeBox,
    shadowBox,
    waterBox,
    boxes.waterSlope,
    effectBox.el,
    objectBox.el,
    lightBox.el,
    skyBox.el,
    paintNotice,
    status
  )
  const side = h(
    'div',
    { class: 'terrain-side panel edit-pane' },
    picker.browser,
    areaBrowser,
    boxes.textures,
    effectBox.browser,
    effectBox.tile,
    objectBox.browser,
    lightBox.colours,
    skyBox.browser,
    boxes.heights,
    boxes.chunks,
    boxes.water
  )
  const actionBar = h(
    'div',
    { class: 'edit-actions' },
    h('div', { class: 'map-toolbar-sep edit-sep' }),
    undoBtn,
    redoBtn,
    discardBtn,
    saveBtn,
    mapButtons.length ? h('div', { class: 'map-toolbar-sep edit-sep' }) : null,
    ...mapButtons
  )

  function refresh(): void {
    for (const { tool, b } of toolButtons) b.classList.toggle('active', tool.id === editor.tool)
    const current = TOOLS.find((t) => t.id === editor.tool)!
    if (titleName.textContent !== current.label) {
      titleName.textContent = current.label
      titleIcon.replaceChildren(fa(current.icon))
    }
    if (hint.dataset.tool !== current.id) {
      hint.dataset.tool = current.id
      const brush: [string, string][] =
        !editor.brushTool || editor.tool === 'effects' ? [] : [['Wheel', 'Brush size (Ctrl: strength) · [ ] too']]
      hint.replaceChildren(
        ...[...current.hint, ...brush].flatMap(([key, text]) => [h('dt', {}, key), h('dd', {}, text)])
      )
    }
    flattenBox.hidden = editor.tool !== 'flatten'
    const chunky = editor.tool === 'holes' || editor.tool === 'area' || editor.tool === 'impass'
    const stamping = editor.tool === 'stamp'
    stampBox.hidden = !stamping
    if (stamping) {
      stampShape.value = editor.stampShape
      stampName.textContent = editor.stampShape === 'image' ? editor.stampImageName : ''
      stampName.hidden = editor.stampShape !== 'image'
      stampMode.value = editor.stampMode
      stampHeightRow.hidden = editor.stampMode !== 'once'
      if (document.activeElement !== stampHeight) stampHeight.value = String(editor.stampHeight)
      stampRandom.checked = editor.stampRandomRotation
    }
    areaBox.hidden = editor.tool !== 'area'
    paintBox.hidden = editor.tool !== 'paint'
    if (editor.tool === 'paint') {
      picker.refresh()
      replace.checked = editor.paintReplace
      paintNotice.textContent = editor.paintNotice
      paintNotice.hidden = !editor.paintNotice
    } else paintNotice.hidden = true
    const growing = editor.tool === 'effects'
    effectBox.head.hidden = effectBox.el.hidden = effectBox.browser.hidden = effectBox.tile.hidden = !growing
    if (growing) effectBox.refresh()
    shadeBox.hidden = editor.tool !== 'shade'
    shadowBox.hidden = editor.tool !== 'shadow'
    waterBox.hidden = editor.tool !== 'water'
    sprayBox.hidden = editor.tool !== 'paint'
    spray.checked = editor.paintSpray
    sprayRate.hidden = spraySize.hidden = !editor.paintSpray
    limitBox.hidden = editor.tool !== 'paint'
    slopeMin.hidden = slopeMax.hidden = !limit.slope
    heightMin.hidden = heightMax.hidden = !limit.height
    flattenDirection.hidden = editor.flattenAngle === 0
    boxes.refresh()
    objectBox.el.hidden = editor.tool !== 'objects'
    brushBox.hidden = !editor.brushTool
    skyBox.el.hidden = skyBox.browser.hidden = editor.tool !== 'sky'
    if (editor.tool === 'sky') skyBox.refresh()
    lightBox.el.hidden = editor.tool !== 'light'
    lightBox.colours.hidden = editor.tool !== 'light'
    objectBox.browser.hidden = editor.tool !== 'objects'
    picker.browser.hidden = editor.tool !== 'paint'
    if (editor.tool === 'light') lightBox.refresh()
    if (editor.tool === 'objects') objectBox.refresh()
    // The right panel shows when the tool has something there.
    side.hidden = ![...side.children].some((c) => !(c as HTMLElement).hidden)
    if (document.activeElement !== shadeColor) shadeColor.value = editor.shadeColor
    shadowMode.value = editor.shadowMode
    if (editor.tool === 'water') {
      const names = editor.liquidNames
      const key = Object.keys(names).join(',')
      if (key !== typesListed) {
        typesListed = key
        waterType.replaceChildren(
          ...Object.entries(names).map(([id, name]) => h('option', { value: id }, `${name || 'Liquid'} (${id})`))
        )
      }
      waterType.value = String(editor.liquidType)
      // While typing, the box keeps what is typed ("-", "4.") unless the level was picked on the map meanwhile.
      const typed =
        waterLevel.value.trim() === '' || Number.isNaN(Number(waterLevel.value)) ? null : Number(waterLevel.value)
      if (document.activeElement !== waterLevel || typed !== editor.waterLevel)
        waterLevel.value = editor.waterLevel === null ? '' : String(editor.waterLevel)
      for (const b of nudges) b.disabled = editor.waterLevel === null
      if (document.activeElement !== waterDepth) waterDepth.value = String(editor.waterDepth ?? '')
      belowGround.box.checked = editor.waterBelowGround
      fishable.box.checked = editor.waterFishable
      fatigue.box.checked = editor.waterFatigue
    }
    const lighting = editor.tool === 'shade' || editor.tool === 'shadow' || editor.tool === 'water'
    speed.hidden = chunky || editor.tool === 'paint' || lighting || (stamping && editor.stampMode === 'once')
    flow.hidden = editor.tool !== 'paint' && editor.tool !== 'shade'
    falloffRow.hidden = chunky || stamping || editor.tool === 'shadow' || editor.tool === 'water'
    hardness.hidden = falloffRow.hidden || editor.tool === 'copy'
    if (editor.tool === 'select') speed.hidden = falloffRow.hidden = hardness.hidden = true
    if (editor.tool === 'copy') speed.hidden = true
    if (growing) speed.hidden = falloffRow.hidden = hardness.hidden = true
    areaBrowser.hidden = editor.tool !== 'area'
    if (editor.tool === 'area') {
      drawAreas()
      if (document.activeElement !== areaInput) areaInput.value = String(editor.areaId)
      const name = editor.areaNames[editor.areaId]
      if (areaChosen.dataset.key !== `${editor.areaId}|${name}`) {
        areaChosen.dataset.key = `${editor.areaId}|${name}`
        areaChosen.replaceChildren(
          swatch(editor.areaId),
          h(
            'span',
            {},
            editor.areaId
              ? (name ?? `Area ${editor.areaId} (not one of this map’s)`)
              : 'No area (0): pick one on the right, or Ctrl+click the map'
          )
        )
      }
    }
    target.value = editor.flattenTarget === null ? '' : String(editor.flattenTarget)
    for (const row of [
      radius,
      speed,
      flow,
      stampRotation,
      hardness,
      sprayRate,
      spraySize,
      flattenAngle,
      flattenDirection,
      ...boxes.sliders
    ])
      (row as HTMLElement & { show?: () => void }).show?.()
    const changes = editor.changeCount
    const tiles = editor.dirtyTiles.length
    saveLabel.textContent = changes ? `Save (${changes})` : 'Save'
    saveBtn.title = changes
      ? `${plural(changes, 'unsaved change')} in ${plural(tiles, 'tile')}: write the edited tiles to the Maps export folder (Ctrl+S)`
      : 'No unsaved terrain changes'
    undoBtn.disabled = !editor.canUndo || editor.busy
    redoBtn.disabled = !editor.canRedo || editor.busy
    discardBtn.disabled = !changes || editor.busy
    saveBtn.disabled = !changes || editor.busy
  }
  refresh()

  function setStatus(text: string, kind: 'ok' | 'error' | 'busy' | ''): void {
    if (kind === 'error') noteShown(text, 'info')
    status.textContent = text
    status.dataset.kind = kind
    status.hidden = !text
  }

  return { el, strip, side, actions: actionBar, refresh, setStatus }
}
