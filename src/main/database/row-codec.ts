import { NPC_TEXT_EMOTES, NPC_TEXT_OPTIONS } from '@shared/npc-text/tables'

/**
 * Columns some servers keep under another name, or packed together. The editors know them as TrinityCore 3.3.5's (what the
 * definitions in src/shared describe); rows are translated here when they are read and written (rows.ts), by the columns the
 * table really has:
 *
 *  - npc_text on AzerothCore: em<i>_0…5 are the delays and emotes of option i in turns (delay, emote, delay, emote…);
 *  - creature_template_addon on AzerothCore: bytes1 holds the stand state (byte 0), visibility flags (byte 2) and
 *    animation tier (byte 3), bytes2 the sheath state (byte 0) and PvP flags (byte 1). The other bytes are kept.
 */

type Raw = Record<string, unknown>

interface Codec {
  /** A column only the packed table has. */
  marker: string
  /** The columns the editors see that the table hasn't. */
  virtual: ReadonlySet<string>
  decode(row: Raw): Raw
  encode(row: Raw): Raw
}

/** Our column → the table's. */
const EMOTE_COLUMNS: [string, string][] = Array.from({ length: NPC_TEXT_OPTIONS }, (_, i) =>
  Array.from({ length: NPC_TEXT_EMOTES }, (_, j): [string, string][] => [
    [`EmoteDelay${i}_${j}`, `em${i}_${j * 2}`],
    [`Emote${i}_${j}`, `em${i}_${j * 2 + 1}`]
  ]).flat()
).flat()

/** Our column → the packed column and the bit its byte starts at. */
const ADDON_BYTES: [string, string, number][] = [
  ['StandState', 'bytes1', 0],
  ['VisFlags', 'bytes1', 16],
  ['AnimTier', 'bytes1', 24],
  ['SheathState', 'bytes2', 0],
  ['PvPFlags', 'bytes2', 8]
]

const CODECS: Record<string, Codec> = {
  npc_text: {
    marker: 'em0_0',
    virtual: new Set(EMOTE_COLUMNS.map(([ours]) => ours)),
    decode(row) {
      const out = { ...row }
      for (const [ours, theirs] of EMOTE_COLUMNS) {
        out[ours] = row[theirs]
        delete out[theirs]
      }
      return out
    },
    encode(row) {
      const out = { ...row }
      for (const [ours, theirs] of EMOTE_COLUMNS) {
        if (!(ours in row)) continue
        out[theirs] = row[ours]
        delete out[ours]
      }
      return out
    }
  },
  creature_template_addon: {
    marker: 'bytes1',
    virtual: new Set(ADDON_BYTES.map(([ours]) => ours)),
    // bytes1 and bytes2 stay in the row, so the bytes with no field of their own aren't lost.
    decode(row) {
      const out = { ...row }
      for (const [ours, theirs, shift] of ADDON_BYTES) out[ours] = (Number(row[theirs] ?? 0) >>> shift) & 0xff
      return out
    },
    encode(row) {
      const out = { ...row }
      for (const [ours, theirs, shift] of ADDON_BYTES) {
        const packed = Number(out[theirs] ?? 0)
        if (ours in row) out[theirs] = ((packed & ~(0xff << shift)) | ((Number(row[ours]) & 0xff) << shift)) >>> 0
        delete out[ours]
      }
      return out
    }
  }
}

const NONE: ReadonlySet<string> = new Set()
const codecFor = (table: string, has: (column: string) => boolean): Codec | undefined => {
  const codec = CODECS[table]
  return codec && has(codec.marker) ? codec : undefined
}

/** A database row with the columns the editors know. */
export function decodeRow(table: string, raw: Raw): Raw {
  return codecFor(table, (c) => c in raw)?.decode(raw) ?? raw
}

/** The columns the editors know that `table` keeps some other way, given the columns it has (lower case). */
export function virtualColumns(table: string, actual: ReadonlySet<string>): ReadonlySet<string> {
  return codecFor(table, (c) => actual.has(c))?.virtual ?? NONE
}

/** The row as the table stores it. */
export function encodeRow<T extends Raw>(table: string, actual: ReadonlySet<string>, row: T): T {
  return (codecFor(table, (c) => actual.has(c))?.encode(row) ?? row) as T
}
