import { faArrowDown, faCopy, faEye, faEyeSlash, faRightLeft, faTrashCan } from '@fortawesome/free-solid-svg-icons'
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
    const found = source.filter((p) => {
      const lower = p.toLowerCase()
      if (kind === 'wmo' && !lower.endsWith('.wmo')) return false
      if (kind === 'm2' && lower.endsWith('.wmo')) return false
      return words.every((w) => lower.includes(w))
    })
    listedKey = `${kind}|${search.value}|${recent.join('|')}`
    note.textContent =
      !all.length && kind !== 'recent'
        ? 'The client’s archives have no file list, so the models can’t be listed.'
        : `${found.length.toLocaleString()} of ${source.length.toLocaleString()}`
    list.setItems(found)
  }
  search.addEventListener('input', filter)
  const browser = h(
    'div',
    { class: 'terrain-group asset-browser' },
    h('h2', {}, 'Models and WMOs'),
    tabs.el,
    search,
    list.el,
    note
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
  const about = h('div', { class: 'muted terrain-area-name' })
  const number = (label: string, step: string, tip: string): HTMLInputElement => {
    const input = h('input', { type: 'number', step, title: tip, 'aria-label': label }) as HTMLInputElement
    return input
  }
  const posX = number('X', '0.5', 'Map X (yards)')
  const posY = number('Y', '0.5', 'Map Y (yards)')
  const posZ = number('Z', '0.5', 'Height (yards)')
  const turn = number('Turn', '5', 'Turn about the up axis (degrees)')
  const tilt = number('Tilt', '5', 'Tilt forward or back (degrees)')
  const roll = number('Roll', '5', 'Roll sideways (degrees)')
  const scale = number('Size', '0.1', 'Size (1: as made); models only')
  const doodadSet = number('Doodad set', '1', 'The WMO’s doodad set (0: only the ones always shown)')
  const nameSet = number('Name set', '1', 'The WMO’s name set (which area names it uses)')
  const triple = (label: string, ...inputs: HTMLInputElement[]): HTMLElement =>
    h(
      'div',
      { class: 'terrain-row object-triple' },
      h('span', {}, label),
      h('span', { class: 'object-inputs' }, ...inputs)
    )
  const scaleRow = h('label', { class: 'terrain-row' }, h('span', {}, 'Size'), scale)
  const setRow = h('label', { class: 'terrain-row' }, h('span', { title: 'Doodad set' }, 'Doodads'), doodadSet)
  const nameRow = h('label', { class: 'terrain-row' }, h('span', { title: 'Name set' }, 'Names'), nameSet)
  const moveMode = h('button', { class: 'btn', type: 'button', title: 'The gizmo moves the selection (T)' }, 'Move')
  const turnMode = h(
    'button',
    { class: 'btn', type: 'button', title: 'The gizmo turns it about all three axes; a group about the up axis (R)' },
    'Turn'
  )
  const sizeMode = h('button', { class: 'btn', type: 'button', title: 'The gizmo sizes the models (G)' }, 'Size')
  moveMode.addEventListener('click', () => objects.setGizmoMode('translate'))
  turnMode.addEventListener('click', () => objects.setGizmoMode('rotate'))
  sizeMode.addEventListener('click', () => objects.setGizmoMode('scale'))
  const drop = h(
    'button',
    { class: 'btn', type: 'button', title: 'Put each on the ground under it' },
    fa(faArrowDown),
    'Ground'
  )
  drop.addEventListener('click', () => objects.dropToGround())
  const copy = h(
    'button',
    { class: 'btn', type: 'button', title: 'Copy it (Ctrl+C); Ctrl+V puts a copy under the cursor' },
    fa(faCopy),
    'Copy'
  )
  copy.addEventListener('click', () => objects.copy())
  const remove = h(
    'button',
    { class: 'btn danger', type: 'button', title: 'Delete it (Delete)' },
    fa(faTrashCan),
    'Delete'
  )
  remove.addEventListener('click', () => objects.remove())
  const hide = h(
    'button',
    { class: 'btn', type: 'button', title: 'Hide them in the view (H); nothing is saved' },
    fa(faEyeSlash),
    'Hide'
  )
  hide.addEventListener('click', () => objects.hideSelected())
  const replace = h('button', { class: 'btn', type: 'button' }, fa(faRightLeft), 'Swap model')
  replace.addEventListener('click', () => {
    const path = objects.placeModel
    if (!path) return
    const n = objects.replaceModel(path)
    editor.setStatus(
      n
        ? `${n} now use${n === 1 ? 's' : ''} ${shortName(path)}.`
        : 'None of the selection is that kind (models swap to a model, WMOs to a WMO).',
      n ? 'ok' : 'error'
    )
  })
  const selectedBox = h(
    'div',
    { class: 'terrain-group object-selected' },
    title,
    about,
    h('div', { class: 'terrain-actions' }, moveMode, turnMode, sizeMode),
    triple('Position', posX, posY, posZ),
    triple('Rotation', turn, tilt, roll),
    scaleRow,
    setRow,
    nameRow,
    h('div', { class: 'terrain-actions' }, drop, hide, copy),
    h('div', { class: 'terrain-actions object-actions' }, replace, remove)
  )
  const none = h(
    'div',
    { class: 'muted terrain-area-name' },
    'Nothing selected: click a model or WMO on the map (Ctrl+click adds one, Ctrl+drag selects in a box).'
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
    h('h2', {}, 'Place'),
    chosen,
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
      { class: 'terrain-check', title: 'Dragged objects stay the same height above the ground (off: at their height)' },
      snap,
      h('span', {}, 'Follow the ground when dragging')
    ),
    h('h2', {}, 'Selected'),
    none,
    selectedBox,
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
        : 'Pick a model or WMO in the list on the right, then Shift+click the ground to place it.'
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
    const { record, tile, copies, count } = found
    const wmo = 'extentsMin' in record
    title.textContent = count > 1 ? `${shortName(record.path)} and ${count - 1} more` : shortName(record.path)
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
    scaleRow.hidden = wmo
    setRow.hidden = nameRow.hidden = !wmo
    if (!wmo) set(scale, (record as { scale: number }).scale / 1024)
    else {
      set(doodadSet, (record as AdtWmo).doodadSet)
      set(nameSet, (record as AdtWmo).nameSet)
    }
  }
  refresh()
  return { el, browser, refresh }
}
