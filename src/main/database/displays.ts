import type { RowDataPacket } from 'mysql2/promise'
import type { DisplayKind, DisplayUser, SetPiece } from '@shared/model'
import type { WorldDatabase } from './pool'
import { sql } from './queries'

/** How many users the finder lists for one display. */
export const DISPLAY_USERS_LIMIT = 50

/** Which creatures, items or game objects use a display id. Only reads, when the user opens a display. */
export class DisplayRepository {
  constructor(private readonly db: WorldDatabase) {}

  async setItems(ids: number[]): Promise<(SetPiece & { setId: number })[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('display.set_items'), [ids.length ? ids : [0]])
    return rows.map((r) => ({
      entry: Number(r.entry),
      name: String(r.name),
      displayId: Number(r.displayid),
      inventoryType: Number(r.InventoryType),
      quality: Number(r.Quality),
      level: Number(r.ItemLevel),
      setId: Number(r.itemset)
    }))
  }

  async users(kind: DisplayKind, displayId: number): Promise<DisplayUser[]> {
    const pool = this.db.pool()
    const limit = DISPLAY_USERS_LIMIT + 1
    if (kind === 'creature') {
      const [rows] = await pool.query<RowDataPacket[]>(sql('display.creature_users', { limit }), [
        displayId,
        displayId,
        displayId,
        displayId
      ])
      return rows.map((r) => ({ entry: Number(r.entry), name: String(r.name) }))
    }
    if (kind === 'gameobject' || kind === 'wmo') {
      const [rows] = await pool.query<RowDataPacket[]>(sql('display.gameobject_users', { limit }), [displayId])
      return rows.map((r) => ({ entry: Number(r.entry), name: String(r.name) }))
    }
    const [rows] = await pool.query<RowDataPacket[]>(sql('display.item_users', { limit }), [displayId])
    return rows.map((r) => ({ entry: Number(r.entry), name: String(r.name), quality: Number(r.Quality) }))
  }
}
