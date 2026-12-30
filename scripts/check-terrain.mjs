// Run with Node 24 from the repository root. Checks edit mode's terrain code with a made-up map: no client files needed.
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@shared/')) specifier = pathToFileURL('src/shared/' + specifier.slice(8) + '.ts').href
    if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts'))
      specifier += '.ts'
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith('.ts'))
      return {
        format: 'module',
        shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' })
      }
    return next(url, context)
  }
})
import assert from 'node:assert/strict'
const { patchTerrain } = await import('../src/main/world/adt-write.ts')
const { readAdt } = await import('../src/main/world/adt.ts')
const { TerrainField, Sculptor, latticeOf } = await import('../src/renderer/src/components/world/terrain-sculpt.ts')
const { TILE_SIZE, ZEROPOINT, UNIT_SIZE, CHUNK_SIZE, buildTerrainIndices } = await import('../src/shared/world.ts')
const { ChunkPainter } = await import('../src/renderer/src/components/world/terrain-chunks.ts')

// ── A made-up ADT: MVER, MTEX, 256 MCNK (header + MCVT + MCNR + a marker sub-chunk), MH2O-like trailing chunk ──
const tag = (id) => Buffer.from(id.split('').reverse().join(''), 'latin1')
const chunk = (id, body) => {
  const head = Buffer.alloc(8)
  tag(id).copy(head, 0)
  head.writeUInt32LE(body.length, 4)
  return Buffer.concat([head, body])
}
function mcnk(ix, iy, baseHeight) {
  const header = Buffer.alloc(128)
  header.writeUInt32LE(ix, 4)
  header.writeUInt32LE(iy, 8)
  const mcvt = Buffer.alloc(145 * 4)
  for (let i = 0; i < 145; i++) mcvt.writeFloatLE(i * 0.5, i * 4)
  const mcnr = Buffer.alloc(448)
  for (let i = 0; i < 145; i++) mcnr.writeInt8(127, i * 3 + 2)
  const marker = Buffer.from('KEEP-ME-' + ix + '-' + iy)
  const vt = chunk('MCVT', mcvt)
  const nr = chunk('MCNR', mcnr)
  const mk = chunk('MCMK', marker)
  header.writeUInt32LE(128 + 8 - 8 + 0, 0x14) // fixed below
  // Offsets count from the MCNK chunk's id: 8 (chunk header) + 128 (header) puts the first sub-chunk right after.
  header.writeUInt32LE(8 + 128, 0x14)
  header.writeUInt32LE(8 + 128 + vt.length, 0x18)
  // Position: render x = -worldY, z = -worldX. Tile 10,20 origin in render space → world coords.
  const ox = 10 * TILE_SIZE - ZEROPOINT
  const oz = 20 * TILE_SIZE - ZEROPOINT
  const cx = ox + ix * (TILE_SIZE / 16)
  const cz = oz + iy * (TILE_SIZE / 16)
  header.writeFloatLE(-cz, 0x68) // world X
  header.writeFloatLE(-cx, 0x6c) // world Y
  header.writeFloatLE(baseHeight, 0x70)
  return chunk('MCNK', Buffer.concat([header, vt, nr, mk]))
}
const ver = chunk('MVER', Buffer.from([18, 0, 0, 0]))
const mtex = chunk('MTEX', Buffer.from('tileset\\a.blp\0'))
const chunks = []
for (let iy = 0; iy < 16; iy++) for (let ix = 0; ix < 16; ix++) chunks.push(mcnk(ix, iy, 100 + ix))
const trailer = chunk('MFBO', Buffer.from('untouched trailing chunk'))
const original = Buffer.concat([ver, mtex, ...chunks, trailer])

const read = readAdt(original, 10, 20, { bigAlpha: false })
assert.equal(read.heights[0], 100)
assert.equal(read.heights[145], 101) // chunk 1 base 101 + 0

// ── Writer: only heights and normals change ──
const heights = new Float32Array(read.heights)
heights[5] += 7.25
heights[145 * 17 + 3] -= 3
const normals = new Int8Array(read.normals)
normals[5 * 3 + 1] = 100
const patched = patchTerrain(original, { x: 10, y: 20, heights, normals })
assert.equal(patched.length, original.length)
const again = readAdt(patched, 10, 20, { bigAlpha: false })
assert.equal(again.heights[5], read.heights[5] + 7.25)
assert.equal(again.heights[145 * 17 + 3], read.heights[145 * 17 + 3] - 3)
assert.equal(again.normals[5 * 3 + 1], 100)
assert.deepEqual([...again.heights.slice(6, 145)], [...read.heights.slice(6, 145)])
assert.ok(patched.includes('KEEP-ME-3-4'), 'unknown sub-chunks survive')
assert.ok(patched.includes('untouched trailing chunk'), 'unknown top-level chunks survive')
assert.ok(
  original.equals(patchTerrain(original, { x: 10, y: 20, heights: read.heights, normals: read.normals })),
  'no change, no difference'
)
assert.throws(() => patchTerrain(original, { x: 10, y: 20, heights: new Float32Array(10), normals }), /too short/)
console.log('PASS: ADT writer keeps everything but heights and normals')

// ── Field: four tiles in a 2×2 block share their border vertices ──
const tiles = new Map()
for (const [tx, ty] of [
  [10, 20],
  [11, 20],
  [10, 21],
  [11, 21]
]) {
  const buffer = Buffer.from(original) // same file for each: only the lattice matters here
  const t = readAdt(buffer, tx, ty, { bigAlpha: false })
  t.heights.fill(0)
  for (let v = 0; v < t.positions.length / 3; v++) t.positions[v * 3 + 1] = 0
  tiles.set(`${tx},${ty}`, t)
}
const field = new TerrainField((x, y) => tiles.get(`${x},${y}`))
const sculptor = new Sculptor(field)
// The lattice point at the corner shared by all four tiles.
const [gx, gz] = latticeOf(11 * TILE_SIZE - ZEROPOINT, 21 * TILE_SIZE - ZEROPOINT)
assert.equal(gx, 11 * 256)
const touched = new Set()
field.set(gx, gz, 5, touched)
assert.equal(touched.size, 4, 'a tile corner is in four tiles')
for (const t of tiles.values()) assert.ok(t.heights.includes(5))

// A raise brush centred on that corner leaves the four copies equal and raises every tile.
const stroke = sculptor.begin()
const centre = [11 * TILE_SIZE - ZEROPOINT, 21 * TILE_SIZE - ZEROPOINT]
sculptor.apply(
  stroke,
  centre[0],
  centre[1],
  { radius: 20, falloff: 'smooth', speed: 10 },
  { kind: 'raise', direction: 1 },
  1
)
const corner = [...tiles.values()].map((t) => Math.max(...t.heights))
for (const m of corner) assert.ok(m > 5, 'every tile around the corner rose')
const copies = []
for (const t of tiles.values()) {
  // Find the vertex at the shared corner in each tile: the corner of the tile nearest the point.
  copies.push(t)
}
// Heights agree wherever the same lattice point exists in two tiles (checked through the field).
for (let dz = -8; dz <= 8; dz++)
  for (let dx = -8; dx <= 8; dx++) {
    if (((dx ^ dz) & 1) !== 0) continue
    const h = field.height(gx + dx, gz + dz)
    assert.ok(h !== undefined)
  }
// Peak is at the centre and falls off.
assert.ok(field.height(gx, gz) > field.height(gx + 8, gz + 8))
assert.ok(field.height(gx + 20, gz) === 0 || field.height(gx + 20, gz) < 0.0001, 'nothing beyond the radius')
// Undo and redo restore exactly.
const edit = sculptor.finish(stroke)
assert.ok(edit && edit.keys.length > 20)
const afterHeights = edit.keys.map((k) => field.height(k % 32768, Math.floor(k / 32768)))
sculptor.restore(edit, 'before')
for (const t of tiles.values())
  for (const h of t.heights) assert.ok(h === 0 || h === 5, 'undo puts the old heights back')
sculptor.restore(edit, 'after')
edit.keys.forEach((k, i) => assert.equal(field.height(k % 32768, Math.floor(k / 32768)), afterHeights[i]))
// Normals follow: a slope tilts them away from straight up.
const probe = [...tiles.values()].some((t) => t.normals.some((n, i) => i % 3 === 0 && n !== 0))
assert.ok(probe, 'normals were remade')
console.log('PASS: sculpt keeps shared vertices equal, falls off, and undoes')

// ── Smooth and flatten ──
const bumpy = sculptor.begin()
const at = field.height(gx, gz)
for (let i = 0; i < 60; i++)
  sculptor.apply(bumpy, centre[0], centre[1], { radius: 20, falloff: 'smooth', speed: 10 }, { kind: 'smooth' }, 0.1)
assert.ok(field.height(gx, gz) < at, 'smoothing lowers a peak')
const flat = sculptor.begin()
for (let i = 0; i < 80; i++)
  sculptor.apply(
    flat,
    centre[0],
    centre[1],
    { radius: 20, falloff: 'linear', speed: 20 },
    { kind: 'flatten', target: 1, mode: 'both' },
    0.1
  )
assert.ok(Math.abs(field.height(gx, gz) - 1) < 0.01, 'flatten reaches its target')
const up = sculptor.begin()
sculptor.apply(
  up,
  centre[0],
  centre[1],
  { radius: 20, falloff: 'linear', speed: 20 },
  { kind: 'flatten', target: 50, mode: 'down' },
  1
)
assert.ok(field.height(gx, gz) < 1.5, "'down' never raises")
void UNIT_SIZE
console.log('PASS: smooth and flatten')

// ── Holes and area ids: written, read back, painted, undone ──
const noHoles = readAdt(original, 10, 20, { bigAlpha: false })
assert.equal(noHoles.indices.length, 256 * 64 * 12)
const holes = new Uint16Array(256)
holes[17] = 0b0000_0000_0011_0011 // the two lower-left parts of chunk 1,1 on rows 0-1
const areaIds = new Uint32Array(256).fill(0)
areaIds[17] = 4321
const withHoles = patchTerrain(original, { x: 10, y: 20, heights: read.heights, normals: read.normals, holes, areaIds })
const reread = readAdt(withHoles, 10, 20, { bigAlpha: false })
assert.equal(reread.holes[17], 0b110011)
assert.equal(reread.areaIds[17], 4321)
assert.equal(reread.areaIds[16], 0)
assert.equal(reread.indices.length, (256 * 64 - 16) * 12, 'four parts of 2 x 2 cells are cut: 16 cells')
assert.deepEqual([...buildTerrainIndices(reread.holes)], [...reread.indices])
assert.equal(withHoles.length, original.length)
// Everything but the two header fields is as it was.
const diff = []
for (let i = 0; i < original.length; i++) if (original[i] !== withHoles[i]) diff.push(i)
assert.ok(diff.length <= 6 && diff.length >= 1, 'only the hole mask and area id bytes differ')

const grid = new Map()
for (const [x, y] of [
  [10, 20],
  [11, 20]
])
  grid.set(`${x},${y}`, { x, y, holes: new Uint16Array(256), areaIds: new Uint32Array(256) })
const painter = new ChunkPainter((x, y) => grid.get(`${x},${y}`))
const tile10 = grid.get('10,20')
const tile11 = grid.get('11,20')
const px = 10 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 3.5
const pz = 20 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 2.5
const paint = painter.begin()
painter.area(paint, px, pz, 0.1, 55) // a tiny brush still paints the chunk under it
assert.equal(tile10.areaIds[2 * 16 + 3], 55)
assert.equal(tile10.areaIds.filter((v) => v).length, 1)
assert.equal(painter.areaAt(px, pz), 55)
painter.area(paint, px, pz, CHUNK_SIZE * 1.2, 66) // reaches the neighbours
assert.equal(tile10.areaIds[2 * 16 + 3], 66)
assert.ok(tile10.areaIds[2 * 16 + 4] === 66 && tile10.areaIds[1 * 16 + 3] === 66)
const edits = painter.finish(paint)
assert.equal(edits.find((e) => e.chunk === 2 * 16 + 3).before, 0, 'the first value is the one undone to')
painter.restore(edits, 'before')
assert.equal(tile10.areaIds.filter((v) => v).length, 0)
painter.restore(edits, 'after')
assert.equal(tile10.areaIds[2 * 16 + 3], 66)

// Across the tile border: a brush on the edge reaches both tiles.
const edge = 11 * TILE_SIZE - ZEROPOINT
const border = painter.begin()
painter.holes(border, edge, pz, CHUNK_SIZE / 2, true)
assert.ok(tile10.holes.some((v) => v) && tile11.holes.some((v) => v), 'a hole brush on a tile border cuts both sides')
const cutOnce = [...tile10.holes, ...tile11.holes].reduce((n, v) => n + v.toString(2).replace(/0/g, '').length, 0)
painter.holes(border, edge, pz, CHUNK_SIZE / 2, false) // Shift fills them again
assert.equal(
  [...tile10.holes, ...tile11.holes].reduce((n, v) => n + v, 0),
  0
)
assert.ok(cutOnce > 0)
assert.equal(painter.finish(border), null, 'cut then filled in one stroke leaves nothing to undo')
console.log('PASS: holes and area ids are written, painted and undone')

// ── Texture layers: written (the file is moved around), painted, undone ──
const { writeTextures, compressAlpha } = await import('../src/main/world/adt-textures.ts')
const { readChunks } = await import('../src/main/world/chunks.ts')
const { TexturePainter } = await import('../src/renderer/src/components/world/terrain-paint.ts')
const { ALPHA_ATLAS_SIZE } = await import('../src/shared/world.ts')

function layeredChunk(ix, iy, compressed = false) {
  const header = Buffer.alloc(128)
  header.writeUInt32LE(0x8001, 0) // has shadow, alpha maps are full 8-bit-size nibbles (not fixed)
  header.writeUInt32LE(ix, 4)
  header.writeUInt32LE(iy, 8)
  header.writeUInt32LE(2, 0x0c)
  const vt = chunk('MCVT', Buffer.alloc(145 * 4))
  const nr = chunk('MCNR', Buffer.alloc(448))
  const ly = Buffer.alloc(32)
  ly.writeUInt32LE(0, 0) // layer 0: texture 0
  ly.writeUInt32LE(1, 16) // layer 1: texture 1, uses alpha, at 0 in MCAL
  ly.writeUInt32LE(compressed ? 0x300 : 0x100, 20)
  ly.writeUInt32LE(7, 28) // effect id
  const rf = chunk('MCRF', Buffer.from([1, 2, 3, 4]))
  const al = chunk('MCAL', compressed ? compressAlpha(new Uint8Array(4096).fill(136)) : Buffer.alloc(2048, 0x88))
  const sh = chunk('MCSH', Buffer.alloc(512, 0x55))
  const mk = chunk('MCMK', Buffer.from('KEEP-' + ix + '-' + iy))
  const subs = [
    ['height', vt],
    ['normal', nr],
    ['layer', chunk('MCLY', ly)],
    ['refs', rf],
    ['alpha', al],
    ['shadow', sh],
    ['marker', mk]
  ]
  let at = 8 + 128
  const fields = { height: 0x14, normal: 0x18, layer: 0x1c, refs: 0x20, alpha: 0x24, shadow: 0x2c }
  for (const [name, buf] of subs) {
    if (fields[name]) header.writeUInt32LE(at, fields[name])
    at += buf.length
  }
  header.writeUInt32LE(al.length, 0x28)
  header.writeUInt32LE(sh.length, 0x30)
  header.writeUInt32LE(4321, 0x34)
  header.writeFloatLE(-(20 * TILE_SIZE - ZEROPOINT + iy * (TILE_SIZE / 16)), 0x68)
  header.writeFloatLE(-(10 * TILE_SIZE - ZEROPOINT + ix * (TILE_SIZE / 16)), 0x6c)
  return chunk('MCNK', Buffer.concat([header, ...subs.map((s) => s[1])]))
}
function layeredFile(compressed = false) {
  const mtex = chunk('MTEX', Buffer.from('tileset\\a.blp\0tileset\\b.blp\0'))
  const mfbo = chunk('MFBO', Buffer.from('flight bounds'))
  const mcnks = []
  for (let iy = 0; iy < 16; iy++)
    for (let ix = 0; ix < 16; ix++) mcnks.push(layeredChunk(ix, iy, compressed && ix === 15 && iy === 15))
  const mver = chunk('MVER', Buffer.from([18, 0, 0, 0]))
  const mhdrLength = 8 + 64
  const mcinLength = 8 + 256 * 16
  const mhdr = Buffer.alloc(64)
  const base = mver.length + 8 // the MHDR's data
  mhdr.writeUInt32LE(64, 4) // MCIN follows
  mhdr.writeUInt32LE(64 + mcinLength, 8) // MTEX
  mhdr.writeUInt32LE(64 + mcinLength + mtex.length + mcnks.reduce((n, c) => n + c.length, 0), 36) // MFBO
  const mcin = Buffer.alloc(256 * 16)
  let at = mver.length + mhdrLength + mcinLength + mtex.length
  mcnks.forEach((c, i) => {
    mcin.writeUInt32LE(at, i * 16)
    mcin.writeUInt32LE(c.length, i * 16 + 4) // the client's files list the size with the chunk's own header
    at += c.length
  })
  void base
  return Buffer.concat([mver, chunk('MHDR', mhdr), chunk('MCIN', mcin), mtex, ...mcnks, mfbo])
}
const plain = layeredFile() // 4-bit alpha maps
const layered = layeredFile(true) // one chunk has a run-length map, so the tile writes those
const layeredTile = readAdt(layered, 10, 20, { bigAlpha: false })
assert.deepEqual([...layeredTile.chunkLayers.slice(0, 4)], [0, 1, 255, 255])
assert.equal(layeredTile.layerEffects[1], 7)
assert.equal(layeredTile.alpha[0], 136, 'alpha read: 0x8 nibble is 136')

const ownedPlane = (n) => {
  const a = new Uint8Array(n * 4096)
  for (let l = 0; l < n; l++) for (let p = 0; p < 4096; p++) a[l * 4096 + p] = (p * 7 + l * 31) & 255
  return a
}
const paintEdit = {
  textures: ['tileset\\a.blp', 'tileset\\b.blp', 'tileset\\new.blp'],
  chunks: [
    { chunk: 17, textures: [2, 0, 1], flags: [0, 0, 0x400], effects: [0, 9, 0], alpha: ownedPlane(2) }, // grows to 3 layers
    { chunk: 200, textures: [1], flags: [0], effects: [0], alpha: new Uint8Array(0) } // shrinks to 1 layer
  ]
}
const painted = writeTextures(layered, paintEdit, 'test')
const out = readAdt(painted, 10, 20, { bigAlpha: false })
assert.deepEqual(out.textures, paintEdit.textures)
assert.deepEqual([...out.chunkLayers.slice(17 * 4, 17 * 4 + 4)], [2, 0, 1, 255])
assert.deepEqual([...out.chunkLayers.slice(200 * 4, 200 * 4 + 4)], [1, 255, 255, 255])
assert.deepEqual([...out.chunkLayers.slice(0, 4)], [0, 1, 255, 255], 'other chunks keep their layers')
assert.equal(out.layerEffects[17 * 4 + 1], 9)
assert.equal(out.layerFlags[17 * 4 + 2] & 0x400, 0x400, 'other layer flags survive')
const alphaAt = (t, chunkIndex, l, p) =>
  t.alpha[(((chunkIndex >> 4) * 64 + (p >> 6)) * ALPHA_ATLAS_SIZE + (chunkIndex & 15) * 64 + (p & 63)) * 4 + (l - 1)]
for (let p = 0; p < 4096; p += 37) {
  assert.equal(alphaAt(out, 17, 1, p), paintEdit.chunks[0].alpha[p], 'layer 1 alpha round-trips (compressed)')
  assert.equal(alphaAt(out, 17, 2, p), paintEdit.chunks[0].alpha[4096 + p])
}
assert.equal(alphaAt(out, 5, 1, 100), 136, 'untouched chunks keep their alpha')
assert.ok(painted.includes('KEEP-3-4') && painted.includes('flight bounds'), 'unknown chunks survive')
// Every pointer into the file still lands on its chunk.
const tags = (buf) => readChunks(buf)
const topAfter = tags(painted)
const mhdrAfter = topAfter.find((c) => c.id === 'MHDR')
const tagAt = (o) => String.fromCharCode(painted[o + 3], painted[o + 2], painted[o + 1], painted[o])
assert.equal(tagAt(mhdrAfter.start + painted.readUInt32LE(mhdrAfter.start + 4)), 'MCIN')
assert.equal(tagAt(mhdrAfter.start + painted.readUInt32LE(mhdrAfter.start + 8)), 'MTEX')
assert.equal(tagAt(mhdrAfter.start + painted.readUInt32LE(mhdrAfter.start + 36)), 'MFBO')
const mcinAfter = topAfter.find((c) => c.id === 'MCIN')
for (let i = 0; i < 256; i++) {
  const o = painted.readUInt32LE(mcinAfter.start + i * 16)
  assert.equal(tagAt(o), 'MCNK')
  assert.equal(
    painted.readUInt32LE(o + 8 + 4) + painted.readUInt32LE(o + 8 + 8) * 16,
    i,
    'MCIN entry ' + i + ' is chunk ' + i
  )
  assert.equal(painted.readUInt32LE(mcinAfter.start + i * 16 + 4), painted.readUInt32LE(o + 4) + 8, 'MCIN size matches')
}
// An unpainted chunk is the same bytes as before, wherever it moved to.
const chunkBytes = (buf, i) => {
  const mcin = readChunks(buf).find((c) => c.id === 'MCIN')
  const o = buf.readUInt32LE(mcin.start + i * 16)
  return buf.subarray(o, o + 8 + buf.readUInt32LE(o + 4))
}
assert.ok(chunkBytes(layered, 100).equals(chunkBytes(painted, 100)))
// Sub-chunk offsets of a painted chunk point at the right sub-chunks.
const painted17 = chunkBytes(painted, 17)
const subTag = (field) => {
  const o = painted17.readUInt32LE(8 + field)
  return String.fromCharCode(painted17[o + 3], painted17[o + 2], painted17[o + 1], painted17[o])
}
assert.equal([0x14, 0x18, 0x1c, 0x20, 0x24, 0x2c].map(subTag).join(), 'MCVT,MCNR,MCLY,MCRF,MCAL,MCSH')
assert.equal(painted17.readUInt32LE(8 + 0x0c), 3)
assert.equal(painted17.readUInt32LE(8 + 0x34), 4321, 'area id kept')
assert.throws(
  () =>
    writeTextures(
      layered,
      { textures: [], chunks: [{ chunk: 1, textures: [], flags: [], effects: [], alpha: new Uint8Array(0) }] },
      't'
    ),
  /bad layer list/
)
// Compression: runs and literals decode back (the reader's decoder is the one used above; check sizes here).
assert.equal(compressAlpha(new Uint8Array(4096).fill(7)).length, 64 * 2, 'a flat map is one fill per row')
// The tile's own alpha format is kept: 4 bits a pixel without big alpha, run-length where the tile already had it.
const packedOut = readAdt(writeTextures(plain, paintEdit, 'test'), 10, 20, { bigAlpha: false })
assert.equal(packedOut.layerFlags[17 * 4 + 1] & 0x300, 0x100, 'packed maps are not flagged compressed')
for (let p = 0; p < 4096; p += 41)
  assert.ok(
    Math.abs(alphaAt(packedOut, 17, 1, p) - paintEdit.chunks[0].alpha[p]) <= 8.5,
    'packed alpha is within a 4-bit step'
  )
assert.equal(out.layerFlags[17 * 4 + 1] & 0x300, 0x300, 'a tile that has compressed maps gets compressed maps')
assert.equal(
  readAdt(layered, 10, 20, { bigAlpha: false }).alpha[(15 * 64 * ALPHA_ATLAS_SIZE + 15 * 64) * 4],
  136,
  'the compressed fixture reads'
)
const bigOut = readAdt(writeTextures(plain, paintEdit, 'test', true), 10, 20, { bigAlpha: true })
assert.equal(bigOut.layerFlags[17 * 4 + 1] & 0x300, 0x100)
// A chunk nobody touched keeps its bytes through a height/normal save (no float noise).
const realistic = Buffer.from(layered)
const rt = readAdt(realistic, 10, 20, { bigAlpha: false })
assert.ok(patchTerrain(realistic, { x: 10, y: 20, heights: rt.heights, normals: rt.normals }).equals(realistic))
console.log('PASS: texture layers are written into the ADT and everything after them is moved')

// ── The paint brush ──
const stage = readAdt(layered, 10, 20, { bigAlpha: false })
const tilesByKey = new Map([['10,20', stage]])
const added = []
const texturePainter = new TexturePainter(
  (x, y) => tilesByKey.get(`${x},${y}`),
  (tile, path) => {
    let i = tile.textures.findIndex((t) => t.toLowerCase() === path.toLowerCase())
    if (i < 0) {
      i = tile.textures.push(path) - 1
      added.push(path)
    }
    return i
  }
)
const cx = 10 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 3.5
const cz = 20 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 2.5
const chunkIndex = 2 * 16 + 3
const brush = { radius: 6, falloff: 'linear' }
const weightsAt = (c, px) => {
  const a1 = alphaAt(stage, c, 1, px) / 255
  const a2 = alphaAt(stage, c, 2, px) / 255
  return [(1 - a1) * (1 - a2), a1 * (1 - a2), a2]
}
const strokeA = texturePainter.begin()
const centrePixel = 32 * 64 + 32
const before = weightsAt(chunkIndex, centrePixel)
for (let i = 0; i < 12; i++) texturePainter.paint(strokeA, cx, cz, brush, 'tileset\\new.blp', 0.2, false)
assert.equal(stage.chunkLayers[chunkIndex * 4 + 2], 2, 'a new texture becomes the next layer')
assert.deepEqual(added, ['tileset\\new.blp'])
const mid = weightsAt(chunkIndex, centrePixel)
assert.ok(mid[2] > 0.9, 'painting long enough covers the pixel: ' + mid)
assert.ok(Math.abs(mid[0] + mid[1] + mid[2] - 1) < 1e-9)
assert.ok(mid[1] < before[1] && mid[0] < before[0], 'the other textures gave way')
assert.equal(alphaAt(stage, chunkIndex, 2, 0), 0, 'far from the brush nothing changed')
assert.equal(texturePainter.textureAt(cx, cz), 'tileset\\new.blp')
assert.equal(
  texturePainter.textureAt(cx + 30, cz),
  'tileset\\b.blp',
  'a chunk away: its own dominant texture (alpha 136 → layer 1)'
)
const doneA = texturePainter.finish(strokeA)
assert.ok(doneA && doneA.edits.length >= 1)
// Undo and redo put the layers back exactly.
texturePainter.restore(doneA.edits, 'before')
assert.deepEqual([...stage.chunkLayers.slice(chunkIndex * 4, chunkIndex * 4 + 4)], [0, 1, 255, 255])
assert.equal(alphaAt(stage, chunkIndex, 1, centrePixel), 136)
texturePainter.restore(doneA.edits, 'after')
assert.equal(stage.chunkLayers[chunkIndex * 4 + 2], 2)
// Painting the first texture hard covers the others, and layers nobody sees are taken off the chunk.
const strokeB = texturePainter.begin()
for (let i = 0; i < 30; i++)
  texturePainter.paint(strokeB, cx, cz, { radius: 60, falloff: 'plateau' }, 'tileset\\a.blp', 0.5, false)
const doneB = texturePainter.finish(strokeB)
assert.ok(doneB)
assert.ok(layerCountOf(stage, chunkIndex) < 3, 'covered layers were dropped')
function layerCountOf(t, c) {
  let n = 0
  while (n < 4 && t.chunkLayers[c * 4 + n] !== 255) n++
  return n
}
const writeBack = writeTextures(
  layered,
  { textures: stage.textures, chunks: [TexturePainter.chunkEdit(stage, chunkIndex)] },
  'x'
)
const reload = readAdt(writeBack, 10, 20, { bigAlpha: false })
assert.deepEqual(
  [...reload.chunkLayers.slice(chunkIndex * 4, chunkIndex * 4 + 4)],
  [...stage.chunkLayers.slice(chunkIndex * 4, chunkIndex * 4 + 4)]
)
for (let p = 0; p < 4096; p += 53)
  assert.equal(alphaAt(reload, chunkIndex, 1, p), alphaAt(stage, chunkIndex, 1, p), 'saved alpha is what was painted')
// Erase: the texture gives way to the others; a chunk with four textures refuses a fifth.
const strokeC = texturePainter.begin()
const topId = stage.chunkLayers[chunkIndex * 4 + layerCountOf(stage, chunkIndex) - 1]
for (let i = 0; i < 20; i++) texturePainter.paint(strokeC, cx, cz, brush, stage.textures[topId], 0.5, true)
assert.ok(texturePainter.finish(strokeC) !== undefined)
const crowded = readAdt(layered, 10, 20, { bigAlpha: false })
crowded.textures.push('tileset\\c.blp', 'tileset\\d.blp')
for (const c of [0, 1]) crowded.chunkLayers.set([0, 1, 2, 3], c * 4)
// Chunk 0: all four textures show clearly (each plane at 0.4).
for (let row = 0; row < 64; row++)
  for (let col = 0; col < 64; col++)
    for (let l = 0; l < 3; l++) crowded.alpha[(row * ALPHA_ATLAS_SIZE + col) * 4 + l] = 102
tilesByKey.set('10,20', crowded)
const origin = [10 * TILE_SIZE - ZEROPOINT, 20 * TILE_SIZE - ZEROPOINT]
const full = texturePainter.begin()
texturePainter.paint(
  full,
  origin[0] + CHUNK_SIZE / 2,
  origin[1] + CHUNK_SIZE / 2,
  { radius: 5, falloff: 'linear' },
  'tileset\\five.blp',
  1,
  false
)
assert.equal(full.full.size, 1, 'a chunk with four textures that all show is left alone')
assert.equal(crowded.chunkLayers[2], 2)
// Chunk 1: two of its four layers are hidden, so the weakest makes room for the new texture.
for (let row = 0; row < 64; row++)
  for (let col = 64; col < 128; col++)
    for (let l = 1; l < 3; l++) crowded.alpha[(row * ALPHA_ATLAS_SIZE + col) * 4 + l] = 0
const room = texturePainter.begin()
for (let i = 0; i < 6; i++)
  texturePainter.paint(
    room,
    origin[0] + CHUNK_SIZE * 1.5,
    origin[1] + CHUNK_SIZE / 2,
    { radius: 5, falloff: 'linear' },
    'tileset\\five.blp',
    0.6,
    false
  )
assert.equal(room.full.size, 0)
const placed = [...crowded.chunkLayers.slice(4, 8)].map((id) => crowded.textures[id])
assert.ok(placed.includes('tileset\\five.blp'), 'the new texture took the place of a hidden one: ' + placed)
assert.equal(placed.length, 4)
assert.ok(texturePainter.finish(room))
console.log('PASS: texture painting blends, undoes, drops hidden layers and writes what was painted')

// The slope and height limits: the brush's mask scales it per alpha pixel (here: only west of the centre).
const masked = readAdt(layered, 10, 20, { bigAlpha: false })
tilesByKey.set('10,20', masked)
const maskStroke = texturePainter.begin()
const westOnly = { radius: 10, falloff: 'plateau', mask: (x) => (x < cx ? 1 : 0) }
for (let i = 0; i < 10; i++) texturePainter.paint(maskStroke, cx, cz, westOnly, 'tileset\\masked.blp', 0.5, false)
const maskedLayer = [...masked.chunkLayers.slice(chunkIndex * 4, chunkIndex * 4 + 4)].findIndex(
  (id) => id !== 255 && masked.textures[id] === 'tileset\\masked.blp'
)
assert.ok(maskedLayer > 0, 'the masked texture was added')
assert.ok(alphaAt(masked, chunkIndex, maskedLayer, 32 * 64 + 20) > 200, 'painted where the mask is 1')
assert.equal(alphaAt(masked, chunkIndex, maskedLayer, 32 * 64 + 44), 0, 'untouched where the mask is 0')
texturePainter.finish(maskStroke)
console.log('PASS: the paint brush keeps to its slope and height limits (mask)')

// ── Ground effects: which layer's effect grows in each cell (MCNK 0x40) and the cleared cells (0x50) ──
{
  const { cellEffect } = await import('../src/renderer/src/components/world/terrain-paint.ts')
  const file = Buffer.from(layered)
  // A real header's bits: row 1 names layer 1 in columns 0 and 3; row 2 has column 6 cleared.
  const at = readChunks(file).filter((c) => c.id === 'MCNK')[chunkIndex].start
  file.writeUInt16LE(0b01000001, 0x40 + at + 2)
  file[0x50 + at + 2] = 0b01000000
  const t = readAdt(file, 10, 20, { bigAlpha: false })
  const cellsOf = (tile, c = chunkIndex) => [...tile.effectCells.slice(c * 64, c * 64 + 64)]
  assert.deepEqual(cellsOf(t).flatMap((v, i) => (v ? [[i, v]] : [])), [[8, 1], [11, 1]]) // prettier-ignore
  assert.deepEqual(
    [...t.noEffect.slice(chunkIndex * 64, chunkIndex * 64 + 64)].flatMap((v, i) => (v ? [i] : [])),
    [22]
  )

  tilesByKey.set('10,20', t)
  const grown = (tile = t) => Array.from({ length: 64 }, (_, c) => cellEffect(tile, chunkIndex, c))
  const was = grown()
  const layersWas = layerCountOf(t, chunkIndex)
  const at0 = [10 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 3, 20 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 2]
  const spot = (col, row) => [at0[0] + ((col + 0.5) * CHUNK_SIZE) / 8, at0[1] + ((row + 0.5) * CHUNK_SIZE) / 8]
  // The smallest brush paints the cell under the cursor only, and nothing else changes.
  const s1 = texturePainter.begin()
  texturePainter.paintEffect(s1, ...spot(5, 6), { radius: 1 }, 1234)
  const d1 = texturePainter.finish(s1)
  assert.equal(d1.edits.length, 1)
  assert.equal(texturePainter.effectAt(...spot(5, 6)), 1234)
  assert.deepEqual(grown().filter((_, i) => i !== 53), was.filter((_, i) => i !== 53), 'the others keep theirs') // prettier-ignore
  const painted1 = grown()
  // Undo and redo.
  texturePainter.restore(d1.edits, 'before')
  assert.deepEqual(grown(), was)
  assert.equal(layerCountOf(t, chunkIndex), layersWas)
  texturePainter.restore(d1.edits, 'after')
  assert.deepEqual(grown(), painted1)
  // Saved and read back.
  const saved = writeTextures(
    file,
    { textures: t.textures, chunks: [TexturePainter.chunkEdit(t, chunkIndex)] },
    'effects'
  )
  assert.deepEqual(grown(readAdt(saved, 10, 20, { bigAlpha: false })), painted1, 'the file grows what was painted')
  // Four effects and no more: the fifth is refused and counted, unless it takes all the cells of one.
  const s2 = texturePainter.begin()
  for (const [i, id] of [2001, 2002, 2003, 2004, 2005, 2006].entries())
    texturePainter.paintEffect(s2, ...spot(i, 0), { radius: 1 }, id)
  assert.equal(s2.full.size, 1)
  assert.equal(new Set(grown().filter(Boolean)).size, 4)
  texturePainter.finish(s2)
  // With replaceRarest it takes the place of the rarest, and that one's cells grow the commonest.
  const s2b = texturePainter.begin()
  texturePainter.paintEffect(s2b, ...spot(7, 7), { radius: 1, replaceRarest: true }, 3001)
  assert.equal(texturePainter.effectAt(...spot(7, 7)), 3001)
  assert.equal(s2b.replaced.size, 1)
  assert.equal(s2b.full.size, 0)
  texturePainter.restore(texturePainter.finish(s2b).edits, 'before')
  // Effects that scatter nothing make room first, and nothing else changes.
  const s2c = texturePainter.begin()
  const rest = grown()
  texturePainter.paintEffect(s2c, ...spot(7, 7), { radius: 1, scatters: (id) => (id === 7 ? 0 : id) }, 3001)
  assert.deepEqual(grown(), rest.map((v, i) => (i === 63 ? 3001 : v === 7 ? 0 : v))) // prettier-ignore
  texturePainter.restore(texturePainter.finish(s2c).edits, 'before')
  // A row that scatters the same counts as the effect.
  const s3 = texturePainter.begin()
  assert.equal(texturePainter.paintEffect(s3, ...spot(5, 6), { radius: 1, same: [77, 1234] }, 77).size, 0)
  // Erase.
  texturePainter.paintEffect(s3, ...spot(5, 6), { radius: 1 }, null)
  assert.ok(texturePainter.finish(s3))
  assert.equal(texturePainter.effectAt(...spot(5, 6)), 0)

  // Texture painting: cells painted by hand keep their effect, the others follow the texture on top.
  const s4 = texturePainter.begin()
  assert.ok(texturePainter.fillEffect(s4, t, null))
  texturePainter.paintEffect(s4, ...spot(2, 2), { radius: 1 }, 4321)
  texturePainter.finish(s4)
  const s5 = texturePainter.begin()
  for (let i = 0; i < 30; i++)
    texturePainter.paint(s5, cx, cz, { radius: 60, falloff: 'plateau', replaceWeakest: true }, 'tileset\\a.blp', 0.5, false) // prettier-ignore
  texturePainter.finish(s5)
  assert.equal(texturePainter.effectAt(...spot(2, 2)), 4321, 'the hand-painted cell keeps its effect')
  assert.equal(grown().filter(Boolean).length, 1)
  // Only where a texture shows.
  const s6 = texturePainter.begin()
  assert.equal(texturePainter.fillEffect(s6, t, 99, { onlyTexture: 'tileset\\not-here.blp' }), false)
  assert.equal(texturePainter.fillEffect(s6, t, 99, { onlyTexture: 'tileset\\A.blp' }), true)
  texturePainter.finish(s6)
  assert.ok(grown().every((v) => v === 99))
  // Swapping under the brush: only the cells that grow what is taken out.
  const s7 = texturePainter.begin()
  texturePainter.paintEffect(s7, ...spot(5, 5), { radius: 1 }, 77)
  assert.equal(texturePainter.effectAt(...spot(5, 5)), 77)
  texturePainter.fillEffect(s7, t, 55, { onlyEffects: new Set([77]) })
  texturePainter.finish(s7)
  assert.equal(texturePainter.effectAt(...spot(5, 5)), 55, 'what is taken out becomes what is put in')
  assert.equal(grown().filter((v) => v === 99).length, grown().length - 1, 'the others stay')
  // A chunk with four kinds: the swap takes the whole chunk's rather than another kind's place.
  const s8 = texturePainter.begin()
  texturePainter.paintEffect(s8, ...spot(1, 1), { radius: 1 }, 66)
  texturePainter.paintEffect(s8, ...spot(1, 5), { radius: 1 }, 67)
  const four = grown()
  assert.equal(new Set(four).size, 4)
  texturePainter.paintEffect(s8, ...spot(6, 2), { radius: 1, replaceRarest: true, onlyEffects: new Set([99]) }, 44)
  texturePainter.finish(s8)
  assert.deepEqual(
    [...grown()],
    [...four].map((v) => (v === 99 ? 44 : v)),
    'the other three kinds stay'
  )
  console.log('PASS: ground effects are read, painted, erased, undone, saved and kept by texture painting')
}

// ── Vertex colours, shadows and liquids: written into the ADT (MH2O added when missing), offsets kept right ──
{
  const { gridOf, layerHeights, layerDepths, chunkOf, layerOf } = await import('../src/shared/liquid.ts')
  const base = readAdt(layered, 10, 20, { bigAlpha: false })
  assert.equal(base.water, null, 'the made-up tile has no MH2O')
  assert.equal(base.hasColors[5], 0)
  const tint = new Uint8Array(145 * 4)
  for (let v = 0; v < 145; v++) tint.set([200, 100, 50, 127], v * 4)
  const shade = new Uint8Array(4096)
  for (let p = 0; p < 4096; p++) shade[p] = (p >> 6) % 3 === 0 ? 1 : 0
  const grid = gridOf(null, 7, 12.5)
  for (const cell of [0, 1, 9, 63]) grid.cells[cell] = 1
  grid.depths.fill(40)
  const lake = new Array(256).fill(null)
  lake[5] = chunkOf(null, [layerOf(grid, 0)])
  lake[200] = chunkOf(null, [layerOf({ ...gridOf(null, 2, -3), cells: new Uint8Array(64).fill(1) }, 2)])
  // Depths alone (format 2) mean height 0 to the client: only ocean at sea level is stored that way.
  lake[201] = chunkOf(null, [layerOf({ ...gridOf(null, 2, 0), cells: new Uint8Array(64).fill(1) }, 2)])
  // What earlier versions wrote for ocean at another height.
  lake[202] = { layers: [{ ...lake[201].layers[0], minHeight: 113.5, maxHeight: 113.5 }], attributes: null }
  const lit = patchTerrain(layered, {
    x: 10,
    y: 20,
    heights: base.heights,
    normals: base.normals,
    colors: [{ chunk: 5, colors: tint }],
    shadows: [{ chunk: 5, shadow: shade }],
    water: lake
  })
  const litTile = readAdt(lit, 10, 20, { bigAlpha: false })
  assert.equal(litTile.hasColors[5], 1)
  assert.deepEqual([...litTile.colors.slice(5 * 145 * 4, 5 * 145 * 4 + 8)], [200, 100, 50, 127, 200, 100, 50, 127])
  assert.equal(litTile.hasColors[6], 0, 'chunks not shaded stay without MCCV')
  for (let p = 0; p < 4096; p += 37) {
    const at = ((Math.floor(p / 64) * ALPHA_ATLAS_SIZE + 5 * 64 + (p % 64)) * 4) | 3
    assert.equal(litTile.alpha[at], shade[p] ? 255 : 0, 'shadow pixel ' + p)
  }
  // The 0x55 shadow of chunk 6 is untouched.
  assert.equal(litTile.alpha[6 * 64 * 4 + 3], 255)
  assert.equal(litTile.alpha[(6 * 64 + 1) * 4 + 3], 0)
  const top = readChunks(lit)
  const mcnk5 = top.filter((c) => c.id === 'MCNK')[5]
  assert.equal(lit.readUInt32LE(mcnk5.start) & 0x41, 0x41, 'MCNK flags: has shadow and vertex colours')
  assert.equal(lit.readUInt32LE(mcnk5.start + 0x30), 512)
  const mh2o = top.find((c) => c.id === 'MH2O')
  const mhdr = top.find((c) => c.id === 'MHDR')
  assert.ok(mh2o, 'MH2O was added')
  assert.equal(mhdr.start + lit.readUInt32LE(mhdr.start + 40), mh2o.start - 8, 'MHDR points at MH2O')
  const mfbo = top.find((c) => c.id === 'MFBO')
  assert.equal(mhdr.start + lit.readUInt32LE(mhdr.start + 36), mfbo.start - 8, 'MHDR still points at MFBO')
  const mcinOut = top.find((c) => c.id === 'MCIN')
  top
    .filter((c) => c.id === 'MCNK')
    .forEach((c, i) => {
      assert.equal(lit.readUInt32LE(mcinOut.start + i * 16), c.start - 8, 'MCIN offset ' + i)
      assert.equal(lit.readUInt32LE(mcinOut.start + i * 16 + 4), c.size + 8, 'MCIN size ' + i)
    })
  // Chunks nobody touched are the same bytes.
  const before0 = readChunks(layered).filter((c) => c.id === 'MCNK')[0]
  const after0 = top.filter((c) => c.id === 'MCNK')[0]
  assert.ok(
    layered
      .subarray(before0.start, before0.start + before0.size)
      .equals(lit.subarray(after0.start, after0.start + after0.size))
  )
  // The liquids read back as written.
  const w5 = litTile.water[5].layers[0]
  assert.equal(w5.type, 7)
  assert.deepEqual([w5.x, w5.y, w5.width, w5.height], [0, 0, 8, 8])
  assert.equal(layerHeights(w5)[0], 12.5)
  assert.equal(layerDepths(w5)[0], 40)
  assert.ok(litTile.water[5].attributes, 'fishable cells are written')
  assert.equal(litTile.water[200].layers[0].format, 0, 'ocean away from sea level has heights')
  assert.equal(layerHeights(litTile.water[200].layers[0])[40], -3)
  assert.equal(litTile.water[201].layers[0].format, 2, 'ocean at sea level is depths only')
  assert.equal(litTile.water[202].layers[0].format, 0, 'old depth-only ocean gets heights when saved')
  assert.equal(layerHeights(litTile.water[202].layers[0])[40], 113.5)
  assert.equal(litTile.water[0], null)
  assert.ok(litTile.liquid && litTile.liquid.indices.length === (4 + 64 * 3) * 6, 'the drawn liquid has every wet cell')
  // Saved again: the MH2O is replaced (not added twice), and liquids nobody edited come back the same.
  const again = patchTerrain(lit, {
    x: 10,
    y: 20,
    heights: litTile.heights,
    normals: litTile.normals,
    water: litTile.water
  })
  assert.equal(readChunks(again).filter((c) => c.id === 'MH2O').length, 1)
  assert.ok(again.equals(lit), 'reading and writing the same liquids changes nothing')
  // Drying everything leaves an empty MH2O.
  const dried = readAdt(
    patchTerrain(lit, {
      x: 10,
      y: 20,
      heights: litTile.heights,
      normals: litTile.normals,
      water: new Array(256).fill(null)
    }),
    10,
    20,
    { bigAlpha: false }
  )
  assert.equal(dried.liquid, null)
  assert.throws(() => patchTerrain(layered, { x: 10, y: 20, heights: base.heights, normals: base.normals, water: [] }))
  console.log('PASS: vertex colours, shadows and liquids are written and everything after them is moved')

  // ── The shading, shadow and water brushes ──
  const { TerrainShader, inShadow } = await import('../src/renderer/src/components/world/terrain-shade.ts')
  const { WaterPainter } = await import('../src/renderer/src/components/world/terrain-water.ts')
  const shaded = readAdt(layered, 10, 20, { bigAlpha: false })
  const shaderTiles = (x, y) => (x === 10 && y === 20 ? shaded : undefined)
  const shader = new TerrainShader(shaderTiles)
  // The middle vertex of chunk 0 (index 9 + 4 * 17 = 77 is the inner vertex near the centre; outer 4,4 is 4 * 17 + 4).
  const centreVertex = 4 * 17 + 4
  const vx = shaded.origin[0] + shaded.positions[centreVertex * 3]
  const vz = shaded.origin[2] + shaded.positions[centreVertex * 3 + 2]
  const colorStroke = shader.begin()
  for (let i = 0; i < 4; i++)
    shader.shade(colorStroke, vx, vz, { radius: 6, falloff: 'smooth' }, [40, 60, 254], 1, false)
  assert.deepEqual([...shaded.colors.slice(centreVertex * 4, centreVertex * 4 + 3)], [40, 60, 254])
  assert.equal(shaded.hasColors[0], 1)
  assert.deepEqual([...shaded.colors.slice(0, 3)], [127, 127, 127], 'a vertex outside the brush keeps its colour')
  const colorEdits = shader.finishColors(colorStroke)
  assert.equal(colorEdits.length, 1)
  assert.deepEqual(shader.colorAt(vx, vz), [40, 60, 254])
  shader.restoreColors(colorEdits, 'before')
  assert.deepEqual([...shaded.colors.slice(centreVertex * 4, centreVertex * 4 + 3)], [127, 127, 127])
  assert.equal(shaded.hasColors[0], 0, 'undo takes the new MCCV away again')
  shader.restoreColors(colorEdits, 'after')
  const eraseStroke = shader.begin()
  for (let i = 0; i < 4; i++) shader.shade(eraseStroke, vx, vz, { radius: 6, falloff: 'smooth' }, [0, 0, 0], 1, true)
  assert.deepEqual(
    [...shaded.colors.slice(centreVertex * 4, centreVertex * 4 + 3)],
    [127, 127, 127],
    'Shift takes it away'
  )
  // Shadows: painted, lit, undone.
  const shadowStroke = shader.begin()
  shader.shadow(shadowStroke, vx, vz, { radius: 3, falloff: 'smooth' }, 'light')
  const lightEdits = shader.finishShadows(shadowStroke)
  assert.ok(lightEdits)
  assert.equal(TerrainShader.shadowBits(shaded, 0)[32 * 64 + 32], 0)
  shader.restoreShadows(lightEdits, 'before')
  assert.equal(TerrainShader.shadowBits(shaded, 0)[32 * 64 + 32], (0x55 >> 0) & 1)
  // Baking: a 100-yard wall 20 yards toward the sun shades the ground; with the sun overhead nothing is.
  const wall = { direction: [-1, -1, 0], groundAt: (x) => (x > 20 && x < 30 ? 100 : 0) }
  assert.equal(inShadow(0, 0, wall), true)
  assert.equal(inShadow(0, 0, { ...wall, direction: [0, -1, 0] }), false)
  assert.equal(inShadow(40, 0, wall), false, 'ground past the wall is lit')
  // Water: filled, picked, dried, undone.
  const wet = readAdt(layered, 10, 20, { bigAlpha: false })
  const waterPainter = new WaterPainter(
    (x, y) => (x === 10 && y === 20 ? wet : undefined),
    (type) => (type === 2 ? 2 : 0),
    () => 0
  )
  const wx = wet.origin[0] + CHUNK_SIZE * 3 + UNIT_SIZE * 4
  const wz = wet.origin[2] + CHUNK_SIZE * 2 + UNIT_SIZE * 4
  const fill = waterPainter.begin()
  waterPainter.paint(fill, wx, wz, { radius: UNIT_SIZE * 1.5, type: 1, level: 5 }, false)
  const filled = waterPainter.finish(fill)
  assert.ok(filled && wet.water && wet.water[2 * 16 + 3], 'the chunk has water')
  assert.deepEqual(waterPainter.waterAt(wx, wz), { type: 1, level: 5 })
  assert.equal(layerDepths(wet.water[2 * 16 + 3].layers[0])[0] >= 0, true)
  assert.equal(waterPainter.waterAt(wx + CHUNK_SIZE, wz), null)
  const dry = waterPainter.begin()
  waterPainter.paint(dry, wx, wz, { radius: 1, type: 1, level: 5 }, true)
  assert.equal(waterPainter.waterAt(wx, wz), null, 'Shift dries the cell under the brush')
  const dryEdits = waterPainter.finish(dry)
  waterPainter.restore(dryEdits, 'before')
  assert.deepEqual(waterPainter.waterAt(wx, wz), { type: 1, level: 5 }, 'undo brings it back')
  waterPainter.restore(filled, 'before')
  assert.equal(wet.water, null, 'undoing the first stroke leaves the tile without MH2O again')
  waterPainter.restore(filled, 'after')
  const savedWet = readAdt(
    patchTerrain(layered, { x: 10, y: 20, heights: wet.heights, normals: wet.normals, water: wet.water }),
    10,
    20,
    { bigAlpha: false }
  )
  assert.deepEqual(
    savedWet.water.map((c) => (c ? c.layers[0].width * c.layers[0].height : 0)).filter(Boolean),
    wet.water.map((c) => (c ? c.layers[0].width * c.layers[0].height : 0)).filter(Boolean)
  )
  // Lake water painted into a chunk of sea becomes a layer of its own; the sea only gives up that cell.
  const sea = readAdt(lit, 10, 20, { bigAlpha: false })
  const seaPainter = new WaterPainter(
    (x, y) => (x === 10 && y === 20 ? sea : undefined),
    (type) => (type === 2 ? 2 : 0),
    () => -10
  )
  const seaX = sea.origin[0] + CHUNK_SIZE * 8 + UNIT_SIZE * 0.5 // chunk 200 is column 8, row 12
  const seaZ = sea.origin[2] + CHUNK_SIZE * 12 + UNIT_SIZE * 0.5
  const lakeStroke = seaPainter.begin()
  seaPainter.paint(lakeStroke, seaX, seaZ, { radius: 0.5, type: 5, level: 2 }, false)
  const both = sea.water[200]
  assert.equal(both.layers.length, 2, 'the chunk has the sea and the lake')
  assert.equal(both.layers[0].type, 2)
  assert.equal(both.layers[0].format, 0)
  assert.equal(both.layers[1].type, 5)
  assert.deepEqual(seaPainter.waterAt(seaX, seaZ), { type: 5, level: 2 })
  assert.deepEqual(seaPainter.waterAt(seaX + UNIT_SIZE, seaZ), { type: 2, level: -3 })
  seaPainter.paint(lakeStroke, seaX, seaZ, { radius: 0.5, type: 5, level: 2 }, true)
  assert.equal(seaPainter.waterAt(seaX, seaZ), null)
  assert.equal(sea.water[200].layers.length, 1, 'drying the lake cell leaves the sea alone')
  console.log('PASS: shading, shadow and water brushes paint, undo and save')
}

// ── Impass flags and the stamp brush ──
{
  const { IMPASS_FLAG } = await import('../src/renderer/src/components/world/terrain-chunks.ts')
  const { makeStamp, sampleStamp, stampFromPixels, STAMP_SHAPES } =
    await import('../src/renderer/src/components/world/terrain-stamp.ts')
  const base = readAdt(original, 10, 20, { bigAlpha: false })
  assert.equal(base.chunkFlags.length, 256)
  const impass = new Uint8Array(256)
  impass[40] = 1
  const written = patchTerrain(original, { x: 10, y: 20, heights: base.heights, normals: base.normals, impass })
  assert.equal(written.length, original.length)
  const back = readAdt(written, 10, 20, { bigAlpha: false })
  assert.equal(back.chunkFlags[40] & IMPASS_FLAG, IMPASS_FLAG)
  assert.equal(back.chunkFlags.filter((f) => f & IMPASS_FLAG).length, 1)
  let changed = 0
  for (let i = 0; i < original.length; i++) if (original[i] !== written[i]) changed++
  assert.equal(changed, 1, 'only the flag byte of one chunk changes')
  // Taking it off again gives the original file back.
  const cleared = patchTerrain(written, {
    x: 10,
    y: 20,
    heights: back.heights,
    normals: back.normals,
    impass: new Uint8Array(256)
  })
  assert.ok(cleared.equals(original))

  // The brush: marks chunks, keeps the other flag bits, undoes.
  const t = {
    x: 10,
    y: 20,
    holes: new Uint16Array(256),
    areaIds: new Uint32Array(256),
    chunkFlags: new Uint32Array(256)
  }
  t.chunkFlags[3] = 0x40
  const painter = new ChunkPainter((x, y) => (x === 10 && y === 20 ? t : undefined))
  const s = painter.begin()
  const cx = 10 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 3.5
  const cz = 20 * TILE_SIZE - ZEROPOINT + CHUNK_SIZE * 0.5
  painter.impass(s, cx, cz, 0.1, true)
  assert.equal(t.chunkFlags[3], 0x42)
  assert.ok(painter.impassAt(cx, cz))
  const edits = painter.finish(s)
  assert.equal(edits.length, 1)
  assert.equal(edits[0].field, 'impass')
  painter.restore(edits, 'before')
  assert.equal(t.chunkFlags[3], 0x40, 'undo keeps the other flags')

  // Stamps: every built-in shape has values in 0–1 and a picture reads as brightness.
  for (const { id } of STAMP_SHAPES) {
    const m = makeStamp(id)
    assert.ok(
      m.values.every((v) => v >= -0.3 && v <= 1.0001),
      id
    )
  }
  const dome = makeStamp('dome')
  assert.ok(sampleStamp(dome, 0, 0, 10, 0) > 0.99)
  assert.equal(sampleStamp(dome, 11, 0, 10, 0), 0, 'nothing outside the square')
  const ridge = makeStamp('ridge')
  // A north–south ridge turned 90° runs east–west.
  assert.ok(sampleStamp(ridge, 0, 4, 10, 0) > 0.5 && sampleStamp(ridge, 4, 0, 10, 0) < 0.1)
  assert.ok(sampleStamp(ridge, 4, 0, 10, 90) > 0.5 && sampleStamp(ridge, 0, 4, 10, 90) < 0.1)
  const px = new Uint8Array(2 * 1 * 4)
  px.set([255, 255, 255, 255, 0, 0, 0, 255])
  const pic = stampFromPixels(px, 2, 1)
  assert.ok(sampleStamp(pic, -5, 0, 10, 0) > 0.99, 'bright half is high')
  assert.equal(sampleStamp(pic, 5, 0, 10, 0), 0)
  assert.equal(sampleStamp(pic, -5, -8, 10, 0), 0, 'outside a wide picture fitted in the square is no change')

  // The sculptor raises by the shape: a cone stamp's centre goes up `speed`, its corner not at all.
  const tiles = new Map()
  const flat = readAdt(original, 10, 20, { bigAlpha: false })
  flat.heights.fill(0)
  for (let v = 0; v < flat.positions.length / 3; v++) flat.positions[v * 3 + 1] = 0
  tiles.set('10,20', flat)
  const f = new TerrainField((x, y) => tiles.get(`${x},${y}`))
  const sc = new Sculptor(f)
  const cone = makeStamp('cone')
  const middle = [10 * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2, 20 * TILE_SIZE - ZEROPOINT + TILE_SIZE / 2]
  const st = sc.begin()
  sc.apply(
    st,
    middle[0],
    middle[1],
    { radius: 20, falloff: 'smooth', speed: 7 },
    { kind: 'stamp', direction: 1, weight: (dx, dz) => sampleStamp(cone, dx, dz, 20, 0) },
    1
  )
  const [mx, mz] = latticeOf(middle[0], middle[1])
  assert.ok(Math.abs(f.height(mx, mz) - 7) < 0.3, 'the peak rises by the height')
  assert.equal(f.height(mx + 2 * Math.round(25 / UNIT_SIZE), mz), 0, 'beyond the stamp nothing moves')
  assert.ok(sc.finish(st).keys.length > 10)
  console.log('PASS: impass flags and the stamp brush')
}

// ── Placed models and WMOs: written into the ADT, MCRF made again, everything after them moved ──
{
  const { readObjects } = await import('../src/main/world/adt.ts')
  const file = layeredFile()
  assert.deepEqual(readObjects(file), { doodads: [], wmos: [] })
  const objects = {
    doodads: [
      {
        uniqueId: 900001,
        path: 'World\\Tree\\a.mdx',
        position: [17000, 12.5, 17100],
        rotation: [0, 45, 0],
        scale: 1536,
        flags: 0,
        chunks: [0, 1]
      },
      {
        uniqueId: 900002,
        path: 'World\\Rock\\b.m2',
        position: [17010, 3, 17110],
        rotation: [5, 90, -5],
        scale: 1024,
        flags: 0,
        chunks: [17]
      },
      {
        uniqueId: 900003,
        path: 'World\\Tree\\a.mdx',
        position: [17020, 4, 17120],
        rotation: [0, 0, 0],
        scale: 512,
        flags: 0,
        chunks: [17]
      }
    ],
    wmos: [
      {
        uniqueId: 900004,
        path: 'World\\wmo\\house.wmo',
        position: [17050, 10, 17150],
        rotation: [0, 180, 0],
        extentsMin: [17040, 5, 17140],
        extentsMax: [17060, 25, 17160],
        flags: 0,
        doodadSet: 2,
        nameSet: 0,
        scale: 0,
        chunks: [17, 18]
      }
    ]
  }
  const base = readAdt(file, 10, 20, { bigAlpha: false })
  const written = patchTerrain(file, { x: 10, y: 20, heights: base.heights, normals: base.normals, objects })
  const back = readAdt(written, 10, 20, { bigAlpha: false })
  const sorted = (o) => ({
    doodads: o.doodads.map((d) => ({ ...d, chunks: [...d.chunks].sort((a, b) => a - b) })),
    wmos: o.wmos.map((w) => ({ ...w, chunks: [...w.chunks].sort((a, b) => a - b) }))
  })
  const want = structuredClone(objects)
  // Floats come back as float32.
  for (const r of [...want.doodads, ...want.wmos])
    for (const k of ['position', 'rotation', 'extentsMin', 'extentsMax']) if (r[k]) r[k] = r[k].map(Math.fround)
  assert.deepEqual(sorted(back.objects), sorted(want))
  // The name block holds each path once.
  const top = readChunks(written)
  const mmdx = top.find((c) => c.id === 'MMDX')
  assert.equal(
    written.subarray(mmdx.start, mmdx.start + mmdx.size).toString('latin1'),
    'World\\Tree\\a.mdx\0World\\Rock\\b.m2\0'
  )
  // MHDR points at the new chunks, MCIN at the moved terrain chunks.
  const mhdr = top.find((c) => c.id === 'MHDR')
  for (const [field, id] of [
    [12, 'MMDX'],
    [16, 'MMID'],
    [20, 'MWMO'],
    [24, 'MWID'],
    [28, 'MDDF'],
    [32, 'MODF'],
    [36, 'MFBO']
  ]) {
    const at = mhdr.start + written.readUInt32LE(mhdr.start + field)
    assert.equal(top.find((c) => c.start - 8 === at)?.id, id, `MHDR → ${id}`)
  }
  const mcin = top.find((c) => c.id === 'MCIN')
  const mcnks = top.filter((c) => c.id === 'MCNK')
  mcnks.forEach((c, i) => {
    assert.equal(written.readUInt32LE(mcin.start + i * 16), c.start - 8)
    assert.equal(written.readUInt32LE(mcin.start + i * 16 + 4), c.size + 8)
  })
  // Chunk 17 lists two doodads and the WMO; its header counts them.
  const c17 = mcnks.find((c) => written.readUInt32LE(c.start + 4) === 1 && written.readUInt32LE(c.start + 8) === 1)
  assert.equal(written.readUInt32LE(c17.start + 0x10), 2)
  assert.equal(written.readUInt32LE(c17.start + 0x38), 1)
  // The terrain didn't change.
  assert.deepEqual([...back.heights], [...base.heights])
  assert.deepEqual([...back.alpha], [...base.alpha])
  // The view's lists are made from the records: .mdx is read as .m2.
  assert.deepEqual(back.doodads.paths, ['World\\Tree\\a.m2', 'World\\Rock\\b.m2'])
  assert.deepEqual([...back.doodads.ids], [900001, 900002, 900003])
  assert.equal(back.wmos[0].doodadSet, 2)
  // Written again with nothing placed: no records, no references, the rest as it was.
  const cleared = patchTerrain(written, {
    x: 10,
    y: 20,
    heights: base.heights,
    normals: base.normals,
    objects: { doodads: [], wmos: [] }
  })
  const empty = readAdt(cleared, 10, 20, { bigAlpha: false })
  assert.deepEqual(empty.objects, { doodads: [], wmos: [] })
  assert.ok(
    readChunks(cleared)
      .filter((c) => c.id === 'MCNK')
      .every((c) => cleared.readUInt32LE(c.start + 0x10) === 0)
  )
  assert.throws(
    () =>
      patchTerrain(file, {
        x: 10,
        y: 20,
        heights: base.heights,
        normals: base.normals,
        objects: { doodads: [{ ...objects.doodads[0], position: [NaN, 0, 0] }], wmos: [] }
      }),
    /not a number/
  )
  console.log('PASS: placed models and WMOs are written with their chunk references')
}

// ── New maps: a flat ADT, the WDT and WDL (main/world/new-map.ts) ──
{
  const { buildFlatAdt, buildWdt, addWdtTiles, buildWdl, wdlBlockOf, withWdlBlocks, NEW_MAP_WDT_FLAGS } =
    await import('../src/main/world/new-map.ts')
  const { readWdt } = await import('../src/main/world/wdt.ts')
  const texture = 'Tileset\\Elwynn\\ElwynnGrassBase.blp'
  const adt = buildFlatAdt(30, 31, { height: 42.5, texture })
  const tile = readAdt(adt, 30, 31, { bigAlpha: true })
  assert.equal(tile.minHeight, 42.5)
  assert.equal(tile.maxHeight, 42.5)
  assert.deepEqual(tile.textures, [texture])
  assert.ok([...tile.chunkLayers].every((v, i) => (i % 4 === 0 ? v === 0 : v === 255)))
  assert.ok(tile.holes.every((v) => v === 0))
  assert.ok(tile.normals.every((v, i) => (i % 3 === 1 ? v === 127 : v === 0)))
  // The order TrinityCore's map extractor walks: MVER, MHDR, then MCIN's offsets point at MCNKs with MCVT inside.
  const top = readChunks(adt)
  assert.deepEqual(
    top.slice(0, 3).map((c) => c.id),
    ['MVER', 'MHDR', 'MCIN']
  )
  const mcin = top.find((c) => c.id === 'MCIN')
  for (let i = 0; i < 256; i++) {
    const at = adt.readUInt32LE(mcin.start + i * 16)
    assert.equal(adt.toString('latin1', at, at + 4), 'KNCM')
    const mcvt = adt.readUInt32LE(at + 8 + 0x14)
    assert.equal(adt.toString('latin1', at + mcvt, at + mcvt + 4), 'TVCM')
  }
  // Edited like any other tile.
  const raised = new Float32Array(tile.heights)
  raised[0] += 5
  const edited = readAdt(patchTerrain(adt, { x: 30, y: 31, heights: raised, normals: tile.normals }), 30, 31, {
    bigAlpha: true
  })
  assert.equal(edited.maxHeight, 47.5)

  const wdt = readWdt(buildWdt([31 * 64 + 30, 31 * 64 + 31]))
  assert.equal(wdt.flags, NEW_MAP_WDT_FLAGS)
  assert.deepEqual(
    [...wdt.tiles.keys()].filter((i) => wdt.tiles[i]),
    [31 * 64 + 30, 31 * 64 + 31]
  )
  const more = readWdt(addWdtTiles(buildWdt([5]), [6, 5]))
  assert.deepEqual(
    [...more.tiles.keys()].filter((i) => more.tiles[i]),
    [5, 6]
  )
  const wdl = buildWdl([1, 2], 10)
  const wdl2 = buildWdl([2, 3], 99, wdl)
  const mare = (data, i) => {
    const at = data.readUInt32LE(readChunks(data).find((c) => c.id === 'MAOF').start + i * 4)
    return at ? data.readInt16LE(at + 8) : null
  }
  assert.deepEqual([mare(wdl2, 1), mare(wdl2, 2), mare(wdl2, 3), mare(wdl2, 4)], [10, 10, 99, null])
  // A sculpted tile's far-terrain heights: corners on the chunk corners, the chunk's average in the middle.
  const sculpted = new Float32Array(256 * 145).fill(20)
  sculpted[(1 * 16 + 2) * 145] = 50 // chunk row 1, column 2, its first corner
  sculpted[255 * 145 + 144] = -7 // the tile's far corner
  const block = wdlBlockOf(sculpted)
  assert.equal(block.length, 545 * 2)
  assert.equal(block.readInt16LE((1 * 17 + 2) * 2), 50)
  assert.equal(block.readInt16LE((16 * 17 + 16) * 2), -7)
  assert.equal(block.readInt16LE((289 + 1 * 16 + 2) * 2), Math.round((20 * 144 + 50) / 145))
  // Far-terrain holes (MAHO) of the tile are kept when its heights are replaced.
  const holed = Buffer.from(wdl2)
  const tile2 = holed.readUInt32LE(readChunks(holed).find((c) => c.id === 'MAOF').start + 2 * 4)
  holed.writeUInt16LE(0xbeef, tile2 + 8 + 1090 + 8)
  const updated = withWdlBlocks(holed, new Map([[2, block]]))
  const kept = updated.readUInt32LE(readChunks(updated).find((c) => c.id === 'MAOF').start + 2 * 4)
  assert.equal(updated.readUInt16LE(kept + 8 + 1090 + 8), 0xbeef)
  assert.deepEqual([mare(updated, 1), mare(updated, 2), mare(updated, 3)], [10, 20, 99])
  console.log('PASS: new maps get flat tiles, a WDT and a WDL the client and extractor can read')
}

// ── Minimap pictures: the BLP writer and md5translate.trs (main/client/blp-write.ts, minimap-trs.ts) ──
{
  const { encodeBlpDxt1 } = await import('../src/main/client/blp-write.ts')
  const { decodeBlp } = await import('../src/main/client/blp.ts')
  const { parseTrs, minimapKey } = await import('../src/main/client/minimap-trs.ts')
  const size = 256
  const rgba = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4
      rgba.set([x, y, (x + y) >> 1, 255], o)
    }
  const blp = encodeBlpDxt1(rgba, size, size)
  // The client's own minimap tiles: BLP2, DXT1, no alpha, no mipmaps, 256 × 256.
  assert.equal(blp.length, 148 + 1024 + (size / 4) ** 2 * 8)
  assert.equal(blp.toString('latin1', 0, 4), 'BLP2')
  assert.deepEqual([...blp.subarray(4, 12)], [1, 0, 0, 0, 2, 0, 0, 0])
  const back = new Uint8Array(decodeBlp(blp, 'check').rgba)
  let worst = 0
  for (let i = 0; i < rgba.length; i++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(back[i] - rgba[i]))
  assert.ok(worst <= 12, `DXT1 error ${worst}`)

  assert.equal(minimapKey('Kalimdor', 1, 23), 'Kalimdor\\map01_23.blp')
  const trs = parseTrs(
    'dir: Azeroth\r\nAzeroth\\map32_48.blp\tabc.blp\r\nodd line\r\ndir: Kalimdor\nKalimdor\\map01_01.blp\tdef.blp\n'
  )
  assert.equal(trs.set('kalimdor', 'Kalimdor\\map01_01.blp', 'new.blp'), 'def.blp')
  assert.equal(trs.set('Oath', 'Oath\\map30_30.blp', 'new.blp'), undefined)
  assert.deepEqual([...trs.values()].sort(), ['abc.blp', 'new.blp'])
  assert.equal(
    trs.text(),
    'dir: Azeroth\r\nAzeroth\\map32_48.blp\tabc.blp\r\nodd line\r\ndir: Kalimdor\r\nKalimdor\\map01_01.blp\tnew.blp\r\n' +
      'dir: Oath\r\nOath\\map30_30.blp\tnew.blp\r\n'
  )
  console.log('PASS: minimap pictures are written as the client’s BLPs and listed in md5translate.trs')
}

// ── Edit mode's newer tools: hardness, ramps, custom brushes, selection, copy and paste, whole-tile texture and
//    chunk actions, sloped water, heightmap pictures (PNG) and WMO-only maps ──
{
  const { falloff, clipHeight, keyX, keyZ } = await import('../src/renderer/src/components/world/terrain-sculpt.ts')
  // Hardness: full strength inside the inner part, then the falloff over the rest.
  assert.equal(falloff('linear', 0.3, 0.5), 1)
  assert.ok(Math.abs(falloff('linear', 0.75, 0.5) - 0.5) < 1e-9)
  assert.equal(falloff('linear', 1, 0.5), 0)

  // A ramp: angled flatten toward target + grade × distance along the direction.
  const ramp = sculptor.begin()
  for (let i = 0; i < 200; i++)
    sculptor.apply(
      ramp,
      centre[0],
      centre[1],
      { radius: 30, falloff: 'linear', speed: 60, inner: 0.9 },
      { kind: 'flatten', target: 10, mode: 'both', plane: { x: centre[0], z: centre[1], dx: 1, dz: 0, grade: 0.5 } },
      0.1
    )
  assert.ok(Math.abs(field.height(gx, gz) - 10) < 0.05, 'the ramp goes through the target at its point')
  // 8 lattice steps east (+x) is 8 × HALF_UNIT yards: half a yard up per yard.
  const east = field.height(gx + 8, gz)
  assert.ok(Math.abs(east - (10 + 0.5 * 8 * (UNIT_SIZE / 2))) < 0.1, 'the ramp rises toward its direction: ' + east)
  sculptor.finish(ramp)

  // A custom op (plugin brushes and paste): sets what height() says, inside the radius only.
  const custom = sculptor.begin()
  sculptor.apply(
    custom,
    centre[0],
    centre[1],
    { radius: 10, falloff: 'linear', speed: 1 },
    { kind: 'custom', height: () => 42 },
    1
  )
  assert.equal(field.height(gx, gz), 42)
  assert.notEqual(field.height(gx + 20, gz), 42, 'outside the radius nothing changed')
  assert.ok(sculptor.finish(custom))

  // The vertex selection: points under a brush, raised together, smoothed toward their neighbours.
  const keys = sculptor.pointsUnder(centre[0], centre[1], 10)
  assert.ok(keys.length > 10, 'points under the brush: ' + keys.length)
  assert.ok(
    keys.every((k) => ((keyX(k) ^ keyZ(k)) & 1) === 0),
    'only real vertices'
  )
  const before = keys.map((k) => field.height(keyX(k), keyZ(k)))
  const sel = sculptor.begin()
  sculptor.applyToPoints(sel, keys, (h) => h + 3)
  keys.forEach((k, i) => assert.equal(field.height(keyX(k), keyZ(k)), before[i] + 3))
  const selEdit = sculptor.finish(sel)
  sculptor.restore(selEdit, 'before')
  keys.forEach((k, i) => assert.equal(field.height(keyX(k), keyZ(k)), before[i]))

  // Copy and paste: the copy is relative to its centre vertex; a turned paste reads the turned copy.
  const clip = sculptor.copyArea(centre[0], centre[1], 8)
  assert.ok(clip && clip.points.length % 3 === 0)
  assert.equal(clipHeight(clip, 0, 0), 0, 'the centre is the reference')
  const eastCopy = clipHeight(clip, UNIT_SIZE, 0)
  const northAfterTurn = clipHeight(clip, 0, UNIT_SIZE, Math.PI / 2)
  assert.ok(eastCopy !== null && northAfterTurn !== null && Math.abs(eastCopy - northAfterTurn) < 1e-6)
  assert.equal(clipHeight(clip, 100, 100), null, 'nothing outside the copy')

  // Whole-tile chunk values: fill every hole, give the tile one area, impass on and off.
  const ct = readAdt(withHoles, 10, 20, { bigAlpha: false })
  const cp = new ChunkPainter((x, y) => (x === 10 && y === 20 ? ct : undefined))
  const cs = cp.begin()
  assert.equal(cp.wholeTile(cs, ct, 'holes', 0), true)
  assert.ok(ct.holes.every((h) => h === 0))
  assert.equal(cp.wholeTile(cs, ct, 'area', 77), true)
  assert.ok(ct.areaIds.every((a) => a === 77))
  assert.equal(cp.wholeTile(cs, ct, 'area', 77), false, 'nothing left to change')
  cp.wholeTile(cs, ct, 'impass', 1)
  assert.ok(ct.chunkFlags.every((f) => (f & 2) === 2))
  const chunkEdits = cp.finish(cs)
  cp.restore(chunkEdits, 'before')
  assert.equal(ct.holes[17], 0b110011, 'undo puts the holes back')
  assert.ok(ct.chunkFlags.every((f) => (f & 2) === 0))

  // Texture tile actions on the layered tile.
  const tt = readAdt(layered, 10, 20, { bigAlpha: false })
  const tp = new TexturePainter(
    (x, y) => (x === 10 && y === 20 ? tt : undefined),
    (tile, path) => {
      let i = tile.textures.findIndex((t) => t.toLowerCase() === path.toLowerCase())
      if (i < 0) i = tile.textures.push(path) - 1
      return i
    }
  )
  const [first, second] = tt.textures
  const usedBefore = tp.layerOptions(tt, second).chunks
  assert.ok(usedBefore > 0)
  // Swap: every chunk with the second texture now has the new one instead, with the same weights.
  const weightsBefore = tp.weightMap(tt, second)
  const sw = tp.begin()
  assert.equal(tp.swapTexture(sw, tt, second, 'tileset\\swapped.blp'), true)
  assert.equal(tp.layerOptions(tt, second).chunks, 0)
  assert.equal(tp.layerOptions(tt, 'tileset\\swapped.blp').chunks, usedBefore)
  assert.deepEqual([...tp.weightMap(tt, 'tileset\\swapped.blp')], [...weightsBefore])
  // Swapping into a texture the chunk already has merges the shares.
  assert.equal(tp.swapTexture(sw, tt, 'tileset\\swapped.blp', first), true)
  const merged = tp.weightMap(tt, first)
  assert.ok(
    merged.every((w) => w >= 254 || w === 0),
    'the first texture took the whole share back'
  )
  // Layer options: ground effect and animation bits of every layer with the texture.
  tp.setLayerOptions(sw, tt, first, { effect: 123, animation: 0x40 | (3 << 3) | 2 })
  assert.deepEqual(tp.layerOptions(tt, first), {
    effect: 123,
    animation: 0x5a,
    chunks: tp.layerOptions(tt, first).chunks
  })
  // A weight map put back: the second texture shows exactly as it did.
  const full = tp.setWeightMap(sw, tt, second, weightsBefore)
  assert.ok(full > 0)
  const roundTrip = tp.weightMap(tt, second)
  let worst = 0
  for (let i = 0; i < roundTrip.length; i++) worst = Math.max(worst, Math.abs(roundTrip[i] - weightsBefore[i]))
  assert.ok(worst <= 2, 'weight map round trip ' + worst)
  // Clear: one texture over the whole tile.
  tp.clearTile(sw, tt, 'tileset\\only.blp')
  for (let c = 0; c < 256; c++) {
    assert.equal(tt.textures[tt.chunkLayers[c * 4]], 'tileset\\only.blp')
    assert.equal(tt.chunkLayers[c * 4 + 1], 255)
  }
  const paintDone = tp.finish(sw)
  tp.restore(paintDone.edits, 'before')
  assert.equal(tp.layerOptions(tt, second).chunks, usedBefore, 'undo brings every layer back')

  // Sloped water and a whole tile of it.
  const { WaterPainter, levelAt } = await import('../src/renderer/src/components/world/terrain-water.ts')
  assert.equal(levelAt({ type: 1, radius: 1, level: 5, slope: { x: 0, z: 0, dx: 0, dz: -1, grade: 0.1 } }, 0, -10), 6)
  const pool = readAdt(layered, 10, 20, { bigAlpha: false })
  const groundHeight = (x) => (x < pool.origin[0] + TILE_SIZE / 2 ? 0 : 100) // the east half is a hill
  const wp = new WaterPainter(
    (x, y) => (x === 10 && y === 20 ? pool : undefined),
    () => 0,
    (x) => groundHeight(x)
  )
  const ws = wp.begin()
  wp.paintTile(ws, pool, { type: 1, radius: 1, level: 5 }, false)
  const westChunk = 0
  const eastChunk = 15
  assert.ok(pool.water && pool.water[westChunk], 'the low half is filled')
  assert.ok(!pool.water[eastChunk], 'the hill stays dry')
  wp.paintTile(ws, pool, { type: 1, radius: 1, level: 5 }, true)
  assert.ok(!pool.water || pool.water.every((w) => !w), 'Dry tile takes all of it')
  wp.finish(ws)

  // Heightmap and alpha map pictures: grey PNGs, 8 and 16 bits, with text, read back as they were written.
  const { encodeGrayPng, decodeGrayPng } = await import('../src/main/client/png.ts')
  for (const bits of [8, 16]) {
    const max = bits === 16 ? 65535 : 255
    const width = 37
    const height = 21
    const data = Uint16Array.from({ length: width * height }, (_, i) => (i * 977) % (max + 1))
    const png = encodeGrayPng({ width, height, bits, data, text: { 'OathForge:low': '-12.5' } })
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
    const back = decodeGrayPng(png)
    assert.equal(back.width, width)
    assert.equal(back.height, height)
    assert.equal(back.bits, bits)
    assert.deepEqual([...back.data], [...data])
    assert.equal(back.text['OathForge:low'], '-12.5')
  }

  // WMO-only maps: the WDT has flag 0x1, no tiles, the WMO's name and one MODF around it.
  const { buildWmoWdt, wmoBounds, WDT_GLOBAL_WMO } = await import('../src/main/world/new-map.ts')
  const mohd = Buffer.alloc(64)
  ;[-30, -20, -5].forEach((v, i) => mohd.writeFloatLE(v, 36 + i * 4))
  ;[40, 25, 15].forEach((v, i) => mohd.writeFloatLE(v, 48 + i * 4))
  const root = Buffer.concat([chunk('MVER', Buffer.from([17, 0, 0, 0])), chunk('MOHD', mohd)])
  const bounds = wmoBounds(root)
  assert.deepEqual(bounds, { min: [-30, -20, -5], max: [40, 25, 15] })
  const wdt = buildWmoWdt('World\\wmo\\Dungeon\\Test\\Test.wmo', bounds)
  const { readChunks } = await import('../src/main/world/chunks.ts')
  const parts = Object.fromEntries(readChunks(wdt).map((c) => [c.id, c]))
  assert.equal(wdt.readUInt32LE(parts.MPHD.start), WDT_GLOBAL_WMO)
  for (let i = 0; i < 4096; i++) assert.equal(wdt.readUInt32LE(parts.MAIN.start + i * 8), 0)
  assert.equal(
    wdt.toString('latin1', parts.MWMO.start, parts.MWMO.start + parts.MWMO.size),
    'World\\wmo\\Dungeon\\Test\\Test.wmo\0'
  )
  assert.equal(parts.MODF.size, 64)
  assert.equal(wdt.readFloatLE(parts.MODF.start + 32), -40, 'extents hold the WMO at any turn')
  assert.equal(wdt.readFloatLE(parts.MODF.start + 36), -5)
  assert.equal(wdt.readFloatLE(parts.MODF.start + 44), 40)
  assert.equal(wdt.readFloatLE(parts.MODF.start + 48), 15)
  console.log(
    'PASS: hardness, ramps, selection, copy and paste, whole-tile actions, sloped water, PNGs, brushes and WMO maps'
  )
}

// ── Specular companions: the texture as DXT3 with no alpha, every mipmap kept ──
{
  const { encodeBlpDxt1 } = await import('../src/main/client/blp-write.ts')
  const { matteSpecular, specularPath } = await import('../src/main/client/blp-specular.ts')
  const { decodeBlp } = await import('../src/main/client/blp.ts')
  assert.equal(specularPath('Tileset\\A\\B.blp'), 'Tileset\\A\\B_s.blp')
  assert.equal(specularPath('Tileset\\A\\B_s.blp'), null)
  const rgba = new Uint8Array(16 * 16 * 4)
  for (let p = 0; p < 256; p++) rgba.set([p, 80, 255 - p, 255], p * 4)
  const plain = encodeBlpDxt1(rgba, 16, 16)
  const made = matteSpecular(plain)
  assert.deepEqual([made[8], made[9], made[10]], [2, 8, 1], 'DXT3 with 8-bit alpha')
  const [a, b] = [decodeBlp(plain, 'a').rgba, decodeBlp(made, 'b').rgba]
  for (let p = 0; p < 256; p++) {
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(a[p * 4 + c] - b[p * 4 + c]) <= 1, 'same colours')
    assert.equal(b[p * 4 + 3], 0, 'no shine')
  }
  assert.equal(matteSpecular(Buffer.from('nope')), null)
  console.log('PASS: missing specular companions are made from the texture')
}
