import type {
  CreatureTooltipInfo,
  ItemSetInfo,
  ItemTooltipInfo,
  ItemTooltipRequest,
  Reaction,
  SpellText
} from '@shared/model'
import type { DbcFile } from '../dbc/reader'
import type { ModelService } from './models'

/**
 * What tooltips need from the DBC files: item icons, spell descriptions with their
 * numbers filled in, item set bonuses, and how a faction treats players.
 */

// Spell.dbc fields (3.3.5).
const F = {
  procChance: 35,
  procCharges: 36,
  durationIndex: 40,
  stackAmount: 49,
  dieSides: 74,
  basePoints: 80,
  radiusIndex: 92,
  amplitude: 98,
  multipleValue: 101,
  chainTargets: 104,
  miscValue: 110,
  pointsPerCombo: 119,
  name: 136,
  description: 170,
  maxTargets: 212
}

export class Tooltips {
  constructor(private readonly models: ModelService) {}

  item(request: ItemTooltipRequest): ItemTooltipInfo {
    let icon: string | null = null
    const r = this.models.row('ItemDisplayInfo.dbc', request.displayId)
    if (r !== undefined) {
      const name = this.models.dbc('ItemDisplayInfo.dbc').string(r, 5)
      if (name) icon = `Interface\\Icons\\${name}.blp`
    }
    const spells: Record<number, SpellText> = {}
    for (const id of request.spells) {
      const text = this.spell(id)
      if (text) spells[id] = text
    }
    return { icon, spells, set: request.itemSet ? this.itemSet(request.itemSet) : null }
  }

  creature(factionTemplate: number): CreatureTooltipInfo | null {
    const dbc = this.models.dbc('FactionTemplate.dbc')
    const creature = this.models.row('FactionTemplate.dbc', factionTemplate)
    if (creature === undefined) return null
    // Templates 1 (human) and 2 (orc) stand for Alliance and Horde players.
    const reaction = (player: number): Reaction => {
      const p = this.models.row('FactionTemplate.dbc', player)
      if (p === undefined) return 'neutral'
      const playerFaction = dbc.uint(p, 1)
      const playerGroup = dbc.uint(p, 3)
      for (let i = 0; i < 4; i++) if (dbc.uint(creature, 6 + i) === playerFaction) return 'hostile'
      for (let i = 0; i < 4; i++) if (dbc.uint(creature, 10 + i) === playerFaction) return 'friendly'
      if (dbc.uint(creature, 5) & playerGroup) return 'hostile'
      if (dbc.uint(creature, 4) & playerGroup || dbc.uint(creature, 3) & dbc.uint(p, 4)) return 'friendly'
      return 'neutral'
    }
    return { alliance: reaction(1), horde: reaction(2) }
  }

  private itemSet(id: number): ItemSetInfo | null {
    const dbc = this.models.dbc('ItemSet.dbc')
    const r = this.models.row('ItemSet.dbc', id)
    if (r === undefined) return null
    const items: number[] = []
    for (let i = 0; i < 17; i++) {
      const item = dbc.uint(r, 18 + i)
      if (item) items.push(item)
    }
    const bonuses: ItemSetInfo['bonuses'] = []
    for (let i = 0; i < 8; i++) {
      const spell = dbc.uint(r, 35 + i)
      if (!spell) continue
      bonuses.push({ pieces: dbc.uint(r, 43 + i), text: this.spell(spell)?.text || `Spell ${spell}` })
    }
    bonuses.sort((a, b) => a.pieces - b.pieces)
    return { name: localized(dbc, r, 1), items, bonuses }
  }

  spell(id: number): SpellText | null {
    const spells = this.models.dbc('Spell.dbc')
    const r = this.models.row('Spell.dbc', id)
    if (r === undefined) return null
    return { name: localized(spells, r, F.name), text: this.format(id, localized(spells, r, F.description), 0) }
  }

  // ── Spell description variables ($s1, $d, ${$m1*2}…) ────────────

  private format(spellId: number, text: string, depth: number): string {
    let out = ''
    let lastNumber = 0
    let i = 0
    const number = (value: number): string => {
      lastNumber = value
      return formatNumber(value)
    }
    while (i < text.length) {
      const ch = text[i]!
      if (ch !== '$') {
        out += ch
        i++
        continue
      }
      const rest = text.slice(i + 1)
      let m: RegExpExecArray | null
      if (rest.startsWith('{')) {
        const end = rest.indexOf('}')
        if (end < 0) break
        const inner = this.format(spellId, rest.slice(1, end), depth + 1)
        const value = evaluate(inner)
        out += value === null ? inner : number(value)
        i += end + 2
        // ${...}.1 sets decimals; the value is already rounded.
        const decimals = /^\.\d/.exec(text.slice(i))
        if (decimals) i += decimals[0].length
      } else if ((m = /^([/*])(\d+);(\d*)([a-zA-Z])(\d?)/.exec(rest))) {
        const value = this.variable(m[3] ? Number(m[3]) : spellId, m[4]!, Number(m[5] || 1), depth)
        const factor = Number(m[2])
        out += typeof value === 'number' ? number(m[1] === '/' ? value / factor : value * factor) : value
        i += m[0].length + 1
      } else if ((m = /^[lL]([^:;]*):([^;]*);/.exec(rest))) {
        out += lastNumber === 1 ? m[1] : m[2]
        i += m[0].length + 1
      } else if ((m = /^[gG]([^:;]*):([^;]*);/.exec(rest))) {
        out += m[1]
        i += m[0].length + 1
      } else if (rest.startsWith('?')) {
        // $?s12345[if][else]: the condition depends on the player; show the "else" text.
        const open = rest.indexOf('[')
        if (open < 0) {
          i++
          continue
        }
        const groups: string[] = []
        let pos = open
        while (rest[pos] === '[') {
          let level = 0
          let end = pos
          for (; end < rest.length; end++) {
            if (rest[end] === '[') level++
            else if (rest[end] === ']' && --level === 0) break
          }
          groups.push(rest.slice(pos + 1, end))
          pos = end + 1
          // Chained conditions: $?a1[x]?a2[y][z]
          if (rest[pos] === '?') {
            const next = rest.indexOf('[', pos)
            if (next < 0) break
            pos = next
          }
        }
        out += this.format(spellId, groups[groups.length - 1] ?? '', depth + 1)
        i += pos + 1
      } else if ((m = /^(\d*)([a-zA-Z])(\d?)/.exec(rest)) && /[smMoOtTaAdDhHuUnNxXeEbBqQiIrR]/.test(m[2]!)) {
        const value = this.variable(m[1] ? Number(m[1]) : spellId, m[2]!, Number(m[3] || 1), depth)
        out += typeof value === 'number' ? number(value) : value
        i += m[0].length + 1
      } else if ((m = /^([A-Za-z]+)/.exec(rest))) {
        // $AP, $SP, $RAP, $PL… depend on the character.
        out += m[1]
        i += m[0].length + 1
      } else {
        out += '$'
        i++
      }
    }
    return out
  }

  private variable(spellId: number, code: string, index: number, depth: number): number | string {
    const spells = this.models.dbc('Spell.dbc')
    const r = this.models.row('Spell.dbc', spellId)
    if (r === undefined || depth > 4) return '?'
    const e = Math.max(0, Math.min(2, index - 1))
    const base = spells.uint(r, F.basePoints + e) | 0
    const sides = spells.uint(r, F.dieSides + e) | 0
    const min = base + (sides > 0 ? 1 : 0)
    const max = base + sides
    const amplitude = spells.uint(r, F.amplitude + e)
    switch (code) {
      case 's':
      case 'S':
        return max > min ? `${formatNumber(Math.abs(min))} to ${formatNumber(Math.abs(max))}` : Math.abs(min)
      case 'm':
        return Math.abs(min)
      case 'M':
        return Math.abs(max)
      case 'o':
      case 'O': {
        const duration = this.durationMs(spells, r)
        return amplitude > 0 ? Math.abs(min) * Math.floor(duration / amplitude) : Math.abs(min)
      }
      case 't':
      case 'T':
        return amplitude / 1000
      case 'a':
      case 'A':
        return this.radius(spells.uint(r, F.radiusIndex + e))
      case 'd':
      case 'D':
        return formatDuration(this.durationMs(spells, r))
      case 'h':
      case 'H':
        return spells.uint(r, F.procChance)
      case 'u':
      case 'U':
        return spells.uint(r, F.stackAmount)
      case 'n':
      case 'N':
        return spells.uint(r, F.procCharges)
      case 'x':
      case 'X':
        return spells.uint(r, F.chainTargets + e)
      case 'e':
      case 'E':
        return Math.round(spells.float(r, F.multipleValue + e) * 100) / 100
      case 'b':
      case 'B':
        return Math.round(spells.float(r, F.pointsPerCombo + e) * 100) / 100
      case 'q':
      case 'Q':
        return spells.uint(r, F.miscValue + e) | 0
      case 'i':
      case 'I':
        return spells.uint(r, F.maxTargets)
      default:
        return `$${code}`
    }
  }

  private durationMs(spells: DbcFile, r: number): number {
    const index = spells.uint(r, F.durationIndex)
    const d = index ? this.models.row('SpellDuration.dbc', index) : undefined
    return d === undefined ? 0 : this.models.dbc('SpellDuration.dbc').uint(d, 1) | 0
  }

  private radius(index: number): number {
    const r = index ? this.models.row('SpellRadius.dbc', index) : undefined
    return r === undefined ? 0 : Math.round(this.models.dbc('SpellRadius.dbc').float(r, 1) * 10) / 10
  }
}

function localized(dbc: DbcFile, r: number, field: number): string {
  for (let i = 0; i < 16; i++) {
    const value = dbc.string(r, field + i)
    if (value) return value
  }
  return ''
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

function formatDuration(ms: number): string {
  if (ms <= 0) return 'until cancelled'
  const s = ms / 1000
  if (s < 60) return `${formatNumber(s)} sec`
  if (s < 3600) return `${formatNumber(s / 60)} min`
  if (s < 86400) return `${formatNumber(s / 3600)} hrs`
  return `${formatNumber(s / 86400)} days`
}

/** Evaluates + - * / and parentheses (for ${…}); null when it isn't plain arithmetic. */
function evaluate(expression: string): number | null {
  const tokens = expression.match(/\d+(?:\.\d+)?|[-+*/()]/g)
  if (!tokens || tokens.join('') !== expression.replace(/\s+/g, '')) return null
  let pos = 0
  const primary = (): number => {
    const t = tokens[pos++]
    if (t === '(') {
      const v = sum()
      pos++
      return v
    }
    if (t === '-') return -primary()
    return Number(t)
  }
  const product = (): number => {
    let v = primary()
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      const op = tokens[pos++]
      const rhs = primary()
      v = op === '*' ? v * rhs : v / rhs
    }
    return v
  }
  const sum = (): number => {
    let v = product()
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++]
      const rhs = product()
      v = op === '+' ? v + rhs : v - rhs
    }
    return v
  }
  const value = sum()
  return Number.isFinite(value) ? value : null
}
