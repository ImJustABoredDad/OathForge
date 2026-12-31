import { createHash } from 'node:crypto'
import {
  armorSlot,
  type ArmorSlot,
  type DisplaySet,
  type EquippedSetPiece,
  type SetCatalog,
  type SetPiece
} from '@shared/model'
import type { ModelService } from './models'
import { errorText } from '@shared/text'
import { noteProblem } from '../problems'

const armorSlots = new Map<number, ArmorSlot>([
  [1, 'head'],
  [3, 'shoulders'],
  [5, 'chest'],
  [6, 'waist'],
  [7, 'legs'],
  [8, 'feet'],
  [9, 'wrists'],
  [10, 'hands'],
  [16, 'back']
])

// Only inspect a slot's own texture. Other columns can describe unrelated armor.
const textureField: Record<ArmorSlot, number> = {
  head: 3,
  shoulders: 3,
  chest: 18,
  waist: 20,
  legs: 20,
  feet: 22,
  wrists: 16,
  hands: 17,
  back: 3
}

function colorOf(texture: string): string {
  const color = texture
    .match(/(black|blue|brown|gold|green|grey|gray|orange|pink|purple|red|silver|white|yellow)(?:_|$)/i)?.[1]
    ?.toLowerCase()
  return color ? color[0]!.toUpperCase() + color.slice(1) : ''
}

// Hash the exact outfit, independent of its name, level, catalog position or neighboring colors.
// Keep IDs positive and within a signed INT. Reserve every real game set ID.
function viewerId(key: string, used: Set<number>): number {
  for (let salt = 0; ; salt++) {
    const hash = createHash('sha256')
      .update(key + '/' + salt)
      .digest()
      .readUInt32BE()
    const id = 0x40000000 + (hash & 0x3fffffff)
    if (!used.has(id)) {
      used.add(id)
      return id
    }
  }
}

function appearances(
  sourceSetId: number,
  name: string,
  pieces: EquippedSetPiece[],
  colors: Map<number, string>,
  used: Set<number>
): DisplaySet[] {
  const groups = new Map<ArmorSlot, EquippedSetPiece[]>()
  pieces.sort(
    (a, b) =>
      armorSlot(a.inventoryType) - armorSlot(b.inventoryType) ||
      Number(!!b.displayId) - Number(!!a.displayId) ||
      (b.level ?? 0) - (a.level ?? 0) ||
      a.entry - b.entry
  )
  for (const piece of pieces) {
    const group = groups.get(piece.slot) ?? []
    group.push(piece)
    groups.set(piece.slot, group)
  }
  const slots = [...groups.values()]
  const unique = (group: EquippedSetPiece[]) =>
    group.filter((p, i) => !p.displayId || group.findIndex((q) => q.displayId === p.displayId) === i)
  const changing = slots.filter((group) => unique(group).length > 1)
  const levels = [...new Set(changing.flat().map((p) => p.level ?? 0))].sort((a, b) => b - a)
  const result: DisplaySet[] = []
  const seen = new Set<string>()
  const color = (p: EquippedSetPiece) => colors.get(p.displayId) ?? ''
  for (const level of levels.length ? levels : [0]) {
    // Keep common pieces in each look. When a tier is incomplete, fill only its missing slots.
    const options = slots.map((group) => {
      const matching = group.filter((p) => (p.level ?? 0) === level)
      return matching.length ? unique(matching) : [group[0]!]
    })
    // Pair same-tier colors by their texture names, then by item ID. Avoid a Cartesian
    // product of unrelated pieces (e.g. four Brewfest hats and two pairs of boots).
    const anchor = options.reduce((a, b) => (b.length > a.length ? b : a))
    const rows = anchor.map(() => [] as EquippedSetPiece[])
    for (const group of options) {
      const remaining = [...group]
      const matches = anchor.map((p) => {
        const i = remaining.findIndex((q) => color(p) === color(q))
        return i < 0 ? undefined : remaining.splice(i, 1)[0]
      })
      rows.forEach((row, i) => row.push(matches[i] ?? remaining.shift() ?? group[i % group.length]!))
    }
    for (const [i, row] of rows.entries()) {
      const key = [sourceSetId, ...row.map((p) => p.slot + '=' + (p.displayId || 'item' + p.entry))].join('/')
      if (seen.has(key)) continue
      seen.add(key)
      const part = anchor[i]!
      const style =
        part.slot === 'chest' && new Set(anchor.map((p) => p.inventoryType)).size > 1
          ? part.inventoryType === 20
            ? 'Robe'
            : 'Chest'
          : color(part) || 'Style ' + (i + 1)
      const label = [level ? 'Item level ' + level : '', anchor.length > 1 ? style : ''].filter(Boolean).join(' / ')
      result.push({ entry: viewerId(key, used), sourceSetId, name, variant: label, pieces: row })
    }
  }
  if (result.length === 1) result[0]!.variant = ''
  else {
    const labels = result.map((set) => set.variant)
    for (const [i, set] of result.entries()) {
      if (!set.variant || labels.indexOf(set.variant) !== labels.lastIndexOf(set.variant))
        set.variant += (set.variant ? ' / ' : '') + 'Style ' + (i + 1)
    }
  }
  return result
}

/** Client membership plus server variants and custom sets. Read only on opening or refreshing Set Viewer. */
export async function buildSetCatalog(
  models: Pick<ModelService, 'dbc' | 'row'>,
  readItems: (ids: number[]) => Promise<(SetPiece & { setId: number })[]>
): Promise<SetCatalog> {
  const groups = new Map<number, { name: string; ids: Set<number> }>()
  const ids = new Set<number>()
  const warnings: string[] = []
  try {
    const dbc = models.dbc('ItemSet.dbc')
    for (let r = 0; r < dbc.records; r++) {
      const entry = dbc.uint(r, 0)
      if (!entry) continue
      const members = new Set<number>()
      for (let i = 18; i < 35; i++) {
        const id = dbc.uint(r, i)
        if (id) {
          members.add(id)
          ids.add(id)
        }
      }
      groups.set(entry, { name: dbc.localized(r, 1), ids: members })
    }
  } catch (err) {
    noteProblem('Item set names', err)
    warnings.push(`Set names unavailable. ${errorText(err)}`)
  }

  const server = new Map<number, SetPiece & { setId: number }>()
  try {
    for (const item of await readItems([...ids])) {
      server.set(item.entry, item)
      if (!item.setId) continue
      let group = groups.get(item.setId)
      if (!group) groups.set(item.setId, (group = { name: '', ids: new Set() }))
      group.ids.add(item.entry)
    }
  } catch (err) {
    if (!groups.size) throw err
    noteProblem('Items of the sets', err)
    warnings.push(`Client data only. Item names and server variants unavailable. ${errorText(err)}`)
  }

  const optional = (file: string) => {
    try {
      return models.dbc(file)
    } catch (err) {
      noteProblem(file, err)
      warnings.push(`${file} unavailable.`)
      return null
    }
  }
  const items = optional('Item.dbc')
  const displays = optional('ItemDisplayInfo.dbc')
  const sets: DisplaySet[] = []
  const used = new Set(groups.keys())
  const colors = new Map<number, string>()
  for (const [entry, group] of [...groups].sort(([a], [b]) => a - b)) {
    const pieces: EquippedSetPiece[] = []
    for (const id of group.ids) {
      const item = server.get(id)
      if (item?.setId && item.setId !== entry) continue
      const r = !item && items ? models.row('Item.dbc', id) : undefined
      const displayId = item?.displayId ?? (items && r !== undefined ? items.uint(r, 5) : 0)
      const inventoryType = item?.inventoryType ?? (items && r !== undefined ? items.uint(r, 6) : 0)
      const slot = armorSlots.get(armorSlot(inventoryType))
      if (!slot) continue
      const d = displays && displayId ? models.row('ItemDisplayInfo.dbc', displayId) : undefined
      const icon = displays && d !== undefined ? displays.string(d, 5) : ''
      if (displays && d !== undefined) colors.set(displayId, colorOf(displays.string(d, textureField[slot])))
      pieces.push({
        slot,
        entry: id,
        name: item?.name || `Item ${id}`,
        displayId,
        inventoryType,
        level: item?.level,
        quality: item?.quality,
        icon: icon ? `Interface\\Icons\\${icon}.blp` : undefined
      })
    }
    // A cape alone in a ring/weapon set does not make it an armor set.
    if (!pieces.some((p) => p.inventoryType !== 16)) continue
    sets.push(...appearances(entry, group.name || `Set ${entry}`, pieces, colors, used))
  }
  return { sets, warning: warnings.join(' ') || undefined }
}
