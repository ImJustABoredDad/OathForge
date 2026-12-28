import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { creatureTemplate } from '@shared/creature/tables'
import { asNumber, validateValue, type Row, type Value } from '@shared/schema'
import { CREATURE_MODELS } from '@shared/versions'
import { hasQuery, sql } from './queries'
import type { Queryable } from './repository'

/**
 * A creature's models on a server that keeps them in creature_template_model (AzerothCore): up to four rows, Idx 0–3, each
 * with its display, scale and chance. The editor has them as fields of the creature like TrinityCore's modelid1–4:
 * modelid<n>, modelscale<n> and modelchance<n> (shared/versions.ts), n being Idx + 1. Every function does
 * nothing on a server whose query set has no such statements.
 */

/** One slot: the values to write, or null for no model there. */
type ModelSlot = { display: number; scale: number; chance: number } | null

const SLOTS = Array.from({ length: CREATURE_MODELS }, (_, i) => i)
const PARTS = ['modelid', 'modelscale', 'modelchance'] as const

/** The creature's model fields (none on a server that has them in creature_template). */
export async function loadCreatureModels(conn: Queryable, entry: number): Promise<Row> {
  if (!hasQuery('creature.load_models')) return {}
  const [rows] = await conn.query<RowDataPacket[]>(sql('creature.load_models'), [entry])
  const fields: Row = {}
  for (const r of rows) {
    const n = Number(r.Idx) + 1
    fields[`modelid${n}`] = Number(r.CreatureDisplayID)
    fields[`modelscale${n}`] = Number(r.DisplayScale)
    fields[`modelchance${n}`] = Number(r.Probability)
  }
  return fields
}

/** Validates the model fields; null when they belong to creature_template. */
export function prepareCreatureModels(template: Row): ModelSlot[] | null {
  if (!hasQuery('creature.upsert_model')) return null
  return SLOTS.map((i) => {
    const values = PARTS.map((part): Value => {
      const column = `${part}${i + 1}`
      const field = creatureTemplate.fields.find((f) => f.column === column)
      const value = template[column] ?? field?.default ?? null
      const error = field && validateValue(field, value)
      if (error) throw new Error(`creature_template_model: ${error}`)
      return value
    })
    const [display, scale, chance] = values.map(asNumber) as [number, number, number]
    return display > 0 ? { display, scale, chance } : null
  })
}

/** Writes each slot in place (what the editor doesn't show, VerifiedBuild, is kept); an empty one has no row. */
export async function writeCreatureModels(
  conn: PoolConnection,
  entry: number,
  models: ModelSlot[] | null
): Promise<void> {
  if (!models) return
  for (const [i, m] of models.entries()) {
    if (m) await conn.query(sql('creature.upsert_model'), [entry, i, m.display, m.scale, m.chance])
    else await conn.query(sql('creature.delete_model'), [entry, i])
  }
}

export async function deleteCreatureModels(conn: PoolConnection, entry: number): Promise<void> {
  if (hasQuery('creature.delete_models')) await conn.query(sql('creature.delete_models'), [entry])
}
