import { h } from '../../lib/dom'
import type { TerrainEditor } from './terrain-editor'
import { assetTabs, createAssetList, folderOf } from './asset-list'

/**
 * The texture picker of edit mode's texture brush: the texture picked (left panel) and a browser over the textures
 * the map uses or all of the client's (the archives' file lists), each row with its picture (right panel).
 * Pictures are decoded when their row scrolls into view.
 */

let allTextures: Promise<string[]> | null = null
/** The client's terrain textures (read once; empty when the archives have no file list). */
export function clientTextures(): Promise<string[]> {
  allTextures ??= window.api.world.terrainTextures().catch(() => [])
  return allTextures
}

const thumbnails = new Map<string, Promise<ImageData | null>>()
function thumbnail(path: string): Promise<ImageData | null> {
  let found = thumbnails.get(path.toLowerCase())
  if (!found) {
    found = window.api.world
      .texture({ path, maxSize: 64 })
      .then((data) => (data ? new ImageData(new Uint8ClampedArray(data.rgba), data.width, data.height) : null))
      .catch(() => null)
    thumbnails.set(path.toLowerCase(), found)
  }
  return found
}

/** A square canvas that shows the texture once it has been decoded. */
export function preview(path: string, size: number): HTMLCanvasElement {
  const canvas = h('canvas', { width: String(size), height: String(size), class: 'terrain-thumb' }) as HTMLCanvasElement
  void thumbnail(path).then((image) => {
    if (!image) return
    const source = document.createElement('canvas')
    source.width = image.width
    source.height = image.height
    source.getContext('2d')!.putImageData(image, 0, 0)
    canvas.getContext('2d')!.drawImage(source, 0, 0, size, size)
  })
  return canvas
}

/** A texture's name for people: its path without the Tileset folder and the extension. */
export function textureLabel(path: string): string {
  return path.replace(/^tileset\\/i, '').replace(/\.blp$/i, '')
}

export interface TexturePicker {
  /** The picked texture, large (the left panel). */
  chosen: HTMLElement
  /** The search, the tabs and the list with pictures (the right panel). */
  browser: HTMLElement
  refresh(): void
}

type Scope = 'map' | 'all' | 'recent'

/** The textures picked this session, newest first (the Recent tab). */
const recent: string[] = []

export function createTexturePicker(editor: TerrainEditor): TexturePicker {
  const chosenImage = h('div', { class: 'terrain-chosen-image' })
  const chosenName = h('div', { class: 'terrain-chosen-name' })
  const chosen = h('div', { class: 'terrain-chosen' }, chosenImage, chosenName)
  const search = h('input', {
    type: 'search',
    placeholder: 'Search textures (dirt, snow, grass…)',
    title: 'Search the terrain textures by name'
  })
  const note = h('div', { class: 'muted terrain-textures-note' })

  let all: string[] = []
  let loaded = false
  let scope: Scope = 'map'
  void clientTextures().then((list) => {
    all = list
    loaded = true
    key = ''
    refresh()
  })

  const list = createAssetList({
    thumb: (path, slot) => slot.append(preview(path, 44)),
    name: (path) => shortName(path).replace(/\.blp$/i, ''),
    sub: (path) => folderOf(path.replace(/^tileset[\\/]/i, ''), 2),
    active: (path) => path === editor.paintTexture,
    pick: (path) => editor.pickTexture(path)
  })
  const tabs = assetTabs<Scope>(
    [
      { id: 'map', label: 'This map', title: 'The textures the loaded tiles use' },
      { id: 'all', label: 'All', title: 'Every terrain texture in the client’s archives' },
      { id: 'recent', label: 'Recent', title: 'The textures picked this session, newest first' }
    ],
    () => scope,
    (id) => {
      scope = id
      key = ''
      refresh()
    }
  )
  const browser = h(
    'div',
    { class: 'terrain-group asset-browser' },
    h('h2', {}, 'Textures'),
    tabs.el,
    search,
    list.el,
    note
  )

  let key = ''
  let shownFor = ''
  search.addEventListener('input', () => {
    key = ''
    refresh()
  })

  function results(): string[] {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const source = scope === 'map' ? editor.mapTextures : scope === 'recent' ? recent : all
    const seen = new Set<string>()
    const found: string[] = []
    for (const path of source) {
      const lower = path.toLowerCase()
      if (seen.has(lower) || !words.every((w) => lower.includes(w))) continue
      seen.add(lower)
      found.push(path)
    }
    return found
  }

  function refresh(): void {
    // The picked texture.
    if (editor.paintTexture !== shownFor) {
      shownFor = editor.paintTexture ?? ''
      if (editor.paintTexture) {
        const lower = editor.paintTexture.toLowerCase()
        const at = recent.findIndex((p) => p.toLowerCase() === lower)
        if (at >= 0) recent.splice(at, 1)
        recent.unshift(editor.paintTexture)
        if (recent.length > 40) recent.length = 40
      }
      chosenImage.replaceChildren(
        editor.paintTexture ? preview(editor.paintTexture, 72) : h('div', { class: 'terrain-thumb empty' })
      )
      chosenName.textContent = editor.paintTexture ? textureLabel(editor.paintTexture) : ''
      chosenName.title = editor.paintTexture ?? ''
      if (!editor.paintTexture)
        chosenName.textContent = 'No texture picked: choose one in the list on the right, or Ctrl+click the map.'
      list.reveal()
    }
    tabs.refresh()
    const paths = results()
    const next = `${scope}|${search.value}|${scope === 'all' ? all.length : paths.join('|')}`
    if (next !== key) {
      key = next
      list.setItems(paths)
      const source = scope === 'map' ? editor.mapTextures.length : scope === 'recent' ? recent.length : all.length
      note.textContent =
        scope === 'map' && !source
          ? 'Nothing loaded yet.'
          : scope === 'recent' && !source
            ? 'Textures you pick show here.'
            : scope === 'all' && loaded && !all.length
              ? 'The client archives have no file list, so only the textures this map uses can be listed.'
              : paths.length === source
                ? `${source.toLocaleString()} textures`
                : `${paths.length.toLocaleString()} of ${source.toLocaleString()} textures`
    }
    list.refresh()
  }
  refresh()
  return { chosen, browser, refresh }
}

const shortName = (path: string): string => path.split(/[\\/]/).pop() ?? path
