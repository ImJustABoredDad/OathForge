import type {
  BoneTracks,
  EmitterTracks,
  ExtraTracks,
  KeyTrack,
  LifeCurve,
  M2Animation,
  M2Attachment,
  M2Batch,
  M2Bone,
  M2Model,
  M2Sequence,
  M2Submesh,
  M2Texture,
  ParticleEmitter
} from '@shared/model'

/**
 * Reads WotLK M2 models (version 264) and their .skin files: geometry, textures, render
 * batches, bones with their animation tracks, attachment points, particle emitters and the
 * animated colors, transparency and texture coordinates. Ribbons, lights and cameras are not read.
 *
 * Also reads the Burning Crusade's (260–263), which some custom patches still carry: the views
 * are inside the model (no .skin), every track has one timeline for all sequences, and some
 * records and header fields differ. Their particle emitters are left out.
 *
 * And Legion and later's (272–274), which retroports bring along still wrapped in chunks: the model is
 * the MD21 chunk, with the same header. The other chunks are not read, so textures need their names.
 */

const SEQUENCE_SIZE = 64
const BONE_SIZE = 88
const TRACK_SIZE = 20
const VERTEX_SIZE = 48
const EMITTER_SIZE = 476
const UV_ANIM_SIZE = 60
const COLOR_SIZE = 40

/** Value types of animation tracks. */
type TrackKind = 'vec3' | 'quat' | 'quatf' | 'float' | 'short' | 'byte'
const KIND: Record<TrackKind, { size: number; width: number }> = {
  vec3: { size: 12, width: 3 },
  quat: { size: 8, width: 4 },
  quatf: { size: 16, width: 4 },
  float: { size: 4, width: 1 },
  short: { size: 2, width: 1 },
  byte: { size: 1, width: 1 }
}

/** Emitter parameter tracks and where they are in a 476-byte M2Particle (3.3.5). */
const EMITTER_TRACKS: [keyof EmitterTracks, number, TrackKind][] = [
  ['speed', 0x34, 'float'],
  ['speedVariation', 0x48, 'float'],
  ['verticalRange', 0x5c, 'float'],
  ['horizontalRange', 0x70, 'float'],
  ['gravity', 0x84, 'float'],
  ['lifespan', 0x98, 'float'],
  ['emissionRate', 0xb0, 'float'],
  ['areaLength', 0xc8, 'float'],
  ['areaWidth', 0xdc, 'float'],
  ['zSource', 0xf0, 'float'],
  ['enabled', 0x1c8, 'byte']
]
const SEQUENCE_IN_MODEL = 0x20
const SEQUENCE_ALIAS = 0x40

/** Where the header's arrays are and how big the records that differ are, by format. */
const WOTLK = {
  bones: 44,
  vertices: 60,
  colors: 72,
  textures: 80,
  weights: 88,
  uvAnims: 96,
  materials: 112,
  textureLookup: 128,
  texCoordLookup: 136,
  transparencyLookup: 144,
  uvAnimLookup: 152,
  bounds: 160,
  attachments: 240,
  emitters: 296,
  sequenceSize: SEQUENCE_SIZE,
  sequenceFlags: 12,
  boneSize: BONE_SIZE,
  bonePivot: 76,
  attachmentSize: 40,
  trackSize: TRACK_SIZE
}
/** Burning Crusade: two more header arrays (playable animations, flipbooks) and the views in place. */
const TBC: typeof WOTLK = {
  bones: 52,
  vertices: 68,
  colors: 84,
  textures: 92,
  weights: 100,
  uvAnims: 116,
  materials: 132,
  textureLookup: 148,
  texCoordLookup: 156,
  transparencyLookup: 164,
  uvAnimLookup: 172,
  bounds: 180,
  attachments: 260,
  emitters: 316,
  sequenceSize: 68,
  sequenceFlags: 16,
  boneSize: 112,
  bonePivot: 100,
  attachmentSize: 48,
  trackSize: 28
}
const TBC_VIEWS = 76

/** A track's keys for one sequence: where their times and values start, and in which buffer. */
interface Keys {
  source: Buffer
  time: number
  value: number
  count: number
  /** Taken off every time (a shared timeline counts from the first sequence's start). */
  start: number
}

interface Arr {
  count: number
  offset: number
}

function arr(buf: Buffer, at: number): Arr {
  return { count: buf.readUInt32LE(at), offset: buf.readUInt32LE(at + 4) }
}

/** The parsed model, kept so animations can be read from it later. */
export class M2File {
  readonly model: M2Model
  private readonly sequenceFlags: number[] = []
  private readonly aliases: number[] = []
  /** A Burning Crusade model (see the top of the file). */
  private readonly old: boolean
  private readonly layout: typeof WOTLK
  private readonly emitterSize: number
  /** Old models: each sequence's part of the shared timeline. */
  private readonly spans: [number, number][] = []

  constructor(
    private data: Buffer,
    /** The .skin file; not needed (null) by a Burning Crusade model. */
    skin: Buffer | null,
    readonly path: string,
    animationNames: Map<number, string>,
    /** Reads ModelName<id>-<variation>.anim for sequences stored outside the model. */
    private readonly readAnim: (id: number, variation: number) => Buffer | null
  ) {
    // Chunked: everything, offsets included, is inside the MD21 chunk.
    if (data.toString('ascii', 0, 4) === 'MD21') this.data = data = data.subarray(8, 8 + data.readUInt32LE(4))
    if (data.toString('ascii', 0, 4) !== 'MD20') throw new Error(`${path} is not an M2 model.`)
    const version = data.readUInt32LE(4)
    if (version < 260 || version > 274)
      throw new Error(`${path}: M2 version ${version} is not supported (3.3.5 uses 264).`)
    this.old = version < 264
    // Cataclysm added 16 bytes to every particle emitter.
    this.emitterSize = version >= 272 ? EMITTER_SIZE + 16 : EMITTER_SIZE
    const layout = (this.layout = this.old ? TBC : WOTLK)

    const vertices = arr(data, layout.vertices)
    const n = vertices.count
    const positions = new Float32Array(n * 3)
    const normals = new Float32Array(n * 3)
    const uvs = new Float32Array(n * 2)
    const uvs2 = new Float32Array(n * 2)
    const boneIndices = new Uint8Array(n * 4)
    const boneWeights = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      const o = vertices.offset + i * VERTEX_SIZE
      for (let k = 0; k < 3; k++) {
        positions[i * 3 + k] = data.readFloatLE(o + k * 4)
        normals[i * 3 + k] = data.readFloatLE(o + 20 + k * 4)
      }
      for (let k = 0; k < 4; k++) {
        boneWeights[i * 4 + k] = data[o + 12 + k]!
        boneIndices[i * 4 + k] = data[o + 16 + k]!
      }
      uvs[i * 2] = data.readFloatLE(o + 32)
      uvs[i * 2 + 1] = data.readFloatLE(o + 36)
      uvs2[i * 2] = data.readFloatLE(o + 40)
      uvs2[i * 2 + 1] = data.readFloatLE(o + 44)
    }

    const textures: M2Texture[] = []
    const tex = arr(data, layout.textures)
    for (let i = 0; i < tex.count; i++) {
      const o = tex.offset + i * 16
      const name = arr(data, o + 8)
      textures.push({
        type: data.readUInt32LE(o),
        flags: data.readUInt32LE(o + 4),
        file: name.count ? data.toString('latin1', name.offset, name.offset + name.count).replace(/\0.*$/s, '') : ''
      })
    }

    const sequences: M2Sequence[] = []
    const seq = arr(data, 28)
    for (let i = 0; i < seq.count; i++) {
      const o = seq.offset + i * layout.sequenceSize
      const id = data.readUInt16LE(o)
      sequences.push({
        id,
        variation: data.readUInt16LE(o + 2),
        duration: this.old ? data.readUInt32LE(o + 8) - data.readUInt32LE(o + 4) : data.readUInt32LE(o + 4),
        name: animationNames.get(id) ?? `Animation ${id}`
      })
      const flags = data.readUInt32LE(o + layout.sequenceFlags)
      // Old models keep every sequence's keys in the model itself.
      this.sequenceFlags.push(this.old ? (flags | SEQUENCE_IN_MODEL) & ~SEQUENCE_ALIAS : flags)
      this.aliases.push(data.readUInt16LE(o + layout.sequenceSize - 2))
      if (this.old) this.spans.push([data.readUInt32LE(o + 4), data.readUInt32LE(o + 8)])
    }

    const bones: M2Bone[] = []
    const boneArr = arr(data, layout.bones)
    for (let i = 0; i < boneArr.count; i++) {
      const o = boneArr.offset + i * layout.boneSize
      bones.push({
        parent: data.readInt16LE(o + 8),
        flags: data.readUInt32LE(o + 4),
        pivot: [
          data.readFloatLE(o + layout.bonePivot),
          data.readFloatLE(o + layout.bonePivot + 4),
          data.readFloatLE(o + layout.bonePivot + 8)
        ]
      })
    }

    const globalLoops: number[] = []
    const loops = arr(data, 20)
    for (let i = 0; i < loops.count; i++) globalLoops.push(data.readUInt32LE(loops.offset + i * 4))

    const attachments: M2Attachment[] = []
    const att = arr(data, layout.attachments)
    for (let i = 0; i < att.count; i++) {
      const o = att.offset + i * layout.attachmentSize
      attachments.push({
        id: data.readUInt32LE(o),
        bone: data.readUInt16LE(o + 4),
        position: [data.readFloatLE(o + 8), data.readFloatLE(o + 12), data.readFloatLE(o + 16)]
      })
    }

    // ── Skin: indices, submeshes, batches ──
    // An old model's first view is in the model: the .skin header without its magic, offsets from the model's start.
    let at = 0
    if (this.old) {
      const views = arr(data, TBC_VIEWS)
      if (!views.count) throw new Error(`${path}: the model has no views.`)
      skin = data
      at = views.offset - 4
    } else if (skin?.toString('ascii', 0, 4) !== 'SKIN') throw new Error(`${path}: bad .skin file.`)
    const skinVerts = arr(skin!, at + 4)
    const skinTris = arr(skin!, at + 12)
    const lookup = new Uint16Array(skinVerts.count)
    for (let i = 0; i < skinVerts.count; i++) lookup[i] = skin!.readUInt16LE(skinVerts.offset + i * 2)
    const indices = new Uint32Array(skinTris.count)
    for (let i = 0; i < skinTris.count; i++) indices[i] = lookup[skin!.readUInt16LE(skinTris.offset + i * 2)] ?? 0

    const submeshes: M2Submesh[] = []
    const sub = arr(skin!, at + 28)
    for (let i = 0; i < sub.count; i++) {
      const o = sub.offset + i * 48
      submeshes.push({
        id: skin!.readUInt16LE(o),
        start: skin!.readUInt16LE(o + 8) + (skin!.readUInt16LE(o + 2) << 16),
        count: skin!.readUInt16LE(o + 10)
      })
    }

    const u16s = (at: number): number[] => {
      const a = arr(data, at)
      return Array.from({ length: a.count }, (_, i) => data.readInt16LE(a.offset + i * 2))
    }
    const materials = arr(data, layout.materials)
    const textureLookup = u16s(layout.textureLookup)
    const texCoordLookup = u16s(layout.texCoordLookup)
    const transparencyLookup = u16s(layout.transparencyLookup)
    const uvAnimLookup = u16s(layout.uvAnimLookup)
    const weights = arr(data, layout.weights)
    const colors = arr(data, layout.colors)

    const batches: M2Batch[] = []
    const bat = arr(skin!, at + 36)
    for (let i = 0; i < bat.count; i++) {
      const o = bat.offset + i * 24
      const colorIndex = skin!.readInt16LE(o + 8)
      const materialIndex = skin!.readUInt16LE(o + 10)
      const textureCount = skin!.readUInt16LE(o + 14)
      const textureCombo = skin!.readUInt16LE(o + 16)
      const texCoordCombo = skin!.readUInt16LE(o + 18)
      const weightCombo = skin!.readUInt16LE(o + 20)
      const uvCombo = skin!.readUInt16LE(o + 22)
      const mat = materialIndex < materials.count ? materials.offset + materialIndex * 4 : -1
      let opacity = 1
      const weightIndex = transparencyLookup[weightCombo] ?? -1
      if (weightIndex >= 0 && weightIndex < weights.count) {
        opacity *= this.firstValue(weights.offset + weightIndex * layout.trackSize, 'short') ?? 1
      }
      if (colorIndex >= 0 && colorIndex < colors.count) {
        opacity *= this.firstValue(colors.offset + colorIndex * layout.trackSize * 2 + layout.trackSize, 'short') ?? 1
      }
      batches.push({
        submesh: skin!.readUInt16LE(o + 4),
        texture: textureLookup[textureCombo] ?? -1,
        flags: mat >= 0 ? data.readUInt16LE(mat) : 0,
        blend: mat >= 0 ? data.readUInt16LE(mat + 2) : 0,
        opacity: Math.max(0, Math.min(1, opacity)),
        priority: skin!.readInt8(o + 1),
        envMap: texCoordLookup[texCoordCombo] === -1,
        colorIndex: colorIndex < colors.count ? colorIndex : -1,
        weightIndex: weightIndex < weights.count ? weightIndex : -1,
        uvAnim: uvCombo === 0xffff ? -1 : (uvAnimLookup[uvCombo] ?? -1),
        ...(textureCount >= 2
          ? {
              texture2: textureLookup[textureCombo + 1] ?? -1,
              uvSet2: texCoordLookup[texCoordCombo + 1] ?? 0,
              uvAnim2: uvCombo === 0xffff ? -1 : (uvAnimLookup[uvCombo + 1] ?? -1),
              shader: skin!.readUInt16LE(o + 2)
            }
          : {})
      })
    }

    const box = (at: number): [number, number, number] => [
      data.readFloatLE(at),
      data.readFloatLE(at + 4),
      data.readFloatLE(at + 8)
    ]

    this.model = {
      path,
      positions,
      normals,
      uvs,
      uvs2,
      boneIndices,
      boneWeights,
      indices,
      submeshes,
      batches,
      textures,
      bones,
      sequences,
      attachments,
      globalLoops,
      globalTracks: this.boneTracks(-1),
      particles: this.old ? [] : this.emitters(),
      animation: null,
      bounds: { min: box(layout.bounds), max: box(layout.bounds + 12) }
    }
    this.model.globalExtra = this.extraTracks(-1, this.data)
    const stand = sequences.findIndex((s) => s.id === 0)
    this.model.animation = sequences.length ? this.animation(stand >= 0 ? stand : 0) : null
  }

  /** Bone tracks of one sequence. Tracks on a global sequence are left out (see globalTracks). */
  animation(sequence: number): M2Animation | null {
    if (sequence < 0 || sequence >= this.model.sequences.length) return null
    // An alias plays another sequence's data.
    let source = sequence
    for (let guard = 0; this.sequenceFlags[source]! & SEQUENCE_ALIAS && guard < 8; guard++) {
      source = this.aliases[source]!
      if (source >= this.model.sequences.length) return null
    }
    return { sequence, bones: this.boneTracks(source), extra: this.extraTracks(source, this.sourceOf(source)) }
  }

  /** The buffer that holds a sequence's keys: the model, or its .anim file. */
  private sourceOf(sequence: number): Buffer | null {
    if (sequence < 0 || this.sequenceFlags[sequence]! & SEQUENCE_IN_MODEL) return this.data
    const s = this.model?.sequences[sequence] ?? null
    return s ? this.readAnim(s.id, s.variation) : null
  }

  /** Emitters, texture animations, colors and texture weights for a sequence (-1: global ones). */
  private extraTracks(sequence: number, buffer: Buffer | null): ExtraTracks {
    const data = this.data
    const read = (at: number, kind: TrackKind): KeyTrack | undefined => this.anyTrack(at, sequence, buffer, kind)
    const emitterArr = arr(data, this.layout.emitters)
    if (this.old) emitterArr.count = 0
    const emitters: EmitterTracks[] = []
    for (let i = 0; i < emitterArr.count; i++) {
      const o = emitterArr.offset + i * this.emitterSize
      const tracks: EmitterTracks = {}
      for (const [name, at, kind] of EMITTER_TRACKS) {
        const t = read(o + at, kind)
        if (t) tracks[name] = t
      }
      emitters.push(tracks)
    }
    const uvArr = arr(data, this.layout.uvAnims)
    const step = this.layout.trackSize
    const uv: BoneTracks[] = []
    for (let i = 0; i < uvArr.count; i++) {
      const o = uvArr.offset + i * step * (UV_ANIM_SIZE / TRACK_SIZE)
      const tracks: BoneTracks = {}
      const translation = read(o, 'vec3')
      const rotation = read(o + step, 'quatf')
      const scale = read(o + step * 2, 'vec3')
      if (translation) tracks.translation = translation
      if (rotation) tracks.rotation = rotation
      if (scale) tracks.scale = scale
      uv.push(tracks)
    }
    const colorArr = arr(data, this.layout.colors)
    const colors: ExtraTracks['colors'] = []
    for (let i = 0; i < colorArr.count; i++) {
      const o = colorArr.offset + i * step * (COLOR_SIZE / TRACK_SIZE)
      const color = read(o, 'vec3')
      const alpha = read(o + step, 'short')
      colors.push({ ...(color ? { color } : {}), ...(alpha ? { alpha } : {}) })
    }
    const weightArr = arr(data, this.layout.weights)
    const weights: (KeyTrack | undefined)[] = []
    for (let i = 0; i < weightArr.count; i++) weights.push(read(weightArr.offset + i * step, 'short'))
    return { emitters, uv, colors, weights }
  }

  /** The fixed part of every particle emitter. */
  private emitters(): ParticleEmitter[] {
    const d = this.data
    const list = arr(d, 296)
    const out: ParticleEmitter[] = []
    const curve = (at: number, kind: 'c3' | 'c2' | 'fixed' | 'u16'): LifeCurve => {
      const t = arr(d, at)
      const v = arr(d, at + 8)
      const width = kind === 'c3' ? 3 : kind === 'c2' ? 2 : 1
      const keys = Math.min(t.count, v.count)
      const times = new Float32Array(keys)
      const values = new Float32Array(keys * width)
      for (let k = 0; k < keys; k++) {
        times[k] = d.readInt16LE(t.offset + k * 2) / 32767
        for (let c = 0; c < width; c++) {
          if (kind === 'fixed') values[k] = d.readInt16LE(v.offset + k * 2) / 32767
          else if (kind === 'u16') values[k] = d.readUInt16LE(v.offset + k * 2)
          else values[k * width + c] = d.readFloatLE(v.offset + (k * width + c) * 4)
        }
      }
      return { times, values, width }
    }
    for (let i = 0; i < list.count; i++) {
      const o = list.offset + i * this.emitterSize
      if (o + this.emitterSize > d.length) break
      out.push({
        flags: d.readUInt32LE(o + 4),
        position: [d.readFloatLE(o + 8), d.readFloatLE(o + 12), d.readFloatLE(o + 16)],
        bone: d.readUInt16LE(o + 20),
        // Flag 0x10000000: three textures packed into the field, the first in its low 5 bits.
        texture: d.readUInt16LE(o + 22) & (d.readUInt32LE(o + 4) & 0x10000000 ? 0x1f : 0xffff),
        blend: d[o + 40],
        emitterType: d[o + 41],
        particleType: d[o + 44],
        headOrTail: d[o + 45],
        rows: Math.max(1, d.readUInt16LE(o + 48)),
        cols: Math.max(1, d.readUInt16LE(o + 50)),
        lifespanVary: d.readFloatLE(o + 0xac),
        rateVary: d.readFloatLE(o + 0xc4),
        color: curve(o + 0x104, 'c3'),
        alpha: curve(o + 0x114, 'fixed'),
        scale: curve(o + 0x124, 'c2'),
        scaleVary: d.readFloatLE(o + 0x134),
        headCell: curve(o + 0x13c, 'u16'),
        tailLength: d.readFloatLE(o + 0x15c),
        drag: d.readFloatLE(o + 0x174),
        baseSpin: d.readFloatLE(o + 0x178),
        baseSpinVary: d.readFloatLE(o + 0x17c),
        spin: d.readFloatLE(o + 0x180),
        spinVary: d.readFloatLE(o + 0x184),
        wind: [d.readFloatLE(o + 0x1a0), d.readFloatLE(o + 0x1a4), d.readFloatLE(o + 0x1a8)]
      })
    }
    return out
  }

  /**
   * Where a track's keys for a sequence are (-1: a global track's), or null when it has none. WotLK
   * has a list per sequence; older models one list, of which the sequence's time span is the part.
   */
  private keys(at: number, sequence: number, buffer: Buffer | null, stride: number): Keys | null {
    const data = this.data
    const global = data.readInt16LE(at + 2) >= 0
    let found: Keys
    if (this.old) {
      const t = arr(data, at + 12)
      const v = arr(data, at + 20)
      const all = Math.min(t.count, v.count)
      if (!all || t.offset + all * 4 > data.length) return null
      let first = 0
      let count = all
      const [start, end] = global || sequence < 0 ? [0, Infinity] : (this.spans[sequence] ?? [0, 0])
      if (end !== Infinity) {
        const time = (k: number): number => data.readUInt32LE(t.offset + k * 4)
        while (first < all && time(first) < start) first++
        count = 0
        while (first + count < all && time(first + count) <= end) count++
        // No key of its own: the one before holds.
        if (!count) {
          first = Math.max(0, first - 1)
          count = 1
        }
      }
      found = { source: data, time: t.offset + first * 4, value: v.offset + first * stride, count, start }
    } else {
      const times = arr(data, at + 4)
      const values = arr(data, at + 12)
      const index = sequence < 0 ? 0 : sequence
      if (index >= times.count || index >= values.count) return null
      const source = global ? data : buffer
      if (!source) return null
      const t = arr(data, times.offset + index * 8)
      const v = arr(data, values.offset + index * 8)
      if (!t.count || !v.count || t.offset + t.count * 4 > source.length) return null
      found = { source, time: t.offset, value: v.offset, count: Math.min(t.count, v.count), start: 0 }
    }
    return found.value + found.count * stride > found.source.length ? null : found
  }

  /**
   * A track of any value type. With sequence -1 only tracks on global sequences are read;
   * otherwise only the others, from `buffer` (the model or the sequence's .anim file).
   */
  private anyTrack(at: number, sequence: number, buffer: Buffer | null, kind: TrackKind): KeyTrack | undefined {
    const data = this.data
    const interpolation = data.readUInt16LE(at)
    const globalSequence = data.readInt16LE(at + 2)
    if (sequence < 0 !== globalSequence >= 0) return undefined
    const { size, width } = KIND[kind]
    const spline = interpolation >= 2 ? 3 : 1
    const found = this.keys(at, sequence, buffer, size * spline)
    if (!found) return undefined
    const { source, count: keys } = found
    const out: KeyTrack = {
      interpolation,
      globalSequence,
      times: new Uint32Array(keys),
      values: new Float32Array(keys * width)
    }
    for (let k = 0; k < keys; k++) {
      out.times[k] = Math.max(0, source.readUInt32LE(found.time + k * 4) - found.start)
      const o = found.value + k * size * spline
      for (let c = 0; c < width; c++) {
        out.values[k * width + c] =
          kind === 'quat'
            ? compressedQuat(source.readInt16LE(o + c * 2))
            : kind === 'short'
              ? source.readInt16LE(o) / 32767
              : kind === 'byte'
                ? source[o]
                : source.readFloatLE(o + c * 4)
      }
    }
    return out
  }

  /** Every bone's tracks for a sequence; -1 reads only the tracks on global sequences. */
  private boneTracks(sequence: number): BoneTracks[] {
    const bones = arr(this.data, this.layout.bones)
    let buffer: Buffer | null = this.data
    if (sequence >= 0 && !(this.sequenceFlags[sequence]! & SEQUENCE_IN_MODEL)) {
      const s = this.model?.sequences[sequence] ?? null
      buffer = s ? this.readAnim(s.id, s.variation) : null
    }
    const result: BoneTracks[] = []
    for (let i = 0; i < bones.count; i++) {
      const o = bones.offset + i * this.layout.boneSize
      const tracks: BoneTracks = {}
      const translation = this.track(o + 16, sequence, buffer, 'vec3')
      const rotation = this.track(o + 16 + this.layout.trackSize, sequence, buffer, 'quat')
      const scale = this.track(o + 16 + this.layout.trackSize * 2, sequence, buffer, 'vec3')
      if (translation) tracks.translation = translation
      if (rotation) tracks.rotation = rotation
      if (scale) tracks.scale = scale
      result.push(tracks)
    }
    return result
  }

  private track(at: number, sequence: number, external: Buffer | null, kind: 'vec3' | 'quat'): KeyTrack | undefined {
    const data = this.data
    const interpolation = data.readUInt16LE(at)
    const globalSequence = data.readInt16LE(at + 2)
    // Global tracks belong to globalTracks only; sequence tracks skip them.
    if (sequence < 0 !== globalSequence >= 0) return undefined
    const stride = kind === 'quat' ? 4 : 3
    const elementSize = kind === 'quat' ? 8 : 12
    const spline = interpolation >= 2 ? 3 : 1 // hermite/bezier store value, in- and out-tangent
    const found = this.keys(at, sequence, external, elementSize * spline)
    if (!found) return undefined
    const { source, count: keys } = found
    const out: KeyTrack = {
      interpolation,
      globalSequence,
      times: new Uint32Array(keys),
      values: new Float32Array(keys * stride)
    }
    for (let k = 0; k < keys; k++) {
      out.times[k] = Math.max(0, source.readUInt32LE(found.time + k * 4) - found.start)
      const o = found.value + k * elementSize * spline
      if (kind === 'quat') {
        for (let c = 0; c < 4; c++) out.values[k * 4 + c] = compressedQuat(source.readInt16LE(o + c * 2))
      } else {
        for (let c = 0; c < 3; c++) out.values[k * 3 + c] = source.readFloatLE(o + c * 4)
      }
    }
    return out
  }

  /** The first key of a fixed16 or float track (texture weight, color alpha), for a still image. */
  private firstValue(at: number, kind: 'short' | 'float'): number | null {
    const data = this.data
    if (this.old) {
      const all = arr(data, at + 20)
      if (!all.count || all.offset + 4 > data.length) return null
      return kind === 'short' ? data.readInt16LE(all.offset) / 32767 : data.readFloatLE(all.offset)
    }
    const values = arr(data, at + 12)
    for (let s = 0; s < values.count; s++) {
      const v = arr(data, values.offset + s * 8)
      if (!v.count || v.offset + 4 > data.length) continue
      return kind === 'short' ? data.readInt16LE(v.offset) / 32767 : data.readFloatLE(v.offset)
    }
    return null
  }
}

function compressedQuat(value: number): number {
  return (value < 0 ? value + 32768 : value - 32767) / 32767
}
