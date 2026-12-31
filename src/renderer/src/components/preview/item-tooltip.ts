import type { Row } from '@shared/schema'
import type { ItemTooltipInfo } from '@shared/model'
import type { LookupKind } from '@shared/lookups'
import { CLASS_MASK, RACE_MASK, REPUTATION_RANK } from '@shared/item/enums'
import { indexOf } from '../../data/indexes'
import { h } from '../../lib/dom'
import { resolveLookup } from '../../lib/lookup-cache'
import { loadTexture } from '../model-view/viewer'
import { plural } from '@shared/text'

/**
 * An item tooltip as the 3.3.5 client draws it, built from the item_template row being
 * edited plus names and spell texts from the DBC files.
 */

const n = (row: Row, column: string): number => Number(row[column] ?? 0)

const SLOT: Record<number, string> = {
  1: 'Head', 2: 'Neck', 3: 'Shoulder', 4: 'Shirt', 5: 'Chest', 6: 'Waist', 7: 'Legs', 8: 'Feet', 9: 'Wrist',
  10: 'Hands', 11: 'Finger', 12: 'Trinket', 13: 'One-Hand', 14: 'Off Hand', 15: 'Ranged', 16: 'Back',
  17: 'Two-Hand', 18: 'Bag', 19: 'Tabard', 20: 'Chest', 21: 'Main Hand', 22: 'Off Hand', 23: 'Held In Off-hand',
  24: 'Projectile', 25: 'Thrown', 26: 'Ranged', 27: 'Quiver', 28: 'Relic'
} // prettier-ignore

const WEAPON_TYPE: Record<number, string> = {
  0: 'Axe', 1: 'Axe', 2: 'Bow', 3: 'Gun', 4: 'Mace', 5: 'Mace', 6: 'Polearm', 7: 'Sword', 8: 'Sword',
  10: 'Staff', 13: 'Fist Weapon', 14: 'Miscellaneous', 15: 'Dagger', 16: 'Thrown', 17: 'Spear',
  18: 'Crossbow', 19: 'Wand', 20: 'Fishing Pole'
} // prettier-ignore

const ARMOR_TYPE: Record<number, string> = {
  1: 'Cloth', 2: 'Leather', 3: 'Mail', 4: 'Plate', 6: 'Shield', 7: 'Libram', 8: 'Idol', 9: 'Totem', 10: 'Sigil'
} // prettier-ignore

const PRIMARY_STAT: Record<number, string> = {
  0: 'Mana', 1: 'Health', 3: 'Agility', 4: 'Strength', 5: 'Intellect', 6: 'Spirit', 7: 'Stamina'
} // prettier-ignore

/** Green "Equip:" lines for the other stat types. */
const EQUIP_STAT: Record<number, string> = {
  12: 'Increases defense rating by $.',
  13: 'Increases your dodge rating by $.',
  14: 'Increases your parry rating by $.',
  15: 'Increases your shield block rating by $.',
  16: 'Improves melee hit rating by $.',
  17: 'Improves ranged hit rating by $.',
  18: 'Improves spell hit rating by $.',
  19: 'Improves melee critical strike rating by $.',
  20: 'Improves ranged critical strike rating by $.',
  21: 'Improves spell critical strike rating by $.',
  22: 'Improves melee hit avoidance rating by $.',
  23: 'Improves ranged hit avoidance rating by $.',
  24: 'Improves spell hit avoidance rating by $.',
  25: 'Improves melee critical avoidance rating by $.',
  26: 'Improves ranged critical avoidance rating by $.',
  27: 'Improves spell critical avoidance rating by $.',
  28: 'Improves melee haste rating by $.',
  29: 'Improves ranged haste rating by $.',
  30: 'Improves spell haste rating by $.',
  31: 'Increases your hit rating by $.',
  32: 'Increases your critical strike rating by $.',
  33: 'Improves hit avoidance rating by $.',
  34: 'Improves critical avoidance rating by $.',
  35: 'Increases your resilience rating by $.',
  36: 'Increases your haste rating by $.',
  37: 'Increases your expertise rating by $.',
  38: 'Increases attack power by $.',
  39: 'Increases ranged attack power by $.',
  41: 'Increases healing done by spells and effects by up to $.',
  42: 'Increases damage done by spells and effects by up to $.',
  43: 'Restores $ mana per 5 sec.',
  44: 'Increases your armor penetration rating by $.',
  45: 'Increases spell power by $.',
  46: 'Restores $ health per 5 sec.',
  47: 'Increases spell penetration by $.',
  48: 'Increases the block value of your shield by $.'
}

const SCHOOL = ['', 'Holy', 'Fire', 'Nature', 'Frost', 'Shadow', 'Arcane']
const RESISTANCES: [string, string][] = [
  ['holy_res', 'Holy'],
  ['fire_res', 'Fire'],
  ['nature_res', 'Nature'],
  ['frost_res', 'Frost'],
  ['shadow_res', 'Shadow'],
  ['arcane_res', 'Arcane']
]
const SOCKET: Record<number, [string, string]> = {
  1: ['Meta Socket', 'socket-meta'],
  2: ['Red Socket', 'socket-red'],
  4: ['Yellow Socket', 'socket-yellow'],
  8: ['Blue Socket', 'socket-blue']
}
const TRIGGER: Record<number, string> = { 0: 'Use: ', 1: 'Equip: ', 2: 'Chance on hit: ', 5: 'Use: ', 6: 'Use: ' }
const BONDING: Record<number, string> = {
  1: 'Binds when picked up',
  2: 'Binds when equipped',
  3: 'Binds when used',
  4: 'Quest Item',
  5: 'Quest Item'
}

const line = (cls: string, ...children: (Node | string)[]): HTMLElement =>
  h('div', { class: `tt-line ${cls}` }, ...children)
const pair = (left: string, right: string, cls = ''): HTMLElement =>
  h('div', { class: `tt-line tt-pair ${cls}` }, h('span', {}, left), h('span', {}, right))

async function name(kind: LookupKind, id: number): Promise<string> {
  if (!id) return ''
  const state = await resolveLookup(kind, id)
  return state.label ?? `#${id}`
}

function maskNames(mask: number, list: { value: unknown; label: string }[]): string | null {
  if (mask === -1 || mask === 0) return null
  const all = list.reduce((m, o) => m | Number(o.value), 0)
  if ((mask & all) === all) return null
  return list
    .filter((o) => mask & Number(o.value))
    .map((o) => o.label)
    .join(', ')
}

function money(copper: number): HTMLElement {
  const g = Math.floor(copper / 10000)
  const s = Math.floor((copper % 10000) / 100)
  const c = copper % 100
  return h(
    'span',
    { class: 'tt-money' },
    g ? h('span', { class: 'coin gold' }, `${g}`) : '',
    s ? h('span', { class: 'coin silver' }, `${s}`) : '',
    c || (!g && !s) ? h('span', { class: 'coin copper' }, `${c}`) : ''
  )
}

/** Draws a texture into a canvas (item icons). */
export async function iconCanvas(path: string | null, size: number): Promise<HTMLCanvasElement> {
  const canvas = h('canvas', { class: 'tt-icon', width: String(size), height: String(size) })
  if (!path) return canvas
  const data = await loadTexture(path)
  if (!data) return canvas
  const source = document.createElement('canvas')
  source.width = data.width
  source.height = data.height
  source.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data.rgba), data.width, data.height), 0, 0)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, size, size)
  return canvas
}

/** The tooltip of an item_template row. `info` is null when the client data isn't available. */
export async function buildItemTooltip(t: Row, info: ItemTooltipInfo | null): Promise<HTMLElement> {
  const lines: HTMLElement[] = []
  const quality = n(t, 'Quality')
  const flags = n(t, 'Flags') >>> 0
  const itemClass = n(t, 'class')
  const subclass = n(t, 'subclass')
  const slot = n(t, 'InventoryType')

  lines.push(line(`tt-name quality-${quality}`, String(t.name || '(no name)')))
  if (flags & 0x8) lines.push(line('tt-green', 'Heroic'))
  if (n(t, 'Map')) lines.push(line('', await name('map', n(t, 'Map'))))
  if (n(t, 'area')) lines.push(line('', await name('area', n(t, 'area'))))
  if (flags & 0x8000000) lines.push(line('', 'Binds to account'))
  else if (BONDING[n(t, 'bonding')]) lines.push(line('', BONDING[n(t, 'bonding')]!))
  const maxCount = n(t, 'maxcount')
  if (maxCount === 1) lines.push(line('', 'Unique'))
  else if (maxCount > 1) lines.push(line('', `Unique (${maxCount})`))
  if (flags & 0x80000) lines.push(line('', 'Unique-Equipped'))
  if (n(t, 'ItemLimitCategory')) {
    lines.push(line('', `Unique-Equipped: ${await name('itemLimitCategory', n(t, 'ItemLimitCategory'))}`))
  }
  if (n(t, 'startquest')) lines.push(line('', 'This Item Begins a Quest'))

  // Slot and type
  const right = itemClass === 2 ? (WEAPON_TYPE[subclass] ?? '') : itemClass === 4 ? (ARMOR_TYPE[subclass] ?? '') : ''
  if (slot > 0 && slot !== 18 && (SLOT[slot] || right)) {
    lines.push(pair(itemClass === 4 && subclass === 6 ? 'Off Hand' : (SLOT[slot] ?? ''), right))
  } else if (slot === 18 && n(t, 'ContainerSlots')) {
    lines.push(line('', `${n(t, 'ContainerSlots')} Slot Bag`))
  }

  // Weapon damage
  const delay = n(t, 'delay')
  if (itemClass === 2 && (n(t, 'dmg_max1') > 0 || n(t, 'dmg_max2') > 0)) {
    const speed = delay / 1000
    let dps = 0
    for (const k of [1, 2]) {
      const min = n(t, `dmg_min${k}`)
      const max = n(t, `dmg_max${k}`)
      if (max <= 0) continue
      const school = SCHOOL[n(t, `dmg_type${k}`)] ?? ''
      const text = `${k === 2 ? '+ ' : ''}${Math.floor(min)} - ${Math.floor(max)}${school ? ` ${school}` : ''} Damage`
      if (k === 1) lines.push(pair(text, `Speed ${speed.toFixed(2)}`))
      else lines.push(line('', text))
      if (speed > 0) dps += (min + max) / 2 / speed
    }
    if (dps > 0) lines.push(line('', `(${dps.toFixed(1)} damage per second)`))
  }

  if (n(t, 'armor') > 0) {
    lines.push(line(n(t, 'ArmorDamageModifier') > 0 ? 'tt-green' : '', `${n(t, 'armor')} Armor`))
  }
  if (n(t, 'block') > 0) lines.push(line('', `${n(t, 'block')} Block`))

  const equip: string[] = []
  const statsCount = Math.min(10, n(t, 'StatsCount') || 10)
  for (let i = 1; i <= statsCount; i++) {
    const type = n(t, `stat_type${i}`)
    const value = n(t, `stat_value${i}`)
    if (!value) continue
    if (PRIMARY_STAT[type]) lines.push(line('', `${value > 0 ? '+' : ''}${value} ${PRIMARY_STAT[type]}`))
    else if (EQUIP_STAT[type]) equip.push(EQUIP_STAT[type]!.replace('$', String(value)))
  }
  for (const [column, school] of RESISTANCES) {
    const value = n(t, column)
    if (value) lines.push(line('', `+${value} ${school} Resistance`))
  }
  if (n(t, 'RandomProperty') || n(t, 'RandomSuffix')) lines.push(line('tt-green', '<Random enchantment>'))

  let sockets = 0
  for (let i = 1; i <= 3; i++) {
    const socket = SOCKET[n(t, `socketColor_${i}`)]
    if (!socket) continue
    sockets++
    lines.push(line(`tt-socket ${socket[1]}`, h('span', { class: 'socket-dot' }), socket[0]))
  }
  if (sockets && n(t, 'socketBonus')) {
    lines.push(line('tt-grey', `Socket Bonus: ${await name('enchant', n(t, 'socketBonus'))}`))
  }
  if (n(t, 'MaxDurability') > 0) lines.push(line('', `Durability ${n(t, 'MaxDurability')} / ${n(t, 'MaxDurability')}`))

  const classes = maskNames(n(t, 'AllowableClass') | 0, CLASS_MASK)
  if (classes) lines.push(line('', `Classes: ${classes}`))
  const races = maskNames(n(t, 'AllowableRace') | 0, RACE_MASK)
  if (races) lines.push(line('', `Races: ${races}`))
  if (n(t, 'RequiredLevel') > 1) lines.push(line('', `Requires Level ${n(t, 'RequiredLevel')}`))
  if (n(t, 'ItemLevel') > 0) lines.push(line('tt-yellow', `Item Level ${n(t, 'ItemLevel')}`))
  if (n(t, 'RequiredSkill')) {
    const rank = n(t, 'RequiredSkillRank')
    lines.push(line('', `Requires ${await name('skill', n(t, 'RequiredSkill'))}${rank ? ` (${rank})` : ''}`))
  }
  if (n(t, 'requiredspell')) lines.push(line('', `Requires ${await name('spell', n(t, 'requiredspell'))}`))
  if (n(t, 'RequiredReputationFaction')) {
    const rank = REPUTATION_RANK.find((r) => r.value === n(t, 'RequiredReputationRank'))?.label ?? ''
    lines.push(line('', `Requires ${await name('factionId', n(t, 'RequiredReputationFaction'))} - ${rank}`))
  }
  if (n(t, 'HolidayId')) lines.push(line('', `Requires ${await name('holiday', n(t, 'HolidayId'))}`))

  for (const text of equip) lines.push(line('tt-green', `Equip: ${text}`))
  for (let i = 1; i <= 5; i++) {
    const id = n(t, `spellid_${i}`)
    if (id <= 0) continue
    const trigger = n(t, `spelltrigger_${i}`)
    // A recipe's first spell is the generic "learn" spell; its second is what it teaches.
    if (trigger === 6 && i === 1) continue
    const spell = info?.spells[id]
    const text = spell?.text || spell?.name || (await name('spell', id))
    lines.push(line('tt-green', `${TRIGGER[trigger] ?? ''}${text}`))
    const charges = n(t, `spellcharges_${i}`)
    if (charges) lines.push(line('', `${plural(Math.abs(charges), 'Charge')}`))
  }

  // Openable items (ITEM_FLAG_HAS_LOOT); locked ones must be unlocked first.
  if (n(t, 'lockid')) lines.push(line('tt-red', 'Locked'))
  else if (flags & 0x4) lines.push(line('tt-green', '<Right Click to Open>'))

  if (t.description) lines.push(line('tt-yellow', `"${String(t.description)}"`))

  if (info?.set) {
    const set = info.set
    const items = indexOf('items').items()
    lines.push(h('div', { class: 'tt-gap' }))
    lines.push(line('tt-yellow', `${set.name} (0/${set.items.length})`))
    for (const id of set.items) {
      lines.push(line('tt-grey tt-indent', items.find((i) => i.entry === id)?.name ?? `Item ${id}`))
    }
    lines.push(h('div', { class: 'tt-gap' }))
    for (const bonus of set.bonuses) lines.push(line('tt-grey', `(${bonus.pieces}) Set: ${bonus.text}`))
  }

  if (n(t, 'SellPrice') > 0) lines.push(line('', 'Sell Price: ', money(n(t, 'SellPrice'))))

  const icon = await iconCanvas(info?.icon ?? null, 40)
  return h('div', { class: 'tooltip-wrap' }, icon, h('div', { class: 'game-tooltip' }, ...lines))
}
