/**
 * With specular lighting on, the client draws the ground with each terrain texture's companion, <texture>_s.blp, in
 * place of the texture: the same picture, its alpha saying how much each spot shines. About 200 of its terrain
 * textures have none, and ground painted with those turns bright green (its picture for a missing file). This makes
 * the missing companion: the texture itself, not shiny anywhere.
 */

const MIPS = 16
const OFFSETS = 20
const SIZES = OFFSETS + MIPS * 4

/** Terrain\Grass.blp → Terrain\Grass_s.blp; null for files that are a companion themselves (or no .blp). */
export function specularPath(texture: string): string | null {
  return /\.blp$/i.test(texture) && !/_s\.blp$/i.test(texture) ? texture.replace(/\.blp$/i, '_s.blp') : null
}

/** The companion of a BLP2 texture, with all its mipmaps, or null when the file is of a kind this can't change. */
export function matteSpecular(texture: Buffer): Buffer | null {
  if (texture.length < 148 || texture.toString('latin1', 0, 4) !== 'BLP2' || texture.readUInt32LE(4) !== 1) return null
  const [compression, alphaDepth] = [texture[8]!, texture[9]!]
  const width = texture.readUInt32LE(12)
  const height = texture.readUInt32LE(16)
  if (compression < 1 || compression > 3) return null
  // Everything before the pictures (header and palette) stays, except the kind of alpha.
  const head = Buffer.from(texture.subarray(0, 148 + 1024))
  if (head.length < 148 + 1024) return null
  const dxt1 = compression === 2 && alphaDepth <= 1
  if (compression !== 3) head[9] = 8
  if (dxt1) head[10] = 1 // DXT3
  const parts: Buffer[] = [head]
  let at = head.length
  for (let mip = 0; mip < MIPS; mip++) {
    const offset = texture.readUInt32LE(OFFSETS + mip * 4)
    const size = texture.readUInt32LE(SIZES + mip * 4)
    head.writeUInt32LE(0, OFFSETS + mip * 4)
    head.writeUInt32LE(0, SIZES + mip * 4)
    if (!offset || !size) continue
    const w = Math.max(1, width >> mip)
    const h = Math.max(1, height >> mip)
    const blocks = Math.ceil(w / 4) * Math.ceil(h / 4)
    const pixels = w * h
    const needed = compression === 1 ? pixels : compression === 3 ? pixels * 4 : blocks * (dxt1 ? 8 : 16)
    if (offset + needed > texture.length) {
      if (!mip) return null
      continue
    }
    const from = texture.subarray(offset, offset + needed)
    let out: Buffer
    if (compression === 1) {
      out = Buffer.concat([from, Buffer.alloc(pixels)]) // palette indices, then the alpha bytes
    } else if (compression === 3) {
      out = Buffer.from(from)
      for (let i = 3; i < out.length; i += 4) out[i] = 0
    } else {
      // DXT3 and DXT5 blocks are 8 bytes of alpha (zeros: none) and a colour block like DXT1's.
      out = Buffer.alloc(blocks * 16)
      for (let b = 0; b < blocks; b++) {
        from.copy(out, b * 16 + 8, dxt1 ? b * 8 : b * 16 + 8, dxt1 ? b * 8 + 8 : b * 16 + 16)
        if (dxt1) withoutBlackIndex(out, b * 16 + 8)
      }
    }
    head.writeUInt32LE(at, OFFSETS + mip * 4)
    head.writeUInt32LE(out.length, SIZES + mip * 4)
    parts.push(out)
    at += out.length
  }
  return Buffer.concat(parts, at)
}

/**
 * A DXT1 block whose first colour isn't the larger has black as its fourth entry; DXT3 has no such blocks, so those
 * pixels take the block's first (smaller, so mostly darker) colour.
 */
function withoutBlackIndex(data: Buffer, at: number): void {
  if (data.readUInt16LE(at) > data.readUInt16LE(at + 2)) return
  for (let row = 4; row < 8; row++) {
    const bits = data[at + row]!
    const black = bits & (bits >> 1) & 0x55
    data[at + row] = bits & ~(black | (black << 1))
  }
}
