import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { defaultRow, type Row } from '@shared/schema'
import {
  creatureEquipTemplate,
  creatureTemplate,
  creatureTemplateAddon,
  NEW_CREATURE_OVERRIDES,
  type CreatureListItem,
  type CreatureRecord,
  type CreatureUsage
} from '@shared/creature/tables'
import type { WorldDatabase } from './pool'
import { pickRow, sanitizeRow, withoutKey } from './rows'
import { changeId } from './change-id'
import { sql } from './queries'
import { assertEntryFree, checkEntry, checkName, copySource, lockRow, readNumber, type Queryable } from './repository'
import { CREATURE_QUEST_TABLES } from '@shared/quest/tables'
import {
  countGiverQuests,
  deleteGiverQuests,
  loadGiverQuests,
  prepareGiverQuests,
  writeGiverQuests
} from './giver-quests'
import { deleteCreatureModels, loadCreatureModels, prepareCreatureModels, writeCreatureModels } from './creature-models'
import {
  deleteCreatureExtras,
  emptyExtras,
  loadCreatureExtras,
  prepareCreatureExtras,
  writeCreatureExtras
} from './creature-extras'

/**
 * Reads and writes creature_template, creature_template_addon, creature_equip_template,
 * creature_template_spell, _resistance, _movement, creature_onkill_reputation and the quests the
 * creature starts and ends. On a server that keeps the models in a table of their own (AzerothCore), that too.
 */
export class CreatureRepository {
  changeId(from: number, to: number) {
    return changeId(this.db, 'creature', from, to, (id, conn) => this.load(id, conn))
  }

  constructor(private readonly db: WorldDatabase) {}

  /** Every creature, with just what the list shows. The UI filters and sorts it. */
  async list(): Promise<CreatureListItem[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('creature.list'))
    return rows as CreatureListItem[]
  }

  async load(entry: number, conn: Queryable = this.db.pool()): Promise<CreatureRecord | null> {
    const [templates] = await conn.query<RowDataPacket[]>(sql('creature.load_template'), [entry])
    if (!templates[0]) return null
    const [addons] = await conn.query<RowDataPacket[]>(sql('creature.load_addon'), [entry])
    const [equipment] = await conn.query<RowDataPacket[]>(sql('creature.load_equipment'), [entry])
    return {
      template: pickRow(creatureTemplate, { ...templates[0], ...(await loadCreatureModels(conn, entry)) }),
      addon: addons[0] ? pickRow(creatureTemplateAddon, addons[0]) : null,
      equipment: equipment.map((row) => pickRow(creatureEquipTemplate, row)),
      ...(await loadCreatureExtras(conn, entry)),
      ...(await loadGiverQuests(conn, CREATURE_QUEST_TABLES, entry, 'creatures'))
    }
  }

  async save(record: CreatureRecord): Promise<CreatureRecord> {
    const entry = checkEntry(record.template.entry)
    const rows = prepare(record, entry)
    const quests = prepareGiverQuests(CREATURE_QUEST_TABLES, record, entry)
    const extras = prepareCreatureExtras(record, entry)
    const models = prepareCreatureModels(record.template)
    return this.db.transaction(async (conn) => {
      await lockRow(conn, sql('creature.lock_template'), [entry], `Creature ${entry}`)
      await conn.query(sql('creature.update_template'), [withoutKey(creatureTemplate, rows.template), entry])
      await writeChildren(conn, entry, rows)
      await writeCreatureModels(conn, entry, models)
      await writeCreatureExtras(conn, entry, extras)
      await writeGiverQuests(conn, CREATURE_QUEST_TABLES, entry, quests, 'creatures')
      return (await this.load(entry, conn))!
    })
  }

  async create(entry: number, name: string, copyFrom?: number): Promise<CreatureRecord> {
    checkEntry(entry)
    const trimmed = checkName(name)
    const source: CreatureRecord =
      copyFrom !== undefined
        ? await copySource(this.load(copyFrom), `Creature ${copyFrom}`)
        : {
            template: { ...defaultRow(creatureTemplate), ...NEW_CREATURE_OVERRIDES },
            addon: null,
            equipment: [],
            ...emptyExtras(),
            questStarts: [],
            questEnds: []
          }
    // A copy gives no quests: two creatures handing out the same quest is rarely wanted.
    const record: CreatureRecord = {
      template: { ...source.template, entry, name: trimmed },
      addon: source.addon && { ...source.addon },
      equipment: source.equipment.map((e) => ({ ...e })),
      spells: { ...source.spells },
      resistances: { ...source.resistances },
      movement: source.movement && { ...source.movement },
      onkillReputation: source.onkillReputation && { ...source.onkillReputation },
      questStarts: [],
      questEnds: []
    }
    const rows = prepare(record, entry)
    const extras = prepareCreatureExtras(record, entry)
    const models = prepareCreatureModels(record.template)

    return this.db.transaction(async (conn) => {
      await assertEntryFree(conn, sql('creature.name_of_entry'), [entry], entry)
      await conn.query(sql('creature.insert_template'), [rows.template])
      await writeChildren(conn, entry, rows)
      // Rows left at this entry by a creature deleted outside the app would make it a quest giver.
      await deleteGiverQuests(conn, CREATURE_QUEST_TABLES, entry, 'creatures')
      // Rows left at this entry (a creature deleted outside the app) are replaced, not merged.
      await deleteCreatureExtras(conn, entry)
      await deleteCreatureModels(conn, entry)
      await writeCreatureModels(conn, entry, models)
      await writeCreatureExtras(conn, entry, extras)
      return (await this.load(entry, conn))!
    })
  }

  /**
   * Deletes the creature from all three tables and from creature_queststarter/_questender, and
   * optionally its spawns (creature + creature_addon).
   */
  async delete(entry: number, deleteSpawns: boolean): Promise<void> {
    await this.db.transaction(async (conn) => {
      if (deleteSpawns) {
        await conn.query(sql('creature.delete_spawn_addons'), [entry])
        await conn.query(sql('creature.delete_spawns'), [entry])
      }
      await deleteGiverQuests(conn, CREATURE_QUEST_TABLES, entry, 'creatures')
      await deleteCreatureExtras(conn, entry)
      await deleteCreatureModels(conn, entry)
      await conn.query(sql('creature.delete_equipment'), [entry])
      await conn.query(sql('creature.delete_addon'), [entry])
      await conn.query(sql('creature.delete_template'), [entry])
    })
  }

  async nextEntry(): Promise<number> {
    return readNumber(this.db.pool(), sql('creature.next_entry'), [], 'next')
  }

  async usage(entry: number): Promise<CreatureUsage> {
    const pool = this.db.pool()
    const [spawns, quests] = await Promise.all([
      readNumber(pool, sql('creature.count_spawns'), [entry]),
      countGiverQuests(pool, CREATURE_QUEST_TABLES, entry, 'creatures')
    ])
    return { spawns, quests }
  }
}

interface PreparedRows {
  template: Row
  addon: Row | null
  equipment: Row[]
}

/** Validates every row and forces the creature's entry into the child rows. */
function prepare(record: CreatureRecord, entry: number): PreparedRows {
  const template = sanitizeRow(creatureTemplate, { ...record.template, entry })
  const addon = record.addon ? sanitizeRow(creatureTemplateAddon, { ...record.addon, entry }) : null
  const equipment = record.equipment.map((e) => sanitizeRow(creatureEquipTemplate, { ...e, CreatureID: entry }))
  const ids = equipment.map((e) => e.ID)
  if (new Set(ids).size !== ids.length) throw new Error('Two equipment sets have the same set number.')
  if (ids.some((id) => id === 0)) throw new Error('Equipment set numbers start at 1.')
  return { template, addon, equipment }
}

async function writeChildren(conn: PoolConnection, entry: number, rows: PreparedRows): Promise<void> {
  await conn.query(sql('creature.delete_addon'), [entry])
  if (rows.addon) await conn.query(sql('creature.insert_addon'), [rows.addon])
  await conn.query(sql('creature.delete_equipment'), [entry])
  for (const row of rows.equipment) await conn.query(sql('creature.insert_equipment'), [row])
}
