import type { LightPresetGroup } from '@shared/light-presets'
import { sampleParams, sunDirection, toBandTime } from '@shared/light'
import type { LightPreset, SkyModel } from '@shared/world-edit'
import { errorMessage, h } from '../../lib/dom'
import { assetTabs } from './asset-list'
import { modelThumb } from './object-panel'
import type { TerrainEditor } from './terrain-editor'

/**
 * The Lights tool's presets: a card each with a small landscape (sky or sky model, hills, water) lit by the preset at
 * the time of day shown. A click gives the selected light, or the whole map when none is, that lighting.
 */

let clientPresets: Promise<LightPreset[]> | null = null

const WIDTH = 104
const HEIGHT = 52
const HORIZON = 30

type Rgb = [number, number, number]
const css = (c: Rgb): string => `rgb(${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(' ')})`
const mix = (a: Rgb, b: Rgb, k: number): Rgb => [0, 1, 2].map((i) => a[i]! * (1 - k) + b[i]! * k) as Rgb

/** Grass and earth under the preset's light: a far range in the fog, a near hill and water. */
function drawLandscape(canvas: HTMLCanvasElement, preset: LightPreset, minutes: number, withSky: boolean): void {
  const light = sampleParams(preset.look, toBandTime(minutes))
  const c = canvas.getContext('2d')!
  c.clearRect(0, 0, WIDTH, HEIGHT)
  if (!withSky) {
    const sky = c.createLinearGradient(0, 0, 0, HORIZON)
    light.sky.forEach((color, i) => sky.addColorStop(i / 4, css(color)))
    c.fillStyle = sky
    c.fillRect(0, 0, WIDTH, HEIGHT)
  }
  const sun = Math.max(0, -sunDirection(minutes)[1])
  const lit = (albedo: Rgb, facing: number): Rgb =>
    albedo.map((a, i) => a * (light.ambient[i]! + light.diffuse[i]! * facing)) as Rgb
  const hill = (color: string, points: [number, number][]): void => {
    c.fillStyle = color
    c.beginPath()
    c.moveTo(0, HEIGHT)
    for (const [x, y] of points) c.lineTo(x, y)
    c.lineTo(WIDTH, HEIGHT)
    c.fill()
  }
  const grass: Rgb = [0.5, 0.55, 0.36]
  const far = mix(lit(grass, sun), light.fog, 0.75)
  const range: [number, number][] = [
    [0, 26],
    [14, 21],
    [26, 26],
    [44, 18],
    [62, 27],
    [80, 22],
    [WIDTH, 28]
  ]
  hill(css(far), range)
  hill(css(mix(lit(grass, sun), light.fog, 0.35)), [
    [0, 31],
    [30, 33],
    [60, 30],
    [WIDTH, 34]
  ])
  c.fillStyle = css(mix(light.riverFar, light.riverClose, 0.5))
  c.fillRect(0, 38, WIDTH, 5)
  hill(css(lit(grass, sun)), [
    [0, 37],
    [22, 40],
    [48, 43],
    [WIDTH, 42]
  ])
  hill(css(lit([0.42, 0.32, 0.22], sun * 0.6)), [
    [0, 47],
    [40, 50],
    [WIDTH, HEIGHT]
  ])
}

export function createLightPresets(editor: TerrainEditor, time: () => number): { el: HTMLElement; refresh(): void } {
  const lights = editor.lights
  let group: LightPresetGroup = 'day'
  let all: LightPreset[] = []
  let state: 'none' | 'loading' | 'ready' = 'none'
  let made = ''
  let drawn = ''
  let cards: { preset: LightPreset; el: HTMLElement; canvas: HTMLCanvasElement }[] = []

  const grid = h('div', { class: 'light-presets' })
  const elsewhere = h('div', { class: 'terrain-area-name sky-elsewhere' })
  const note = h('div', { class: 'muted terrain-area-name' })
  const withSky = h('input', { type: 'checkbox' }) as HTMLInputElement
  withSky.checked = true
  withSky.addEventListener('change', refresh)
  const tabs = assetTabs<LightPresetGroup>(
    [
      { id: 'day', label: 'Day', title: 'Bright, natural zones' },
      { id: 'dark', label: 'Dark', title: 'Gloomy and spooky zones' },
      { id: 'colour', label: 'One colour', title: 'Skies that are mostly a single colour' },
      { id: 'worlds', label: 'Exotic', title: 'Outland, Northrend and dungeon skies' }
    ],
    () => group,
    (id) => {
      group = id
      refresh()
    }
  )
  const el = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Presets'),
    tabs.el,
    grid,
    h(
      'label',
      {
        class: 'terrain-check',
        title: 'On: the light also gets the preset’s sky model (or none, when it has none). Off: it keeps its own.'
      },
      withSky,
      h('span', {}, 'Use its skybox too')
    ),
    note,
    elsewhere
  )

  /** The sky model that hides the preset's sky colours, if it comes with one (flag 2: it is drawn over them). */
  const skyOf = (preset: LightPreset): SkyModel | null => {
    const sky = withSky.checked ? preset.skies[preset.params[0]!] : null
    return sky && !(sky.flags & 2) ? sky : null
  }

  function load(): void {
    if (state !== 'none') return
    state = 'loading'
    clientPresets ??= window.api.world.lightPresets()
    clientPresets
      .then((list) => {
        all = list
        state = 'ready'
        refresh()
      })
      .catch((err: unknown) => {
        clientPresets = null
        note.textContent = `The presets couldn’t be read: ${errorMessage(err)}`
      })
  }

  function refresh(): void {
    load()
    if (state !== 'ready') return
    const key = `${group}|${withSky.checked}`
    if (key !== made) {
      made = key
      drawn = ''
      cards = all
        .filter((p) => p.group === group)
        .map((preset) => {
          const sky = skyOf(preset)
          const slot = h('div', { class: 'light-preset-sky' })
          const canvas = h('canvas', { width: String(WIDTH), height: String(HEIGHT) }) as HTMLCanvasElement
          const card = h(
            'button',
            { type: 'button', class: 'light-preset', title: `${preset.name}: ${preset.about}` },
            h('div', { class: 'light-preset-picture' }, slot, canvas),
            h('span', { class: 'light-preset-name' }, preset.name)
          )
          if (sky) modelThumb(sky.path, slot, () => made === key && card.isConnected, 'sky')
          card.addEventListener('click', () => lights.applyPreset(preset, withSky.checked))
          return { preset, el: card, canvas }
        })
      grid.replaceChildren(...cards.map((c) => c.el))
    }
    const minutes = Math.round(time() / 5) * 5
    if (`${minutes}` !== drawn) {
      drawn = `${minutes}`
      for (const { preset, canvas } of cards) drawLandscape(canvas, preset, minutes, !!skyOf(preset))
    }
    for (const card of cards) card.el.classList.toggle('active', lights.hasPreset(card.preset))
    const light = lights.lights[lights.selected]
    const target = !light || light.global ? 'the whole map' : light.id ? `light ${light.id}` : 'the new light'
    elsewhere.textContent = lights.outOfView
    elsewhere.hidden = !elsewhere.textContent
    note.textContent = `A click lights ${target} like that zone. Change its colours below afterwards.`
  }
  return { el, refresh }
}
