/**
 * A bzip2 decoder, for MPQ sectors compressed with bzip2 (compression mask 0x10).
 * Follows the format as bzip2 1.0 writes it; randomised blocks (obsolete) aren't supported.
 */

class BitReader {
  private pos = 0
  private bit = 0
  private value = 0

  constructor(private readonly data: Uint8Array) {}

  bits(n: number): number {
    let result = 0
    while (n > 0) {
      if (this.bit === 0) {
        if (this.pos >= this.data.length) throw new Error('bzip2: unexpected end of data.')
        this.value = this.data[this.pos++]!
        this.bit = 8
      }
      const take = Math.min(n, this.bit)
      const shift = this.bit - take
      result = result * (1 << take) + ((this.value >>> shift) & ((1 << take) - 1))
      this.bit -= take
      n -= take
    }
    return result
  }
}

const MAX_CODE_LEN = 20

interface HuffmanTable {
  minLen: number
  limit: Int32Array
  base: Int32Array
  perm: Int32Array
}

function buildTable(lengths: Uint8Array, alphaSize: number): HuffmanTable {
  let minLen = 32
  let maxLen = 0
  for (let i = 0; i < alphaSize; i++) {
    minLen = Math.min(minLen, lengths[i]!)
    maxLen = Math.max(maxLen, lengths[i]!)
  }
  const perm = new Int32Array(alphaSize)
  let pp = 0
  for (let len = minLen; len <= maxLen; len++) {
    for (let s = 0; s < alphaSize; s++) if (lengths[s] === len) perm[pp++] = s
  }
  const base = new Int32Array(MAX_CODE_LEN + 2)
  const limit = new Int32Array(MAX_CODE_LEN + 2).fill(0x7fffffff)
  for (let i = 0; i < alphaSize; i++) base[lengths[i]! + 1]!++
  for (let i = 1; i < base.length; i++) base[i]! += base[i - 1]!
  let vec = 0
  for (let len = minLen; len <= maxLen; len++) {
    vec += base[len + 1]! - base[len]!
    limit[len] = vec - 1
    vec <<= 1
  }
  for (let len = minLen + 1; len <= maxLen; len++) base[len] = ((limit[len - 1]! + 1) << 1) - base[len]!
  return { minLen, limit, base, perm }
}

function decodeSymbol(reader: BitReader, table: HuffmanTable): number {
  let len = table.minLen
  let code = reader.bits(len)
  while (code > table.limit[len]!) {
    len++
    if (len > MAX_CODE_LEN) throw new Error('bzip2: bad Huffman code.')
    code = (code << 1) | reader.bits(1)
  }
  return table.perm[code - table.base[len]!]!
}

export function bunzip2(input: Uint8Array): Buffer {
  const reader = new BitReader(input)
  if (reader.bits(8) !== 0x42 || reader.bits(8) !== 0x5a || reader.bits(8) !== 0x68) {
    throw new Error('bzip2: bad header.')
  }
  const level = reader.bits(8) - 0x30
  if (level < 1 || level > 9) throw new Error('bzip2: bad block size.')
  const blockMax = level * 100000
  const tt = new Uint32Array(blockMax)
  const chunks: Buffer[] = []

  for (;;) {
    const magicHigh = reader.bits(24)
    const magicLow = reader.bits(24)
    if (magicHigh === 0x177245 && magicLow === 0x385090) break
    if (magicHigh !== 0x314159 || magicLow !== 0x265359) throw new Error('bzip2: bad block header.')
    reader.bits(32) // block CRC
    if (reader.bits(1)) throw new Error('bzip2: randomised blocks are not supported.')
    const origPtr = reader.bits(24)

    const symbols: number[] = []
    const used = reader.bits(16)
    for (let i = 0; i < 16; i++) {
      if (!(used & (0x8000 >> i))) continue
      const bits = reader.bits(16)
      for (let j = 0; j < 16; j++) if (bits & (0x8000 >> j)) symbols.push(i * 16 + j)
    }
    const alphaSize = symbols.length + 2
    const groups = reader.bits(3)
    const selectorCount = reader.bits(15)
    if (groups < 2 || groups > 6 || selectorCount < 1) throw new Error('bzip2: bad tables.')
    const groupMtf = Array.from({ length: groups }, (_, i) => i)
    const selectors = new Uint8Array(selectorCount)
    for (let i = 0; i < selectorCount; i++) {
      let j = 0
      while (reader.bits(1)) {
        j++
        if (j >= groups) throw new Error('bzip2: bad selector.')
      }
      const value = groupMtf[j]!
      groupMtf.splice(j, 1)
      groupMtf.unshift(value)
      selectors[i] = value
    }
    const tables: HuffmanTable[] = []
    for (let t = 0; t < groups; t++) {
      const lengths = new Uint8Array(alphaSize)
      let current = reader.bits(5)
      for (let s = 0; s < alphaSize; s++) {
        while (reader.bits(1)) current += reader.bits(1) ? -1 : 1
        if (current < 1 || current > MAX_CODE_LEN) throw new Error('bzip2: bad code length.')
        lengths[s] = current
      }
      tables.push(buildTable(lengths, alphaSize))
    }

    // Huffman → MTF/RLE2 → bytes in tt.
    const mtf = new Uint8Array(256)
    for (let i = 0; i < 256; i++) mtf[i] = i
    const counts = new Int32Array(256)
    const endOfBlock = alphaSize - 1
    let count = 0
    let groupLeft = 0
    let selector = 0
    let table = tables[0]!
    let run = 0
    let runWeight = 0
    for (;;) {
      if (groupLeft === 0) {
        if (selector >= selectorCount) throw new Error('bzip2: ran out of selectors.')
        table = tables[selectors[selector++]!]!
        groupLeft = 50
      }
      groupLeft--
      const sym = decodeSymbol(reader, table)
      if (sym <= 1) {
        if (runWeight === 0) {
          runWeight = 1
          run = 0
        }
        run += (sym + 1) * runWeight
        runWeight <<= 1
        if (run > blockMax) throw new Error('bzip2: run too long.')
        continue
      }
      if (runWeight) {
        runWeight = 0
        const byte = symbols[mtf[0]!]!
        if (count + run > blockMax) throw new Error('bzip2: block too long.')
        counts[byte]! += run
        tt.fill(byte, count, count + run)
        count += run
      }
      if (sym === endOfBlock) break
      const index = sym - 1
      const value = mtf[index]!
      mtf.copyWithin(1, 0, index)
      mtf[0] = value
      const byte = symbols[value]!
      if (count >= blockMax) throw new Error('bzip2: block too long.')
      counts[byte]!++
      tt[count++] = byte
    }
    if (origPtr >= count) throw new Error('bzip2: bad origin pointer.')

    // Inverse BWT.
    const start = new Int32Array(256)
    for (let i = 0, sum = 0; i < 256; i++) {
      start[i] = sum
      sum += counts[i]!
    }
    for (let i = 0; i < count; i++) {
      const byte = tt[i]! & 0xff
      tt[start[byte]!]! |= i << 8
      start[byte]!++
    }

    // Undo the initial run-length encoding (4 equal bytes + a repeat count).
    const out: number[] = []
    let pos = tt[origPtr]! >>> 8
    let last = -1
    let same = 0
    for (let i = 0; i < count; i++) {
      pos = tt[pos]!
      const byte = pos & 0xff
      pos >>>= 8
      if (same === 4) {
        for (let r = 0; r < byte; r++) out.push(last)
        same = 0
        last = -1
        continue
      }
      if (byte === last) same++
      else {
        last = byte
        same = 1
      }
      out.push(byte)
    }
    chunks.push(Buffer.from(out))
  }
  return Buffer.concat(chunks)
}
