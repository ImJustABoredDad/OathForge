import type { TextureData } from '@shared/model'

/**
 * Decodes a BLP2 texture (the 3.3.5 client's texture format) into RGBA pixels of its
 * largest mip level: palettized (1/4/8-bit alpha), DXT1/3/5 and uncompressed BGRA. With
 * `maxSize`, decodes the largest mip level whose sides fit in it (or the smallest the file has).
 */
export function decodeBlp(data: Buffer, name: string, maxSize = Infinity): TextureData {
  if (data.toString('ascii', 0, 4) !== 'BLP2') throw new Error(`${name} is not a BLP2 texture.`)
  const compression = data[8]!
  const alphaDepth = data[9]!
  const alphaType = data[10]!
  const fullWidth = data.readUInt32LE(12)
  const fullHeight = data.readUInt32LE(16)
  if (!fullWidth || !fullHeight || fullWidth > 4096 || fullHeight > 4096) throw new Error(`${name}: bad texture size.`)
  let level = 0
  while (
    level < 15 &&
    Math.max(fullWidth >> level, fullHeight >> level) > maxSize &&
    data.readUInt32LE(20 + (level + 1) * 4) &&
    data.readUInt32LE(84 + (level + 1) * 4)
  )
    level++
  const width = Math.max(1, fullWidth >> level)
  const height = Math.max(1, fullHeight >> level)
  const offset = data.readUInt32LE(20 + level * 4)
  const size = data.readUInt32LE(84 + level * 4)
  const src = data.subarray(offset, offset + size)
  const out = new Uint8Array(width * height * 4)

  if (compression === 1) {
    const pixels = width * height
    for (let i = 0; i < pixels; i++) {
      const p = 148 + src[i]! * 4
      out[i * 4] = data[p + 2]!
      out[i * 4 + 1] = data[p + 1]!
      out[i * 4 + 2] = data[p]!
      out[i * 4 + 3] = paletteAlpha(src, pixels, i, alphaDepth)
    }
  } else if (compression === 2) {
    const format = alphaType === 7 ? 5 : alphaType === 1 && alphaDepth > 1 ? 3 : 1
    decodeDxt(src, width, height, format, alphaDepth > 0, out)
  } else if (compression === 3) {
    for (let i = 0; i < width * height; i++) {
      out[i * 4] = src[i * 4 + 2]!
      out[i * 4 + 1] = src[i * 4 + 1]!
      out[i * 4 + 2] = src[i * 4]!
      out[i * 4 + 3] = alphaDepth ? src[i * 4 + 3]! : 255
    }
  } else {
    throw new Error(`${name}: unknown BLP compression ${compression}.`)
  }
  return { width, height, rgba: out }
}

function paletteAlpha(src: Buffer, pixels: number, i: number, depth: number): number {
  if (depth === 8) return src[pixels + i] ?? 255
  if (depth === 4) return (((src[pixels + (i >> 1)] ?? 255) >> ((i & 1) * 4)) & 0xf) * 17
  if (depth === 1) return ((src[pixels + (i >> 3)] ?? 255) >> (i & 7)) & 1 ? 255 : 0
  return 255
}

function decodeDxt(
  src: Buffer,
  width: number,
  height: number,
  format: 1 | 3 | 5,
  hasAlpha: boolean,
  out: Uint8Array
): void {
  const blockSize = format === 1 ? 8 : 16
  const colors = new Uint8Array(16)
  const alphas = new Uint8Array(8)
  let pos = 0
  for (let by = 0; by < height; by += 4) {
    for (let bx = 0; bx < width; bx += 4) {
      if (pos + blockSize > src.length) return
      const colorPos = format === 1 ? pos : pos + 8
      const c0 = src.readUInt16LE(colorPos)
      const c1 = src.readUInt16LE(colorPos + 2)
      unpack565(c0, colors, 0)
      unpack565(c1, colors, 4)
      colors[3] = colors[7] = 255
      if (c0 > c1 || format !== 1) {
        for (let k = 0; k < 3; k++) {
          colors[8 + k] = (2 * colors[k]! + colors[4 + k]!) / 3
          colors[12 + k] = (colors[k]! + 2 * colors[4 + k]!) / 3
        }
        colors[11] = colors[15] = 255
      } else {
        for (let k = 0; k < 3; k++) {
          colors[8 + k] = (colors[k]! + colors[4 + k]!) / 2
          colors[12 + k] = 0
        }
        colors[11] = 255
        colors[15] = hasAlpha ? 0 : 255
      }
      if (format === 5) {
        alphas[0] = src[pos]!
        alphas[1] = src[pos + 1]!
        if (alphas[0] > alphas[1]) {
          for (let k = 1; k < 7; k++) alphas[k + 1] = ((7 - k) * alphas[0] + k * alphas[1]) / 7
        } else {
          for (let k = 1; k < 5; k++) alphas[k + 1] = ((5 - k) * alphas[0] + k * alphas[1]) / 5
          alphas[6] = 0
          alphas[7] = 255
        }
      }
      const bits = src.readUInt32LE(colorPos + 4)
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx + px
          const y = by + py
          if (x >= width || y >= height) continue
          const i = py * 4 + px
          const c = ((bits >>> (i * 2)) & 3) * 4
          const o = (y * width + x) * 4
          out[o] = colors[c]!
          out[o + 1] = colors[c + 1]!
          out[o + 2] = colors[c + 2]!
          if (format === 1) out[o + 3] = colors[c + 3]!
          else if (format === 3) out[o + 3] = ((src[pos + (i >> 1)]! >> ((i & 1) * 4)) & 0xf) * 17
          else {
            const bit = i * 3
            const byte = pos + 2 + (bit >> 3)
            const word = src[byte]! | ((src[byte + 1] ?? 0) << 8)
            out[o + 3] = alphas[(word >> (bit & 7)) & 7]!
          }
        }
      }
      pos += blockSize
    }
  }
}

function unpack565(c: number, out: Uint8Array, at: number): void {
  const r = (c >> 11) & 0x1f
  const g = (c >> 5) & 0x3f
  const b = c & 0x1f
  out[at] = (r << 3) | (r >> 2)
  out[at + 1] = (g << 2) | (g >> 4)
  out[at + 2] = (b << 3) | (b >> 2)
}
