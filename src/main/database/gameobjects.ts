import type { PoolConnection, RowDataPacket } from 'mysql2/promise'
import { defaultRow, type Row } from '@shared/schema'
import {
  gameobjectTemplate,
  gameobjectTemplateAddon,
  NEW_GAMEOBJECT_OVERRIDES,
  type GameObjectListItem,
  type GameObjectRecord,
  type GameObjectUsage
} from '@shared/gameobject/tables'
import type { WorldDatabase } from './pool'
import { pickRow, sanitizeRow, withoutKey } from './rows'
import { changeId } from './change-id'
import { sql } from './queries'
import { assertEntryFree, checkEntry, checkName, copySource, lockRow, readNumber, type Queryable } from './repository'
import { GAMEOBJECT_QUEST_TABLES } from '@shared/quest/tables'
import {
  countGiverQuests,
  deleteGiverQuests,
  loadGiverQuests,
  prepareGiverQuests,
  writeGiverQuests
} from './giver-quests'

/** Reads and writes gameobject_template and gameobject_template_addon. */
export class GameObjectRepository {
  changeId(from: number, to: number) {
    return changeId(this.db, 'gameobject', from, to, (id, conn) => this.load(id, conn))
  }

  constructor(private readonly db: WorldDatabase) {}

  /** Every game object, with just what the list shows. The UI filters and sorts it. */
  async list(): Promise<GameObjectListItem[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('gameobject.list'))
    return rows as GameObjectListItem[]
  }

  async load(entry: number, conn: Queryable = this.db.pool()): Promise<GameObjectRecord | null> {
    const [templates] = await conn.query<RowDataPacket[]>(sql('gameobject.load_template'), [entry])
    if (!templates[0]) return null
    const [addons] = await conn.query<RowDataPacket[]>(sql('gameobject.load_addon'), [entry])
    return {
      template: pickRow(gameobjectTemplate, templates[0]),
      addon: addons[0] ? pickRow(gameobjectTemplateAddon, addons[0]) : null,
      ...(await loadGiverQuests(conn, GAMEOBJECT_QUEST_TABLES, entry, 'gameobjects'))
    }
  }

  async save(record: GameObjectRecord): Promise<GameObjectRecord> {
    const entry = checkEntry(record.template.entry)
    const rows = prepare(record, entry)
    const quests = prepareGiverQuests(GAMEOBJECT_QUEST_TABLES, record, entry)
    return this.db.transaction(async (conn) => {
      await lockRow(conn, sql('gameobject.lock_template'), [entry], `Game object ${entry}`)
      await conn.query(sql('gameobject.update_template'), [withoutKey(gameobjectTemplate, rows.template), entry])
      await writeAddon(conn, entry, rows.addon)
      await writeGiverQuests(conn, GAMEOBJECT_QUEST_TABLES, entry, quests, 'gameobjects')
      return (await this.load(entry, conn))!
    })
  }

  async create(entry: number, name: string, copyFrom?: number): Promise<GameObjectRecord> {
    checkEntry(entry)
    const trimmed = checkName(name)
    const source: GameObjectRecord =
      copyFrom !== undefined
        ? await copySource(this.load(copyFrom), `Game object ${copyFrom}`)
        : {
            template: { ...defaultRow(gameobjectTemplate), ...NEW_GAMEOBJECT_OVERRIDES },
            addon: null,
            questStarts: [],
            questEnds: []
          }
    // A copy gives no quests: two objects handing out the same quest is rarely wanted.
    const record: GameObjectRecord = {
      template: { ...source.template, entry, name: trimmed },
      addon: source.addon && { ...source.addon },
      questStarts: [],
      questEnds: []
    }
    const rows = prepare(record, entry)

    return this.db.transaction(async (conn) => {
      await assertEntryFree(conn, sql('gameobject.name_of_entry'), [entry], entry)
      await conn.query(sql('gameobject.insert_template'), [rows.template])
      await writeAddon(conn, entry, rows.addon)
      // Rows left at this entry by an object deleted outside the app would make it a quest giver.
      await deleteGiverQuests(conn, GAMEOBJECT_QUEST_TABLES, entry, 'gameobjects')
      return (await this.load(entry, conn))!
    })
  }

  /**
   * Deletes the game object from both tables and from gameobject_queststarter/_questender, and
   * optionally its spawns (gameobject + gameobject_addon).
   */
  async delete(entry: number, deleteSpawns: boolean): Promise<void> {
    await this.db.transaction(async (conn) => {
      if (deleteSpawns) {
        await conn.query(sql('gameobject.delete_spawn_addons'), [entry])
        await conn.query(sql('gameobject.delete_spawns'), [entry])
      }
      await deleteGiverQuests(conn, GAMEOBJECT_QUEST_TABLES, entry, 'gameobjects')
      await conn.query(sql('gameobject.delete_addon'), [entry])
      await conn.query(sql('gameobject.delete_template'), [entry])
    })
  }

  async nextEntry(): Promise<number> {
    return readNumber(this.db.pool(), sql('gameobject.next_entry'), [], 'next')
  }

  async usage(entry: number): Promise<GameObjectUsage> {
    const pool = this.db.pool()
    const [spawns, quests] = await Promise.all([
      readNumber(pool, sql('gameobject.count_spawns'), [entry]),
      countGiverQuests(pool, GAMEOBJECT_QUEST_TABLES, entry, 'gameobjects')
    ])
    return { spawns, quests }
  }
}

/** Validates both rows and forces the entry into the addon row. */
function prepare(record: GameObjectRecord, entry: number): { template: Row; addon: Row | null } {
  return {
    template: sanitizeRow(gameobjectTemplate, { ...record.template, entry }),
    addon: record.addon ? sanitizeRow(gameobjectTemplateAddon, { ...record.addon, entry }) : null
  }
}

async function writeAddon(conn: PoolConnection, entry: number, addon: Row | null): Promise<void> {
  await conn.query(sql('gameobject.delete_addon'), [entry])
  if (addon) await conn.query(sql('gameobject.insert_addon'), [addon])
}
