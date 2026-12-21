import type { WmoPlacement } from '@shared/world'
import { readModf } from './adt'
import { readChunks, stringBlock } from './chunks'

/** WDT MPHD flags. */
export const WDT_WMO_ONLY = 0x1
/** The tiles may have vertex colours (MCCV); the client ignores them otherwise. */
export const WDT_VERTEX_COLORS = 0x2
export const WDT_BIG_ALPHA = 0x4

export interface WdtFile {
  flags: number
  /** 64 × 64, index y * 64 + x: 1 when <map>_<x>_<y>.adt exists. */
  tiles: Uint8Array
  /** The map's WMO when it has no terrain (dungeons). */
  wmo: WmoPlacement | null
}

/** Reads World\Maps\<map>\<map>.wdt: which tiles exist, and the WMO of maps without terrain. */
export function readWdt(data: Buffer): WdtFile {
  const chunks = readChunks(data)
  const find = (id: string): (typeof chunks)[number] | undefined => chunks.find((c) => c.id === id)
  const mphd = find('MPHD')
  const flags = mphd ? data.readUInt32LE(mphd.start) : 0
  const tiles = new Uint8Array(64 * 64)
  const main = find('MAIN')
  if (main) {
    for (let i = 0; i < 4096 && main.start + i * 8 + 4 <= data.length; i++) {
      tiles[i] = data.readUInt32LE(main.start + i * 8) & 1
    }
  }
  let wmo: WmoPlacement | null = null
  const mwmo = find('MWMO')
  const modf = find('MODF')
  if (mwmo && modf && modf.size >= 64) {
    const names = [...stringBlock(data, mwmo).values()]
    wmo = readModf(data, modf.start, (id) => names[id], true)
  }
  return { flags, tiles, wmo }
}

/** A copy of the WDT with these MPHD flags turned on, or null when it has them already (or has no MPHD). */
export function withWdtFlags(data: Buffer, flags: number): Buffer | null {
  const mphd = readChunks(data).find((c) => c.id === 'MPHD')
  if (!mphd || mphd.size < 4) return null
  const had = data.readUInt32LE(mphd.start)
  if ((had & flags) === flags) return null
  const out = Buffer.from(data)
  out.writeUInt32LE((had | flags) >>> 0, mphd.start)
  return out
}
