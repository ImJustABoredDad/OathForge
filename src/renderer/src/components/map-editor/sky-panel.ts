import { faArrowsRotate, faBan, faEye, faFloppyDisk } from '@fortawesome/free-solid-svg-icons'
import { plural } from '@shared/text'
import type { SkyModel } from '@shared/world-edit'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { assetTabs, createAssetList } from './asset-list'
import { createLightList, reloadLights, saveLights } from './light-panel'
import { modelThumb } from './object-panel'
import type { TerrainEditor } from './terrain-editor'

/**
 * The Skybox tool's panels. Left: where the sky goes (the whole map, or one light's circle), the sky that place has
 * and Save. Right: the client's sky models with a picture each, taken from inside the dome; a click puts one up at
 * once. Works on the Lights tool's lights (light-editor.ts): the same undo, and one Save writes both.
 */

export interface SkyBox {
  /** Where the sky goes, and the one there now (the left panel). */
  el: HTMLElement
  /** The skies to pick from (the right panel). */
  browser: HTMLElement
  refresh(): void
}

let clientSkies: Promise<SkyModel[]> | null = null

const fileName = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.m2$/i, '')
/** "StormPeaks_SkyB_Storm" as "Storm Peaks Sky B Storm", "HellfireSkyBox" as "Hellfire". */
function skyName(path: string): string {
  const name = fileName(path)
  const words = name
    .replace(/_?sky_?box/i, '')
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+sky$/i, '')
    .trim()
  return words ? words[0]!.toUpperCase() + words.slice(1) : name
}
const keyOf = (sky: SkyModel): string => `${sky.path.toLowerCase()}|${sky.flags}`
/** What LightSkybox.dbc's flags say about it. */
function about(sky: SkyModel): string {
  if (sky.flags & 2) return 'over the normal sky'
  if (sky.flags & 1) return 'changes over the day'
  return ''
}

export function createSkyBox(editor: TerrainEditor): SkyBox {
  const lights = editor.lights
  let all: SkyModel[] = []
  let byKey = new Map<string, SkyModel>()
  let state: 'none' | 'loading' | 'ready' | 'failed' = 'none'
  let scope: 'all' | 'map' = 'all'

  // ── Where, and what is there ─────────────────────────────────────
  const places = createLightList(editor, 'Whole map')
  const picture = h('div', { class: 'list-thumb sky-picture' })
  const name = h('div', { class: 'object-selected-name' })
  const detail = h('div', { class: 'muted terrain-area-name' })
  const elsewhere = h('div', { class: 'terrain-area-name sky-elsewhere' })
  const button = (label: string, title: string, icon: Parameters<typeof fa>[0], kind = ''): HTMLButtonElement =>
    h('button', { class: `btn ${kind}`.trim(), type: 'button', title }, fa(icon), label) as HTMLButtonElement
  const look = button('Look up', 'Turn the camera to the sky (again: back down)', faEye)
  look.addEventListener('click', () => lights.lookUp())
  const none = button('No skybox', 'Take the sky model away: only the light’s sky colours are left', faBan)
  none.addEventListener('click', () => lights.setSky(null))
  const save = button('Save skybox', 'Write the light files to the DBC export folder', faFloppyDisk, 'primary')
  save.addEventListener('click', () => void saveLights(editor))
  const reload = h(
    'button',
    { class: 'btn', type: 'button', title: 'Read the skies and lights again (drops unsaved changes)' },
    fa(faArrowsRotate)
  )
  reload.addEventListener('click', () => void reloadLights(editor))
  const unsaved = h('div', { class: 'muted terrain-area-name' })
  const el = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Sky for'),
    places.el,
    h('h2', {}, 'Skybox there now'),
    picture,
    name,
    detail,
    elsewhere,
    h('div', { class: 'terrain-actions object-actions' }, look, none),
    h('div', { class: 'light-save' }, save, reload),
    unsaved
  )

  // ── The skies ────────────────────────────────────────────────────
  const search = h('input', {
    type: 'search',
    placeholder: 'Search (nagrand, aurora, storm…)',
    title: 'Search by the sky model’s name'
  }) as HTMLInputElement
  search.addEventListener('input', () => refresh())
  const note = h('div', { class: 'muted terrain-textures-note' })
  const list = createAssetList({
    rowHeight: 108,
    rowClass: 'sky-row',
    thumb: (key, slot, shown) => modelThumb(byKey.get(key)!.path, slot, shown, 'sky'),
    name: (key) => skyName(byKey.get(key)!.path),
    sub: (key) => about(byKey.get(key)!),
    title: (key) => {
      const sky = byKey.get(key)!
      return `${sky.path}\n${sky.id ? `LightSkybox ${sky.id}` : 'Not in LightSkybox.dbc yet: Save adds it'}`
    },
    active: (key) => {
      const now = lights.sky
      return !!now && key === keyOf(now)
    },
    pick: (key) => lights.setSky(byKey.get(key)!)
  })
  const tabs = assetTabs<'all' | 'map'>(
    [
      { id: 'all', label: 'All', title: 'Every sky model in the client' },
      { id: 'map', label: 'This map', title: 'The ones this map’s lights use' }
    ],
    () => scope,
    (id) => {
      scope = id
      refresh()
    }
  )
  const browser = h(
    'div',
    { class: 'terrain-group asset-browser' },
    h('h2', {}, 'Skyboxes'),
    tabs.el,
    search,
    list.el,
    note
  )

  function load(): void {
    if (state !== 'none') return
    state = 'loading'
    clientSkies ??= window.api.world.skyModels()
    clientSkies
      .then((skies) => {
        all = skies
        byKey = new Map(skies.map((s) => [keyOf(s), s]))
        state = 'ready'
        refresh()
        list.reveal()
      })
      .catch((err: unknown) => {
        clientSkies = null
        state = 'failed'
        note.textContent = `The skies couldn’t be read: ${errorMessage(err)}`
      })
  }

  let listed = ''
  let shown: string | null = null
  function refresh(): void {
    load()
    places.refresh()
    const sky = lights.sky
    const key = sky ? keyOf(sky) : ''
    if (key !== shown) {
      shown = key
      picture.replaceChildren()
      picture.hidden = !sky
      if (sky) modelThumb(sky.path, picture, () => shown === key && picture.isConnected, 'sky')
      list.reveal()
    }
    const light = lights.lights[lights.selected]
    const local = !!light && !light.global
    name.textContent = lights.loading ? 'Reading the lights…' : sky ? skyName(sky.path) : 'None: just the sky colours'
    elsewhere.textContent = lights.outOfView
    elsewhere.hidden = !elsewhere.textContent
    detail.textContent = local
      ? `Shows where this light is the strongest one: inside its circle, up to ${Math.round(light.outer)} yd.`
      : 'Shows wherever no light with its own circle is stronger.'
    none.disabled = !sky || lights.loading
    save.disabled = !lights.dirty
    unsaved.textContent = lights.dirty
      ? 'Unsaved changes (they show in the view already; Ctrl+Z undoes them).'
      : 'For a sky over one area only, add a light there with the Lights tool and pick it above.'

    tabs.refresh()
    if (state === 'ready') {
      const used = new Set(lights.mapSkies.map(keyOf))
      const source = scope === 'map' ? all.filter((s) => used.has(keyOf(s))) : all
      const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
      const found = source.filter((s) => {
        const text = `${skyName(s.path)} ${fileName(s.path)} ${about(s)}`.toLowerCase()
        return words.every((w) => text.includes(w))
      })
      const next = found.map(keyOf).join(',')
      if (next !== listed) {
        listed = next
        list.setItems(found.map(keyOf))
      }
      note.textContent =
        scope === 'map' && !source.length
          ? 'No light on this map has a skybox.'
          : found.length === source.length
            ? plural(source.length, 'skybox', 'skyboxes')
            : `${found.length} of ${plural(source.length, 'skybox', 'skyboxes')}`
    } else if (state === 'loading') note.textContent = 'Reading the skies…'
    list.refresh()
  }
  return { el, browser, refresh }
}
