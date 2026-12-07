import { asNumber, asText, type Row } from '@shared/schema'
import type { SpellLists } from '@shared/spell/tables'

const n = (row: Row, column: string): number => asNumber(row[column])

/** Seconds as the client writes them in descriptions: 6 sec, 2 min, 1 hour. */
function timeText(ms: number): string {
  const s = ms / 1000
  if (s >= 3600 && s % 3600 === 0) return `${s / 3600} hour${s === 3600 ? '' : 's'}`
  if (s >= 60 && s % 60 === 0) return `${s / 60} min`
  return `${+s.toFixed(2)} sec`
}

/** The lowest and highest value of effect `i` for a level 1 caster: base points + 1, plus a roll of 1…die sides. */
function pointRange(row: Row, i: number): [number, number] {
  const raw = n(row, `effect_base_points_${i}`)
  return [raw + 1, raw + Math.max(1, n(row, `effect_die_sides_${i}`))]
}

/**
 * The description as the client shows it, for a level 1 caster: $s1, $m1, $M1, $d, $a1, $r, $t1,
 * $x1, $o1, $h, $u and $l singular:plural; are filled in. Tags the editor can't work out (a
 * spell's own variables, $<name>, $@spellname) are left as they are.
 */
export function describe(text: string, row: Row, lists: SpellLists): string {
  const abs = Math.abs

  // $d, $r, $h, $u and $q are handled below (they take no effect number, or default to 1).
  let out = text.replace(
    /\$(\d+)?([smMoaAtTxXSO])(\d)?/g,
    (all, spell: string | undefined, tag: string, digit?: string) => {
      // $12345s1 reads another spell's number: not known here.
      if (spell) return all
      const i = digit ? Number(digit) : 1
      if (i < 1 || i > 3) return all
      switch (tag) {
        case 's':
        case 'S': {
          const [low, high] = pointRange(row, i)
          return low === high ? String(abs(low)) : `${abs(low)} to ${abs(high)}`
        }
        case 'm':
          return String(abs(pointRange(row, i)[0]))
        case 'M':
          return String(abs(pointRange(row, i)[1]))
        case 'o':
        case 'O': {
          const period = n(row, `effect_amplitude_${i}`)
          const duration = lists.durationMs[n(row, 'duration_index')] ?? 0
          const [low, high] = pointRange(row, i)
          const ticks = period > 0 ? Math.floor(duration / period) : 1
          return low === high ? String(abs(low) * ticks) : `${abs(low) * ticks} to ${abs(high) * ticks}`
        }
        case 'a':
        case 'A': {
          const yards = lists.radiusYards[n(row, `effect_radius_index_${i}`)]
          return yards === undefined ? all : String(+yards.toFixed(2))
        }
        case 't':
        case 'T': {
          const period = n(row, `effect_amplitude_${i}`)
          return period ? String(+(period / 1000).toFixed(2)) : '0'
        }
        case 'x':
        case 'X':
          return String(n(row, `effect_chain_target_${i}`))
        default:
          return all
      }
    }
  )

  // Tags without a digit that mean the spell as a whole.
  out = out
    .replace(/\$d/g, () => {
      const ms = lists.durationMs[n(row, 'duration_index')]
      return ms === undefined ? '$d' : timeText(ms)
    })
    .replace(/\$D/g, () => {
      const ms = lists.durationMs[n(row, 'duration_index')]
      return ms === undefined ? '$D' : timeText(ms)
    })
    .replace(/\$r/g, () => {
      const yards = lists.rangeYards[n(row, 'range_index')]
      return yards === undefined ? '$r' : String(+yards.toFixed(2))
    })
    .replace(/\$h/g, String(n(row, 'proc_chance')))
    .replace(/\$u/g, String(n(row, 'stack_amount')))
    .replace(/\$q(\d)?/g, (_, d?: string) => String(n(row, `effect_misc_value_a_${d ?? 1}`)))
    // $l1:2; is "1" when the number before it is 1, else "2".
    .replace(
      /(\d+(?:\.\d+)?)\s*\$l([^:;]*):([^;]*);/g,
      (_, num: string, one: string, many: string) => `${num} ${Number(num) === 1 ? one : many}`
    )
    .replace(/\$l([^:;]*):([^;]*);/g, (_, _one: string, many: string) => many)
    // $gmale:female; follows the character's gender: the first is shown.
    .replace(/\$g([^:;]*):([^;]*);/g, (_, male: string) => male)
    .replace(/\$\$/g, '$')
  return out
}

/** A spell's tooltip lines as the spellbook draws them (cost, range, cast time, cooldown). */
export function tooltipLines(row: Row, lists: SpellLists): { left: string; right: string }[] {
  const lines: { left: string; right: string }[] = []
  const cost = n(row, 'power_cost')
  const powers: Record<number, string> = {
    0: 'Mana',
    1: 'Rage',
    2: 'Focus',
    3: 'Energy',
    4: 'Happiness',
    5: 'Runes',
    6: 'Runic Power'
  }
  const range = lists.rangeYards[n(row, 'range_index')] ?? 0
  const castOption = lists.castTimes.find((o) => o.value === n(row, 'cast_time_index'))
  const costText = cost ? `${cost} ${powers[n(row, 'power_type')] ?? 'power'}` : ''
  const rangeText = range > 5 ? `${+range.toFixed(2)} yd range` : ''
  lines.push({ left: costText, right: rangeText })
  const cooldown = n(row, 'recovery_time') || n(row, 'category_recovery_time')
  lines.push({
    left: castOption
      ? castOption.label === 'Instant'
        ? 'Instant'
        : `${castOption.label.replace(/ \(.*/, '').replace(/ s$/, ' sec')} cast`
      : '',
    right: cooldown ? `${timeText(cooldown)} cooldown` : ''
  })
  return lines.filter((l) => l.left || l.right)
}

/** The text of a column, trimmed, for the preview. */
export const spellText = (row: Row, column: string): string => asText(row[column]).trim()
