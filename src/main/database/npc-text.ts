import type { RowDataPacket } from 'mysql2/promise'
import {
  npcText,
  type BroadcastTextInfo,
  type NpcTextListItem,
  type NpcTextRecord,
  type NpcTextUsage
} from '@shared/npc-text/tables'
import { defaultRow, type Row } from '@shared/schema'
import type { WorldDatabase } from './pool'
import { pickRow, sanitizeRow } from './rows'
import { SingleTableRepository } from './single-table'
import { changeId } from './change-id'
import { sql } from './queries'
import { checkEntry, copySource } from './repository'

/** npc_text. Rows have no name of their own; the list shows their first text. */
export class NpcTextRepository extends SingleTableRepository<NpcTextListItem> {
  changeId(from: number, to: number) {
    return changeId(this.db, 'npcText', from, to, (id, conn) => this.load(id, conn))
  }

  constructor(db: WorldDatabase) {
    super(db, npcText, {
      listColumns: ['ID'],
      newRow: {},
      nameColumn: 'text0_0',
      noun: 'NPC text',
      owner: 'noteworthy'
    })
  }

  /** Every row: id, its first text (or broadcast text) cut short, and how many gossip menus show it. */
  override async list(): Promise<NpcTextListItem[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('npc_text.list'))
    return rows.map((r) => ({ entry: Number(r.entry), name: String(r.name ?? ''), menus: Number(r.menus) }))
  }

  /** Without `copyFrom` a row of defaults; with it, a copy of that row. `_name` is unused (no name column). */
  override async create(id: number, _name: string, copyFrom?: number): Promise<NpcTextRecord> {
    checkEntry(id, 'ID')
    const source: Row =
      copyFrom !== undefined
        ? (await copySource(this.load(copyFrom), `NPC text ${copyFrom}`)).template
        : defaultRow(npcText)
    const row = sanitizeRow(npcText, { ...source, ID: id })
    return this.db.transaction(async (conn) => {
      const [existing] = await conn.query<RowDataPacket[]>(sql('npc_text.exists'), [id])
      if (existing[0]) throw new Error(`NPC text ${id} already exists.`)
      await conn.query(sql('npc_text.insert'), [row])
      const [rows] = await conn.query<RowDataPacket[]>(sql('npc_text.load'), [id])
      return { template: pickRow(npcText, rows[0]!) }
    })
  }

  /** Deletes the row and its translations (npc_text_locale). gossip_menu rows are left alone. */
  override async delete(id: number): Promise<void> {
    await this.db.transaction(async (conn) => {
      await conn.query(sql('npc_text.delete_locales'), [id])
      await conn.query(sql('npc_text.delete'), [id])
    })
  }

  async usage(id: number): Promise<NpcTextUsage> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('npc_text.gossip_menus'), [id])
    return { menus: rows.map((r) => Number(r.MenuID)) }
  }

  /** The broadcast texts with these ids (missing ids are left out). */
  async broadcastTexts(ids: number[]): Promise<BroadcastTextInfo[]> {
    const wanted = [...new Set(ids.filter((id) => Number.isInteger(id) && id > 0))]
    if (!wanted.length) return []
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('npc_text.broadcast_texts'), [wanted])
    return rows.map((r) => ({
      id: Number(r.ID),
      text: String(r.Text ?? ''),
      text1: String(r.Text1 ?? ''),
      language: Number(r.LanguageID)
    }))
  }
}
