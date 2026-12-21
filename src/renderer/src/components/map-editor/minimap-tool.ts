import { faMap, faPlay } from '@fortawesome/free-solid-svg-icons'
import type { MinimapTile } from '@shared/world-edit'
import { TILE_SIZE, ZEROPOINT } from '@shared/world'
import { errorMessage, h } from '../../lib/dom'
import { openModal } from '../modal'
import type { WorldView } from '../world/world-view'

/**
 * Edit mode's minimap tool: draws tiles from straight above in the world view and writes them as the client's
 * minimap pictures (Textures\Minimap, md5translate.trs) to the Maps export folder, so the in-game minimap shows the
 * map as edited. Tiles go to the main process a few at a time.
 */

const BATCH = 8

/** The minimap dialog for the opened map; resolves when it is closed. */
export async function minimapDialog(view: WorldView, mapId: number, mapName: string): Promise<void> {
  const info = await window.api.world.minimapInfo(mapId)
  const p = view.camera.position
  const cx = Math.floor((p.x + ZEROPOINT) / TILE_SIZE)
  const cy = Math.floor((p.z + ZEROPOINT) / TILE_SIZE)
  const around: number[] = []
  for (let y = cy - 1; y <= cy + 1; y++)
    for (let x = cx - 1; x <= cx + 1; x++)
      if (x >= 0 && x < 64 && y >= 0 && y < 64 && info.tiles.includes(y * 64 + x)) around.push(y * 64 + x)

  const choices: { id: string; label: string; tiles: number[] }[] = [
    {
      id: 'edited',
      label: `Edited tiles (${info.edited.length}): the ones saved in the Maps export folder`,
      tiles: info.edited
    },
    { id: 'around', label: `Around the camera (${around.length})`, tiles: around },
    { id: 'all', label: `Every tile of ${mapName} (${info.tiles.length})`, tiles: info.tiles }
  ]
  const start = choices.find((c) => c.tiles.length) ?? choices[2]!
  const radios = choices.map((c) => {
    const input = h('input', { type: 'radio', name: 'minimap-tiles', value: c.id }) as HTMLInputElement
    input.checked = c === start
    input.disabled = !c.tiles.length
    return { c, input, el: h('label', { class: 'check' }, input, h('span', {}, c.label)) }
  })
  const models = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement
  const water = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement
  const light = h(
    'select',
    {},
    h('option', { value: 'minimap' }, 'Daylight, like the client’s minimaps'),
    h('option', { value: 'view' }, 'The view’s light and time of day')
  ) as HTMLSelectElement
  const progress = h('p', { class: 'field-note' })
  const body = h(
    'div',
    { class: 'form-stack' },
    h('p', {}, 'Draws each tile from straight above, the way the in-game minimap shows it.'),
    h('div', { class: 'form-stack minimap-choices' }, ...radios.map((r) => r.el)),
    h(
      'div',
      { class: 'form-row' },
      h('label', { class: 'check' }, models, h('span', {}, 'Models and WMOs')),
      h('label', { class: 'check' }, water, h('span', {}, 'Water'))
    ),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Lighting'), light),
    h(
      'p',
      { class: 'field-note' },
      `The pictures and md5translate.trs go to ${info.folder}\\Textures\\Minimap. The camera moves over each tile while it is drawn.`
    ),
    progress
  )

  let running = false
  let stop = false
  return new Promise((resolve) => {
    openModal({
      title: 'Minimap',
      icon: faMap,
      width: 520,
      body,
      onCancel: () => {
        stop = true
        resolve()
      },
      buttons: [
        {
          label: 'Close',
          kind: 'ghost',
          onClick: () => {
            stop = true
            resolve()
          }
        },
        {
          label: 'Draw minimap',
          kind: 'primary',
          icon: faPlay,
          onClick: () => {
            if (running) return false
            const tiles = radios.find((r) => r.input.checked)?.c.tiles ?? []
            if (!tiles.length) {
              progress.textContent = 'There are no tiles to draw.'
              return false
            }
            running = true
            stop = false
            progress.dataset.kind = ''
            void drawMinimaps(
              view,
              mapId,
              tiles,
              { models: models.checked, water: water.checked, light: light.value === 'view' ? 'view' : 'minimap' },
              {
                progress: (done, total) => (progress.textContent = `Drawing tile ${done + 1} of ${total}…`),
                cancelled: () => stop
              }
            )
              .then((r) => {
                progress.textContent = stop
                  ? `Stopped: ${r.written} tile${r.written === 1 ? '' : 's'} written.`
                  : `Wrote ${r.written} minimap tile${r.written === 1 ? '' : 's'} to ${r.folder}.`
              })
              .catch((err) => {
                progress.dataset.kind = 'warning'
                progress.textContent = `Couldn’t draw the minimap: ${errorMessage(err)}`
              })
              .finally(() => (running = false))
            return false
          }
        }
      ]
    })
  })
}

/**
 * Draws the tiles (y * 64 + x) and writes them. Row by row, snaking, so the camera moves one tile at a time; the
 * camera is put back where it was at the end.
 */
export async function drawMinimaps(
  view: WorldView,
  mapId: number,
  tiles: number[],
  options: { models: boolean; water: boolean; light?: 'minimap' | 'view' },
  hooks: { progress?: (done: number, total: number) => void; cancelled?: () => boolean } = {}
): Promise<{ written: number; folder: string }> {
  const order = [...tiles].sort((a, b) => {
    const ya = Math.floor(a / 64)
    const yb = Math.floor(b / 64)
    if (ya !== yb) return ya - yb
    return ya % 2 ? (b % 64) - (a % 64) : (a % 64) - (b % 64)
  })
  const camera = view.cameraState()
  let batch: MinimapTile[] = []
  let written = 0
  let folder = ''
  const flush = async (): Promise<void> => {
    if (!batch.length) return
    const result = await window.api.world.saveMinimap(mapId, batch)
    folder = result.folder
    written += batch.length
    batch = []
  }
  try {
    for (let i = 0; i < order.length; i++) {
      if (hooks.cancelled?.()) break
      hooks.progress?.(i, order.length)
      const t = order[i]!
      const rgba = await view.renderMinimap(t % 64, Math.floor(t / 64), { ...options, cancelled: hooks.cancelled })
      if (!rgba) continue
      batch.push({ x: t % 64, y: Math.floor(t / 64), size: 256, rgba })
      if (batch.length >= BATCH) await flush()
    }
    await flush()
  } finally {
    view.restoreCamera(camera)
  }
  return { written, folder }
}
