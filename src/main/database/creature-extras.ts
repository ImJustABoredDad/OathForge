import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import {
  CREATURE_SPELL_SLOTS,
  creatureOnkillReputation,
  creatureResistances,
  creatureSpells,
  creatureTemplateMovement,
  RESISTANCE_SCHOOLS,
  type CreatureRecord
} from '@shared/creature/tables'
import { defaultRow, type Row } from '@shared/schema'
import { pickRow, sanitizeRow } from './rows'
import { sql } from './queries'
import type { Queryable } from './repository'

/**
 * The creature's other tables: creature_template_spell and creature_template_resistance (edited
 * as one row of slots / schools), creature_template_movement and creature_onkill_reputation
 * (optional rows).
 */
export type CreatureExtras = Pick<CreatureRecord, 'spells' | 'resistances' | 'movement' | 'onkillReputation'>

const SCHOOLS = RESISTANCE_SCHOOLS.map((s) => Number(s.value))
const SLOTS = Array.from({ length: CREATURE_SPELL_SLOTS }, (_, i) => i)

/** No spells, no resistances, no movement or reputation rows. */
export function emptyExtras(): CreatureExtras {
  return {
    spells: defaultRow(creatureSpells),
    resistances: defaultRow(creatureResistances),
    movement: null,
    onkillReputation: null
  }
}

export async function loadCreatureExtras(conn: Queryable, entry: number): Promise<CreatureExtras> {
  const extras = emptyExtras()
  const [spells] = await conn.query<RowDataPacket[]>(sql('creature.load_spells'), [entry])
  // Slots past the eighth are invalid (the server skips them); they are left alone.
  for (const r of spells) if (Number(r.Index) < CREATURE_SPELL_SLOTS) extras.spells[`Spell${r.Index}`] = Number(r.Spell)
  const [resistances] = await conn.query<RowDataPacket[]>(sql('creature.load_resistances'), [entry])
  for (const r of resistances)
    if (SCHOOLS.includes(Number(r.School)))
      extras.resistances[`School${r.School}`] = r.Resistance === null ? null : Number(r.Resistance)
  const [movement] = await conn.query<RowDataPacket[]>(sql('creature.load_movement'), [entry])
  extras.movement = movement[0] ? pickRow(creatureTemplateMovement, movement[0]) : null
  const [reputation] = await conn.query<RowDataPacket[]>(sql('creature.load_onkill_reputation'), [entry])
  extras.onkillReputation = reputation[0] ? pickRow(creatureOnkillReputation, reputation[0]) : null
  return extras
}

/** Validates the rows and forces the creature's entry into them. */
export function prepareCreatureExtras(record: CreatureExtras, entry: number): CreatureExtras {
  return {
    spells: sanitizeRow(creatureSpells, record.spells),
    resistances: sanitizeRow(creatureResistances, record.resistances),
    movement: record.movement && sanitizeRow(creatureTemplateMovement, { ...record.movement, CreatureId: entry }),
    onkillReputation:
      record.onkillReputation &&
      sanitizeRow(creatureOnkillReputation, { ...record.onkillReputation, creature_id: entry })
  }
}

/**
 * Writes prepared extras. A spell slot or school that is empty (or a spell of 0) has no row;
 * the others are inserted or updated in place, so columns the editor doesn't show (VerifiedBuild)
 * are kept.
 */
export async function writeCreatureExtras(conn: PoolConnection, entry: number, extras: CreatureExtras): Promise<void> {
  for (const slot of SLOTS) {
    const spell = extras.spells[`Spell${slot}`]
    if (spell === null || spell === 0) await conn.query(sql('creature.delete_spell'), [entry, slot])
    else await conn.query(sql('creature.upsert_spell'), [entry, slot, spell])
  }
  for (const school of SCHOOLS) {
    const value = extras.resistances[`School${school}`]
    if (value === null) await conn.query(sql('creature.delete_resistance'), [entry, school])
    else await conn.query(sql('creature.upsert_resistance'), [entry, school, value])
  }
  await writeOptional(conn, 'creature.delete_movement', 'creature.insert_movement', entry, extras.movement)
  await writeOptional(
    conn,
    'creature.delete_onkill_reputation',
    'creature.insert_onkill_reputation',
    entry,
    extras.onkillReputation
  )
}

export async function deleteCreatureExtras(conn: PoolConnection, entry: number): Promise<void> {
  await conn.query(sql('creature.delete_spells'), [entry])
  await conn.query(sql('creature.delete_resistances'), [entry])
  await conn.query(sql('creature.delete_movement'), [entry])
  await conn.query(sql('creature.delete_onkill_reputation'), [entry])
}

async function writeOptional(
  conn: PoolConnection,
  remove: 'creature.delete_movement' | 'creature.delete_onkill_reputation',
  insert: 'creature.insert_movement' | 'creature.insert_onkill_reputation',
  entry: number,
  row: Row | null
): Promise<void> {
  await conn.query(sql(remove), [entry])
  if (row) await conn.query(sql(insert), [row])
}
