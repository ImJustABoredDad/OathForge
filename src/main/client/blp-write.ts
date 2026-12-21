/**
 * Writes BLP2 textures: DXT1 without an alpha channel and without mipmaps, the way the client's own minimap tiles
 * are stored (textures\Minimap\*.blp). The compressor fits each 4 × 4 block's colours to the line between its two
 * extreme colours (along the block's widest channel spread), which is plenty for map images.
 */

const HEADER = 148
const PALETTE = 1024

/** A BLP2 file holding `rgba` (width × height, both multiples of 4) as DXT1, one mip level. */
export function encodeBlpDxt1(rgba: Uint8Array, width: number, height: number): Buffer {
  if (width % 4 || height % 4 || width < 4 || height < 4 || width > 4096 || height > 4096)
    throw new Error('A DXT1 texture needs a width and height that are multiples of 4 (up to 4096).')
  if (rgba.length < width * height * 4) throw new Error('The image is smaller than its size says.')
  const data = compressDxt1(rgba, width, height)
  const out = Buffer.alloc(HEADER + PALETTE + data.length)
  out.write('BLP2', 0, 'latin1')
  out.writeUInt32LE(1, 4) // type: not JPEG
  out[8] = 2 // compression: DXT
  out[9] = 0 // alpha depth
  out[10] = 0 // alpha type (DXT1)
  out[11] = 0 // no mipmaps
  out.writeUInt32LE(width, 12)
  out.writeUInt32LE(height, 16)
  out.writeUInt32LE(HEADER + PALETTE, 20) // mip 0 offset
  out.writeUInt32LE(data.length, 20 + 16 * 4) // mip 0 size
  data.copy(out, HEADER + PALETTE)
  return out
}

function compressDxt1(rgba: Uint8Array, width: number, height: number): Buffer {
  const out = Buffer.alloc((width / 4) * (height / 4) * 8)
  const block = new Uint8Array(16 * 3)
  let o = 0
  for (let by = 0; by < height; by += 4) {
    for (let bx = 0; bx < width; bx += 4) {
      for (let p = 0; p < 16; p++) {
        const i = ((by + (p >> 2)) * width + bx + (p & 3)) * 4
        block[p * 3] = rgba[i]!
        block[p * 3 + 1] = rgba[i + 1]!
        block[p * 3 + 2] = rgba[i + 2]!
      }
      encodeBlock(block, out, o)
      o += 8
    }
  }
  return out
}

const to565 = (r: number, g: number, b: number): number =>
  ((Math.round((r * 31) / 255) << 11) | (Math.round((g * 63) / 255) << 5) | Math.round((b * 31) / 255)) >>> 0

function from565(c: number): [number, number, number] {
  const r = (c >> 11) & 31
  const g = (c >> 5) & 63
  const b = c & 31
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]
}

/** One block: the two colours that span it, then the nearest of the four palette colours for each pixel. */
function encodeBlock(px: Uint8Array, out: Buffer, at: number): void {
  // The channel with the widest spread picks the two extreme pixels.
  let best = 0
  let spread = -1
  for (let c = 0; c < 3; c++) {
    let lo = 255
    let hi = 0
    for (let p = 0; p < 16; p++) {
      const v = px[p * 3 + c]!
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    if (hi - lo > spread) {
      spread = hi - lo
      best = c
    }
  }
  let minP = 0
  let maxP = 0
  for (let p = 1; p < 16; p++) {
    if (px[p * 3 + best]! < px[minP * 3 + best]!) minP = p
    if (px[p * 3 + best]! > px[maxP * 3 + best]!) maxP = p
  }
  // Pull the ends in a little: the palette's middle colours then sit where most pixels are.
  const inset = (a: number, b: number): number => Math.max(0, Math.min(255, a + (b - a) / 16))
  const ends = [maxP, minP].map((p, k) => {
    const q = k ? maxP : minP
    return to565(
      inset(px[p * 3]!, px[q * 3]!),
      inset(px[p * 3 + 1]!, px[q * 3 + 1]!),
      inset(px[p * 3 + 2]!, px[q * 3 + 2]!)
    )
  })
  let c0 = ends[0]!
  let c1 = ends[1]!
  if (c0 < c1) [c0, c1] = [c1, c0]
  let indices = 0
  if (c0 !== c1) {
    const a = from565(c0)
    const b = from565(c1)
    const palette = [a, b, a.map((v, i) => (2 * v + b[i]!) / 3), a.map((v, i) => (v + 2 * b[i]!) / 3)]
    for (let p = 15; p >= 0; p--) {
      let pick = 0
      let nearest = Infinity
      for (let k = 0; k < 4; k++) {
        const e = palette[k]!
        const d = (px[p * 3]! - e[0]!) ** 2 + (px[p * 3 + 1]! - e[1]!) ** 2 + (px[p * 3 + 2]! - e[2]!) ** 2
        if (d < nearest) {
          nearest = d
          pick = k
        }
      }
      indices = ((indices << 2) | pick) >>> 0
    }
  }
  // c0 > c1: four-colour mode (no transparent entry); equal colours give a flat block with index 0 everywhere.
  out.writeUInt16LE(c0, at)
  out.writeUInt16LE(c1, at + 2)
  out.writeUInt32LE(indices, at + 4)
}
