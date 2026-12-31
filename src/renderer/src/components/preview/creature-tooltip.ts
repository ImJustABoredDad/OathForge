import type { Row } from '@shared/schema'
import type { CreatureTooltipInfo, Reaction } from '@shared/model'
import { CREATURE_FAMILY, CREATURE_TYPE } from '@shared/creature/enums'
import { h } from '../../lib/dom'
import { resolveLookup } from '../../lib/lookup-cache'

/** A unit tooltip as the 3.3.5 client draws it when hovering a creature. */

const n = (row: Row, column: string): number => Number(row[column] ?? 0)
const label = (list: { value: unknown; label: string }[], value: number): string =>
  list.find((o) => o.value === value)?.label ?? ''

const RANK_SUFFIX: Record<number, string> = { 1: ' (Elite)', 2: ' (Rare Elite)', 3: ' (Boss)', 4: ' (Rare)' }
const REACTION_TEXT: Record<Reaction, string> = { friendly: 'Friendly', neutral: 'Neutral', hostile: 'Hostile' }

export async function buildCreatureTooltip(t: Row, info: CreatureTooltipInfo | null): Promise<HTMLElement> {
  // Name colour as a player sees it: red if it attacks both sides, green if friendly to both.
  let nameClass = 'tt-neutral'
  if (info) {
    if (info.alliance === 'hostile' && info.horde === 'hostile') nameClass = 'tt-hostile'
    else if (info.alliance === 'friendly' && info.horde === 'friendly') nameClass = 'tt-friendly'
    else if (info.alliance === 'hostile' || info.horde === 'hostile') nameClass = 'tt-hostile'
  }
  const rank = n(t, 'rank')
  const min = n(t, 'minlevel')
  const max = n(t, 'maxlevel')
  const level = rank === 3 ? '??' : min === max ? `${min}` : `${min} - ${max}`
  const family = n(t, 'family')
  const kind = (family && label(CREATURE_FAMILY, family)) || (n(t, 'type') ? label(CREATURE_TYPE, n(t, 'type')) : '')

  const lines: HTMLElement[] = [h('div', { class: `tt-line tt-name ${nameClass}` }, String(t.name || '(no name)'))]
  if (t.subname) lines.push(h('div', { class: 'tt-line' }, `<${String(t.subname)}>`))
  lines.push(h('div', { class: 'tt-line' }, `Level ${level}${kind ? ` ${kind}` : ''}${RANK_SUFFIX[rank] ?? ''}`))

  const faction = n(t, 'faction')
  if (faction) {
    const state = await resolveLookup('faction', faction)
    lines.push(h('div', { class: 'tt-line tt-grey' }, state.label ?? `Faction ${faction}`))
  }
  if (info) {
    lines.push(
      h(
        'div',
        { class: 'tt-line tt-small' },
        h('span', { class: `tt-${info.alliance}` }, `Alliance: ${REACTION_TEXT[info.alliance]}`),
        ' · ',
        h('span', { class: `tt-${info.horde}` }, `Horde: ${REACTION_TEXT[info.horde]}`)
      )
    )
  }
  return h('div', { class: 'tooltip-wrap' }, h('div', { class: 'game-tooltip' }, ...lines))
}
