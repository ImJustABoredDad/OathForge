import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import { npcVendor, vendorCreature, type VendorListItem, type VendorRecord } from '@shared/npc-vendor/tables'
import { asNumber, defaultRow } from '@shared/schema'
import { plural } from '@shared/text'
import type { WorldDatabase } from './pool'
import { sql } from './queries'
import { checkEntry, readNumber, type Queryable } from './repository'
import { pickRow, sanitizeRow } from './rows'

/**
 * npc_vendor: the items each creature sells. A vendor is the creature's whole list, read and
 * written together: Save rewrites its rows in one transaction (the row's position becomes its
 * slot) and, when the creature exists, its NPC flags (the Vendor flag).
 */
export class NpcVendorRepository {
  constructor(private readonly db: WorldDatabase) {}

  /** Every creature with items to sell (or only an entry in npc_vendor), with its row count. */
  async list(): Promise<VendorListItem[]> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('npc_vendor.list'))
    return rows.map((r) => ({
      entry: Number(r.entry),
      name: r.name === null ? '(not a creature)' : String(r.name),
      sub: r.subname ? String(r.subname) : null,
      items: Number(r.items),
      flagged: (Number(r.npcflag ?? 0) & 0x80) !== 0,
      missing: Boolean(Number(r.missing))
    }))
  }

  /** Pass the transaction's connection when reading back inside one, or the read sees the old rows. */
  async load(entry: number, conn: Queryable = this.db.pool()): Promise<VendorRecord | null> {
    const [creatures] = await conn.query<RowDataPacket[]>(sql('npc_vendor.creature'), [entry])
    const [items] = await conn.query<RowDataPacket[]>(sql('npc_vendor.load_items'), [entry])
    if (!creatures[0] && items.length === 0) return null
    const [users] = await conn.query<RowDataPacket[]>(sql('npc_vendor.included_by'), [-entry])
    return {
      creature: creatures[0] ? pickRow(vendorCreature, creatures[0]) : { ...defaultRow(vendorCreature), entry },
      isCreature: !!creatures[0],
      items: items.map((r) => pickRow(npcVendor, r)),
      includedBy: users.map((u) => Number(u.entry))
    }
  }

  async save(record: VendorRecord): Promise<VendorRecord> {
    const entry = checkEntry(record.creature.entry)
    const rows = record.items.map((r) => sanitizeRow(npcVendor, { ...r, entry }))
    // Items that don't exist are skipped by the server: refuse them here instead.
    const ids = [...new Set(rows.map((r) => asNumber(r.item)).filter((id) => id > 0))]
    if (ids.length) {
      const [found] = await this.db.pool().query<RowDataPacket[]>(sql('npc_vendor.items_exist'), [ids])
      const have = new Set(found.map((r) => Number(r.entry)))
      const missing = ids.filter((id) => !have.has(id))
      if (missing.length) throw new Error(`Not in item_template: ${missing.join(', ')}.`)
    }
    const flags = asNumber(record.creature.npcflag)
    if (!Number.isInteger(flags) || flags < 0 || flags > 4294967295) throw new Error('NPC flags are out of range.')
    return this.db.transaction(async (conn) => {
      await conn.query(sql('npc_vendor.delete'), [entry])
      if (rows.length)
        await conn.query(sql('npc_vendor.insert'), [
          rows.map((r, slot) => [entry, slot, r.item, r.maxcount, r.incrtime, r.ExtendedCost, r.VerifiedBuild])
        ])
      // The Vendor tab can give the creature its vendor flag.
      if (record.isCreature) await conn.query(sql('npc_vendor.set_flags'), [flags, entry])
      return (await this.load(entry, conn))!
    })
  }

  /** New: an empty list for a creature that sells nothing yet. Duplicate: copies another vendor's rows. */
  async create(entry: number, _name: string, copyFrom?: number): Promise<VendorRecord> {
    checkEntry(entry)
    const [creature] = await this.db.pool().query<RowDataPacket[]>(sql('npc_vendor.creature'), [entry])
    if (!creature[0])
      throw new Error(
        `There is no creature ${entry}. A vendor is a creature: give an existing creature_template entry.`
      )
    const n = await readNumber(this.db.pool(), sql('npc_vendor.count'), [entry])
    if (n > 0) throw new Error(`Creature ${entry} already sells ${plural(n, 'item')}: open it from the list.`)
    return this.db.transaction(async (conn) => {
      if (copyFrom !== undefined) await conn.query(sql('npc_vendor.copy'), [entry, copyFrom])
      return (await this.load(entry, conn))!
    })
  }

  /** Removes the vendor's items; the creature itself is kept. */
  async delete(entry: number): Promise<number> {
    const [result] = await this.db.pool().query<ResultSetHeader>(sql('npc_vendor.delete'), [entry])
    return result.affectedRows
  }

  /** Vendors that include this vendor's list. */
  async usage(entry: number): Promise<{ includedBy: number[] }> {
    const [rows] = await this.db.pool().query<RowDataPacket[]>(sql('npc_vendor.included_by'), [-entry])
    return { includedBy: rows.map((r) => Number(r.entry)) }
  }
}
