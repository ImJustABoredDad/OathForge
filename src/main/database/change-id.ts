import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { LOOT_TABLES } from '@shared/loot/tables'
import { QUEST_GIVER_TABLES, QUEST_PART_TABLES } from '@shared/quest/tables'
import type { WorldDatabase } from './pool'
import { sql } from './queries'
import { checkEntry, lockRow } from './repository'
import { schemaFromRows } from './schema-cache'

type Link = [table: string, column: string, mode?: 'negative' | 'loot']
interface Identity {
  key: Link
  links: Link[]
}

function series(table: string, prefix: string, count: number, mode?: Link[2]): Link[] {
  return Array.from({ length: count }, (_, i) => [table, prefix + (i + 1), mode])
}

/** Tables of spawns by kind (spawnType 0: creature, 1: game object) that name the entry: AzerothCore's random spawns. */
const TYPED_ENTRIES = ['spawn_entry', 'spawn_group_entry']

// Only columns with a known meaning. Spawn GUIDs and independent loot IDs stay unchanged.
const identities = {
  creature: {
    key: ['creature_template', 'entry'],
    links: [
      ['creature', 'id'],
      ['creature_template_addon', 'entry'],
      ['creature_template_locale', 'entry'],
      ['creature_equip_template', 'CreatureID'],
      ['creature_template_spell', 'CreatureID'],
      ['creature_template_resistance', 'CreatureID'],
      ['creature_template_movement', 'CreatureId'],
      ['creature_onkill_reputation', 'creature_id'],
      ['creature_queststarter', 'id'],
      ['creature_questender', 'id'],
      ['quest_mail_sender', 'RewardMailSenderEntry'],
      ['npc_vendor', 'entry'],
      ['creature_text', 'CreatureID'],
      ['creature_text_locale', 'CreatureID'],
      ['creature_questitem', 'CreatureEntry'],
      ['creature_template_model', 'CreatureID'],
      ['creature_default_trainer', 'CreatureId'],
      ...series('creature_template', 'difficulty_entry_', 3),
      ...series('creature_template', 'KillCredit', 2),
      ...series('quest_template', 'RequiredNpcOrGo', 4)
    ]
  },
  gameobject: {
    key: ['gameobject_template', 'entry'],
    links: [
      ['gameobject', 'id'],
      ['gameobject_template_addon', 'entry'],
      ['gameobject_template_locale', 'entry'],
      ['gameobject_queststarter', 'id'],
      ['gameobject_questender', 'id'],
      ['gameobject_questitem', 'GameObjectEntry'],
      ...series('quest_template', 'RequiredNpcOrGo', 4, 'negative')
    ]
  },
  item: {
    key: ['item_template', 'entry'],
    // Read at each use: the game version selected decides which loot tables there are.
    get links(): Link[] {
      return [
        ['item_template_locale', 'ID'],
        ['item_template_locale', 'entry'],
        ['npc_vendor', 'item'],
        ['creature_questitem', 'ItemId'],
        ['gameobject_questitem', 'ItemId'],
        ...series('creature_equip_template', 'ItemID', 3),
        ['quest_template', 'StartItem'],
        ...series('quest_template', 'ItemDrop', 4),
        ...series('quest_template', 'RewardItem', 4),
        ...series('quest_template', 'RewardChoiceItemID', 6),
        ...series('quest_template', 'RequiredItemId', 6),
        ...LOOT_TABLES.map(({ table }): Link => [table, 'Item', 'loot']),
        ['item_loot_template', 'Entry'],
        ['prospecting_loot_template', 'Entry'],
        ['milling_loot_template', 'Entry']
      ]
    }
  },
  quest: {
    key: ['quest_template', 'ID'],
    links: [
      ...Object.values(QUEST_PART_TABLES).map((t): Link => [t.name, t.key[0]!]),
      ...Object.values(QUEST_GIVER_TABLES).map((t): Link => [t.name, 'quest']),
      ['quest_poi', 'QuestID'],
      ['quest_poi_points', 'QuestID'],
      ['quest_template_locale', 'ID'],
      ['quest_request_items_locale', 'ID'],
      ['quest_offer_reward_locale', 'ID'],
      ['quest_template', 'RewardNextQuest'],
      ['quest_template_addon', 'NextQuestID'],
      ['quest_template_addon', 'PrevQuestID'],
      ['quest_template_addon', 'PrevQuestID', 'negative'],
      ['quest_template_addon', 'BreadcrumbForQuestId'],
      ['quest_template_addon', 'BreadcrumbForQuestId', 'negative'],
      ['item_template', 'startquest']
    ]
  },
  npcText: {
    key: ['npc_text', 'ID'],
    links: [
      ['npc_text_locale', 'ID'],
      ['gossip_menu', 'TextID']
    ]
  }
} satisfies Record<string, Identity>

export async function changeId<R>(
  db: WorldDatabase,
  kind: keyof typeof identities,
  from: number,
  to: number,
  load: (id: number, conn: PoolConnection) => Promise<R | null>
): Promise<R> {
  checkEntry(from)
  checkEntry(to)
  if (from === to) throw new Error('Choose a different ID.')
  const {
    key: [table, key],
    links
  }: Identity = identities[kind]
  return db.transaction(async (conn) => {
    const lock = sql('schema.lock_id')
    await lockRow(conn, lock, [key, table, key, from], `ID ${from}`)
    const [taken] = await conn.query<RowDataPacket[]>(lock, [key, table, key, to])
    if (taken.length) throw new Error(`ID ${to} is already in use.`)
    const [rows] = await conn.query<(RowDataPacket & { TABLE_NAME: string; COLUMN_NAME: string })[]>(
      sql('schema.columns')
    )
    const columns = schemaFromRows(rows)
    if (!columns.get(table)?.has(key.toLowerCase())) throw new Error('Could not verify the database schema.')
    const update = sql('schema.change_id')
    const [result] = await conn.query<ResultSetHeader>(update, [table, key, to, key, from])
    if (result.affectedRows !== 1 || result.warningStatus) throw new Error(`Could not change ID ${from} to ${to}.`)
    for (const [name, column, mode] of links) {
      const fields = columns.get(name)
      if (!fields?.has(column.toLowerCase())) continue
      const sign = mode === 'negative' ? -1 : 1
      const [changed] =
        mode === 'loot' && fields.has('reference')
          ? await conn.query<ResultSetHeader>(sql('schema.change_loot_item'), [name, to, from])
          : await conn.query<ResultSetHeader>(update, [name, column, sign * to, column, sign * from])
      if (changed.warningStatus) throw new Error(`Could not safely update ${name}.${column}.`)
    }
    if ((kind === 'creature' || kind === 'gameobject') && columns.get('smart_scripts')?.has('entryorguid')) {
      const [scripts] = await conn.query<ResultSetHeader>(sql('schema.change_script_owner'), [
        to,
        kind === 'creature' ? 0 : 1,
        from
      ])
      if (scripts.warningStatus) throw new Error('Could not safely update smart_scripts.')
    }
    if (kind === 'creature' || kind === 'gameobject')
      for (const name of TYPED_ENTRIES) {
        if (!columns.get(name)?.has('spawntype')) continue
        const type = kind === 'creature' ? 0 : 1
        const [changed] = await conn.query<ResultSetHeader>(sql('schema.change_spawn_entry'), [name, to, type, from])
        if (changed.warningStatus) throw new Error(`Could not safely update ${name}.entry.`)
      }
    const saved = await load(to, conn)
    if (!saved) throw new Error(`Could not read back ID ${to}.`)
    return saved
  })
}
