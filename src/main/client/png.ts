import { deflateSync, inflateSync } from 'node:zlib'

/**
 * Grayscale PNG files for edit mode's heightmaps and texture weight maps: written as 8- or 16-bit grey, read from any
 * PNG that isn't interlaced (grey, RGB, palette, with or without alpha; 1–16 bits) as grey 0–65535 per pixel.
 */

export interface GrayImage {
  width: number
  height: number
  /** One value per pixel, row by row from the top: 0–255 (8 bits) or 0–65535 (16 bits). */
  data: Uint16Array
  bits: 8 | 16
  /** tEXt entries (keyword → text). */
  text?: Record<string, string>
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

let crcTable: Uint32Array | null = null
function crc32(data: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (const b of data) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(body.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])))
  return Buffer.concat([head, body, crc])
}

export function encodeGrayPng(image: GrayImage): Buffer {
  const { width, height, data, bits } = image
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw new Error('A picture needs a size.')
  if (data.length < width * height) throw new Error('The picture has fewer pixels than its size.')
  const bytes = bits / 8
  const stride = width * bytes + 1
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = data[y * width + x]!
      const at = y * stride + 1 + x * bytes
      if (bits === 16) raw.writeUInt16BE(Math.max(0, Math.min(65535, v)), at)
      else raw[at] = Math.max(0, Math.min(255, v))
    }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = bits
  header[9] = 0 // grey
  const text = Object.entries(image.text ?? {}).map(([k, v]) =>
    chunk('tEXt', Buffer.concat([Buffer.from(k, 'latin1'), Buffer.from([0]), Buffer.from(v, 'latin1')]))
  )
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    ...text,
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

/** Reads a PNG as grey: colour pictures become their brightness; 8-bit ones come back as 0–255, 16-bit as 0–65535. */
export function decodeGrayPng(file: Buffer): GrayImage {
  if (file.length < 8 || !file.subarray(0, 8).equals(SIGNATURE)) throw new Error('The file is not a PNG picture.')
  let at = 8
  let width = 0
  let height = 0
  let depth = 0
  let type = 0
  let palette: Buffer | null = null
  const idat: Buffer[] = []
  const text: Record<string, string> = {}
  while (at + 8 <= file.length) {
    const size = file.readUInt32BE(at)
    const id = file.toString('latin1', at + 4, at + 8)
    const body = file.subarray(at + 8, at + 8 + size)
    at += 12 + size
    if (id === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      depth = body[8]!
      type = body[9]!
      if (body[12] !== 0) throw new Error('Interlaced PNG pictures are not supported: save it without interlacing.')
    } else if (id === 'PLTE') palette = Buffer.from(body)
    else if (id === 'IDAT') idat.push(body)
    else if (id === 'tEXt') {
      const zero = body.indexOf(0)
      if (zero > 0) text[body.toString('latin1', 0, zero)] = body.toString('latin1', zero + 1)
    } else if (id === 'IEND') break
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type]
  if (!width || !height || !channels || ![1, 2, 4, 8, 16].includes(depth))
    throw new Error('This kind of PNG is not supported.')
  if (width * height > 64 * 1024 * 1024) throw new Error('The picture is too big.')
  const raw = inflateSync(Buffer.concat(idat))
  const bitsPerPixel = channels * depth
  const stride = Math.ceil((width * bitsPerPixel) / 8)
  const bpp = Math.max(1, bitsPerPixel >> 3)
  if (raw.length < (stride + 1) * height) throw new Error('The PNG picture is cut short.')
  // Undo the row filters.
  const rows = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = rows.subarray(y * stride, (y + 1) * stride)
    const up = y ? rows.subarray((y - 1) * stride, y * stride) : null
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp]! : 0
      const b = up ? up[i]! : 0
      const c = up && i >= bpp ? up[i - bpp]! : 0
      let v = line[i]!
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      out[i] = v & 255
    }
  }
  const sample = (y: number, index: number): number => {
    const row = y * stride
    if (depth === 16) return rows.readUInt16BE(row + index * 2)
    if (depth === 8) return rows[row + index]!
    const perByte = 8 / depth
    const byte = rows[row + Math.floor(index / perByte)]!
    const shift = 8 - depth * ((index % perByte) + 1)
    return (byte >> shift) & ((1 << depth) - 1)
  }
  const max = (1 << depth) - 1
  const bits: 8 | 16 = depth === 16 ? 16 : 8
  const scale = (v: number): number => (depth === 16 || depth === 8 ? v : Math.round((v / max) * 255))
  const data = new Uint16Array(width * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let v: number
      if (type === 0 || type === 4) v = scale(sample(y, x * channels))
      else if (type === 3) {
        const i = sample(y, x) * 3
        v = palette ? Math.round(0.299 * palette[i]! + 0.587 * palette[i + 1]! + 0.114 * palette[i + 2]!) : 0
      } else {
        const r = sample(y, x * channels)
        const g = sample(y, x * channels + 1)
        const b = sample(y, x * channels + 2)
        v = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
      }
      data[y * width + x] = v
    }
  return { width, height, data, bits, text }
}
