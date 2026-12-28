import {
  faEarthEurope,
  faMagnifyingGlass,
  faMap,
  faPen,
  faPlus,
  faTrashCan,
  faTrashCanArrowUp
} from '@fortawesome/free-solid-svg-icons'
import { plural } from '@shared/text'
import { MAP_INSTANCE_TYPES } from '@shared/world-edit'
import { TILE_SIZE, type MapListItem, type WorldMapInfo } from '@shared/world'
import { assetTabs, createAssetList } from '../../components/map-editor/asset-list'
import {
  addTilesDialog,
  createNewMapForm,
  tileOverview,
  type NewMapForm
} from '../../components/map-editor/new-map-dialog'
import { modelThumb } from '../../components/map-editor/object-panel'
import { confirmModal, openModal } from '../../components/modal'
import { pageHeader } from '../../components/page-header'
import { toast } from '../../components/toast'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { navigate, type PageArgs } from '../../lib/navigation'
import type { PageInstance } from '../index'

/**
 * The Maps page: every map with a WDT (the client's, and the ones in the Maps export folder), what the picked one is
 * made of, New Map, and Rename and Delete for any map (deleted ones the client still has can be restored). Reads the
 * client's files; what it writes goes to the export folders.
 */

type Scope = 'all' | 'world' | 'instance' | 'pvp' | 'exported' | 'deleted'
const IN_SCOPE: Record<Scope, (m: MapListItem) => boolean> = {
  all: () => true,
  world: (m) => m.instanceType === 0,
  instance: (m) => m.instanceType === 1 || m.instanceType === 2,
  pvp: (m) => m.instanceType === 3 || m.instanceType === 4,
  exported: (m) => m.exported,
  deleted: () => true
}

const typeName = (type: number): string => MAP_INSTANCE_TYPES[type] ?? `Type ${type}`
const NOTHING_PICKED = 'Pick a map in the list, or make a new one.'

/** `args.entry`: a map to show; `args.create`: the new-map form open. */
export async function renderMaps(root: HTMLElement, args?: PageArgs): Promise<PageInstance> {
  let maps = new Map<string, MapListItem>()
  /** Out of Map.dbc, but in the DBC folder or the client (the Deleted tab). */
  let deleted = new Map<string, MapListItem>()
  const itemOf = (key: string): MapListItem => maps.get(key) ?? deleted.get(key)!
  let current: number | null = null
  let scope: Scope = 'all'
  /** The new-map form while it's open, and whether something was changed in it. */
  let form: NewMapForm | null = null
  let formTouched = false
  let ticket = 0

  const newBtn = h('button', { class: 'btn primary', type: 'button' }, fa(faPlus), 'New Map')
  const search = h('input', { type: 'search', placeholder: 'Search name, id or folder', spellcheck: 'false' })
  const count = h('span', { class: 'muted' })
  const list = createAssetList({
    thumb: (key, slot) => slot.replaceWith(h('span', { class: 'list-entry' }, key)),
    name: (key) => itemOf(key).name,
    sub: (key) => {
      const m = itemOf(key)
      return `${typeName(m.instanceType)} · ${m.directory}${m.exported ? ' · exported' : ''}`
    },
    title: (key) => itemOf(key).name,
    active: (key) => !form && Number(key) === current,
    pick: (key) => void pick(Number(key)),
    rowHeight: 40,
    rowClass: 'map-row'
  })
  const tabs = assetTabs<Scope>(
    [
      { id: 'all', label: 'All' },
      { id: 'world', label: 'World' },
      { id: 'instance', label: 'Instances', title: 'Dungeons and raids' },
      { id: 'pvp', label: 'PvP', title: 'Battlegrounds and arenas' },
      { id: 'exported', label: 'Exported', title: 'Maps with files in the Maps export folder: made here, or changed' },
      { id: 'deleted', label: 'Deleted', title: 'Maps deleted from Map.dbc that can be restored' }
    ],
    () => scope,
    (id) => {
      scope = id
      filter()
    }
  )
  const pane = h('div', { class: 'editor-pane' })
  root.replaceChildren(
    pageHeader(faEarthEurope, 'Maps', h('span', { class: 'spacer' }), newBtn),
    h(
      'div',
      { class: 'page-body split' },
      h(
        'div',
        { class: 'list panel maps-list' },
        h('div', { class: 'list-search' }, fa(faMagnifyingGlass), search),
        tabs.el,
        list.el,
        h('div', { class: 'list-footer' }, count)
      ),
      pane
    )
  )

  function filter(): void {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const source = scope === 'deleted' ? deleted : maps
    const found = [...source.values()].filter(
      (m) => IN_SCOPE[scope](m) && words.every((w) => `${m.id} ${m.name} ${m.directory}`.toLowerCase().includes(w))
    )
    list.setItems(found.map((m) => String(m.id)))
    count.textContent = found.length
      ? found.length === source.size
        ? plural(source.size, 'map')
        : `${found.length} of ${plural(source.size, 'map')}`
      : scope === 'exported' && !words.length
        ? 'Nothing exported yet: maps you make show here.'
        : scope === 'deleted' && !words.length
          ? 'No deleted maps.'
          : 'No map matches.'
  }

  const editor = (header: (Node | string)[], ...content: Node[]): void =>
    pane.replaceChildren(
      h(
        'div',
        { class: 'editor' },
        h('div', { class: 'editor-header' }, ...header),
        h('div', { class: 'editor-content' }, ...content)
      )
    )
  const message = (text: string): void => pane.replaceChildren(h('p', { class: 'muted' }, text))

  async function load(): Promise<void> {
    const found = await window.api.world.maps()
    if ('unavailable' in found) {
      message(found.unavailable)
      return
    }
    maps = new Map(found.map((m) => [String(m.id), m]))
    deleted = new Map((await window.api.world.deletedMaps()).map((m) => [String(m.id), m]))
    filter()
  }

  /** True when the new-map form can go: nothing changed in it, or the user says so. */
  async function canDrop(): Promise<boolean> {
    if (!form || !formTouched) return true
    return confirmModal({
      title: 'Discard New Map',
      message: 'The new map hasn’t been created. Leave without creating it?',
      confirmLabel: 'Discard',
      danger: true
    })
  }

  async function pick(id: number): Promise<void> {
    if (await canDrop()) await show(id)
  }

  async function show(id: number): Promise<void> {
    form = null
    formTouched = false
    current = id
    const mine = ++ticket
    list.refresh()
    const gone = maps.has(String(id)) ? undefined : deleted.get(String(id))
    if (gone) return showDeleted(gone)
    try {
      const info = await window.api.world.map(id)
      if (mine !== ticket) return
      if ('unavailable' in info) message(info.unavailable)
      else showMap(info, maps.get(String(id)))
    } catch (err) {
      if (mine === ticket) message(`Couldn’t read map ${id}: ${errorMessage(err)}`)
    }
  }

  /**
   * The DBC export folder can be the DBC folder itself: then each write to it is confirmed with a box. Null when it
   * isn't, so nothing has to be asked.
   */
  async function dbcFolderBox(): Promise<{ el: HTMLElement; checked(): boolean } | null> {
    const info = await window.api.world.newMapInfo()
    if (!info.dbcIsSource) return null
    const box = h('input', { type: 'checkbox' })
    return {
      el: h(
        'label',
        { class: 'check field-note', 'data-kind': 'warning' },
        box,
        h('span', {}, `The DBC export folder is the DBC folder: write Map.dbc into ${info.dbcFolder}`)
      ),
      checked: () => box.checked
    }
  }

  async function rename(id: number, name: string): Promise<void> {
    const confirm = await dbcFolderBox()
    const input = h('input', { type: 'text', value: name, maxlength: '100' })
    openModal({
      title: `Rename ${name}`,
      icon: faPen,
      body: h(
        'div',
        { class: 'form-stack' },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Name'), input),
        h('p', { class: 'field-note' }, 'The name players see. The map’s folder and files keep theirs.'),
        confirm?.el ?? null
      ),
      buttons: [
        { label: 'Cancel', kind: 'ghost', onClick: () => {} },
        {
          label: 'Rename',
          kind: 'primary',
          onClick: async () => {
            const to = input.value.trim()
            if (to === name) return
            const result = await window.api.world.renameMap(id, to, confirm?.checked())
            toast(`Renamed to ${to} in ${result.dbcPath}`, 'success')
            await reload(id)
          }
        }
      ]
    })
    input.select()
  }

  /** Asks twice: what goes, then whether they are sure. */
  async function remove(info: WorldMapInfo, item: MapListItem | undefined): Promise<void> {
    const confirm = await dbcFolderBox()
    const points = [
      'It is taken out of Map.dbc in the DBC export folder, so the game and server no longer know the map.',
      item?.exported
        ? `Its files in the Maps export folder (World\\Maps\\${info.directory}: everything made or edited here) go to the Recycle Bin.`
        : '',
      'The client’s own files and the database are not changed. Creatures, objects, teleports and quests that use the map stay in the database but won’t work.'
    ].filter(Boolean)
    const yes = await confirmModal({
      title: `Delete ${info.name}`,
      icon: faTrashCan,
      message: h(
        'div',
        { class: 'form-stack' },
        h('p', {}, `This deletes map ${info.id}, ${info.name}:`),
        h('ul', { class: 'maps-delete-list' }, ...points.map((p) => h('li', {}, p))),
        confirm?.el ?? null
      ),
      confirmLabel: 'Delete…',
      danger: true
    })
    if (!yes) return
    const sure = await confirmModal({
      title: 'Are You Sure?',
      icon: faTrashCan,
      message: `Really delete ${info.name} (map ${info.id})?`,
      confirmLabel: 'Yes, Delete It',
      danger: true
    })
    if (!sure) return
    try {
      await window.api.world.deleteMap(info.id, confirm?.checked())
      toast(`Deleted ${info.name}`, 'success')
    } finally {
      current = null
      await load()
      list.refresh()
      message(
        deleted.has(String(info.id))
          ? `${info.name} is deleted. You can bring it back from the Deleted tab.`
          : `${info.name} is deleted.`
      )
    }
  }

  /** Reads the list again, stays where it was scrolled to, and shows a map. */
  async function reload(id: number): Promise<void> {
    await load()
    list.reveal()
    if (!form) await show(id)
  }

  function showDeleted(item: MapListItem): void {
    const restore = h('button', { class: 'btn primary', type: 'button' }, fa(faTrashCanArrowUp), 'Restore')
    restore.addEventListener('click', () => {
      void (async () => {
        const confirm = await dbcFolderBox()
        if (confirm) {
          const yes = await confirmModal({
            title: `Restore ${item.name}`,
            message: confirm.el,
            confirmLabel: 'Restore'
          })
          if (!yes) return
        }
        await window.api.world.restoreMap(item.id, confirm?.checked())
        toast(`Restored ${item.name}`, 'success')
        scope = 'all'
        tabs.refresh()
        await reload(item.id)
      })().catch((err) => toast(errorMessage(err), 'error'))
    })
    editor(
      [
        h('span', { class: 'entry-badge' }, String(item.id)),
        h('span', { class: 'editor-title' }, item.name),
        h('span', { class: 'chip' }, 'Deleted'),
        h('span', { class: 'spacer' }),
        restore
      ],
      h(
        'p',
        { class: 'tab-intro' },
        'This map is out of the exported Map.dbc, but the DBC folder or the client still has it. Restore puts it back under its original name. Files you had edited are in the Recycle Bin.'
      )
    )
  }

  function showMap(info: WorldMapInfo, item: MapListItem | undefined): void {
    const open = h('button', { class: 'btn primary', type: 'button' }, fa(faMap), 'Open in Editor')
    open.addEventListener('click', () => navigate('map', { map: info.id }))
    const add = h(
      'button',
      { class: 'btn', type: 'button', title: 'New flat tiles where the map has none' },
      fa(faPlus),
      'Add Tiles…'
    )
    add.addEventListener('click', () => {
      void (async () => {
        const result = await addTilesDialog({ id: info.id, name: info.name, tiles: info.tiles })
        if (!result) return
        const tiles = result.files.filter((f) => /\.adt$/i.test(f)).length
        toast(`Added ${plural(tiles, 'tile')} to ${info.name}`, 'success')
        await load()
        if (current === info.id && !form) await show(info.id)
      })().catch((err) => toast(errorMessage(err), 'error'))
    })
    const renameBtn = h('button', { class: 'btn', type: 'button' }, fa(faPen), 'Rename…')
    renameBtn.addEventListener(
      'click',
      () => void rename(info.id, info.name).catch((err) => toast(errorMessage(err), 'error'))
    )
    const deleteBtn = h('button', { class: 'btn danger', type: 'button' }, fa(faTrashCan), 'Delete…')
    deleteBtn.addEventListener('click', () => void remove(info, item).catch((err) => toast(errorMessage(err), 'error')))
    const facts: [string, string][] = [
      ['Map id', String(info.id)],
      ['Type', typeName(item?.instanceType ?? 0)],
      ['Folder', `World\\Maps\\${info.directory}`]
    ]
    if (info.wmo) facts.push(['Made of', `One WMO, no terrain: ${info.wmo.path}`])
    else {
      const cells: number[] = []
      info.tiles.forEach((t, i) => t && cells.push(i))
      const span = (values: number[]): number => Math.max(...values) - Math.min(...values) + 1
      const yards = (tiles: number): string => Math.round(tiles * TILE_SIZE).toLocaleString()
      facts.push(['Made of', plural(info.tileCount, 'terrain tile')])
      if (cells.length) {
        const wide = span(cells.map((c) => c % 64))
        const high = span(cells.map((c) => Math.floor(c / 64)))
        facts.push(['Reaches', `${yards(wide)} × ${yards(high)} yards (${wide} × ${high} tiles)`])
      }
    }
    facts.push([
      'Files',
      item?.exported ? 'Has files in the Maps export folder (made or changed here)' : 'In the client only'
    ])
    const thumb = h('span', { class: 'list-thumb maps-wmo' })
    editor(
      [
        h('span', { class: 'entry-badge' }, String(info.id)),
        h('span', { class: 'editor-title' }, info.name),
        h('span', { class: 'spacer' }),
        deleteBtn,
        renameBtn,
        ...(info.wmo ? [] : [add]),
        open
      ],
      h(
        'div',
        { class: 'maps-detail' },
        info.wmo ? thumb : tileOverview(info.tiles, (x, y) => navigate('map', { map: info.id, tile: [x, y] })),
        h('dl', { class: 'maps-facts' }, ...facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))
      )
    )
    if (info.wmo) modelThumb(info.wmo.path, thumb, () => thumb.isConnected)
  }

  async function startNew(): Promise<void> {
    if (form) return
    const mine = ++ticket
    let made: NewMapForm
    try {
      made = await createNewMapForm()
    } catch (err) {
      toast(errorMessage(err), 'error')
      return
    }
    if (mine !== ticket) return
    form = made
    formTouched = false
    list.refresh()
    const error = h('div', { class: 'modal-error' })
    error.hidden = true
    const create = h('button', { class: 'btn primary', type: 'button' }, fa(faPlus), 'Create Map')
    const cancel = h('button', { class: 'btn ghost', type: 'button' }, 'Cancel')
    create.addEventListener('click', () => {
      void (async () => {
        create.disabled = cancel.disabled = true
        error.hidden = true
        try {
          const result = await made.create()
          toast(`Created map ${result.id} in ${result.folder}`, 'success')
          // The list shows it, whatever was searched for.
          search.value = ''
          scope = 'all'
          tabs.refresh()
          form = null
          current = result.id
          await load()
          list.reveal()
          await show(result.id)
        } catch (err) {
          error.textContent = errorMessage(err)
          error.hidden = false
          create.disabled = cancel.disabled = false
        }
      })()
    })
    cancel.addEventListener('click', () => {
      void (async () => {
        if (!(await canDrop())) return
        if (current !== null) return show(current)
        form = null
        message(NOTHING_PICKED)
      })()
    })
    const body = h('div', { class: 'maps-new' }, made.el)
    const touched = (): void => void (formTouched = true)
    body.addEventListener('input', touched)
    body.addEventListener('change', touched)
    // Picking tiles, a texture or a WMO counts as well.
    body.addEventListener('click', touched)
    editor(
      [h('span', { class: 'editor-title' }, 'New map'), h('span', { class: 'spacer' }), cancel, create],
      error,
      body
    )
    body.querySelector('input')?.focus()
  }

  search.addEventListener('input', filter)
  newBtn.addEventListener('click', () => void startNew())

  message('Reading the maps…')
  try {
    await load()
    if (maps.size) {
      message(NOTHING_PICKED)
      if (args?.create) await startNew()
      else if (args?.entry !== undefined) {
        await show(args.entry)
        list.reveal()
      }
    }
  } catch (err) {
    message(`Couldn’t read the map list: ${errorMessage(err)}`)
  }

  return {
    isDirty: () => !!form && formTouched,
    canLeave: canDrop,
    dispose: () => void ticket++
  }
}
