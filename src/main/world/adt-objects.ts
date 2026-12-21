import type { AdtObjects } from '@shared/world'
import type { AdtChanges, ChunkChanges } from './adt-rebuild'
import { withHeader } from './adt-rebuild'
import { AdtWriteError } from './adt-write-error'

/**
 * Edit mode's placed models and WMOs, as the pieces of an ADT that hold them: the name blocks (MMDX, MWMO) and their
 * offset lists (MMID, MWID), the records (MDDF, 36 bytes each; MODF, 64), and in every terrain chunk the MCRF that
 * lists which of them the chunk shows (doodads first, then WMOs) with the counts in its header.
 */

/** MCNK header fields: how many doodads and WMOs the chunk's MCRF lists. */
const N_DOODAD_REFS = 0x10
const N_WMO_REFS = 0x38

export function objectChanges(objects: AdtObjects, label: string): Required<Pick<AdtChanges, 'top' | 'chunks'>> {
  const names = (paths: string[]): { block: Buffer; ids: Buffer; index: Map<string, number> } => {
    const index = new Map<string, number>()
    const offsets: number[] = []
    const parts: Buffer[] = []
    let size = 0
    for (const path of paths) {
      if (index.has(path)) continue
      if (!path || path.includes('\0')) throw new AdtWriteError(`${label}: a placed model has no usable path.`)
      index.set(path, offsets.length)
      offsets.push(size)
      const bytes = Buffer.from(`${path}\0`, 'latin1')
      parts.push(bytes)
      size += bytes.length
    }
    const ids = Buffer.alloc(offsets.length * 4)
    offsets.forEach((o, i) => ids.writeUInt32LE(o, i * 4))
    return { block: Buffer.concat(parts, size), ids, index }
  }
  const finite = (v: readonly number[], what: string): void => {
    if (v.length < 3 || !v.slice(0, 3).every(Number.isFinite))
      throw new AdtWriteError(`${label}: ${what} is not a number.`)
  }

  const m2 = names(objects.doodads.map((d) => d.path))
  const mddf = Buffer.alloc(objects.doodads.length * 36)
  objects.doodads.forEach((d, i) => {
    const o = i * 36
    finite(d.position, 'a model position')
    finite(d.rotation, 'a model rotation')
    mddf.writeUInt32LE(m2.index.get(d.path)!, o)
    mddf.writeUInt32LE(d.uniqueId >>> 0, o + 4)
    for (let k = 0; k < 3; k++) {
      mddf.writeFloatLE(d.position[k]!, o + 8 + k * 4)
      mddf.writeFloatLE(d.rotation[k]!, o + 20 + k * 4)
    }
    mddf.writeUInt16LE(Math.max(1, Math.min(0xffff, Math.round(d.scale))), o + 32)
    mddf.writeUInt16LE(d.flags & 0xffff, o + 34)
  })

  const wmo = names(objects.wmos.map((w) => w.path))
  const modf = Buffer.alloc(objects.wmos.length * 64)
  objects.wmos.forEach((w, i) => {
    const o = i * 64
    finite(w.position, 'a WMO position')
    finite(w.rotation, 'a WMO rotation')
    finite(w.extentsMin, 'a WMO extent')
    finite(w.extentsMax, 'a WMO extent')
    modf.writeUInt32LE(wmo.index.get(w.path)!, o)
    modf.writeUInt32LE(w.uniqueId >>> 0, o + 4)
    for (let k = 0; k < 3; k++) {
      modf.writeFloatLE(w.position[k]!, o + 8 + k * 4)
      modf.writeFloatLE(w.rotation[k]!, o + 20 + k * 4)
      modf.writeFloatLE(w.extentsMin[k]!, o + 32 + k * 4)
      modf.writeFloatLE(w.extentsMax[k]!, o + 44 + k * 4)
    }
    modf.writeUInt16LE(w.flags & 0xffff, o + 56)
    modf.writeUInt16LE(w.doodadSet & 0xffff, o + 58)
    modf.writeUInt16LE(w.nameSet & 0xffff, o + 60)
    modf.writeUInt16LE(w.scale & 0xffff, o + 62)
  })

  // Every chunk gets its MCRF again: the chunk lists what names it.
  const refs = Array.from({ length: 256 }, () => ({ doodads: [] as number[], wmos: [] as number[] }))
  objects.doodads.forEach((d, i) => {
    for (const c of d.chunks) if (c >= 0 && c < 256 && !refs[c]!.doodads.includes(i)) refs[c]!.doodads.push(i)
  })
  objects.wmos.forEach((w, i) => {
    for (const c of w.chunks) if (c >= 0 && c < 256 && !refs[c]!.wmos.includes(i)) refs[c]!.wmos.push(i)
  })
  const chunks = new Map<number, ChunkChanges>()
  refs.forEach((r, chunk) => {
    const list = [...r.doodads, ...r.wmos]
    const body = Buffer.alloc(list.length * 4)
    list.forEach((v, i) => body.writeUInt32LE(v, i * 4))
    chunks.set(chunk, {
      replace: { refs: withHeader('MCRF', body) },
      header: (h) => {
        h.writeUInt32LE(r.doodads.length, N_DOODAD_REFS)
        h.writeUInt32LE(r.wmos.length, N_WMO_REFS)
      }
    })
  })

  return {
    top: { MMDX: m2.block, MMID: m2.ids, MWMO: wmo.block, MWID: wmo.ids, MDDF: mddf, MODF: modf },
    chunks
  }
}
