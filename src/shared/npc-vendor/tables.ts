/**
 * npc_vendor, column by column: the items each creature sells. One record is one vendor: the
 * creature (creature_template: its name and Vendor NPC flag) and its npc_vendor rows in order.
 *
 * Rules from TrinityCore (ObjectMgr::LoadVendors, IsVendorItemValid, Creature.h):
 *  - the creature needs the Vendor NPC flag (0x80), or the server ignores its list;
 *  - limited stock needs both a max count and a restock time, unlimited neither;
 *  - an item can be sold once per extended cost (the table's primary key);
 *  - a negative item includes another vendor's list (-its entry), recursively;
 *  - the client shows at most 150 items.
 */
import { NPC_FLAGS } from '../creature/enums'
import { col, type Row, type TableDef } from '../schema'

export const NPC_FLAG_VENDOR = 0x80
export const MAX_VENDOR_ITEMS = 150

/** npc_vendor (the grid's rows). The slot isn't part of the key: it's written from the row order. */
export const npcVendor: TableDef = {
  name: 'npc_vendor',
  key: ['entry', 'item', 'ExtendedCost'],
  fields: [
    col('entry', 'Vendor', 'u32', 0, { readonly: true }),
    col('slot', 'Slot', 'i16', 0, { hint: 'Position in the vendor window. Written from the row order on Save.' }),
    col('item', 'Item', 'i32', 0, {
      hint: "The item sold (item_template). A negative value includes another vendor's whole list: -<that vendor's entry>.",
      control: { kind: 'ref', lookup: 'item', negative: 'creature' }
    }),
    col('maxcount', 'Stock', 'u8', 0, {
      hint: 'maxcount: how many the vendor has before it runs out. 0 = unlimited. Limited stock needs a restock time.'
    }),
    col('incrtime', 'Restock (s)', 'u32', 0, {
      hint: 'incrtime: seconds until a limited stock is full again. 0 for unlimited items.'
    }),
    col('ExtendedCost', 'Extended cost', 'u32', 0, {
      hint: "ItemExtendedCost.dbc id: a price in honor, arena points or items, on top of the item's own price. 0 = gold only.",
      control: { kind: 'ref', lookup: 'extendedCost' }
    }),
    col('VerifiedBuild', 'Verified build', 'i32', null, { nullable: true })
  ]
}

/** The creature the list belongs to: the editor's main row. Only the NPC flags are written. */
export const vendorCreature: TableDef = {
  name: 'creature_template',
  key: ['entry'],
  fields: [
    col('entry', 'Entry', 'u32', 0, { readonly: true }),
    col('name', 'Name', 'text', '', { readonly: true }),
    col('subname', 'Subname', 'text', null, { nullable: true, readonly: true }),
    col('npcflag', 'NPC flags', 'u32', 0, { control: { kind: 'flags', options: NPC_FLAGS } })
  ]
}

export interface VendorRecord {
  /** The creature (a blank one when the entry has no creature_template row). */
  creature: Row
  isCreature: boolean
  items: Row[]
  /** Entries of the vendors that include this list (npc_vendor rows with item = -entry). */
  includedBy: number[]
}

export interface VendorListItem {
  entry: number
  name: string
  sub: string | null
  /** npc_vendor rows (items and included lists). */
  items: number
  /** The creature has the Vendor NPC flag. */
  flagged: boolean
  /** The entry has no creature_template row. */
  missing: boolean
}
