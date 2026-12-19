import type { RowDataPacket } from 'mysql2/promise'
import type { DisplayKind, DisplayUser, SetPiece } from '@shared/model'
import type { WorldDatabase } from './pool'
import { sql } from './queries'
import { withoutLimit } from './sql'
import { itemFacets, type Facets } from '@shared/item/facets'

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

  /** The type of the items using each item display (the one most items share, when it differs). */
  async itemTypes(): Promise<Map<number, Facets>> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('display.item_types'))
    const best = new Map<number, { n: number; facets: Facets }>()
    for (const r of rows) {
      const id = Number(r.id)
      const n = Number(r.n)
      if (n > (best.get(id)?.n ?? 0))
        best.set(id, { n, facets: itemFacets(Number(r.class), Number(r.subclass), Number(r.slot)) })
    }
    return new Map([...best].map(([id, b]) => [id, b.facets]))
  }

  async users(kind: DisplayKind, displayId: number): Promise<DisplayUser[]> {
    const pool = this.db.pool()
    if (kind === 'creature') {
      const [rows] = await pool.query<RowDataPacket[]>(withoutLimit(sql('display.creature_users')), [
        displayId,
        displayId,
        displayId,
        displayId
      ])
      return rows.map((r) => ({ entry: Number(r.entry), name: String(r.name) }))
    }
    if (kind === 'gameobject' || kind === 'wmo') {
      const [rows] = await pool.query<RowDataPacket[]>(withoutLimit(sql('display.gameobject_users')), [displayId])
      return rows.map((r) => ({ entry: Number(r.entry), name: String(r.name) }))
    }
    const [rows] = await pool.query<RowDataPacket[]>(withoutLimit(sql('display.item_users')), [displayId])
    return rows.map((r) => ({ entry: Number(r.entry), name: String(r.name), quality: Number(r.Quality) }))
  }
}
