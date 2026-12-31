import {
  faArrowDown,
  faArrowDownZA,
  faArrowUpAZ,
  faArrowsUpDownLeftRight,
  faCopy,
  faEye,
  faEyeSlash,
  faMinus,
  faPlus,
  faRightLeft,
  faRotate,
  faRotateLeft,
  faTrashCan,
  faUpRightAndDownLeftFromCenter
} from '@fortawesome/free-solid-svg-icons'
import { renderOf } from '@shared/placement'
import type { AdtWmo } from '@shared/world'
import { errorMessage, h } from '../../lib/dom'
import { confirmModal } from '../modal'
import { fa } from '../../lib/icons'
import { sharedThumbnails } from '../model-view/thumbnails'
import { assetTabs, createAssetList, folderOf } from './asset-list'
import { MODEL_DRAG_TYPE, shortName } from './object-editor'
import type { TerrainEditor } from './terrain-editor'

/**
 * The object tool's part of the terrain panel: the model to place (a search over every model and WMO the client
 * has), how new ones are put down (random turn, lean and size), and the selection: position, turn, size, doodad and
 * name set, model swap, hide, copy and delete. Ctrl+click adds to the selection, Ctrl+drag selects in a box.
 */

type Kind = 'all' | 'm2' | 'wmo' | 'recent'
/** The models picked this session, newest first (the Recent tab). */
const recent: string[] = []

type SortBy = 'name' | 'folder' | 'type'
/** The browser's order and filters, kept while the app runs. */
const view = { sort: 'name' as SortBy, descending: false, folder: '', sub: '', category: '' }

/** Kinds of thing, told by words in the path. */
const CATEGORIES: [string, RegExp][] = [
  ['Trees and plants', /tree|bush|plant|flower|grass|shrub|fern|vine|mushroom|leaf|stump|root/],
  ['Rocks and cliffs', /rock|stone|cliff|boulder|crystal|pebble|mountain/],
  ['Buildings', /building|house|tower|hut|inn|castle|keep|temple|barn|tent|ruin/],
  ['Furniture and props', /chair|table|bed|shelf|barrel|crate|box|bench|book|bottle|sack|cart|wagon/],
  ['Lights and fire', /lamp|light|torch|candle|lantern|fire|brazier|campfire/],
  ['Fences and walls', /fence|wall|gate|railing|post|pillar|column/],
  ['Bridges and docks', /bridge|dock|pier|plank|boat|ship/],
  ['Effects', /effect|smoke|fog|mist|glow|beam|portal/]
]

/** A path's folders below World\ (lower case, to group spellings) with the names to show. */
function foldersOf(path: string): [string, string] {
  const parts = path.split(/[\\/]/).slice(0, -1)
  if (/^world$/i.test(parts[0] ?? '')) parts.shift()
  return [parts[0] ?? '', parts[1] ?? '']
}

/** The object tool's mouse and keys, listed in its panel and with every other shortcut (key-list.ts). */
export const OBJECT_KEYS: [string, string][] = [
  ['Drag in', 'Drop a model from the list on the right'],
  ['Shift+click', 'Place the picked model'],
  ['Click', 'Select'],
  ['Drag', 'Move the selected over the ground'],
  ['Ctrl+click', 'Add to the selection, or take out of it'],
  ['Ctrl+drag', 'Select everything in a box'],
  ['Double click', 'Select every one like it on the whole map'],
  ['T / R / G', 'Move / turn / size with the gizmo'],
  ['H', 'Hide the selected (Shift+H: show all)'],
  ['Ctrl+C / V', 'Copy / paste at the cursor'],
  ['Del', 'Delete the selected (Backspace too)'],
  ['Esc', 'Clear the selection'],
  ['Turn buttons', 'Turn 15° (Shift: 90°, Ctrl: 1°)']
]

/** A model's or WMO's picture into a slot (drawn by the shared thumbnail viewer, one at a time). */
export function modelThumb(
  path: string,
  slot: HTMLElement,
  shown: () => boolean,
  /** 'sky': a sky dome, seen from inside. */
  kind: 'file' | 'sky' = 'file'
): void {
  const thumbs = sharedThumbnails()
  const fill = (url: string | null): void => {
    slot.replaceChildren(
      url
        ? h('img', { src: url, alt: '', draggable: 'false' })
        : h('span', { class: 'list-thumb-none', title: 'No picture: the model couldn’t be read' }, '–')
    )
  }
  const cached = thumbs.cached(kind, path)
  if (cached !== undefined) return fill(cached)
  const ask = (): void => {
    void thumbs.get(kind, path, shown).then((url) => {
      if (url === undefined) {
        // Scrolled away while it waited: asked again if it comes back.
        if (shown()) ask()
        return
      }
      fill(url)
    })
  }
  ask()
}

let allModels: Promise<string[]> | null = null
/** The client's models and WMOs under World\ (read once; empty when the archives have no file list). */
function clientModels(): Promise<string[]> {
  allModels ??= window.api.world.modelFiles().catch(() => [])
  return allModels
}

export interface ObjectBox {
  /** The picked model, how new ones are put down, and the selection (the left panel). */
  el: HTMLElement
  /** The models and WMOs to place, with pictures (the right panel). */
  browser: HTMLElement
  refresh(): void
}

/** A slider row with a typed value (terrain-panel.ts makes them). */
type Slider = (
  label: string,
  min: number,
  max: number,
  step: number,
  get: () => number,
  set: (v: number) => void,
  unit: string
) => HTMLElement

export function createObjectBox(editor: TerrainEditor, slider: Slider): ObjectBox {
  const objects = editor.objects
  const search = h('input', {
    type: 'search',
    placeholder: 'Search models and WMOs (tree, rock, house…)',
    title: 'Search the client’s models (.m2) and WMOs by name'
  })
  const note = h('div', { class: 'muted terrain-textures-note' })
  const chosenImage = h('span', { class: 'list-thumb object-chosen-thumb' })
  const chosenName = h('div', { class: 'terrain-chosen-name' })
  const chosen = h('div', { class: 'terrain-chosen' }, chosenImage, chosenName)
  let chosenFor: string | null = ''

  let all: string[] = []
  let kind: Kind = 'all'
  let listedKey = ''
  void clientModels().then((names) => {
    all = names
    listFolders()
    filter()
  })

  const pick = (path: string): void => {
    objects.placeModel = path
    const at = recent.indexOf(path)
    if (at >= 0) recent.splice(at, 1)
    recent.unshift(path)
    if (recent.length > 50) recent.length = 50
    refresh()
  }
  const list = createAssetList({
    thumb: modelThumb,
    name: shortName,
    sub: (path) => folderOf(path),
    badge: (path) => (/\.wmo$/i.test(path) ? 'WMO' : 'M2'),
    active: (path) => path === objects.placeModel,
    pick,
    dragType: MODEL_DRAG_TYPE
  })
  const tabs = assetTabs<Kind>(
    [
      { id: 'all', label: 'All' },
      { id: 'm2', label: 'Models', title: 'Doodads (.m2): trees, rocks, props' },
      { id: 'wmo', label: 'WMOs', title: 'World map objects: buildings, caves, bridges' },
      { id: 'recent', label: 'Recent', title: 'The ones picked this session' }
    ],
    () => kind,
    (id) => {
      kind = id
      filter()
    }
  )

  function filter(): void {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const source = kind === 'recent' ? recent : all
    const category = CATEGORIES.find(([label]) => label === view.category)?.[1]
    const found = source.filter((p) => {
      const lower = p.toLowerCase()
      const [folder, sub] = foldersOf(lower)
      if (view.folder && folder !== view.folder) return false
      if (view.sub && sub !== view.sub) return false
      if (category && !category.test(lower)) return false
      if (kind === 'wmo' && !lower.endsWith('.wmo')) return false
      if (kind === 'm2' && lower.endsWith('.wmo')) return false
      return words.every((w) => lower.includes(w))
    })
    // Recent stays newest first; the others sort by what's picked.
    if (kind !== 'recent') {
      const keyed = found.map((p) => {
        const name = shortName(p).toLowerCase()
        const key =
          view.sort === 'folder' ? p.toLowerCase() : view.sort === 'type' ? `${/\.wmo$/i.test(p) ? 1 : 0}${name}` : name
        return [key, p] as const
      })
      keyed.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      keyed.forEach(([, p], i) => (found[i] = p))
    }
    if (view.descending) found.reverse()
    sortBy.disabled = kind === 'recent'
    reset.hidden = !(view.folder || view.sub || view.category || search.value)
    listedKey = `${kind}|${search.value}|${recent.join('|')}`
    note.textContent =
      !all.length && kind !== 'recent'
        ? 'The client’s archives have no file list, so the models can’t be listed.'
        : `${found.length.toLocaleString()} of ${source.length.toLocaleString()}`
    list.setItems(found)
  }
  search.addEventListener('input', filter)

  const select = (label: string, change: (value: string) => void): HTMLSelectElement => {
    const el = h('select', { title: label, 'aria-label': label }) as HTMLSelectElement
    el.addEventListener('change', () => {
      change(el.value)
      filter()
    })
    return el
  }
  const fill = (el: HTMLSelectElement, options: [string, string][], value: string): void => {
    el.replaceChildren(...options.map(([v, label]) => h('option', { value: v }, label)))
    el.value = value
  }
  const folderSelect = select('Folder under World', (v) => {
    view.folder = v
    view.sub = ''
    listFolders()
  })
  const subSelect = select('Folder inside it', (v) => (view.sub = v))
  const categorySelect = select('Kind of thing (by words in the name)', (v) => (view.category = v))
  const sortBy = select('Sort by', (v) => (view.sort = v as SortBy))
  fill(categorySelect, [['', 'Any kind'], ...CATEGORIES.map(([c]) => [c, c] as [string, string])], view.category)
  fill(
    sortBy,
    [
      ['name', 'Sort by name'],
      ['folder', 'Sort by folder'],
      ['type', 'Sort by type']
    ],
    view.sort
  )
  /** The folder lists, from the files there are. */
  function listFolders(): void {
    const top = new Map<string, string>()
    const inside = new Map<string, string>()
    for (const p of all) {
      const [folder, sub] = foldersOf(p)
      if (!folder) continue
      const id = folder.toLowerCase()
      if (!top.has(id)) top.set(id, folder)
      if (sub && id === view.folder) inside.set(sub.toLowerCase(), sub)
    }
    const sorted = (m: Map<string, string>): [string, string][] => [...m].sort((a, b) => a[0].localeCompare(b[0]))
    fill(folderSelect, [['', 'All folders'], ...sorted(top)], view.folder)
    fill(subSelect, [['', 'All subfolders'], ...sorted(inside)], view.sub)
    subSelect.disabled = !inside.size
  }
  const direction = h('button', { class: 'btn', type: 'button' })
  const showDirection = (): void => {
    direction.replaceChildren(fa(view.descending ? faArrowDownZA : faArrowUpAZ))
    direction.title = view.descending ? 'Descending: click for ascending' : 'Ascending: click for descending'
    direction.setAttribute('aria-label', direction.title)
  }
  direction.addEventListener('click', () => {
    view.descending = !view.descending
    showDirection()
    filter()
  })
  showDirection()
  const reset = h('button', { class: 'btn object-reset', type: 'button' }, 'Clear filters')
  reset.addEventListener('click', () => {
    view.folder = view.sub = view.category = search.value = ''
    categorySelect.value = ''
    listFolders()
    filter()
  })
  listFolders()
  const browser = h(
    'div',
    { class: 'terrain-group asset-browser' },
    h('h2', {}, 'Models and WMOs'),
    tabs.el,
    search,
    h('div', { class: 'object-filters' }, folderSelect, subSelect),
    h('div', { class: 'object-filters object-filters-sort' }, categorySelect, sortBy, direction),
    list.el,
    h('div', { class: 'object-list-foot' }, note, reset)
  )

  const randomTurn = h('input', { type: 'checkbox' })
  randomTurn.addEventListener('change', () => (objects.randomTurn = randomTurn.checked))
  const snap = h('input', { type: 'checkbox' })
  snap.addEventListener('change', () => (objects.snapToGround = snap.checked))
  const placeScale = slider(
    'New size',
    0.1,
    10,
    0.05,
    () => objects.placeScale,
    (v) => (objects.placeScale = v),
    '×'
  )
  placeScale.title = 'The size new models get (1: as made); WMOs can’t be sized'
  const randomScale = slider(
    'Size ±',
    0,
    90,
    1,
    () => Math.round(objects.randomScale * 100),
    (v) => (objects.randomScale = v / 100),
    '%'
  )
  randomScale.title = 'New models’ size varies this many percent each way, at random'
  const randomTilt = slider(
    'Lean ±',
    0,
    45,
    1,
    () => objects.randomTilt,
    (v) => (objects.randomTilt = v),
    '°'
  )
  randomTilt.title = 'New objects lean up to this many degrees each way, at random (0: upright)'

  // The selection.
  const title = h('div', { class: 'object-selected-name' })
  const about = h('div', { class: 'muted object-about' })
  const selectedImage = h('span', { class: 'list-thumb' })
  let selectedFor = ''
  const number = (step: string, tip: string): HTMLInputElement =>
    h('input', { type: 'number', step, title: tip, 'aria-label': tip }) as HTMLInputElement
  const posX = number('0.5', 'Map X, north (yards)')
  const posY = number('0.5', 'Map Y, west (yards)')
  const posZ = number('0.5', 'Height (yards)')
  const turn = number('5', 'Turn about the up axis (degrees)')
  const tilt = number('5', 'Tilt forward or back (degrees)')
  const roll = number('5', 'Roll sideways (degrees)')
  const scale = number('0.1', 'Size (1: as made)')
  const doodadSet = number('1', 'The WMO’s doodad set (0: only the ones always shown)')
  const nameSet = number('1', 'The WMO’s name set (which area names it uses)')

  const icon = (title: string, symbol: typeof faPlus, act: (e: MouseEvent) => void): HTMLButtonElement => {
    const b = h('button', { class: 'btn object-icon', type: 'button', title, 'aria-label': title }, fa(symbol))
    b.addEventListener('click', act)
    return b as HTMLButtonElement
  }
  /** A field named with the colour of its gizmo axis. */
  const axis = (label: string, colour: 'x' | 'y' | 'z', ...rest: HTMLElement[]): HTMLElement =>
    h('div', { class: 'object-axis' }, h('span', { class: `object-axis-name axis-${colour}` }, label), ...rest)
  /** A turn field with buttons to step it (15°; Shift 90°, Ctrl 1°) and to set it upright again. */
  const spin = (label: string, colour: 'x' | 'y' | 'z', index: 0 | 1 | 2, input: HTMLInputElement): HTMLElement => {
    const by = (sign: number) => (e: MouseEvent) => objects.turnBy(index, sign * (e.shiftKey ? 90 : e.ctrlKey ? 1 : 15))
    return axis(
      label,
      colour,
      icon(`${label} −15° (Shift: 90°, Ctrl: 1°)`, faMinus, by(-1)),
      input,
      icon(`${label} +15° (Shift: 90°, Ctrl: 1°)`, faPlus, by(1)),
      icon(`Set ${label.toLowerCase()} to 0`, faRotateLeft, () => rotation(index, 0))
    )
  }
  const section = (label: string, ...rows: HTMLElement[]): HTMLElement =>
    h('div', { class: 'object-section' }, h('h3', {}, label), ...rows)

  const mode = (label: string, key: string, symbol: typeof faPlus, set: 'translate' | 'rotate' | 'scale') => {
    const b = h(
      'button',
      { class: 'btn object-mode', type: 'button', title: `${label} with the gizmo (${key})` },
      fa(symbol),
      label,
      h('kbd', {}, key)
    )
    b.addEventListener('click', () => objects.setGizmoMode(set))
    return b as HTMLButtonElement
  }
  const moveMode = mode('Move', 'T', faArrowsUpDownLeftRight, 'translate')
  const turnMode = mode('Turn', 'R', faRotate, 'rotate')
  const sizeMode = mode('Size', 'G', faUpRightAndDownLeftFromCenter, 'scale')

  const action = (
    label: string,
    tip: string,
    symbol: typeof faPlus,
    act: () => void,
    extra = ''
  ): HTMLButtonElement => {
    const b = h('button', { class: `btn object-action ${extra}`.trim(), type: 'button', title: tip }, fa(symbol), label)
    b.addEventListener('click', act)
    return b as HTMLButtonElement
  }
  const drop = action('Ground', 'Put each on the ground under it', faArrowDown, () =>
    objects.whenFound('Ground', () => objects.dropToGround())
  )
  const copy = action('Copy', 'Copy it (Ctrl+C); Ctrl+V puts a copy under the cursor', faCopy, () => objects.copy())
  const hide = action('Hide', 'Hide them in the view (H); nothing is saved', faEyeSlash, () =>
    objects.whenFound('Hide', () => objects.hideSelected())
  )
  const replace = action('Swap', '', faRightLeft, () => {
    const path = objects.placeModel
    if (!path) return
    objects.whenFound('Swap', () => {
      const n = objects.replaceModel(path)
      editor.setStatus(
        n
          ? `${n.toLocaleString()} now use${n === 1 ? 's' : ''} ${shortName(path)}.`
          : 'None of the selection is that kind (models swap to a model, WMOs to a WMO).',
        n ? 'ok' : 'error'
      )
    })
  })
  const remove = action(
    'Delete',
    'Delete it (Delete)',
    faTrashCan,
    () => objects.whenFound('Delete', () => objects.remove()),
    'danger'
  )

  const sizeSlider = h('input', {
    type: 'range',
    min: '0.1',
    max: '10',
    step: '0.05',
    class: 'terrain-slider',
    'aria-label': 'Size'
  }) as HTMLInputElement
  // One undo step for a whole slide: the size is applied when the slider is let go.
  sizeSlider.addEventListener('input', () => (scale.value = sizeSlider.value))
  sizeSlider.addEventListener('change', () => {
    const size = Number(sizeSlider.value)
    objects.whenFound('Size', () => objects.edit({ scale: size }))
  })
  const scaleRow = section('Size', h('div', { class: 'object-size' }, sizeSlider, scale))
  const setRow = section(
    'Sets',
    h('label', { class: 'terrain-row' }, h('span', {}, 'Doodads'), doodadSet),
    h('label', { class: 'terrain-row' }, h('span', {}, 'Names'), nameSet)
  )
  const selectedBox = h(
    'div',
    { class: 'terrain-group object-selected' },
    h('div', { class: 'object-card' }, selectedImage, h('div', { class: 'object-card-text' }, title, about)),
    h('div', { class: 'terrain-actions' }, moveMode, turnMode, sizeMode),
    section('Position', axis('X', 'z', posX), axis('Y', 'x', posY), axis('Height', 'y', posZ)),
    section('Rotation', spin('Turn', 'y', 1, turn), spin('Tilt', 'z', 0, tilt), spin('Roll', 'x', 2, roll)),
    scaleRow,
    setRow,
    h('div', { class: 'object-action-row' }, drop, copy, hide, replace, remove)
  )
  const none = h(
    'div',
    { class: 'muted object-none' },
    'Nothing selected. Click a model or WMO on the map; double-click selects every one like it.'
  )
  const hidden = h('div', { class: 'muted terrain-area-name' })
  const showAll = h(
    'button',
    { class: 'btn', type: 'button', title: 'Show every hidden object (Shift+H)' },
    fa(faEye),
    'Show all'
  )
  showAll.addEventListener('click', () => objects.showAll())
  const clearTile = h(
    'button',
    { class: 'btn danger', type: 'button', title: 'Delete every model and WMO on the tile under the camera' },
    fa(faTrashCan),
    'Clear tile'
  )
  clearTile.addEventListener('click', async () => {
    const at = editor.currentTile
    if (!at) return editor.setStatus('The camera is not over a loaded tile.', 'error')
    const yes = await confirmModal({
      title: 'Clear Tile',
      message: `Delete every model and WMO on tile ${at.x}_${at.y}? Undo brings them back.`,
      confirmLabel: 'Delete them',
      danger: true
    })
    if (!yes) return
    try {
      editor.setStatus(
        editor.clearTileObjects() ? `Tile ${at.x}_${at.y} has no objects now.` : 'The tile has no objects.',
        'ok'
      )
    } catch (err) {
      editor.setStatus(errorMessage(err), 'error')
    }
  })

  // Each box changes only what it shows (the others are rounded for showing).
  const value = (input: HTMLInputElement): number | null =>
    input.value.trim() !== '' && Number.isFinite(Number(input.value)) ? Number(input.value) : null
  const onChange = (input: HTMLInputElement, change: (v: number) => void): void =>
    input.addEventListener('change', () => {
      const v = value(input)
      if (v !== null) change(v)
    })
  const position = (axis: 0 | 1 | 2, v: number): void => {
    const found = objects.selected()
    if (!found) return
    const at = renderOf(found.record.position)
    // Map coordinates (X north, Y west, Z up) → render (−Y, Z, −X).
    if (axis === 0) at[2] = -v
    else if (axis === 1) at[0] = -v
    else at[1] = v
    objects.edit({ position: at })
  }
  const rotation = (index: 0 | 1 | 2, v: number): void => {
    const found = objects.selected()
    if (!found) return
    const r = [...found.record.rotation] as [number, number, number]
    r[index] = v
    objects.edit({ rotation: r })
  }
  onChange(posX, (v) => position(0, v))
  onChange(posY, (v) => position(1, v))
  onChange(posZ, (v) => position(2, v))
  onChange(tilt, (v) => rotation(0, v))
  onChange(turn, (v) => rotation(1, v))
  onChange(roll, (v) => rotation(2, v))
  onChange(scale, (v) => v > 0 && objects.edit({ scale: v }))
  onChange(doodadSet, (v) => v >= 0 && objects.edit({ doodadSet: v }))
  onChange(nameSet, (v) => v >= 0 && objects.edit({ nameSet: v }))

  const el = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Selected'),
    none,
    selectedBox,
    h('h2', {}, 'Place'),
    chosen,
    h(
      'details',
      { class: 'object-fold' },
      h('summary', {}, 'Placement settings'),
      h(
        'div',
        { class: 'terrain-group' },
        h(
          'label',
          { class: 'terrain-check', title: 'New objects are turned to a random angle' },
          randomTurn,
          h('span', {}, 'Random turn for new objects')
        ),
        placeScale,
        randomScale,
        randomTilt,
        h(
          'label',
          {
            class: 'terrain-check',
            title: 'Dragged objects stay the same height above the ground (off: at their height)'
          },
          snap,
          h('span', {}, 'Follow the ground when dragging')
        )
      )
    ),
    h(
      'details',
      { class: 'object-fold' },
      h('summary', {}, 'Mouse and keys'),
      h('dl', { class: 'terrain-keys' }, ...OBJECT_KEYS.flatMap(([k, t]) => [h('dt', {}, k), h('dd', {}, t)]))
    ),
    h('div', { class: 'terrain-actions object-actions' }, showAll, clearTile),
    hidden
  )

  function refresh(): void {
    if (chosenFor !== objects.placeModel) {
      chosenFor = objects.placeModel
      chosenImage.replaceChildren()
      if (objects.placeModel) modelThumb(objects.placeModel, chosenImage, () => chosenImage.isConnected)
      chosenName.textContent = objects.placeModel
        ? `${shortName(objects.placeModel)}: Shift+click the ground to place it.`
        : 'Pick a model in the list on the right.'
      chosenName.title = objects.placeModel ?? ''
      list.reveal()
    }
    if (kind === 'recent' && listedKey !== `${kind}|${search.value}|${recent.join('|')}`) filter()
    tabs.refresh()
    list.refresh()
    randomTurn.checked = objects.randomTurn
    snap.checked = objects.snapToGround
    for (const row of [placeScale, randomScale, randomTilt]) (row as HTMLElement & { show?: () => void }).show?.()
    const hiddenCount = editor.hiddenObjects
    hidden.textContent = hiddenCount ? `${hiddenCount} hidden (not saved; they show again on Show all).` : ''
    showAll.disabled = !hiddenCount
    replace.disabled = !objects.placeModel
    replace.title = objects.placeModel
      ? `Give the selection ${shortName(objects.placeModel)} (picked in the list) instead`
      : 'Pick a model or WMO in the list to swap the selection to'
    const found = objects.selected()
    none.hidden = !!found
    selectedBox.hidden = !found
    moveMode.classList.toggle('primary', objects.gizmoMode === 'translate')
    turnMode.classList.toggle('primary', objects.gizmoMode === 'rotate')
    sizeMode.classList.toggle('primary', objects.gizmoMode === 'scale')
    if (!found) return
    if (selectedFor !== found.record.path) {
      selectedFor = found.record.path
      selectedImage.replaceChildren()
      modelThumb(selectedFor, selectedImage, () => selectedImage.isConnected)
    }
    const { record, tile, copies, count } = found
    const wmo = 'extentsMin' in record
    title.textContent =
      count > 1 ? `${shortName(record.path)} and ${(count - 1).toLocaleString()} more` : shortName(record.path)
    title.title = record.path
    about.textContent = `${wmo ? 'WMO' : 'Model'} ${record.uniqueId} · tile ${tile.x}_${tile.y}${copies > 1 ? ` (in ${copies} tiles)` : ''}`
    const [rx, ry, rz] = renderOf(record.position)
    const set = (input: HTMLInputElement, v: number): void => {
      if (document.activeElement !== input) input.value = String(Math.round(v * 100) / 100)
    }
    set(posX, -rz)
    set(posY, -rx)
    set(posZ, ry)
    set(tilt, record.rotation[0])
    set(turn, record.rotation[1])
    set(roll, record.rotation[2])
    scaleRow.hidden = sizeMode.disabled = wmo
    setRow.hidden = !wmo
    if (!wmo) {
      set(scale, (record as { scale: number }).scale / 1024)
      if (document.activeElement !== sizeSlider) sizeSlider.value = String((record as { scale: number }).scale / 1024)
    } else {
      set(doodadSet, (record as AdtWmo).doodadSet)
      set(nameSet, (record as AdtWmo).nameSet)
    }
  }
  refresh()
  return { el, browser, refresh }
}
