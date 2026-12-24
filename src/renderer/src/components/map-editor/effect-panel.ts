import { faEraser, faFillDrip, faRightLeft } from '@fortawesome/free-solid-svg-icons'
import { plural } from '@shared/text'
import type { GroundEffect } from '@shared/world'
import { errorMessage, h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { clientGroundEffects, effectsById } from '../world/ground-effects'
import { assetTabs, createAssetList } from './asset-list'
import { modelThumb } from './object-panel'
import type { TerrainEditor } from './terrain-editor'
import { textureLabel } from './terrain-textures'

/**
 * The ground effect tool's panels: the picked effect with each of its models and how often it comes up (left), and
 * the client's ground effects to pick from with pictures of what they scatter, and the whole-tile actions (right).
 */

type Scope = 'all' | 'map' | 'recent'
/** The effects picked this session, newest first (the Recent tab). */
const recent: string[] = []

/** What the client's detail models are, from the three letters before their number (ElwGra01: grass). */
const KINDS: [RegExp, string][] = [
  [/gra(ss)?y?/i, 'grass'],
  [/fl[ow]/i, 'flowers'],
  [/bus(hy)?|shrub|scr/i, 'bushes'],
  [/roc|stn/i, 'rocks'],
  [/mus/i, 'mushrooms'],
  [/fun/i, 'fungus'],
  [/spo/i, 'spores'],
  [/bon/i, 'bones'],
  [/bra/i, 'branches'],
  [/wea/i, 'weeds'],
  [/she|shl/i, 'shells'],
  [/cor/i, 'coral'],
  [/tho/i, 'thorns'],
  [/vin/i, 'vines'],
  [/sap/i, 'saplings'],
  [/pla/i, 'plants'],
  [/leaf/i, 'leaves'],
  [/clov/i, 'clover'],
  [/cry/i, 'crystals'],
  [/con/i, 'cones'],
  [/wet/i, 'wet plants']
]
const modelName = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.m2$/i, '')
/** The part of a model's name that says what it is: "Gra" of "ElwGra01", "Bus" of "TirisfallBus01". */
function kindOf(path: string): string {
  const name = modelName(path).replace(/\d+$/, '')
  const tail = /[A-Z]?[a-z]+$/.exec(name.replace(/^[A-Z]{2}(?=[a-z])/, ''))?.[0] ?? name
  return KINDS.find(([r]) => r.test(tail))?.[1] ?? ''
}
function describe(effect: GroundEffect): string {
  const kinds = [...new Set(effect.doodads.map((d) => kindOf(d.path)).filter(Boolean))]
  const text = kinds.join(', ')
  return text ? text[0]!.toUpperCase() + text.slice(1) : 'Ground effect'
}

export interface EffectBox {
  /** The picked effect, and how the brush works (the left panel). */
  el: HTMLElement
  /** The effects with pictures (the right panel). */
  browser: HTMLElement
  /** Whole-tile actions (the right panel, under the list). */
  tile: HTMLElement
  refresh(): void
}

export function createEffectBox(
  editor: TerrainEditor,
  setStatus: (text: string, kind: 'ok' | 'error' | 'busy' | '') => void
): EffectBox {
  let all: GroundEffect[] = []
  let byId = new Map<string, GroundEffect>()
  let everyId = new Map<number, GroundEffect>()
  let state: 'none' | 'loading' | 'ready' | string = 'none'
  let scope: Scope = 'all'

  // ── The picked effect ─────────────────────────────────────────────
  const chosen = h('div', { class: 'effect-chosen' })
  const check = (label: string, title: string, get: () => boolean, set: (on: boolean) => void) => {
    const input = h('input', { type: 'checkbox' }) as HTMLInputElement
    input.addEventListener('change', () => set(input.checked))
    return {
      el: h('label', { class: 'terrain-check', title }, input, h('span', {}, label)),
      refresh: () => (input.checked = get())
    }
  }
  const onTexture = check(
    'Only on the texture I start on',
    'The stroke keeps to the ground where the texture under its start shows most (grass on the grass, not on the road)',
    () => editor.effectOnTexture,
    (on) => (editor.effectOnTexture = on)
  )
  const replace = check(
    'Full chunks give up their rarest',
    'A chunk can grow four ground effects at most. On: a full one gives up the one that grows in the fewest cells (they grow its commonest instead). Off: full chunks are left alone',
    () => editor.effectReplace,
    (on) => (editor.effectReplace = on)
  )
  const cellsShown = check(
    'Colour the cells',
    'Green where the picked effect grows, blue where another does. Only shown here, never saved',
    () => editor.effectCellsShown,
    (on) => (editor.effectCellsShown = on)
  )
  const notice = h('div', { class: 'terrain-status', 'data-kind': 'error' })
  // ── Swapping one effect for another ───────────────────────────────
  const swapFrom = h('select', { title: 'The effect to take away: the ones the loaded tiles use' }) as HTMLSelectElement
  const swapWhere = h(
    'select',
    {},
    h('option', { value: 'tile' }, 'This tile'),
    h('option', { value: 'loaded' }, 'All loaded tiles')
  ) as HTMLSelectElement
  const swapPictures = h('div', { class: 'effect-swap-pictures' })
  const swapButton = h('button', { class: 'btn', type: 'button' }, fa(faRightLeft), 'Swap') as HTMLButtonElement
  let swapKey = ''
  let picturedFor = ''
  const swapSource = (): GroundEffect | undefined => byId.get(swapFrom.value)
  swapFrom.addEventListener('change', () => refresh())
  swapButton.addEventListener('click', () => {
    const from = swapSource()
    const to = editor.groundEffect
    if (!from || !to) return
    try {
      const done = editor.swapGroundEffect(from, to, swapWhere.value === 'loaded')
      setStatus(done ? `Swapped #${from.id} for #${to.id}.` : `Nothing there grows #${from.id}.`, 'ok')
    } catch (err) {
      setStatus(errorMessage(err), 'error')
    }
    refresh()
  })
  const swapBox = h(
    'div',
    { class: 'terrain-group effect-swap' },
    h('h2', {}, 'Swap an effect'),
    h('label', { class: 'terrain-row' }, h('span', {}, 'Replace'), swapFrom),
    swapPictures,
    h('label', { class: 'terrain-row' }, h('span', {}, 'Where'), swapWhere),
    swapButton
  )
  /** The swap's lists: what the loaded tiles grow, the pictures of the one picked, and what it becomes. */
  function refreshSwap(): void {
    const used = new Set<GroundEffect>()
    for (const id of editor.mapEffectIds) {
      const e = everyId.get(id)
      if (e) used.add(e)
    }
    const found = all.filter((e) => used.has(e))
    const next = found.map((e) => e.id).join(',')
    if (next !== swapKey) {
      swapKey = next
      const was = swapFrom.value
      swapFrom.replaceChildren(
        h('option', { value: '' }, found.length ? 'Choose an effect…' : 'No effects loaded'),
        ...found.map((e) =>
          h('option', { value: String(e.id) }, `${describe(e)} #${e.id} · ${modelName(e.doodads[0]!.path)}`)
        )
      )
      swapFrom.value = found.some((e) => String(e.id) === was) ? was : ''
    }
    if (swapFrom.value !== picturedFor) {
      picturedFor = swapFrom.value
      swapPictures.replaceChildren(
        ...(swapSource()?.doodads ?? []).map((d) => {
          const picture = h('span', { class: 'list-thumb', title: modelName(d.path) })
          modelThumb(d.path, picture, () => picture.isConnected)
          return picture
        })
      )
    }
    const from = swapSource()
    const to = editor.groundEffect
    swapButton.disabled = !from || !to || from === to
    swapButton.title = !to
      ? 'Pick the new effect in the list on the right'
      : !from
        ? 'Choose the effect to replace'
        : `Everything that grows #${from.id} grows #${to.id} instead`
    swapButton.replaceChildren(fa(faRightLeft), to ? `Swap for #${to.id}` : 'Pick the new effect first')
  }
  const el = h('div', { class: 'terrain-group' }, chosen, onTexture.el, replace.el, cellsShown.el, notice, swapBox)

  // ── The list ──────────────────────────────────────────────────────
  const search = h('input', {
    type: 'search',
    placeholder: 'Search (grass, flowers, elw, rocks, an id…)',
    title: 'Search by what it scatters, its models’ names or its GroundEffectTexture id'
  }) as HTMLInputElement
  const note = h('div', { class: 'muted terrain-textures-note' })
  const list = createAssetList({
    rowHeight: 90,
    rowClass: 'effect-row',
    thumb: (key, slot, shown) => {
      slot.classList.add('effect-thumbs')
      slot.append(
        ...byId.get(key)!.doodads.map((d) => {
          const picture = h('span', { class: 'list-thumb', title: modelName(d.path) })
          modelThumb(d.path, picture, shown)
          return picture
        })
      )
    },
    name: (key) => describe(byId.get(key)!),
    sub: (key) => {
      const e = byId.get(key)!
      return `#${e.id} · ${[...new Set(e.doodads.map((d) => modelName(d.path)))].join(', ')}`
    },
    title: (key) => {
      const e = byId.get(key)!
      return `Density ${e.density}. GroundEffectTexture ${e.ids.slice(0, 12).join(', ')}${e.ids.length > 12 ? ` and ${e.ids.length - 12} more that are the same` : ''}`
    },
    active: (key) => key === String(editor.groundEffect?.id),
    pick: (key) => editor.pickGroundEffect(byId.get(key) ?? null)
  })
  const tabs = assetTabs<Scope>(
    [
      { id: 'all', label: 'All', title: 'Every ground effect in GroundEffectTexture.dbc that scatters something' },
      { id: 'map', label: 'This map', title: 'The ones the loaded tiles use' },
      { id: 'recent', label: 'Recent', title: 'The ones picked this session, newest first' }
    ],
    () => scope,
    (id) => {
      scope = id
      refresh()
    }
  )
  search.addEventListener('input', () => refresh())
  const browser = h(
    'div',
    { class: 'terrain-group asset-browser' },
    h('h2', {}, 'Ground effects'),
    tabs.el,
    search,
    list.el,
    note
  )

  // ── Whole tile ────────────────────────────────────────────────────
  const texture = h('select', { title: 'Fill only where this texture shows most' }) as HTMLSelectElement
  let texturesKey: string | null = null
  const action = (
    icon: Parameters<typeof fa>[0],
    label: string,
    title: string,
    run: () => boolean,
    done: string
  ): HTMLButtonElement => {
    const b = h('button', { class: 'btn', type: 'button', title }, fa(icon), label) as HTMLButtonElement
    b.addEventListener('click', () => {
      try {
        setStatus(run() ? done : 'Nothing changed.', 'ok')
      } catch (err) {
        setStatus(errorMessage(err), 'error')
      }
    })
    return b
  }
  const fill = action(
    faFillDrip,
    'Fill',
    'Grow the picked effect on the whole tile the camera is over',
    () => editor.fillTileEffects(false, texture.value || null),
    'Filled the tile.'
  )
  const clear = action(
    faEraser,
    'Clear',
    'Take every ground effect off the tile the camera is over',
    () => editor.fillTileEffects(true, texture.value || null),
    'Cleared the tile.'
  )
  const tileTitle = h('h2', {}, 'Whole tile')
  const tile = h(
    'div',
    { class: 'terrain-group' },
    tileTitle,
    h('label', { class: 'terrain-row' }, h('span', {}, 'Where'), texture),
    h('div', { class: 'terrain-actions object-actions' }, fill, clear)
  )

  // The camera moved or tiles came in since: the tile it is over and the map's effects may be others.
  for (const part of [el, browser, tile]) part.addEventListener('pointerenter', () => refresh())

  function load(): void {
    if (state === 'loading' || state === 'ready') return
    state = 'loading'
    clientGroundEffects()
      .then((effects) => {
        all = effects
        byId = new Map(effects.map((e) => [String(e.id), e]))
        everyId = effectsById(effects)
        state = 'ready'
        refresh()
      })
      .catch((err: unknown) => {
        state = errorMessage(err)
        note.textContent = `The ground effects couldn’t be read: ${state}`
      })
  }

  let shownFor: GroundEffect | null | undefined
  let key = ''
  function refresh(): void {
    load()
    const effect = editor.groundEffect
    if (effect !== shownFor) {
      shownFor = effect
      if (effect) {
        const id = String(effect.id)
        const at = recent.indexOf(id)
        if (at >= 0) recent.splice(at, 1)
        recent.unshift(id)
        if (recent.length > 40) recent.length = 40
        const total = effect.doodads.reduce((sum, d) => sum + d.weight, 0)
        chosen.replaceChildren(
          h(
            'div',
            { class: 'effect-name' },
            describe(effect),
            h('span', { class: 'muted' }, `#${effect.id} · density ${effect.density}`)
          ),
          h(
            'div',
            { class: 'effect-models' },
            ...effect.doodads.map((d) => {
              const picture = h('span', { class: 'list-thumb' })
              modelThumb(d.path, picture, () => picture.isConnected)
              const share = `${Math.round((d.weight / total) * 100)}%`
              return h(
                'div',
                { class: 'effect-model', title: `${d.path}: ${share} of what grows` },
                picture,
                h('span', { class: 'effect-model-name' }, modelName(d.path)),
                h('span', { class: 'muted' }, share)
              )
            })
          )
        )
      } else
        chosen.replaceChildren(
          h(
            'div',
            { class: 'terrain-chosen-name' },
            'No ground effect picked: choose one in the list on the right, or Ctrl+click the map.'
          )
        )
      list.reveal()
    }
    onTexture.refresh()
    replace.refresh()
    cellsShown.refresh()
    notice.textContent = editor.effectNotice
    notice.hidden = !editor.effectNotice

    const textures = editor.tileTextures()
    if (textures.join('|') !== texturesKey) {
      const was = texture.value
      texturesKey = textures.join('|')
      texture.replaceChildren(
        h('option', { value: '' }, 'Everywhere'),
        ...textures.map((t) => h('option', { value: t }, `On ${textureLabel(t)}`))
      )
      if (textures.includes(was)) texture.value = was
    }
    const at = editor.currentTile
    tileTitle.textContent = at ? `Whole tile (${at.x}_${at.y})` : 'Whole tile'
    fill.disabled = !effect

    refreshSwap()
    tabs.refresh()
    if (state === 'ready') {
      let source: GroundEffect[] = all
      if (scope === 'recent') source = recent.map((id) => byId.get(id)).filter((e): e is GroundEffect => !!e)
      if (scope === 'map') {
        const used = new Set<GroundEffect>()
        for (const id of editor.mapEffectIds) {
          const e = everyId.get(id)
          if (e) used.add(e)
        }
        source = all.filter((e) => used.has(e))
      }
      const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
      const found = source.filter((e) => {
        const text = `${describe(e)} ${e.doodads.map((d) => modelName(d.path)).join(' ')}`.toLowerCase()
        return words.every((w) => text.includes(w) || e.ids.includes(Number(w.replace(/^#/, ''))))
      })
      const next = `${scope}|${found.map((e) => e.id).join(',')}`
      if (next !== key) {
        key = next
        list.setItems(found.map((e) => String(e.id)))
      }
      note.textContent =
        !source.length && scope === 'recent'
          ? 'Ground effects you pick show here.'
          : !source.length && scope === 'map'
            ? 'The loaded tiles have none.'
            : found.length === source.length
              ? plural(source.length, 'ground effect')
              : `${found.length} of ${plural(source.length, 'ground effect')}`
    } else if (state === 'loading') note.textContent = 'Reading the ground effects…'
    list.refresh()
  }
  return { el, browser, tile, refresh }
}
