import { faDisplay } from '@fortawesome/free-solid-svg-icons'
import {
  GRAPHICS_LIMITS,
  GRAPHICS_PRESETS,
  presetOf,
  wholeGraphics,
  type GraphicsPreset,
  type GraphicsSettings
} from '@shared/graphics'
import type { MapViewSettings } from '@shared/settings'
import { h } from '../../lib/dom'
import { openModal } from '../modal'

/** The part of the Editor's settings this window changes. */
export type GraphicsChoice = Pick<MapViewSettings, 'viewDistance' | 'graphics' | 'customGraphics'>

type Key = 'viewDistance' | keyof GraphicsSettings

interface Row {
  key: Key
  label: string
  title: string
  show: (value: number) => string
  /** A slider's step, or the choices of a setting that has only a few. */
  step?: number
  stops?: number[]
}

const yards = (value: number): string => `${value} yd`
const percent = (value: number): string => `${value}%`

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: 'Distance',
    rows: [
      {
        key: 'viewDistance',
        label: 'View distance',
        title: 'How far the ground, water and buildings are loaded and drawn. Costs the most of all settings.',
        step: 250,
        show: yards
      },
      {
        key: 'modelDistance',
        label: 'Models',
        title: 'How far away trees, rocks, objects and buildings are still drawn (small things vanish sooner).',
        step: 10,
        show: percent
      },
      {
        key: 'creatureDistance',
        label: 'Creatures',
        title: 'The furthest creatures are drawn.',
        step: 10,
        show: yards
      },
      {
        key: 'terrainDetail',
        label: 'Ground detail',
        title: 'How far away the ground keeps its full shape before it is drawn more simply.',
        step: 25,
        show: percent
      }
    ]
  },
  {
    title: 'Detail',
    rows: [
      {
        key: 'grassDistance',
        label: 'Grass distance',
        title: 'How far grass and flowers reach (with the Ground effects layer on).',
        step: 10,
        show: yards
      },
      {
        key: 'grassDensity',
        label: 'Grass density',
        title: 'How thick grass and flowers grow (with the Ground effects layer on).',
        step: 5,
        show: percent
      },
      {
        key: 'effects',
        label: 'Particles',
        title: 'How many fires, smokes and magic glows run at once.',
        step: 5,
        show: (value) => (value ? percent(value) : 'Off')
      },
      {
        key: 'walkers',
        label: 'Moving creatures',
        title: 'How many creatures walk their paths at once, the nearest first. The others stand still.',
        step: 5,
        show: (value) => (value ? String(value) : 'None')
      }
    ]
  },
  {
    title: 'Picture',
    rows: [
      {
        key: 'resolution',
        label: 'Resolution',
        title:
          'Lower draws fewer pixels: blurrier, but much faster on a weak graphics card. Over 100% draws more than the ' +
          'screen has, for smoother edges: 200% is four times the work.',
        step: 5,
        show: percent
      },
      {
        key: 'textureFilter',
        label: 'Texture sharpness',
        title: 'Keeps textures sharp where you look along them, such as the ground far away (anisotropic filtering).',
        stops: [1, 2, 4, 8, 16],
        show: (value) => (value > 1 ? `${value}×` : 'Off')
      },
      {
        key: 'frameLimit',
        label: 'Frame limit',
        title:
          'The most frames drawn each second while you move. A limit keeps the graphics card cooler and quieter. ' +
          'Presets leave it as it is.',
        stops: [30, 60, 90, 120, 144, 240, 0],
        show: (value) => (value ? `${value} fps` : 'None')
      }
    ]
  }
]

const VIEW_DISTANCE = { min: 500, max: 8000 }
const CUSTOM = GRAPHICS_PRESETS.length
const CUSTOM_ABOUT = 'Your own settings. They are kept when you try a preset.'
/** The view takes a change this long after the last one, so dragging a slider doesn't load the map at every step (ms). */
const APPLY_DELAY = 150

/** The Graphics window: a slider through the presets, and every setting on its own. `apply` gets each change. */
export function openGraphicsDialog(start: GraphicsChoice, apply: (choice: GraphicsChoice) => void): void {
  let choice = start
  const found = presetOf(start.viewDistance, start.graphics)
  let level = found < 0 ? CUSTOM : found

  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = (): void => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    apply(choice)
  }
  const changed = (): void => {
    clearTimeout(timer)
    timer = setTimeout(flush, APPLY_DELAY)
    show()
  }

  // ── Presets ──
  const names = [...GRAPHICS_PRESETS.map((p) => p.name), 'Custom']
  const slider = h('input', {
    type: 'range',
    class: 'graphics-level',
    min: '0',
    max: String(CUSTOM),
    step: '1',
    'aria-label': 'Graphics preset'
  })
  const labels = names.map((name, i) => {
    const button = h('button', { type: 'button', class: 'graphics-stop' }, name)
    button.addEventListener('click', () => pick(i))
    return button
  })
  const about = h('p', { class: 'graphics-about muted' })
  slider.addEventListener('input', () => pick(Number(slider.value)))

  /** The settings now, to keep as the user's own. */
  function own(): GraphicsPreset {
    const { frameLimit: _, ...graphics } = choice.graphics
    return { viewDistance: choice.viewDistance, ...graphics }
  }

  function pick(to: number): void {
    if (to === level) return
    if (level === CUSTOM) choice = { ...choice, customGraphics: own() }
    level = to
    // The user's own settings come back with Custom; without any, it starts from the preset that was on.
    const { viewDistance = choice.viewDistance, ...graphics } = GRAPHICS_PRESETS[to]?.values ?? choice.customGraphics
    choice = { ...choice, viewDistance, graphics: wholeGraphics({ ...choice.graphics, ...graphics }) }
    changed()
  }

  // ── Settings ──
  const value = (key: Key): number => (key === 'viewDistance' ? choice.viewDistance : choice.graphics[key])

  function set(key: Key, to: number): void {
    if (to === value(key)) return
    choice =
      key === 'viewDistance'
        ? { ...choice, viewDistance: to }
        : { ...choice, graphics: { ...choice.graphics, [key]: to } }
    if (key !== 'frameLimit') {
      level = CUSTOM
      choice = { ...choice, customGraphics: own() }
    }
    changed()
  }

  const updates: (() => void)[] = []
  const groups = GROUPS.map(({ title, rows }) =>
    h(
      'section',
      { class: 'graphics-group' },
      h('h3', {}, title),
      ...rows.map((row) => {
        const { key, stops } = row
        const { min, max } = key === 'viewDistance' ? VIEW_DISTANCE : GRAPHICS_LIMITS[key]
        const input = h('input', {
          type: 'range',
          class: 'terrain-slider',
          min: String(stops ? 0 : min),
          max: String(stops ? stops.length - 1 : max),
          step: String(stops ? 1 : row.step)
        })
        const shown = h('output', { class: 'graphics-value' })
        input.addEventListener('input', () => set(key, stops ? stops[Number(input.value)]! : Number(input.value)))
        updates.push(() => {
          const now = value(key)
          input.value = String(stops ? Math.max(0, stops.indexOf(now)) : now)
          shown.textContent = row.show(now)
        })
        return h('label', { class: 'graphics-row', title: row.title }, h('span', {}, row.label), input, shown)
      })
    )
  )

  function show(): void {
    slider.value = String(level)
    slider.setAttribute('aria-valuetext', names[level]!)
    labels.forEach((label, i) => label.classList.toggle('active', i === level))
    about.textContent = GRAPHICS_PRESETS[level]?.about ?? CUSTOM_ABOUT
    updates.forEach((update) => update())
  }
  show()

  openModal({
    title: 'Graphics',
    icon: faDisplay,
    width: 440,
    className: 'graphics-overlay',
    body: h(
      'div',
      { class: 'graphics-dialog' },
      h('div', { class: 'graphics-presets' }, slider, h('div', { class: 'graphics-stops' }, ...labels), about),
      ...groups
    ),
    buttons: [{ label: 'Done', kind: 'primary', onClick: flush }],
    onCancel: flush
  })
}
