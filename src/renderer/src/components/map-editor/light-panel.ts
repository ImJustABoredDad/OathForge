import {
  faArrowsRotate,
  faArrowsUpDownLeftRight,
  faClone,
  faFloppyDisk,
  faLocationCrosshairs,
  faPlus,
  faTrashCan,
  faXmark
} from '@fortawesome/free-solid-svg-icons'
import { confirmModal } from '../modal'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { bandColorAt, LIGHT_BANDS, MAIN_BANDS } from './light-editor'
import { createLightPresets } from './light-presets'
import type { TerrainEditor } from './terrain-editor'

/**
 * The Lights tool's panels. Left: the map's lights, nearest first (click one; the global light colours everywhere no
 * local light reaches), Add and Move (then click the map), the selected light's radius and fade, Save. Right: the
 * presets (Blizzard's zone lights, light-presets.ts) and its colours over the day, a strip each: pick a colour to set it at the time of day shown, click a strip to go to that
 * time. The rest (exact position, radii in yards, the LightParams id) is under "Exact values".
 */

export interface LightBox {
  /** The light list, the selected light's size, Save and Reload (the left panel). */
  el: HTMLElement
  /** The presets, and the selected light's colours over the day (the right panel). */
  colours: HTMLElement
  refresh(): void
}

/** The view's time of day (minutes since midnight), read and set (the page keeps its clock in step). */
export interface LightTime {
  get(): number
  set(minutes: number): void
}

type Slider = (
  label: string,
  min: number,
  max: number,
  step: number,
  get: () => number,
  set: (v: number) => void,
  unit: string
) => HTMLElement

const clock = (minutes: number): string => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}
const hex = (c: number): string => `#${(c & 0xffffff).toString(16).padStart(6, '0')}`

const STRIP_WIDTH = 180

/**
 * The map's lights, nearest first; a click selects one, a double-click flies there. With `wholeMap` the global light
 * goes by that name, and has its row even when the map has none yet.
 */
export function createLightList(editor: TerrainEditor, wholeMap?: string): { el: HTMLElement; refresh(): void } {
  const lights = editor.lights
  const el = h('div', { class: 'light-list' })
  let listed = ''
  const nameOf = (l: (typeof lights.lights)[number] | undefined): string =>
    !l || l.global ? (wholeMap ?? 'Global light') : l.id ? `Light ${l.id}` : 'New light'
  function draw(here: ReturnType<TerrainEditor['groundAhead']>): void {
    const away = (i: number): number => {
      const l = lights.lights[i]
      return !l || l.global || !here ? -1 : Math.hypot(l.position[0] - here.x, l.position[2] - here.z)
    }
    const order = lights.lights.map((_, i) => i).sort((a, b) => away(a) - away(b))
    if (wholeMap && !lights.lights.some((l) => l.global)) order.unshift(-1)
    el.replaceChildren(
      ...order.map((i) => {
        const l = lights.lights[i]
        const d = away(i)
        const everywhere = !l || l.global
        const row = h(
          'button',
          {
            type: 'button',
            class: 'pick-row',
            title: everywhere ? 'The map’s global light' : 'Double-click to go there'
          },
          h('span', { class: 'pick-row-name' }, nameOf(l)),
          h(
            'span',
            { class: 'muted' },
            everywhere
              ? 'everywhere'
              : `${Math.round(l.outer)} yd${d >= 0 ? ` · ${d < 1000 ? `${Math.round(d)} yd away` : `${(d / 1000).toFixed(1)} km away`}` : ''}`
          )
        )
        row.dataset.index = String(i)
        row.addEventListener('click', () => lights.select(i))
        row.addEventListener('dblclick', () => lights.goTo(i))
        return row
      })
    )
  }
  function refresh(): void {
    if (editor.mapId !== lights.mapId && !lights.loading) void lights.load()
    const here = editor.groundAhead()
    const key = `${lights.lights.map((l) => `${l.id}:${Math.round(l.outer)}:${Math.round(l.position[0])}`).join('|')}|${here ? `${Math.round(here.x / 50)},${Math.round(here.z / 50)}` : ''}`
    if (key !== listed) {
      listed = key
      draw(here)
    }
    for (const row of el.children as HTMLCollectionOf<HTMLElement>) {
      const active = Number(row.dataset.index) === lights.selected
      if (active !== row.classList.contains('active')) {
        row.classList.toggle('active', active)
        if (active) row.scrollIntoView({ block: 'nearest' })
      }
    }
  }
  return { el, refresh }
}

/** Saves the lights and skies (asks first when the export folder is the DBC folder). False: not saved. */
export async function saveLights(editor: TerrainEditor): Promise<boolean> {
  const lights = editor.lights
  let write = false
  if (lights.dbcIsSource) {
    write = await confirmModal({
      title: 'Save Lights',
      message: `The DBC export folder is the DBC folder (${lights.dbcFolder}). Write the light files there?`,
      confirmLabel: 'Write them'
    })
    if (!write) return false
  }
  try {
    editor.setStatus('Saving the lights…', 'busy')
    const files = await lights.save(write)
    if (files)
      editor.setStatus(`Saved ${files.map((f) => f.split('\\').pop()).join(', ')} to ${lights.dbcFolder}.`, 'ok')
    return true
  } catch (err) {
    editor.setStatus(errorMessage(err), 'error')
    return false
  }
}

/** Reads the lights and skies again (asks first when there are unsaved changes). */
export async function reloadLights(editor: TerrainEditor): Promise<void> {
  if (
    editor.lights.dirty &&
    !(await confirmModal({
      title: 'Reload Lights',
      message: 'Drop the unsaved light and skybox changes and read them again?',
      confirmLabel: 'Reload',
      danger: true
    }))
  )
    return
  await editor.lights.load()
}

export function createLightBox(editor: TerrainEditor, slider: Slider, time: LightTime): LightBox {
  const lights = editor.lights
  const light = () => lights.lights[lights.selected]
  const button = (label: string, title: string, icon: Parameters<typeof fa>[0], kind = ''): HTMLButtonElement =>
    h('button', { class: `btn ${kind}`.trim(), type: 'button', title }, fa(icon), label) as HTMLButtonElement

  // ── The list ─────────────────────────────────────────────────────
  const list = createLightList(editor, 'Global light')

  const add = button('Add', 'Add a light: then click the map where it goes', faPlus)
  add.addEventListener('click', () => {
    lights.placing = lights.placing === 'add' ? null : 'add'
    refresh()
  })
  const move = button(
    'Move',
    'Move the selected light: then click the map where it goes (Shift+click does it at once)',
    faArrowsUpDownLeftRight
  )
  move.addEventListener('click', () => {
    lights.placing = lights.placing === 'move' ? null : 'move'
    refresh()
  })
  const goTo = button('Go to', 'Fly the camera to the selected light', faLocationCrosshairs)
  goTo.addEventListener('click', () => lights.goTo())
  const remove = button('Delete', 'Delete the selected light', faTrashCan, 'danger')
  remove.addEventListener('click', () => lights.remove())
  const placingNote = h('div', { class: 'terrain-status', 'data-kind': 'busy' })

  // ── The selected light ───────────────────────────────────────────
  const name = h('div', { class: 'object-selected-name' })
  const about = h('div', { class: 'muted terrain-area-name' })
  const radius = slider(
    'Radius',
    5,
    3000,
    1,
    () => Math.round(light()?.outer ?? 0),
    (v) => {
      const l = light()
      if (!l) return
      const fade = l.outer > 0 ? 1 - l.inner / l.outer : 0.5
      lights.change(() => {
        l.outer = v
        l.inner = Math.round(v * (1 - fade) * 10) / 10
      })
    },
    'yd'
  )
  radius.title = 'How far the light reaches'
  const fade = slider(
    'Fade',
    0,
    100,
    1,
    () => {
      const l = light()
      return l && l.outer > 0 ? Math.round((1 - l.inner / l.outer) * 100) : 0
    },
    (v) => {
      const l = light()
      if (l) lights.change(() => (l.inner = Math.round(l.outer * (1 - v / 100) * 10) / 10))
    },
    '%'
  )
  fade.title = 'How much of the radius it fades out over (0: full strength to the edge)'

  // Exact values.
  const number = (title: string, step = '1'): HTMLInputElement =>
    h('input', { type: 'number', step, title, 'aria-label': title }) as HTMLInputElement
  const posX = number('Map X (yards)')
  const posY = number('Map Y (yards)')
  const posZ = number('Height (yards)')
  const inner = number('Full strength within this many yards')
  const outer = number('Gone at this many yards')
  const params = number('LightParams id: the colour set it uses in clear weather')
  const onChange = (input: HTMLInputElement, set: (v: number) => void): void =>
    input.addEventListener('change', () => {
      const v = Number(input.value)
      if (input.value.trim() !== '' && Number.isFinite(v) && light()) lights.change(() => set(v))
    })
  // Map coordinates (X north, Y west, Z up) ↔ render (−Y, Z, −X).
  onChange(posX, (v) => (light()!.position[2] = -v))
  onChange(posY, (v) => (light()!.position[0] = -v))
  onChange(posZ, (v) => (light()!.position[1] = v))
  onChange(inner, (v) => (light()!.inner = Math.max(0, Math.min(v, light()!.outer))))
  onChange(outer, (v) => (light()!.outer = Math.max(light()!.inner, v)))
  onChange(params, (v) => {
    light()!.params[0] = Math.max(0, Math.round(v))
    void lights.ensureBands(light()!.params[0]!)
  })
  const exactPlace = h(
    'div',
    { class: 'terrain-group' },
    h(
      'div',
      { class: 'terrain-row object-triple' },
      h('span', {}, 'Position'),
      h('span', { class: 'object-inputs' }, posX, posY, posZ)
    ),
    h(
      'div',
      { class: 'terrain-row object-triple' },
      h('span', {}, 'Inner and outer radius (yd)'),
      h('span', { class: 'object-inputs light-radii' }, inner, outer)
    )
  )
  const exact = h(
    'details',
    { class: 'light-exact' },
    h('summary', {}, 'Exact values'),
    h(
      'div',
      { class: 'terrain-group' },
      exactPlace,
      h('label', { class: 'terrain-row' }, h('span', {}, 'Colour set'), params)
    )
  )
  const sizeBox = h('div', { class: 'terrain-group' }, radius, fade)
  const selectedBox = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Selected'),
    name,
    about,
    h('div', { class: 'terrain-actions object-actions' }, move, goTo),
    sizeBox,
    exact
  )

  // ── Save ─────────────────────────────────────────────────────────
  const save = button('Save lights', 'Write the light files to the DBC export folder', faFloppyDisk, 'primary')
  save.addEventListener('click', () => void saveLights(editor))
  const reload = h(
    'button',
    { class: 'btn', type: 'button', title: 'Read the lights again (drops unsaved light changes)' },
    fa(faArrowsRotate)
  )
  reload.addEventListener('click', () => void reloadLights(editor))
  const unsaved = h('div', { class: 'muted terrain-area-name' })

  const el = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Lights on this map'),
    list.el,
    h('div', { class: 'terrain-actions object-actions' }, add, remove),
    placingNote,
    selectedBox,
    h('div', { class: 'light-save' }, save, reload),
    unsaved
  )

  // ── Colours over the day ─────────────────────────────────────────
  const presets = createLightPresets(editor, () => time.get())
  const timeRange = h('input', {
    type: 'range',
    min: '0',
    max: '1439',
    step: '5',
    class: 'terrain-slider'
  }) as HTMLInputElement
  const timeLabel = h('span', { class: 'light-time' })
  timeRange.addEventListener('input', () => {
    time.set(Number(timeRange.value))
    drawColours()
  })
  const shared = h('div', { class: 'muted terrain-area-name' })
  const own = button('Own colours', 'Give this light a copy of the colours, so a change shows only on it', faClone)
  own.addEventListener('click', () => lights.ownColours())
  const sharedBox = h('div', { class: 'terrain-group' }, shared, own)
  const showAll = h('input', { type: 'checkbox' }) as HTMLInputElement
  showAll.addEventListener('change', () => {
    rowsKey = ''
    drawColours()
  })
  const rows = h('div', { class: 'light-colours' })
  let rowsKey = ''
  const colourRows: { band: number; strip: HTMLCanvasElement; swatch: HTMLInputElement; clear: HTMLButtonElement }[] =
    []

  function makeRows(): void {
    const bands = showAll.checked ? LIGHT_BANDS.map((_, i) => i) : MAIN_BANDS
    colourRows.length = 0
    rows.replaceChildren(
      ...bands.map((band) => {
        const strip = h('canvas', {
          class: 'light-strip',
          width: String(STRIP_WIDTH),
          height: '18',
          title: 'Its colour over the day (ticks: the set colours). Click to go to that time.'
        }) as HTMLCanvasElement
        strip.addEventListener('pointerdown', (e) => {
          const rect = strip.getBoundingClientRect()
          const at = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
          time.set(Math.round((at * 1440) / 5) * 5)
          drawColours()
        })
        const swatch = h('input', { type: 'color', title: 'Its colour at this time of day' }) as HTMLInputElement
        swatch.addEventListener('input', () =>
          lights.setColorAt(band, Math.round(time.get() * 2), Number.parseInt(swatch.value.slice(1), 16))
        )
        const clear = h(
          'button',
          { class: 'icon-btn small', type: 'button', title: 'Take away the colour set at this time (it blends again)' },
          fa(faXmark)
        ) as HTMLButtonElement
        clear.addEventListener('click', () => lights.removeKeyAt(band, Math.round(time.get() * 2)))
        colourRows.push({ band, strip, swatch, clear })
        return h(
          'div',
          { class: 'light-colour' },
          h('span', { class: 'light-colour-name' }, LIGHT_BANDS[band]!),
          strip,
          swatch,
          clear
        )
      })
    )
  }

  function drawColours(): void {
    presets.refresh()
    const minutes = time.get()
    if (document.activeElement !== timeRange) timeRange.value = String(Math.round(minutes))
    timeLabel.textContent = clock(minutes)
    const key = `${showAll.checked}`
    if (key !== rowsKey) {
      rowsKey = key
      makeRows()
    }
    const t = Math.round(minutes * 2)
    for (const { band, strip, swatch, clear } of colourRows) {
      const b = lights.selectedBand(band)
      const context = strip.getContext('2d')!
      context.clearRect(0, 0, strip.width, strip.height)
      if (!b || !b.times.length) {
        swatch.disabled = clear.disabled = true
        continue
      }
      for (let x = 0; x < strip.width; x++) {
        context.fillStyle = hex(bandColorAt(b, (x / strip.width) * 2880))
        context.fillRect(x, 0, 1, 14)
      }
      // Ticks where colours are set, and the time shown.
      context.fillStyle = '#888'
      for (const k of b.times) context.fillRect(Math.round((k / 2880) * strip.width), 14, 1, 4)
      const at = Math.round((t / 2880) * strip.width)
      context.fillStyle = '#000'
      context.fillRect(at - 1, 0, 3, 18)
      context.fillStyle = '#fff'
      context.fillRect(at, 0, 1, 18)
      swatch.disabled = false
      if (document.activeElement !== swatch) swatch.value = hex(bandColorAt(b, t))
      clear.disabled = lights.keyAt(band, t) < 0 || b.times.length <= 1
    }
  }

  const strips = h(
    'div',
    { class: 'terrain-group' },
    sharedBox,
    rows,
    h('label', { class: 'terrain-check' }, showAll, h('span', {}, 'Show all 18 colours')),
    h(
      'p',
      { class: 'muted terrain-hint' },
      'Pick a colour to set it at the time shown; it blends into the colours set before and after. Click a strip to go to that time.'
    )
  )
  const colours = h(
    'div',
    { class: 'terrain-group' },
    presets.el,
    h('h2', {}, 'Colours'),
    h('div', { class: 'terrain-row' }, h('span', {}, 'Time'), timeRange, timeLabel),
    strips
  )

  function refresh(): void {
    list.refresh()
    const l = light()
    add.classList.toggle('primary', lights.placing === 'add')
    move.classList.toggle('primary', lights.placing === 'move')
    placingNote.textContent =
      lights.placing === 'add'
        ? 'Click the map where the new light goes.'
        : lights.placing === 'move'
          ? 'Click the map where the light goes.'
          : ''
    placingNote.hidden = !lights.placing
    remove.disabled = !l || l.global
    selectedBox.hidden = !l
    save.disabled = !lights.dirty
    unsaved.textContent = lights.loading
      ? 'Reading the lights…'
      : lights.dirty
        ? 'Unsaved light changes (they show in the view already; Ctrl+Z undoes them).'
        : 'Click a light’s circle on the map to select it.'
    strips.hidden = !l
    if (!l) return drawColours()
    name.textContent = l.global ? 'Global light' : l.id ? `Light ${l.id}` : 'New light (not saved)'
    about.textContent = l.global
      ? 'Colours the whole map wherever no local light reaches.'
      : 'Full strength in the middle, fading out toward the edge.'
    move.disabled = goTo.disabled = l.global
    sizeBox.hidden = exactPlace.hidden = l.global
    const set = (input: HTMLInputElement, v: number): void => {
      if (document.activeElement !== input) input.value = String(Math.round(v * 100) / 100)
    }
    set(posX, -l.position[2])
    set(posY, -l.position[0])
    set(posZ, l.position[1])
    set(inner, l.inner)
    set(outer, l.outer)
    set(params, l.params[0] ?? 0)
    for (const row of [radius, fade]) (row as HTMLElement & { show?: () => void }).show?.()
    const users = lights.sharedBy
    shared.textContent = users > 1 ? `${users} lights use these colours: a change shows on all of them.` : ''
    sharedBox.hidden = users <= 1
    drawColours()
  }
  return { el, colours, refresh }
}
