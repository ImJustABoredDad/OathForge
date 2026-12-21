import type { ChunkLiquid } from '@shared/world'
import { vertexDataSize, withHeights } from '@shared/liquid'
import { AdtWriteError } from './adt-write-error'

/**
 * A tile's liquids as MH2O's data (without the chunk's own 8-byte header): 256 chunk headers (offset of the
 * layers, how many, offset of the attributes), then every chunk's layers (24 bytes each), then their attributes,
 * exists bitmaps and vertex data. Offsets count from the start of the data, as the client and the map extractor
 * read them.
 */
export function writeWater(water: readonly (ChunkLiquid | null)[], label: string): Buffer {
  if (water.length !== 256) throw new AdtWriteError(`${label}: the edited liquids are not 256 chunks.`)
  const layerCount = water.reduce((n, c) => n + (c?.layers.length ?? 0), 0)
  const headers = Buffer.alloc(256 * 12)
  const layers = Buffer.alloc(layerCount * 24)
  const tail: Buffer[] = []
  let tailAt = headers.length + layers.length
  const put = (bytes: Uint8Array): number => {
    const at = tailAt
    tail.push(Buffer.from(bytes))
    tailAt += bytes.length
    return at
  }
  let layer = 0
  water.forEach((chunk, index) => {
    if (!chunk?.layers.length) return
    headers.writeUInt32LE(headers.length + layer * 24, index * 12)
    headers.writeUInt32LE(chunk.layers.length, index * 12 + 4)
    if (chunk.attributes) headers.writeUInt32LE(put(chunk.attributes.subarray(0, 16)), index * 12 + 8)
    for (const stored of chunk.layers) {
      const l = withHeights(stored)
      if (!l.width || !l.height || l.x + l.width > 8 || l.y + l.height > 8)
        throw new AdtWriteError(`${label}: chunk ${index} has a liquid outside the chunk.`)
      const o = layer++ * 24
      layers.writeUInt16LE(l.type & 0xffff, o)
      layers.writeUInt16LE(l.format & 0xffff, o + 2)
      layers.writeFloatLE(l.minHeight, o + 4)
      layers.writeFloatLE(l.maxHeight, o + 8)
      layers[o + 12] = l.x
      layers[o + 13] = l.y
      layers[o + 14] = l.width
      layers[o + 15] = l.height
      if (l.exists) layers.writeUInt32LE(put(l.exists.subarray(0, Math.ceil((l.width * l.height) / 8))), o + 16)
      if (l.vertexData) {
        const size = vertexDataSize(l.format, l.width, l.height)
        if (l.vertexData.length < size)
          throw new AdtWriteError(`${label}: chunk ${index} has too little liquid vertex data.`)
        layers.writeUInt32LE(put(l.vertexData.subarray(0, size || l.vertexData.length)), o + 20)
      }
    }
  })
  return Buffer.concat([headers, layers, ...tail])
}
