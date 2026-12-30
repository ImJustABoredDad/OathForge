import {
  faChevronDown,
  faArrowDown,
  faEraser,
  faEyeDropper,
  faFillDrip,
  faRightLeft,
  faSeedling,
  type IconDefinition
} from '@fortawesome/free-solid-svg-icons'
import type { GroundEffect } from '@shared/world'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { clientGroundEffects, effectsById } from '../world/ground-effects'
import { EFFECT_TINT, OTHER_EFFECT_TINT } from '../world/world-view'
import { assetTabs, createAssetList } from './asset-list'
import { zonesOf } from './effect-zones'
import { modelThumb } from './object-panel'
import type { EffectMode, TerrainEditor } from './terrain-editor'
import { textureLabel } from './terrain-textures'

/**
 * The ground effect tool's panels. Left: what the brush does (Grow, Swap, Erase, Pick), what it grows (and takes
 * out), where, and what is under the cursor. Right: a gallery of the client's ground effects (pictures, what they are, the zone they are from)
 * with filters, and under it, folded away, filling or clearing a whole tile.
 */

type Scope = 'near' | 'all' | 'recent'
/** The effects picked this session, newest first (the Recent tab). */
const recent: string[] = []

/** The kinds the gallery is filtered by. */
const KINDS = [
  { id: 'grass', label: 'Grass' },
  { id: 'flowers', label: 'Flowers' },
  { id: 'bushes', label: 'Bushes' },
  { id: 'plants', label: 'Plants' },
  { id: 'rocks', label: 'Rocks' },
  { id: 'mushrooms', label: 'Mushrooms' },
  { id: 'branches', label: 'Branches' },
  { id: 'shells', label: 'Shells' },
  { id: 'bones', label: 'Bones' }
] as const
type Kind = (typeof KINDS)[number]['id']

/** What the client's detail models are, from the end of their name before the number (ElwGra01: grass). */
const NAMES: [RegExp, Kind, string][] = [
  [/(gra|gras|grass|grassy|igr)$/, 'grass', 'grass'],
  [/(flo|flw|flow|ifl|dan)$/, 'flowers', 'flowers'],
  [/(bus|bush|bushy|shrub|ibu)$/, 'bushes', 'bushes'],
  [/(roc|stn|iro)$/, 'rocks', 'rocks'],
  [/cry$/, 'rocks', 'crystals'],
  [/(mus|mush)$/, 'mushrooms', 'mushrooms'],
  [/fun$/, 'mushrooms', 'fungus'],
  [/spo$/, 'mushrooms', 'spores'],
  [/bon$/, 'bones', 'bones'],
  [/bra$/, 'branches', 'branches'],
  [/tho$/, 'branches', 'thorns'],
  [/vin$/, 'branches', 'vines'],
  [/sap$/, 'branches', 'saplings'],
  [/con$/, 'branches', 'cones'],
  [/rot$/, 'branches', 'roots'],
  [/(she|shl|shel)$/, 'shells', 'shells'],
  [/cor$/, 'plants', 'coral'],
  [/wea$/, 'plants', 'weeds'],
  [/leaf$/, 'plants', 'leaves'],
  [/clov$/, 'plants', 'clover'],
  [/(pla|cre)$/, 'plants', 'plants']
]
const modelName = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.m2$/i, '')

/** What the panel shows of an effect. */
interface Info {
  effect: GroundEffect
  /** What it scatters, in words: "Grass, flowers & bushes". */
  name: string
  kinds: Set<Kind>
  /** The zones it is from (none known: empty). */
  zones: string[]
  /** What the search looks through. */
  text: string
}

/** How thick an effect grows: most of the client's have a density of 8. */
const thickness = (density: number): string => (density <= 4 ? 'Sparse' : density < 10 ? 'Normal' : 'Thick')

function infoOf(effect: GroundEffect): Info {
  const kinds = new Set<Kind>()
  const words: string[] = []
  // What it scatters most of comes first.
  for (const d of [...effect.doodads].sort((a, b) => b.weight - a.weight)) {
    const stem = modelName(d.path)
      .replace(/\d+[a-z]?$/i, '')
      .replace(/(?<=[a-z])[A-Z]$/, '')
      .toLowerCase()
    const found = NAMES.find(([r]) => r.test(stem))
    if (!found) continue
    kinds.add(found[1])
    if (!words.includes(found[2])) words.push(found[2])
  }
  const last = words.pop()
  const name = !last ? 'Plants' : words.length ? `${words.join(', ')} & ${last}` : last
  const zones = zonesOf(effect)
  return {
    effect,
    name: name[0]!.toUpperCase() + name.slice(1),
    kinds,
    zones,
    text: `${name} ${zones.join(' ')} ${effect.doodads.map((d) => modelName(d.path)).join(' ')}`.toLowerCase()
  }
}

export interface EffectBox {
  /** What the brush does and what it grows (the left panel, over the brush size). */
  head: HTMLElement
  /** Where it grows and what is under the cursor (the left panel, under the brush size). */
  el: HTMLElement
  /** The effects with pictures (the right panel). */
  browser: HTMLElement
  /** Whole-tile actions (the right panel, under the gallery). */
  tile: HTMLElement
  refresh(): void
}

export function createEffectBox(
  editor: TerrainEditor,
  setStatus: (text: string, kind: 'ok' | 'error' | 'busy' | '') => void
): EffectBox {
  let all: Info[] = []
  let byId = new Map<string, Info>()
  /** By every id of an effect, not only the one it is listed under. */
  let everyId = new Map<number, GroundEffect>()
  let state: 'none' | 'loading' | 'ready' = 'none'
  /** null: not chosen yet (Nearby when something grows there, else All). */
  let scope: Scope | null = null

  const pictures = (effect: GroundEffect, shown?: () => boolean): HTMLElement[] =>
    effect.doodads.map((d) => {
      const picture = h('span', { class: 'list-thumb', title: modelName(d.path) })
      modelThumb(d.path, picture, shown ?? (() => picture.isConnected))
      return picture
    })
  const infoFor = (effect: GroundEffect): Info => byId.get(String(effect.id)) ?? infoOf(effect)
  const about = (info: Info): string =>
    [info.zones[0], `${thickness(info.effect.density)} growth`].filter(Boolean).join(' · ')

  // ── What the brush does ───────────────────────────────────────────
  const modes = (
    [
      ['grow', 'Grow', faSeedling, '', 'Drag over the ground to grow what is chosen below'],
      ['swap', 'Swap', faRightLeft, '', 'Replace one kind of plant with another, and leave the rest alone'],
      ['erase', 'Erase', faEraser, 'Shift', 'Drag to clear whatever grows there (or hold Shift while growing)'],
      ['pick', 'Pick', faEyeDropper, 'Ctrl', 'Click something growing on the map to use it (or hold Ctrl)']
    ] as [EffectMode, string, IconDefinition, string, string][]
  ).map(([id, label, icon, key, title]) => {
    const b = h(
      'button',
      { type: 'button', class: 'effect-mode', title },
      fa(icon),
      h('span', {}, label),
      key ? h('kbd', {}, key) : null
    )
    b.addEventListener('click', () => (editor.effectMode = id))
    return { id, b }
  })
  const doing = h('div', { class: 'muted effect-doing' })
  const DOING: Record<EffectMode, () => string> = {
    grow: () => 'Drag over the ground to grow it. Scroll to resize the brush.',
    swap: () =>
      !editor.swapFrom
        ? 'Click the plants on the map you want to replace.'
        : !editor.groundEffect || editor.groundEffect === editor.swapFrom
          ? 'Now choose what to put in, on the right.'
          : 'Drag over the ground to swap them there, or swap them all at once below.',
    erase: () => 'Drag to clear whatever grows there. Scroll to resize the brush.',
    pick: () => 'Click something growing on the map to use it.'
  }
  const chosen = h('div', { class: 'effect-chosen' })
  // Swap: what goes out over what goes in (the chosen one), what grows here to choose from, and all at once.
  const out = h('div', { class: 'effect-chosen' })
  const outBox = h('div', { class: 'effect-out' }, h('h2', {}, 'Take out'), out, fa(faArrowDown), h('h2', {}, 'Put in'))
  const sources = h('div', { class: 'effect-sources' })
  const swapTile = h('button', { class: 'btn primary', type: 'button' }, 'On this tile') as HTMLButtonElement
  const swapLoaded = h(
    'button',
    { class: 'btn', type: 'button', title: 'Every tile that is loaded around the camera' },
    'On every loaded tile'
  ) as HTMLButtonElement
  const swapBox = h(
    'div',
    { class: 'terrain-group' },
    h('h2', {}, 'Swap them all'),
    h('div', { class: 'effect-swap-all' }, swapTile, swapLoaded)
  )
  const sourcesBox = h('div', { class: 'terrain-group' }, h('h2', {}, 'Or take out one of these'), sources)
  for (const [b, everyTile] of [
    [swapTile, false],
    [swapLoaded, true]
  ] as const)
    b.addEventListener('click', () => {
      const old = editor.swapFrom
      const to = editor.groundEffect
      if (!old || !to) return
      try {
        const changed = editor.swapGroundEffect(old, to, everyTile)
        setStatus(
          changed
            ? 'Swapped. Ctrl+Z undoes it.'
            : `None of what you take out grows ${everyTile ? 'here' : 'on this tile'}.`,
          'ok'
        )
      } catch (err) {
        setStatus(errorMessage(err), 'error')
      }
      refresh()
    })
  const head = h(
    'div',
    { class: 'terrain-group' },
    h('div', { class: 'effect-modes' }, ...modes.map((m) => m.b)),
    doing,
    outBox,
    chosen,
    swapBox,
    sourcesBox
  )

  // ── Where it grows ────────────────────────────────────────────────
  const where = assetTabs<'any' | 'same'>(
    [
      { id: 'any', label: 'Anywhere', title: 'It grows everywhere under the brush' },
      {
        id: 'same',
        label: 'Same ground',
        title: 'Only on the ground texture you start the stroke on: start on grass and it stays off the road'
      }
    ],
    () => (editor.effectOnTexture ? 'same' : 'any'),
    (id) => {
      editor.effectOnTexture = id === 'same'
      refresh()
    }
  )
  const whereNote = h('div', { class: 'muted effect-doing' }, 'Stays on the ground texture you start the stroke on.')
  const check = (label: string, title: string, get: () => boolean, set: (on: boolean) => void) => {
    const input = h('input', { type: 'checkbox' }) as HTMLInputElement
    input.addEventListener('change', () => set(input.checked))
    return {
      el: h('label', { class: 'terrain-check', title }, input, h('span', {}, label)),
      refresh: () => (input.checked = get())
    }
  }
  const room = check(
    'Make room where the ground is full',
    'A map square (33 yards) can grow four kinds at most. On: a full one gives up its rarest kind for yours. Off: full squares are left as they are.',
    () => editor.effectReplace,
    (on) => (editor.effectReplace = on)
  )
  const cellsShown = check(
    'Show on the map',
    'Colours the ground where something grows. Only a guide here: it is never saved',
    () => editor.effectCellsShown,
    (on) => (editor.effectCellsShown = on)
  )
  // The colours the view tints the cells with (data, not theme colours).
  const colourKey = (tint: readonly number[], label: string | HTMLElement): HTMLElement => {
    const swatch = h('span', { class: 'area-swatch' })
    swatch.style.background = `rgb(${tint.slice(0, 3).join(',')})`
    return h('span', { class: 'effect-key' }, swatch, label)
  }
  const thisLabel = h('span', {}, 'This')
  const thisKey = colourKey(EFFECT_TINT, thisLabel)
  const legend = h('span', { class: 'effect-legend' }, thisKey, colourKey(OTHER_EFFECT_TINT, 'Others'))
  const under = h('div', { class: 'effect-under', title: 'What grows under the cursor' })
  const notice = h('div', { class: 'effect-notice' })
  const el = h(
    'div',
    { class: 'terrain-group' },
    h('div', { class: 'effect-line' }, h('span', {}, 'Where'), where.el),
    whereNote,
    room.el,
    h('div', { class: 'effect-line' }, cellsShown.el, legend),
    under,
    notice
  )

  let underFor: string | null = null
  /** The brush's mode with the keys held, and what is under the cursor: these change as the mouse moves. */
  function refreshLive(): void {
    const now = editor.effectModeNow
    for (const { id, b } of modes) {
      b.classList.toggle('active', id === now)
      b.setAttribute('aria-pressed', String(id === now))
    }
    doing.textContent = DOING[now]()
    chosen.classList.toggle('dimmed', now === 'erase')
    const id = editor.effectUnder
    const effect = id ? everyId.get(id) : undefined
    const next = id === null ? '' : effect ? String(effect.id) : 'nothing'
    if (next === underFor) return
    underFor = next
    under.replaceChildren(
      ...(effect ? [] : [h('span', { class: 'muted' }, 'Under the cursor')]),
      ...(effect
        ? [
            h('span', { class: 'effect-under-pictures' }, ...pictures(effect)),
            h('span', { class: 'effect-under-name', title: infoFor(effect).name }, infoFor(effect).name)
          ]
        : [h('span', { class: 'effect-under-name muted' }, id === null ? '–' : 'Nothing grows here')])
    )
  }
  editor.onEffectUnder = refreshLive

  // ── The gallery ───────────────────────────────────────────────────
  const search = h('input', {
    type: 'search',
    placeholder: 'Search plants, zones…',
    title: 'Search by what it grows, the zone it is from, a model’s name or its GroundEffectTexture id'
  }) as HTMLInputElement
  const zone = h('select', { title: 'Only what grows in this zone in the game' }) as HTMLSelectElement
  const kindsOn = new Set<Kind>()
  const chips = KINDS.map(({ id, label }) => {
    const b = h('button', { type: 'button', class: 'effect-chip' }, label) as HTMLButtonElement
    b.addEventListener('click', () => {
      if (!kindsOn.delete(id)) kindsOn.add(id)
      refresh()
    })
    return { id, label, b }
  })
  const note = h('div', { class: 'muted terrain-textures-note' })
  const clearFilters = h('button', { type: 'button', class: 'effect-link' }, 'Clear filters')
  clearFilters.addEventListener('click', () => {
    kindsOn.clear()
    zone.value = search.value = ''
    refresh()
  })
  const list = createAssetList({
    rowHeight: 154,
    rowClass: 'effect-card',
    columns: 2,
    thumb: (id, slot, shown) => {
      const { effect } = byId.get(id)!
      slot.classList.add('effect-pictures')
      slot.dataset.count = String(effect.doodads.length)
      slot.append(...pictures(effect, shown))
    },
    name: (id) => byId.get(id)!.name,
    sub: (id) => {
      const info = byId.get(id)!
      return `#${id} · ${info.zones[0] ?? thickness(info.effect.density)}`
    },
    title: (id) => {
      const { name, zones, effect } = byId.get(id)!
      const more = effect.ids.length - 12
      return [
        name,
        zones.length ? `From ${zones.join(', ')}` : '',
        `${thickness(effect.density)} growth (density ${effect.density})`,
        `Models: ${[...new Set(effect.doodads.map((d) => modelName(d.path)))].join(', ')}`,
        `GroundEffectTexture ${effect.ids.slice(0, 12).join(', ')}${more > 0 ? ` and ${more} more that are the same` : ''}`
      ]
        .filter(Boolean)
        .join('\n')
    },
    active: (id) => id === String(editor.groundEffect?.id),
    pick: (id) => {
      setStatus('', '')
      // Choosing what to grow means growing it (or, swapping, putting it in).
      if (editor.effectMode !== 'swap') editor.effectMode = 'grow'
      editor.pickGroundEffect(byId.get(id)?.effect ?? null)
    }
  })
  /** What the loaded tiles grow, the most common first; what comes later goes to the end, so cards don't jump. */
  let near: string[] = []
  let nearKey = ''
  const tabs = assetTabs<Scope>(
    [
      { id: 'near', label: 'Nearby', title: 'What grows on the loaded tiles, the most common first' },
      { id: 'all', label: 'All', title: 'Every ground effect of the client that grows something' },
      { id: 'recent', label: 'Recent', title: 'The ones you picked since the app started, newest first' }
    ],
    // Not chosen and nothing grows near (a new map, tiles still to come): All shows until something does.
    () => scope ?? (near.length ? 'near' : 'all'),
    (id) => {
      scope = id
      near = []
      nearKey = ''
      refresh()
    }
  )
  search.addEventListener('input', () => refresh())
  zone.addEventListener('change', () => refresh())
  const browserTitle = h('h2', {}, 'Choose what to grow')
  const browser = h(
    'div',
    { class: 'terrain-group asset-browser' },
    browserTitle,
    tabs.el,
    h('div', { class: 'effect-filters' }, search, zone),
    h('div', { class: 'effect-chips' }, ...chips.map((c) => c.b)),
    list.el,
    h('div', { class: 'effect-count' }, note, clearFilters)
  )

  function nearby(): string[] {
    const key = `${editor.loadedTiles}|${editor.changeCount}`
    if (key !== nearKey) {
      nearKey = key
      const found = mostUsed(true)
      near = [...near.filter((id) => found.includes(id)), ...found.filter((id) => !near.includes(id))]
    }
    return near
  }
  function mostUsed(everyTile: boolean): string[] {
    const count = new Map<string, number>()
    for (const [id, n] of editor.effectUse(everyTile)) {
      const effect = everyId.get(id)
      if (effect) count.set(String(effect.id), (count.get(String(effect.id)) ?? 0) + n)
    }
    return [...count].sort((a, b) => b[1] - a[1]).map(([id]) => id)
  }

  // ── A whole tile at once ──────────────────────────────────────────
  type Job = 'fill' | 'clear'
  let job: Job = 'fill'
  const jobs = assetTabs<Job>(
    [
      { id: 'fill', label: 'Fill', title: 'Grow what is chosen on the whole tile' },
      { id: 'clear', label: 'Clear', title: 'Take away everything that grows' }
    ],
    () => job,
    (id) => {
      job = id
      refresh()
    }
  )
  const texture = h('select', { title: 'Only where this ground texture shows most' }) as HTMLSelectElement
  let texturesKey: string | null = null
  const textureRow = h('label', { class: 'terrain-row' }, h('span', {}, 'Ground'), texture)
  const run = h('button', { class: 'btn primary effect-run', type: 'button' }) as HTMLButtonElement
  const runNote = h('div', { class: 'muted effect-doing' })
  run.addEventListener('click', () => {
    try {
      const changed = editor.fillTileEffects(job === 'clear', texture.value || null)
      const done = job === 'fill' ? 'Filled the tile.' : 'Cleared the tile.'
      setStatus(changed ? `${done} Ctrl+Z undoes it.` : 'Nothing to change there.', 'ok')
    } catch (err) {
      setStatus(errorMessage(err), 'error')
    }
    refresh()
  })
  const tile = h(
    'details',
    { class: 'effect-tile' },
    h('summary', {}, h('span', {}, 'Fill or clear a whole tile'), fa(faChevronDown)),
    h('div', { class: 'terrain-group' }, jobs.el, textureRow, run, runNote)
  ) as HTMLDetailsElement
  tile.addEventListener('toggle', () => refresh())

  /** What the button is about to do, in a sentence. */
  function runText(to: GroundEffect | null, at: { x: number; y: number } | null): string {
    if (!at) return 'Look at some ground first.'
    const spot = `the tile you are looking at (${at.x}_${at.y})`
    if (job === 'clear') return `Takes away everything that grows on ${spot}.`
    if (!to) return 'Choose what to grow in the gallery above first.'
    const name = `${infoFor(to).name.toLowerCase()} (#${to.id})`
    return `Grows ${name} on ${spot}.`
  }

  function refreshTile(): void {
    if (!tile.open) return
    jobs.refresh()
    const textures = editor.tileTextures()
    if (textures.join('|') !== texturesKey) {
      const was = texture.value
      texturesKey = textures.join('|')
      texture.replaceChildren(
        h('option', { value: '' }, 'Everywhere'),
        ...textures.map((t) => h('option', { value: t }, `Only ${textureLabel(t)}`))
      )
      if (textures.includes(was)) texture.value = was
    }
    const at = editor.currentTile
    const to = editor.groundEffect
    run.replaceChildren(
      fa(job === 'clear' ? faEraser : faFillDrip),
      job === 'clear' ? 'Clear this tile' : 'Fill this tile'
    )
    run.disabled = !at || (job !== 'clear' && !to)
    runNote.textContent = runText(to, at)
  }

  // The camera moved or tiles came in since: the tile looked at and what grows nearby may be others.
  for (const part of [browser, tile]) part.addEventListener('pointerenter', () => refresh())

  function load(): void {
    if (state !== 'none') return
    state = 'loading'
    clientGroundEffects()
      .then((effects) => {
        all = effects.map(infoOf)
        byId = new Map(all.map((e) => [String(e.effect.id), e]))
        everyId = effectsById(effects)
        zone.replaceChildren(
          h('option', { value: '' }, 'Any zone'),
          ...[...new Set(all.flatMap((e) => e.zones))]
            .sort((a, b) => a.replace(/^The /, '').localeCompare(b.replace(/^The /, '')))
            .map((z) => h('option', { value: z }, z))
        )
        state = 'ready'
        underFor = null
        refresh()
      })
      .catch((err: unknown) => {
        // Tried again the next time the tool is picked.
        state = 'none'
        note.textContent = `The ground effects couldn’t be read: ${errorMessage(err)}`
      })
  }

  let sourcesKey: string | null = null
  let outFor: GroundEffect | null | undefined
  /** Swap's part of the left panel: what goes out, the plants that grow near to choose it from, and the buttons. */
  function refreshSwap(): void {
    const swapping = editor.effectMode === 'swap'
    outBox.hidden = swapBox.hidden = sourcesBox.hidden = !swapping
    // A swap never costs another kind its place.
    room.el.hidden = swapping
    browserTitle.textContent = swapping ? 'Choose what to put in' : 'Choose what to grow'
    thisLabel.textContent = swapping ? 'Take out' : 'This'
    if (!swapping) return
    const old = editor.swapFrom
    if (old !== outFor) {
      outFor = old
      if (old) showCard(out, old)
      else showEmpty(out, 'Click some plants on the map')
    }
    swapTile.disabled = swapLoaded.disabled = !old || !editor.groundEffect || editor.groundEffect.id === old.id
    if (state !== 'ready') return
    const found = nearby()
    if (found.join() !== sourcesKey) {
      sourcesKey = found.join()
      sources.replaceChildren(
        ...found.map((id) => {
          const info = byId.get(id)!
          const b = h(
            'button',
            { type: 'button', class: 'effect-source', title: `${info.name}\n${about(info)} · #${id}` },
            ...pictures(info.effect)
          )
          b.dataset.id = id
          b.addEventListener('click', () => (editor.swapFrom = info.effect))
          return b
        })
      )
      if (!found.length) sources.replaceChildren(h('span', { class: 'muted' }, 'Nothing grows on the loaded tiles.'))
    }
    for (const b of sources.children as HTMLCollectionOf<HTMLElement>)
      b.classList.toggle('active', !!old && b.dataset.id === String(old.id))
  }

  /** An effect as a card: its models side by side, what it is and where it is from. */
  function showCard(card: HTMLElement, effect: GroundEffect): void {
    const total = effect.doodads.reduce((sum, d) => sum + d.weight, 0)
    const models = pictures(effect)
    models.forEach((picture, i) => {
      const d = effect.doodads[i]!
      picture.title = `${modelName(d.path)}: ${Math.round((d.weight / total) * 100)}% of what grows`
    })
    const info = infoFor(effect)
    card.replaceChildren(
      h('div', { class: 'effect-shares' }, ...models),
      h('div', { class: 'effect-name' }, info.name),
      h('div', { class: 'muted' }, `${about(info)} · #${effect.id}`)
    )
  }
  const showEmpty = (card: HTMLElement, text: string): void =>
    card.replaceChildren(h('div', { class: 'effect-empty' }, fa(faSeedling), h('span', {}, text)))

  /** The chosen effect's card, and its place in Recent. */
  function showChosen(effect: GroundEffect | null): void {
    if (!effect) {
      showEmpty(chosen, 'Choose one on the right')
      return
    }
    const id = String(effect.id)
    const at = recent.indexOf(id)
    // Picked in the Recent tab it keeps its place, so the cards don't move under the cursor.
    if (at < 0 || scope !== 'recent') {
      if (at >= 0) recent.splice(at, 1)
      recent.unshift(id)
      if (recent.length > 40) recent.length = 40
    }
    showCard(chosen, effect)
  }

  let listKey = ''
  let listFilters = ''
  /** The cards and the kinds, after the tab and the filters. */
  function refreshGallery(picked: boolean): void {
    if (scope !== 'recent') nearby()
    const now = scope ?? (near.length ? 'near' : 'all')
    const source =
      now === 'all' ? all : (now === 'near' ? near : recent).map((id) => byId.get(id)).filter((e): e is Info => !!e)
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const found = source.filter(
      (e) =>
        (!zone.value || e.zones.includes(zone.value)) &&
        [...kindsOn].every((k) => e.kinds.has(k)) &&
        words.every((w) => e.text.includes(w) || e.effect.ids.includes(Number(w.replace(/^#/, ''))))
    )
    for (const { id, label, b } of chips) {
      const n = found.filter((e) => e.kinds.has(id)).length
      const on = kindsOn.has(id)
      b.classList.toggle('active', on)
      b.setAttribute('aria-pressed', String(on))
      b.disabled = !n && !on
      b.title = on
        ? `Only with ${label.toLowerCase()}: click to show the others too`
        : `${n} with ${label.toLowerCase()}`
    }
    const next = found.map((e) => String(e.effect.id))
    const filters = `${now}|${zone.value}|${words.join(' ')}|${[...kindsOn].join()}`
    if (next.join() !== listKey) list.setItems(next, filters === listFilters)
    listKey = next.join()
    listFilters = filters
    if (picked) list.reveal()
    const filtered = !!(words.length || zone.value || kindsOn.size)
    clearFilters.hidden = !filtered
    note.textContent =
      !source.length && now === 'recent'
        ? 'What you pick shows here.'
        : !source.length && now === 'near'
          ? 'Nothing grows on the loaded tiles.'
          : filtered
            ? `${found.length} of ${source.length}`
            : `${source.length} to choose from`
  }

  let shownFor: GroundEffect | null | undefined
  function refresh(): void {
    load()
    const effect = editor.groundEffect
    const picked = effect !== shownFor
    if (picked) {
      shownFor = effect
      showChosen(effect)
    }
    refreshSwap()
    where.refresh()
    whereNote.hidden = !editor.effectOnTexture
    room.refresh()
    cellsShown.refresh()
    legend.hidden = !editor.effectCellsShown
    notice.textContent = editor.effectNotice
    notice.hidden = !editor.effectNotice
    refreshLive()
    if (state === 'ready') {
      refreshGallery(picked)
      refreshTile()
    } else {
      clearFilters.hidden = true
      if (state === 'loading') note.textContent = 'Reading the ground effects…'
    }
    tabs.refresh()
    list.refresh()
  }
  return { head, el, browser, tile, refresh }
}
