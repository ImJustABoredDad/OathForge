import { faEarthEurope, faLocationArrow, faPlus } from '@fortawesome/free-solid-svg-icons'
import { MAP_INSTANCE_TYPES, type NewMapResult } from '@shared/world-edit'
import { plural } from '@shared/text'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { infoTip } from '../info-tip'
import { openModal } from '../modal'
import { createAssetList, folderOf } from './asset-list'
import { shortName } from './object-editor'
import { modelThumb } from './object-panel'
import { clientTextures, preview } from './terrain-textures'

/**
 * The map creation wizard (New map) and edit mode's Add tiles: a 64 × 64 grid to pick tiles on, the ground's
 * height and texture, and for a new map its Map.dbc row (id, folder, name, type). The files go to the export folders.
 */

const CELL = 7
const GRID = 64 * CELL
const fileName = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.blp$/i, '')

interface TileGrid {
  el: HTMLElement
  selected(): number[]
}

/** Selecting one of the map's own tiles, in place of picking new ones. */
interface TileSelect {
  select(cell: number): void
  /** A double click on a tile (it is selected by then). */
  open(): void
  /** Shown under the grid. */
  button: HTMLElement
}

/**
 * The tile grid: click or drag to pick tiles (dragging from a picked tile unpicks). `locked`: tiles the map has.
 * With `single`, a click selects one of those instead.
 */
function tileGrid(locked: Uint8Array | null, initial: number[], onChange: () => void, single?: TileSelect): TileGrid {
  const picked = new Uint8Array(4096)
  for (const t of initial) picked[t] = 1
  const canvas = h('canvas', {
    class: `tile-grid-canvas${single ? ' single' : ''}`,
    width: String(GRID),
    height: String(GRID)
  }) as HTMLCanvasElement
  const idle = single
    ? 'Click a tile to select it; double-click to go there.'
    : 'Click or drag to pick tiles; Shift+drag picks a rectangle.'
  const hover = h('span', { class: 'field-note' }, idle)
  const count = h('span', { class: 'field-note' })
  const clear = h('button', { class: 'btn ghost', type: 'button' }, 'Clear')
  const ctx = canvas.getContext('2d')!
  /** The tile selected with `single`. */
  let selected: number | null = null

  const draw = (): void => {
    const css = getComputedStyle(canvas)
    const color = (name: string): string => css.getPropertyValue(name).trim()
    ctx.fillStyle = color('--bg-inset')
    ctx.fillRect(0, 0, GRID, GRID)
    for (let i = 0; i < 4096; i++) {
      const fill = picked[i] ? color('--accent') : locked?.[i] ? color('--text-faint') : ''
      if (!fill) continue
      ctx.fillStyle = fill
      ctx.fillRect((i % 64) * CELL, Math.floor(i / 64) * CELL, CELL - 1, CELL - 1)
    }
    // Lines every 8 tiles, so a spot can be found again.
    ctx.fillStyle = color('--border')
    for (let k = 8; k < 64; k += 8) {
      ctx.fillRect(k * CELL - 1, 0, 1, GRID)
      ctx.fillRect(0, k * CELL - 1, GRID, 1)
    }
    if (selected !== null) {
      // A little bigger than its cell, to stand out.
      ctx.fillStyle = color('--accent')
      ctx.fillRect((selected % 64) * CELL - 2, Math.floor(selected / 64) * CELL - 2, CELL + 3, CELL + 3)
    }
    let n = 0
    for (const p of picked) n += p
    count.textContent = `${n} tile${n === 1 ? '' : 's'} picked`
  }

  const cellAt = (e: MouseEvent): number | null => {
    const r = canvas.getBoundingClientRect()
    const x = Math.floor(((e.clientX - r.left) / r.width) * 64)
    const y = Math.floor(((e.clientY - r.top) / r.height) * 64)
    return x >= 0 && x < 64 && y >= 0 && y < 64 ? y * 64 + x : null
  }
  let painting: 0 | 1 | null = null
  /** Shift+drag: the corner it started from, and the tiles as they were then (the rectangle is drawn over them). */
  let box: { from: number; before: Uint8Array } | null = null
  const paint = (cell: number | null): void => {
    if (cell === null || painting === null) return
    if (box) {
      picked.set(box.before)
      const [x0, x1] = [box.from % 64, cell % 64].sort((a, b) => a - b)
      const [y0, y1] = [Math.floor(box.from / 64), Math.floor(cell / 64)].sort((a, b) => a - b)
      for (let y = y0!; y <= y1!; y++)
        for (let x = x0!; x <= x1!; x++) if (!locked?.[y * 64 + x]) picked[y * 64 + x] = painting
    } else {
      if (locked?.[cell] || picked[cell] === painting) return
      picked[cell] = painting
    }
    draw()
    onChange()
  }
  canvas.addEventListener('pointerleave', () => (hover.textContent = idle))
  canvas.addEventListener('pointerdown', (e) => {
    const cell = cellAt(e)
    if (single) {
      if (e.button !== 0 || cell === null || !locked?.[cell]) return
      selected = cell
      draw()
      single.select(cell)
      return
    }
    if (cell === null || locked?.[cell]) return
    canvas.setPointerCapture(e.pointerId)
    painting = picked[cell] ? 0 : 1
    box = e.shiftKey ? { from: cell, before: picked.slice() } : null
    paint(cell)
  })
  canvas.addEventListener('pointermove', (e) => {
    const cell = cellAt(e)
    hover.textContent =
      cell === null
        ? idle
        : `Tile ${cell % 64}_${Math.floor(cell / 64)}${single ? (locked?.[cell] ? '' : ' (empty)') : locked?.[cell] ? ' (on the map already)' : ''}`
    paint(cell)
  })
  const stop = (): void => {
    painting = null
    box = null
  }
  canvas.addEventListener('pointerup', stop)
  canvas.addEventListener('pointercancel', stop)
  canvas.addEventListener('dblclick', (e) => {
    if (single && selected !== null && cellAt(e) === selected) single.open()
  })
  clear.addEventListener('click', () => {
    picked.fill(0)
    draw()
    onChange()
  })
  requestAnimationFrame(draw)
  return {
    el: h(
      'div',
      { class: 'tile-grid' },
      canvas,
      h(
        'div',
        { class: 'tile-grid-info' },
        hover,
        h('span', { class: 'spacer' }),
        ...(single ? [single.button] : [count, clear])
      )
    ),
    selected: () => {
      const out: number[] = []
      picked.forEach((p, i) => p && out.push(i))
      return out
    }
  }
}

interface GroundFields {
  el: HTMLElement
  height(): number
  texture(): string
}

const HEIGHT_TIP =
  'How high the flat ground starts, in yards. It is the same height as Z in the game and in .gps and .go xyz.\n\n' +
  '0 is sea level, where the oceans of the game’s own maps are. Use 0 for plain land, or 20 to 50 if you want room to ' +
  'dig valleys and lakes that stay above the sea. A new map has no water until you add it with the Water tool.\n\n' +
  'Stay well above -500: the server kills players who fall below that.\n\n' +
  'This is only the start: the Editor’s terrain tools raise and lower the ground afterwards.'

const TEXTURE_TIP =
  'What the ground is covered with on every picked tile. Click a picture to choose it; the search and the folder list ' +
  '(mostly one folder a zone) narrow them.\n\n' +
  'This is only the start too: the Texture tool paints up to three more over it on each chunk.'

const WMO_TIP =
  'The map is this one building, cave or city and nothing else, like many of the game’s dungeons: there is no ground ' +
  'around it, so the terrain tools have nothing to work on.\n\n' +
  'It stands in the middle of the map (0, 0, 0). Place creatures and objects in it in the Editor, as on any map.'

/** The folder a texture is in, under Tileset or Tileset\Expansion01… ("" for the ones in Tileset itself). */
const textureFolder = (path: string): string => /^tileset\\(?:expansion\d+\\)?([^\\]+)\\/i.exec(path)?.[1] ?? ''

/** Ground height and texture: the texture picked, and a list of the client's terrain textures with their pictures. */
function groundFields(defaultTexture: string, defaultHeight = 0): GroundFields {
  const height = h('input', { type: 'number', step: '1', value: String(defaultHeight) }) as HTMLInputElement
  let texture = defaultTexture
  let all: string[] = []

  const thumb = h('div', { class: 'ground-thumb' })
  const chosenName = h('div', { class: 'ground-chosen-name' })
  const chosenFolder = h('div', { class: 'field-note' })
  const search = h('input', {
    type: 'search',
    placeholder: 'Search (grass, dirt, snow…)',
    spellcheck: 'false',
    // Enter searches, it doesn't create the map.
    'data-own-enter': ''
  }) as HTMLInputElement
  const folder = h('select', { title: 'Only the textures of one folder' }) as HTMLSelectElement
  const count = h('div', { class: 'field-note' })
  // Without the archives' file list there is nothing to pick from: the path is typed.
  const path = h('input', {
    type: 'text',
    value: defaultTexture,
    spellcheck: 'false',
    placeholder: 'Tileset\\…\\*.blp'
  }) as HTMLInputElement
  path.hidden = true

  const list = createAssetList({
    thumb: (p, slot) => slot.append(preview(p, 44)),
    name: fileName,
    sub: (p) => folderOf(p.replace(/^tileset[\\/]/i, ''), 2),
    active: (p) => p.toLowerCase() === texture.toLowerCase(),
    pick: (p) => {
      texture = p
      showChosen()
    }
  })

  const showChosen = (): void => {
    thumb.replaceChildren(...(texture ? [preview(texture, 56)] : []))
    chosenName.textContent = texture ? fileName(texture) : 'No texture picked'
    chosenName.title = texture
    chosenFolder.textContent = texture ? folderOf(texture.replace(/^tileset[\\/]/i, ''), 2) : 'Pick one below'
    list.refresh()
  }
  const fill = (): void => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
    const found = all.filter(
      (t) =>
        (!folder.value || textureFolder(t).toLowerCase() === folder.value) &&
        words.every((w) => t.toLowerCase().includes(w))
    )
    list.setItems(found)
    count.textContent = !all.length
      ? 'Reading the client’s textures…'
      : found.length === all.length
        ? plural(all.length, 'texture')
        : found.length
          ? `${found.length.toLocaleString()} of ${plural(all.length, 'texture')}`
          : 'No texture matches.'
  }
  search.addEventListener('input', fill)
  folder.addEventListener('change', fill)
  path.addEventListener('input', () => {
    texture = path.value.trim()
    showChosen()
  })

  const browser = h('div', { class: 'ground-browser' }, h('div', { class: 'ground-filter' }, search, folder), list.el)
  void clientTextures().then((found) => {
    all = found
    if (!all.length) {
      browser.hidden = true
      path.hidden = false
      count.textContent = 'The client’s archives have no file list, so type the texture’s path.'
      return
    }
    const folders = new Map<string, string>()
    for (const t of all) {
      const name = textureFolder(t)
      if (name && !folders.has(name.toLowerCase())) folders.set(name.toLowerCase(), name)
    }
    folder.replaceChildren(
      h('option', { value: '' }, 'All folders'),
      ...[...folders].sort((x, y) => x[1].localeCompare(y[1])).map(([value, name]) => h('option', { value }, name))
    )
    fill()
    requestAnimationFrame(() => list.reveal())
  })
  showChosen()
  fill()
  return {
    el: h(
      'div',
      { class: 'ground-fields' },
      h(
        'label',
        { class: 'field ground-height' },
        h(
          'span',
          { class: 'field-label label-with-tip' },
          'Ground height (yards)',
          infoTip('Ground height', HEIGHT_TIP)
        ),
        height
      ),
      h('span', { class: 'field-label label-with-tip' }, 'Ground texture', infoTip('Ground texture', TEXTURE_TIP)),
      h('div', { class: 'ground-chosen' }, thumb, h('div', { class: 'ground-chosen-text' }, chosenName, chosenFolder)),
      path,
      browser,
      count
    ),
    height: () => Number(height.value),
    texture: () => texture.trim()
  }
}

function field(label: string, control: HTMLElement, className = 'field'): HTMLElement {
  return h('label', { class: className }, h('span', { class: 'field-label' }, label), control)
}

/** The root WMO of a map without terrain: the one picked, and a list of the client's WMOs with their pictures. */
function wmoFields(): { el: HTMLElement; path(): string } {
  let picked = ''
  let all: string[] | null = null
  const thumb = h('span', { class: 'list-thumb new-map-wmo-thumb' })
  const chosenName = h('div', { class: 'ground-chosen-name' })
  const chosenFolder = h('div', { class: 'field-note' })
  const search = h('input', {
    type: 'search',
    placeholder: 'Search (crypt, mine, stormwind…)',
    spellcheck: 'false',
    'data-own-enter': ''
  }) as HTMLInputElement
  const folder = h('select', { title: 'Only the WMOs of one folder' }) as HTMLSelectElement
  const count = h('div', { class: 'field-note' }, 'Reading the client’s WMOs…')
  // Without the archives' file list there is nothing to pick from: the path is typed.
  const typed = h('input', {
    type: 'text',
    spellcheck: 'false',
    placeholder: 'World\\wmo\\Dungeon\\…\\Name.wmo'
  }) as HTMLInputElement
  typed.hidden = true
  const topFolder = (p: string): string => /^world\\wmo\\([^\\]+)\\/i.exec(p)?.[1] ?? 'Other'

  const list = createAssetList({
    thumb: modelThumb,
    name: shortName,
    sub: (p) => folderOf(p),
    active: (p) => p === picked,
    pick: (p) => {
      picked = p
      showChosen()
    }
  })
  const showChosen = (): void => {
    thumb.replaceChildren()
    if (picked && typed.hidden) modelThumb(picked, thumb, () => thumb.isConnected)
    chosenName.textContent = picked ? shortName(picked) : 'No WMO picked'
    chosenName.title = picked
    chosenFolder.textContent = picked ? folderOf(picked) : 'Pick one in the list'
    list.refresh()
  }
  const fill = (): void => {
    if (!all) return
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
    const found = all.filter(
      (p) =>
        (!folder.value || topFolder(p).toLowerCase() === folder.value) &&
        words.every((w) => p.toLowerCase().includes(w))
    )
    list.setItems(found)
    count.textContent =
      found.length === all.length
        ? plural(all.length, 'WMO')
        : found.length
          ? `${found.length.toLocaleString()} of ${plural(all.length, 'WMO')}`
          : 'No WMO matches.'
  }
  search.addEventListener('input', fill)
  folder.addEventListener('change', fill)
  typed.addEventListener('input', () => {
    picked = typed.value.trim()
    showChosen()
  })
  const filter = h('div', { class: 'ground-filter' }, search, folder)
  void window.api.world
    .modelFiles()
    .catch((): string[] => [])
    .then((files) => {
      all = files.filter((f) => /\.wmo$/i.test(f))
      if (!all.length) {
        filter.hidden = list.el.hidden = true
        typed.hidden = false
        count.textContent = 'The client’s archives have no file list, so type the WMO’s path.'
        return
      }
      const folders = new Map(all.map((p) => [topFolder(p).toLowerCase(), topFolder(p)]))
      folder.replaceChildren(
        h('option', { value: '' }, 'All folders'),
        ...[...folders].sort((x, y) => x[1].localeCompare(y[1])).map(([value, name]) => h('option', { value }, name))
      )
      fill()
    })
  showChosen()
  return {
    el: h(
      'div',
      { class: 'new-map-wmo' },
      h('span', { class: 'field-label label-with-tip' }, 'The WMO', infoTip('One WMO, no terrain', WMO_TIP)),
      h('div', { class: 'ground-chosen' }, thumb, h('div', { class: 'ground-chosen-text' }, chosenName, chosenFolder)),
      typed,
      filter,
      list.el,
      count
    ),
    path: () => picked
  }
}

/** The new-map form (the Maps page's New Map, and the wizard dialog). */
export interface NewMapForm {
  el: HTMLElement
  /** Writes the map's files. Rejects with what is wrong (nothing is written then). */
  create(): Promise<NewMapResult>
}

export async function createNewMapForm(): Promise<NewMapForm> {
  const info = await window.api.world.newMapInfo()
  const name = h('input', { type: 'text', placeholder: 'My Island', maxlength: '100' }) as HTMLInputElement
  const directory = h('input', { type: 'text', placeholder: 'MyIsland', spellcheck: 'false' }) as HTMLInputElement
  const id = h('input', {
    type: 'number',
    min: '1',
    max: '65535',
    step: '1',
    value: String(info.nextId)
  }) as HTMLInputElement
  const type = h(
    'select',
    {},
    ...MAP_INSTANCE_TYPES.map((t, i) => h('option', { value: String(i) }, t))
  ) as HTMLSelectElement
  // The folder follows the name until it is typed in itself.
  let folderTyped = false
  name.addEventListener('input', () => {
    if (folderTyped) return
    const words = name.value
      .replace(/[^A-Za-z0-9 _]/g, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    directory.value = words
      .map((w) => w[0]!.toUpperCase() + w.slice(1))
      .join('')
      .replace(/^[^A-Za-z]+/, '')
      .slice(0, 64)
  })
  directory.addEventListener('input', () => (folderTyped = directory.value !== ''))
  const ground = groundFields(info.defaultTexture)
  const grid = tileGrid(null, [32 * 64 + 31, 32 * 64 + 32, 31 * 64 + 31, 31 * 64 + 32], () => {})
  const terrain = h('div', { class: 'new-map-terrain' }, grid.el, ground.el)
  // Terrain tiles, or one WMO the WDT places (a dungeon or city with no terrain).
  const kind = h(
    'select',
    { title: 'Terrain tiles, or one WMO with no terrain (like most dungeons)' },
    h('option', { value: 'terrain' }, 'Terrain tiles'),
    h('option', { value: 'wmo' }, 'One WMO, no terrain')
  ) as HTMLSelectElement
  const wmo = wmoFields()
  wmo.el.hidden = true
  kind.addEventListener('change', () => {
    const one = kind.value === 'wmo'
    wmo.el.hidden = !one
    terrain.hidden = one
  })
  const dbcConfirm = h('input', { type: 'checkbox' }) as HTMLInputElement
  const body = h(
    'div',
    { class: 'form-stack new-map' },
    h(
      'div',
      { class: 'form-row' },
      field('Name', name, 'field new-map-name'),
      field('Folder', directory),
      field('Map id', id),
      field('Type', type, 'field new-map-type'),
      field('Map is', kind, 'field new-map-kind')
    ),
    wmo.el,
    terrain,
    h(
      'p',
      { class: 'field-note' },
      `The map’s files (tiles, WDT and WDL; a WMO map has only its WDT) go to ${info.mapsFolder}\\World\\Maps\\<folder>; Map.dbc with the new row goes to ${info.dbcFolder}. ` +
        'Nothing is written into the client. If you keep Map.dbc in the DBC database, import the new Map.dbc there before exporting it again.'
    ),
    info.dbcIsSource
      ? h(
          'label',
          { class: 'check field-note', 'data-kind': 'warning' },
          dbcConfirm,
          h('span', {}, `The DBC export folder is the DBC folder: write Map.dbc into ${info.dbcFolder}`)
        )
      : null
  )
  return {
    el: body,
    create: async () => {
      const one = kind.value === 'wmo'
      if (one && !wmo.path()) throw new Error('Pick the WMO the map is made of.')
      return window.api.world.createMap({
        id: Number(id.value),
        directory: directory.value.trim(),
        name: name.value.trim(),
        instanceType: Number(type.value),
        tiles: grid.selected(),
        height: ground.height(),
        texture: ground.texture(),
        writeDbcFolder: dbcConfirm.checked,
        wmo: one ? wmo.path() : undefined
      })
    }
  }
}

/** The map creation wizard. Resolves the result once the files are written, or null when cancelled. */
export async function newMapDialog(): Promise<NewMapResult | null> {
  const form = await createNewMapForm()
  return new Promise((resolve) => {
    openModal({
      title: 'New map',
      icon: faEarthEurope,
      width: 860,
      body: form.el,
      onCancel: () => resolve(null),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve(null) },
        { label: 'Create', kind: 'primary', icon: faPlus, onClick: async () => resolve(await form.create()) }
      ]
    })
  })
}

/**
 * A map's tiles as a picture; the tile under the cursor is named under it. Click one the map has to select it;
 * the Teleport button, or a double click, calls `teleport` with it.
 */
export function tileOverview(tiles: Uint8Array, teleport: (x: number, y: number) => void): HTMLElement {
  let selected: number | null = null
  const label = h('span', {}, 'Teleport')
  const go = h(
    'button',
    { class: 'btn', type: 'button', title: 'Open the Editor over the selected tile (ADT)', disabled: true },
    fa(faLocationArrow),
    label
  )
  const open = (): void => {
    if (selected !== null) teleport(selected % 64, Math.floor(selected / 64))
  }
  go.addEventListener('click', open)
  return tileGrid(tiles, [], () => {}, {
    select: (cell) => {
      selected = cell
      label.textContent = `Teleport to ${cell % 64}_${Math.floor(cell / 64)}`
      go.disabled = false
    },
    open,
    button: go
  }).el
}

/** Edit mode's Add tiles: flat tiles where the map has none. Resolves the result, or null when cancelled. */
export async function addTilesDialog(map: {
  id: number
  name: string
  tiles: Uint8Array
  /** The ground texture to start with (the map's own); else the wizard's default. */
  texture?: string
}): Promise<NewMapResult | null> {
  const info = await window.api.world.newMapInfo()
  // Next to the map's tiles, to start with: the first free tile east of one it has.
  const first = map.tiles.findIndex((t, i) => !t && i % 64 > 0 && !!map.tiles[i - 1])
  const grid = tileGrid(map.tiles, first >= 0 ? [first] : [], () => {})
  const ground = groundFields(map.texture || info.defaultTexture)
  const body = h(
    'div',
    { class: 'form-stack new-map' },
    h('p', {}, `Pick where ${map.name} gets new tiles (the grey ones it has).`),
    h('div', { class: 'new-map-terrain' }, grid.el, ground.el),
    h(
      'p',
      { class: 'field-note' },
      `New flat tiles, and copies of the map's WDT and WDL, go to ${info.mapsFolder}. The client's files are not changed.`
    )
  )
  return new Promise((resolve) => {
    openModal({
      title: `Add tiles to ${map.name}`,
      icon: faPlus,
      width: 860,
      body,
      onCancel: () => resolve(null),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve(null) },
        {
          label: 'Add tiles',
          kind: 'primary',
          icon: faPlus,
          onClick: async () => {
            resolve(await window.api.world.addTiles(map.id, grid.selected(), ground.height(), ground.texture()))
          }
        }
      ]
    })
  })
}
