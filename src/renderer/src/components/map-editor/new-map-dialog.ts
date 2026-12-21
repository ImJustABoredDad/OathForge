import { faEarthEurope, faPlus } from '@fortawesome/free-solid-svg-icons'
import { MAP_INSTANCE_TYPES, type NewMapResult } from '@shared/world-edit'
import { h } from '../../lib/dom'
import { openModal } from '../modal'
import { clientTextures, preview, textureLabel } from './terrain-textures'

/**
 * The map creation wizard (New map) and edit mode's Add tiles: a 64 × 64 grid to pick tiles on, the ground's
 * height and texture, and for a new map its Map.dbc row (id, folder, name, type). The files go to the export folders.
 */

const CELL = 7
const GRID = 64 * CELL
/** Most texture names offered at once; typing narrows them. */
const MAX_TEXTURES = 200

interface TileGrid {
  el: HTMLElement
  selected(): number[]
}

/** The tile grid: click or drag to pick tiles (dragging from a picked tile unpicks). `locked`: tiles the map has. */
function tileGrid(locked: Uint8Array | null, initial: number[], onChange: () => void): TileGrid {
  const picked = new Uint8Array(4096)
  for (const t of initial) picked[t] = 1
  const canvas = h('canvas', {
    class: 'tile-grid-canvas',
    width: String(GRID),
    height: String(GRID)
  }) as HTMLCanvasElement
  const hover = h('span', { class: 'field-note' }, 'Click or drag to pick tiles; Shift+drag picks a rectangle.')
  const count = h('span', { class: 'field-note' })
  const clear = h('button', { class: 'btn ghost', type: 'button' }, 'Clear')
  const ctx = canvas.getContext('2d')!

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
    let n = 0
    for (const p of picked) n += p
    count.textContent = `${n} tile${n === 1 ? '' : 's'} picked`
  }

  const cellAt = (e: PointerEvent): number | null => {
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
  canvas.addEventListener('pointerdown', (e) => {
    const cell = cellAt(e)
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
        ? 'Click or drag to pick tiles; Shift+drag picks a rectangle.'
        : `Tile ${cell % 64}_${Math.floor(cell / 64)}${locked?.[cell] ? ' (on the map already)' : ''}`
    paint(cell)
  })
  const stop = (): void => {
    painting = null
    box = null
  }
  canvas.addEventListener('pointerup', stop)
  canvas.addEventListener('pointercancel', stop)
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
      h('div', { class: 'tile-grid-info' }, hover, h('span', { class: 'spacer' }), count, clear)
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

/** Ground height and texture (a search over the client's terrain textures, with a thumbnail of the one picked). */
function groundFields(defaultTexture: string, defaultHeight = 0): GroundFields {
  const height = h('input', { type: 'number', step: '1', value: String(defaultHeight) }) as HTMLInputElement
  const listId = `ground-textures-${Math.random().toString(36).slice(2)}`
  const texture = h('input', {
    type: 'text',
    value: defaultTexture,
    list: listId,
    spellcheck: 'false',
    placeholder: 'Tileset\\…\\*.blp'
  }) as HTMLInputElement
  const options = h('datalist', { id: listId })
  const thumb = h('div', { class: 'ground-thumb' })
  let all: string[] = []
  const showThumb = (): void => {
    const known = all.find((t) => t.toLowerCase() === texture.value.trim().toLowerCase())
    thumb.replaceChildren(...(known ? [preview(known, 56)] : []))
    thumb.title = known ? textureLabel(known) : 'Not a texture of the client'
  }
  const fill = (): void => {
    const words = texture.value
      .toLowerCase()
      .split(/[\s\\]+/)
      .filter(Boolean)
    const found = all.filter((t) => words.every((w) => t.toLowerCase().includes(w))).slice(0, MAX_TEXTURES)
    options.replaceChildren(...found.map((t) => h('option', { value: t })))
  }
  void clientTextures().then((list) => {
    all = list
    fill()
    showThumb()
  })
  texture.addEventListener('input', () => {
    fill()
    showThumb()
  })
  return {
    el: h(
      'div',
      { class: 'form-row align-top' },
      h('label', { class: 'field ground-height' }, h('span', { class: 'field-label' }, 'Height (yd)'), height),
      h(
        'label',
        { class: 'field ground-texture' },
        h('span', { class: 'field-label' }, 'Ground texture'),
        texture,
        options
      ),
      thumb
    ),
    height: () => Number(height.value),
    texture: () => texture.value.trim()
  }
}

function field(label: string, control: HTMLElement, className = 'field'): HTMLElement {
  return h('label', { class: className }, h('span', { class: 'field-label' }, label), control)
}

/** The map creation wizard. Resolves the result once the files are written, or null when cancelled. */
export async function newMapDialog(): Promise<NewMapResult | null> {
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
  // Terrain tiles, or one WMO the WDT places (a dungeon or city with no terrain).
  const kind = h(
    'select',
    { title: 'Terrain tiles, or one WMO with no terrain (like most dungeons)' },
    h('option', { value: 'terrain' }, 'Terrain tiles'),
    h('option', { value: 'wmo' }, 'One WMO, no terrain')
  ) as HTMLSelectElement
  const wmo = h('input', {
    type: 'text',
    list: 'new-map-wmos',
    placeholder: 'World\\wmo\\Dungeon\\…\\Name.wmo',
    spellcheck: 'false',
    title: 'The root WMO the map is (type to search the client’s WMOs)'
  }) as HTMLInputElement
  const wmoList = h('datalist', { id: 'new-map-wmos' })
  let wmosListed = false
  const wmoBox = h('div', { class: 'form-row' }, field('WMO', wmo, 'field new-map-wmo'), wmoList)
  wmoBox.hidden = true
  kind.addEventListener('change', () => {
    const one = kind.value === 'wmo'
    wmoBox.hidden = !one
    ground.el.hidden = one
    grid.el.hidden = one
    if (one && !wmosListed) {
      wmosListed = true
      void window.api.world.modelFiles().then((files) => {
        wmoList.replaceChildren(...files.filter((f) => /\.wmo$/i.test(f)).map((f) => h('option', { value: f })))
      })
    }
  })
  const dbcConfirm = h('input', { type: 'checkbox' }) as HTMLInputElement
  const body = h(
    'div',
    { class: 'form-stack new-map' },
    h(
      'div',
      { class: 'form-row' },
      field('Name', name),
      field('Folder', directory),
      field('Map id', id),
      field('Type', type, 'field new-map-type')
    ),
    h('div', { class: 'form-row' }, field('Map is', kind, 'field new-map-type')),
    wmoBox,
    ground.el,
    grid.el,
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
  return new Promise((resolve) => {
    openModal({
      title: 'New map',
      icon: faEarthEurope,
      width: 560,
      body,
      onCancel: () => resolve(null),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => resolve(null) },
        {
          label: 'Create',
          kind: 'primary',
          icon: faPlus,
          onClick: async () => {
            const result = await window.api.world.createMap({
              id: Number(id.value),
              directory: directory.value.trim(),
              name: name.value.trim(),
              instanceType: Number(type.value),
              tiles: grid.selected(),
              height: ground.height(),
              texture: ground.texture(),
              writeDbcFolder: dbcConfirm.checked,
              wmo: kind.value === 'wmo' ? wmo.value.trim() : undefined
            })
            resolve(result)
          }
        }
      ]
    })
  })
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
    ground.el,
    grid.el,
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
      width: 560,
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
