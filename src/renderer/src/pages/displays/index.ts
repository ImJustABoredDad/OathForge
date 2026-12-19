import {
  faArrowLeft,
  faArrowRight,
  faCopy,
  faDragon,
  faDungeon,
  faEye,
  faLandmark,
  faShieldHalved,
  faShuffle,
  faLayerGroup,
  faWandMagicSparkles
} from '@fortawesome/free-solid-svg-icons'
import { matchesSet, showSet, WORN } from './set-viewer'
import type { DisplaySet, SetPiece, DisplayKind, DisplayListItem, DisplayUser } from '@shared/model'
import { iconCanvas } from '../../components/preview/item-tooltip'
import { modelViewSettings, PreviewPanel, saveModelViewSettings } from '../../components/preview/preview-panel'
import { createRecordIndex, type RecordIndex } from '../../components/record/record-index'
import { amountSort, createRecordList, entrySort, nameSort, type RecordList } from '../../components/record/record-list'
import { createTabs } from '../../components/tabs'
import { debounce, errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import type { PageInstance } from '../index'
import { pageHeader } from '../../components/page-header'
import type { ThumbKind } from '../../components/model-view/thumbnails'

/**
 * Display ID Finder: every CreatureDisplayInfo / ItemDisplayInfo record from the DBC files,
 * searchable, with its model, where it's used, and a Random button. Only reads.
 */

/** The tabs whose rows get a picture of the model. */
const modelKinds = new Set<FinderKind>(['creature', 'item', 'gameobject', 'wmo'])

type FinderKind = DisplayKind | 'set'
const KINDS: {
  id: FinderKind
  label: string
  icon: typeof faDragon
  plural: string
  placeholder: string
  users: string
}[] = [
  {
    id: 'creature',
    label: 'Creature Displays',
    icon: faDragon,
    plural: 'creature displays',
    placeholder: 'Search id, model or texture…',
    users: 'Creatures using it'
  },
  {
    id: 'item',
    label: 'Item Displays',
    icon: faShieldHalved,
    plural: 'item displays',
    placeholder: 'Search id, model, texture or icon…',
    users: 'Items using it'
  },
  {
    id: 'set',
    label: 'Set Viewer',
    icon: faLayerGroup,
    plural: 'item sets',
    placeholder: 'Search sets, items, slots or IDs...',
    users: ''
  },
  {
    id: 'gameobject',
    label: 'Game Object Displays',
    icon: faDungeon,
    plural: 'game object displays',
    placeholder: 'Search id, model or folder…',
    users: 'Game objects using it'
  },
  {
    id: 'wmo',
    label: 'WMO Displays',
    icon: faLandmark,
    plural: 'WMO displays',
    placeholder: 'Search id, model or folder…',
    users: 'Game objects using it'
  },
  {
    id: 'spell',
    label: 'Spell Visuals',
    icon: faWandMagicSparkles,
    plural: 'spell visuals',
    placeholder: 'Search visual id, spell name or model…',
    users: 'Spells using it (Spell.dbc)'
  }
]

/** Races for armor (ChrRaces ids), as on the Items page. */
const RACES: [number, string][] = [
  [1, 'Human'],
  [2, 'Orc'],
  [3, 'Dwarf'],
  [4, 'Night Elf'],
  [5, 'Undead'],
  [6, 'Tauren'],
  [7, 'Gnome'],
  [8, 'Troll'],
  [10, 'Blood Elf'],
  [11, 'Draenei']
]

// Kept while the app runs, so coming back to the page doesn't read the DBC files again.
const indexes = new Map<DisplayKind, RecordIndex<DisplayListItem>>()
function displayIndex(kind: DisplayKind): RecordIndex<DisplayListItem> {
  let index = indexes.get(kind)
  if (!index) {
    index = createRecordIndex(() => window.api.displays.list(kind))
    indexes.set(kind, index)
  }
  return index
}

export async function renderDisplays(root: HTMLElement): Promise<PageInstance> {
  let kind: FinderKind = (await window.api.settings.get()).displayFinder.kind
  let list = null as RecordList<DisplayListItem> | null
  let current: DisplayListItem | null = null
  let ticket = 0
  let sets = new Map<number, DisplaySet>()
  let outfit: SetPiece[] = []
  let warning = ''
  const setIndex = createRecordIndex<DisplayListItem>(async () => {
    const data = await window.api.displays.sets()
    sets = new Map(data.sets.map((s) => [s.entry, s]))
    warning = data.warning ?? ''
    return data.sets.map((s) => ({
      entry: s.entry,
      name: s.name,
      sub: [s.variant, 'Game set ' + s.sourceSetId].filter(Boolean).join(' / '),
      label: s.pieces.length + (s.pieces.length === 1 ? ' item' : ' items'),
      showAs: 1
    }))
  })
  const indexFor = (k: FinderKind) => (k === 'set' ? setIndex : displayIndex(k))

  // ── Header ───────────────────────────────────────────────────────
  const randomBtn = h(
    'button',
    { class: 'btn primary', title: 'Show a random display from the list (the filter applies)' },
    fa(faShuffle),
    'Random'
  )
  const copyBtn = h('button', { class: 'btn', title: 'Copy the display ID' }, fa(faCopy), 'Copy ID')
  const backBtn = h(
    'button',
    { class: 'btn', title: 'Back to the display shown before (Alt+←)' },
    fa(faArrowLeft),
    'Back'
  )
  const forwardBtn = h('button', { class: 'btn', title: 'Forward again (Alt+→)' }, fa(faArrowRight), 'Forward')
  const status = h('span', { class: 'inline-status' })
  const tabs = createTabs(
    KINDS.map((k) => ({ id: k.id, label: k.label, icon: k.icon })),
    (id) => void switchKind(id as FinderKind)
  )

  // ── Body ─────────────────────────────────────────────────────────
  const panel = new PreviewPanel()
  panel.el.classList.add('wide')
  const race = h(
    'select',
    { title: 'Race wearing the item' },
    ...RACES.map(([id, name]) => h('option', { value: String(id) }, name))
  )
  const gender = h(
    'select',
    { title: 'Body' },
    h('option', { value: '0' }, 'Male'),
    h('option', { value: '1' }, 'Female')
  )
  const wearer = h('span', { class: 'preview-extra' }, race, gender)
  // Spell visuals: which part (precast, cast, missile…).
  const partSelect = h('select', { title: 'Part of the spell visual' })
  const spellControls = h('span', { class: 'preview-extra' }, partSelect)
  spellControls.hidden = true
  panel.extraControls.append(wearer, spellControls)
  partSelect.addEventListener('change', () => showScene())
  void modelViewSettings().then((s) => {
    race.value = String(s.race)
    gender.value = String(s.gender)
  })
  const onWearer = (): void => {
    void saveModelViewSettings({ race: Number(race.value), gender: Number(gender.value) })
    showScene()
  }
  race.addEventListener('change', onWearer)
  gender.addEventListener('change', onWearer)

  const info = h('aside', { class: 'display-info panel' })
  const listSlot = h('div', { class: 'display-list-slot' })
  const body = h('div', { class: 'page-body split' }, listSlot, panel.el, info)

  root.replaceChildren(
    pageHeader(
      faEye,
      'Display ID Finder',
      randomBtn,
      backBtn,
      forwardBtn,
      copyBtn,
      status,
      h('span', { class: 'spacer' })
    ),
    h('div', { class: 'subtabs' }, tabs.el),
    body
  )

  // ── List ─────────────────────────────────────────────────────────
  function buildList(): void {
    list?.dispose()
    const { plural, placeholder } = KINDS.find((k) => k.id === kind)!
    list = createRecordList<DisplayListItem>(
      {
        index: indexFor(kind),
        settingsKey: kind === 'set' ? 'setList' : 'displayList',
        plural,
        placeholder,
        sorts:
          kind === 'set'
            ? [nameSort(), entrySort('ID'), amountSort('count', 'Count', (item) => sets.get(item.entry)!.pieces.length)]
            : [entrySort('ID'), nameSort(kind === 'spell' ? 'Name' : 'Model')],
        facets: (item) => item.facets ?? {},
        thumbnail: modelKinds.has(kind)
          ? (item) => (item.showAs ? { kind: kind as ThumbKind, id: item.entry } : null)
          : undefined,
        matches: (item, q) =>
          item.name.toLowerCase().includes(q) ||
          (kind === 'set' && matchesSet(sets.get(item.entry)!, q)) ||
          item.sub.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q),
        row: (item) => ({
          name: item.name,
          nameClass: item.showAs ? '' : 'muted',
          sub: item.sub || null,
          meta: [
            { text: item.label, className: 'muted' },
            ...(item.scale && item.scale !== 1 ? [{ text: `×${item.scale}`, className: 'muted' }] : [])
          ]
        })
      },
      (entry) => select(entry)
    )
    listSlot.classList.toggle('set-list', kind === 'set')
    listSlot.replaceChildren(list.el)
  }

  async function switchKind(next: FinderKind): Promise<void> {
    if (next === kind && list) return
    ticket++
    kind = next
    tabs.select(kind)
    void window.api.settings.update('displayFinder', { kind }).catch(() => {})
    current = null
    buildList()
    showNothing()
  }

  // ── Showing one display ──────────────────────────────────────────
  // ── History: every display shown, for Back and Forward ──────────
  const HISTORY_LIMIT = 200
  const history: { kind: FinderKind; entry: number }[] = []
  let position = -1

  function updateHistoryButtons(): void {
    backBtn.disabled = position <= 0
    forwardBtn.disabled = position >= history.length - 1
  }

  function remember(entry: number): void {
    const here = history[position]
    if (here && here.kind === kind && here.entry === entry) return
    history.splice(position + 1)
    history.push({ kind, entry })
    if (history.length > HISTORY_LIMIT) history.shift()
    position = history.length - 1
    updateHistoryButtons()
  }

  async function go(step: number): Promise<void> {
    const target = history[position + step]
    if (!target) return
    position += step
    updateHistoryButtons()
    if (target.kind !== kind) await switchKind(target.kind)
    const mine = ++ticket
    await indexFor(target.kind).load()
    if (mine === ticket && kind === target.kind) select(target.entry, false)
  }

  function select(entry: number, record = true): void {
    const item = indexFor(kind)
      .items()
      .find((i) => i.entry === entry)
    if (!item) return
    if (record) remember(entry)
    ticket++
    status.textContent = kind === 'set' ? warning : ''
    current = item
    list?.setActive(entry)
    copyBtn.disabled = false
    if (kind === 'set') {
      const set = sets.get(entry)!
      outfit = set.pieces
      copyBtn.disabled = !outfit.some((p) => p.displayId)
      showSet(info, set, copy, openItem)
      showScene()
      return
    }
    if (kind === 'spell') void fillParts(item).then(() => showScene())
    else showScene()
    void showInfo(item)
  }

  async function openItem(id: number): Promise<void> {
    const mine = ++ticket
    const items = indexFor('item')
    await items.load()
    if (mine !== ticket) return
    if (!items.items().some((item) => item.entry === id)) {
      status.textContent = items.error() || 'Display ' + id + ' is missing from ItemDisplayInfo.dbc.'
      return
    }
    await switchKind('item')
    select(id)
  }

  /** The parts of a spell visual that have models; keeps the chosen part when the new visual has it. */
  async function fillParts(item: DisplayListItem): Promise<void> {
    const details = await window.api.displays.details('spell', item.entry).catch(() => null)
    if (current !== item) return
    const parts = details?.parts ?? []
    const previous = partSelect.value
    partSelect.replaceChildren(...parts.map((part) => h('option', { value: part.value }, part.label)))
    if (parts.some((part) => part.value === previous)) partSelect.value = previous
    else if (parts.some((part) => part.value === 'cast')) partSelect.value = 'cast'
    partSelect.disabled = parts.length < 2
  }

  function showNothing(): void {
    const isSet = kind === 'set'
    info.classList.toggle('set-viewer', isSet)
    status.textContent = isSet ? warning : ''
    copyBtn.replaceChildren(fa(faCopy), isSet ? 'Copy display IDs' : 'Copy ID')
    copyBtn.title = isSet ? 'Copy all available display IDs in list order' : 'Copy the display ID'
    copyBtn.disabled = true
    wearer.hidden = true
    spellControls.hidden = kind !== 'spell'
    info.replaceChildren(
      h(
        'div',
        { class: 'empty-state' },
        h(
          'p',
          {},
          isSet ? 'Pick a set to see its pieces and display IDs.' : 'Pick a display on the left, or press Random.'
        )
      )
    )
    void panel.setScene(
      null,
      async () => ({ unavailable: '' }),
      isSet ? 'Pick a set to preview its armor.' : 'Pick a display, or press Random.'
    )
  }

  const showScene = debounce(() => {
    const item = current
    if (!item) return
    const shownKind = kind
    const worn = shownKind === 'set' ? outfit.length > 0 : shownKind === 'item' && WORN.has(item.showAs)
    wearer.hidden = !worn
    spellControls.hidden = shownKind !== 'spell'
    const options = {
      race: Number(race.value),
      gender: Number(gender.value),
      part: partSelect.value || undefined
    }
    if (shownKind === 'set') {
      const pieces = outfit.map(({ displayId, inventoryType }) => ({ displayId, inventoryType }))
      const key = JSON.stringify([item.entry, options.race, options.gender, pieces])
      void panel.setScene('set:' + key, () => window.api.displays.outfit(pieces, options))
      return
    }
    const variant = shownKind === 'spell' ? `${options.part}` : worn ? `${options.race}:${options.gender}` : ''
    void panel.setScene(`${shownKind}:${item.entry}:${variant}`, () =>
      window.api.displays.scene(shownKind, item.entry, options)
    )
  }, 60)

  async function showInfo(item: DisplayListItem): Promise<void> {
    if (kind === 'set') return
    const mine = ++ticket
    const itemKind = kind
    const usersBox = h('div', { class: 'display-users' }, h('div', { class: 'muted' }, 'Looking up…'))
    const details = await window.api.displays.details(itemKind, item.entry).catch(() => null)
    if (mine !== ticket) return
    const head = h('div', { class: 'display-info-head' })
    if (details?.icon) head.append(await iconCanvas(details.icon, 40))
    if (mine !== ticket) return
    head.append(
      h(
        'div',
        {},
        h('div', { class: 'display-info-title' }, item.name),
        h(
          'div',
          { class: 'muted' },
          [item.label, `${kind === 'spell' ? 'Visual' : 'Display'} ${item.entry}`].filter(Boolean).join(' · ')
        )
      )
    )
    const fields = h(
      'dl',
      { class: 'display-fields' },
      ...(details?.fields ?? []).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)])
    )
    info.replaceChildren(
      head,
      fields,
      h('h2', { class: 'display-section' }, KINDS.find((k) => k.id === itemKind)!.users),
      usersBox
    )
    try {
      const users = await window.api.displays.users(itemKind, item.entry)
      if (mine !== ticket) return
      usersBox.replaceChildren(...renderUsers(users))
    } catch (err) {
      if (mine !== ticket) return
      usersBox.replaceChildren(h('div', { class: 'muted' }, `Couldn’t read the world database: ${errorMessage(err)}`))
    }
  }

  function renderUsers(users: DisplayUser[]): HTMLElement[] {
    if (!users.length) return [h('div', { class: 'muted' }, 'None in the world database.')]
    const rows = users.map((u) =>
      h(
        'div',
        { class: 'display-user' },
        h('span', { class: 'list-entry' }, String(u.entry)),
        h('span', { class: u.quality !== undefined ? `quality-${u.quality}` : '' }, u.name || '(no name)')
      )
    )
    return rows
  }

  // ── Buttons ──────────────────────────────────────────────────────
  randomBtn.addEventListener('click', () => {
    const candidates = (list?.visible() ?? []).filter((i) => i.showAs > 0)
    if (!candidates.length) {
      status.textContent = 'Nothing in the list to pick from.'
      return
    }
    status.textContent = ''
    select(candidates[Math.floor(Math.random() * candidates.length)]!.entry)
  })
  backBtn.addEventListener('click', () => void go(-1))
  forwardBtn.addEventListener('click', () => void go(1))

  // ↑/↓ move through the list from anywhere on the page (the search box already does);
  // Alt+←/→ go back and forward. Text boxes and dropdowns keep their own arrow keys.
  const onKey = (e: KeyboardEvent): void => {
    if (!root.isConnected || e.ctrlKey || e.metaKey) return
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      void go(e.key === 'ArrowLeft' ? -1 : 1)
      return
    }
    if (e.altKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea')) return
    const rows = list?.visible() ?? []
    if (!rows.length) return
    e.preventDefault()
    const at = current ? rows.findIndex((r) => r.entry === current!.entry) : -1
    const next = at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))
    if (next !== at) select(rows[next]!.entry)
  }
  document.addEventListener('keydown', onKey)

  function copy(text: string, description: string): void {
    void navigator.clipboard.writeText(text).then(
      () => (status.textContent = 'Copied ' + description + '.'),
      () => (status.textContent = 'Could not copy.')
    )
  }

  const unsubscribe = setIndex.subscribe(() => {
    if (kind !== 'set' || setIndex.isLoading()) return
    status.textContent = setIndex.error() ?? warning
    if (!current || setIndex.error()) return
    if (sets.has(current.entry)) select(current.entry, false)
    else {
      current = null
      showNothing()
    }
  })

  copyBtn.addEventListener('click', () => {
    if (!current) return
    if (kind === 'set') {
      const ids = outfit.map((p) => p.displayId).filter(Boolean)
      copy(ids.join(', '), ids.length + ' display IDs')
      return
    }
    void navigator.clipboard.writeText(String(current.entry)).then(
      () => (status.textContent = `Copied ${current?.entry}.`),
      () => (status.textContent = 'Couldn’t copy.')
    )
  })

  tabs.select(kind)
  buildList()
  showNothing()
  updateHistoryButtons()
  list?.focusSearch()

  return {
    dispose() {
      document.removeEventListener('keydown', onKey)
      ticket++
      list?.dispose()
      unsubscribe()
      panel.dispose()
    }
  }
}
