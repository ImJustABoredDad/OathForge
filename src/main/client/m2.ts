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

  constructor(
    private readonly data: Buffer,
    skin: Buffer,
    readonly path: string,
    animationNames: Map<number, string>,
    /** Reads ModelName<id>-<variation>.anim for sequences stored outside the model. */
    private readonly readAnim: (id: number, variation: number) => Buffer | null
  ) {
    if (data.toString('ascii', 0, 4) !== 'MD20') throw new Error(`${path} is not an M2 model.`)
    const version = data.readUInt32LE(4)
    if (version < 264 || version > 272)
      throw new Error(`${path}: M2 version ${version} is not supported (3.3.5 uses 264).`)

    const vertices = arr(data, 60)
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
    const tex = arr(data, 80)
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
      const o = seq.offset + i * SEQUENCE_SIZE
      const id = data.readUInt16LE(o)
      sequences.push({
        id,
        variation: data.readUInt16LE(o + 2),
        duration: data.readUInt32LE(o + 4),
        name: animationNames.get(id) ?? `Animation ${id}`
      })
      this.sequenceFlags.push(data.readUInt32LE(o + 12))
      this.aliases.push(data.readUInt16LE(o + 62))
    }

    const bones: M2Bone[] = []
    const boneArr = arr(data, 44)
    for (let i = 0; i < boneArr.count; i++) {
      const o = boneArr.offset + i * BONE_SIZE
      bones.push({
        parent: data.readInt16LE(o + 8),
        flags: data.readUInt32LE(o + 4),
        pivot: [data.readFloatLE(o + 76), data.readFloatLE(o + 80), data.readFloatLE(o + 84)]
      })
    }

    const globalLoops: number[] = []
    const loops = arr(data, 20)
    for (let i = 0; i < loops.count; i++) globalLoops.push(data.readUInt32LE(loops.offset + i * 4))

    const attachments: M2Attachment[] = []
    const att = arr(data, 240)
    for (let i = 0; i < att.count; i++) {
      const o = att.offset + i * 40
      attachments.push({
        id: data.readUInt32LE(o),
        bone: data.readUInt16LE(o + 4),
        position: [data.readFloatLE(o + 8), data.readFloatLE(o + 12), data.readFloatLE(o + 16)]
      })
    }

    // ── Skin: indices, submeshes, batches ──
    if (skin.toString('ascii', 0, 4) !== 'SKIN') throw new Error(`${path}: bad .skin file.`)
    const skinVerts = arr(skin, 4)
    const skinTris = arr(skin, 12)
    const lookup = new Uint16Array(skinVerts.count)
    for (let i = 0; i < skinVerts.count; i++) lookup[i] = skin.readUInt16LE(skinVerts.offset + i * 2)
    const indices = new Uint32Array(skinTris.count)
    for (let i = 0; i < skinTris.count; i++) indices[i] = lookup[skin.readUInt16LE(skinTris.offset + i * 2)] ?? 0

    const submeshes: M2Submesh[] = []
    const sub = arr(skin, 28)
    for (let i = 0; i < sub.count; i++) {
      const o = sub.offset + i * 48
      submeshes.push({
        id: skin.readUInt16LE(o),
        start: skin.readUInt16LE(o + 8) + (skin.readUInt16LE(o + 2) << 16),
        count: skin.readUInt16LE(o + 10)
      })
    }

    const u16s = (at: number): number[] => {
      const a = arr(data, at)
      return Array.from({ length: a.count }, (_, i) => data.readInt16LE(a.offset + i * 2))
    }
    const materials = arr(data, 112)
    const textureLookup = u16s(128)
    const texCoordLookup = u16s(136)
    const transparencyLookup = u16s(144)
    const uvAnimLookup = u16s(152)
    const weights = arr(data, 88)
    const colors = arr(data, 72)

    const batches: M2Batch[] = []
    const bat = arr(skin, 36)
    for (let i = 0; i < bat.count; i++) {
      const o = bat.offset + i * 24
      const colorIndex = skin.readInt16LE(o + 8)
      const materialIndex = skin.readUInt16LE(o + 10)
      const textureCount = skin.readUInt16LE(o + 14)
      const textureCombo = skin.readUInt16LE(o + 16)
      const texCoordCombo = skin.readUInt16LE(o + 18)
      const weightCombo = skin.readUInt16LE(o + 20)
      const uvCombo = skin.readUInt16LE(o + 22)
      const mat = materialIndex < materials.count ? materials.offset + materialIndex * 4 : -1
      let opacity = 1
      const weightIndex = transparencyLookup[weightCombo] ?? -1
      if (weightIndex >= 0 && weightIndex < weights.count) {
        opacity *= this.firstValue(weights.offset + weightIndex * TRACK_SIZE, 'short') ?? 1
      }
      if (colorIndex >= 0 && colorIndex < colors.count) {
        opacity *= this.firstValue(colors.offset + colorIndex * 40 + TRACK_SIZE, 'short') ?? 1
      }
      batches.push({
        submesh: skin.readUInt16LE(o + 4),
        texture: textureLookup[textureCombo] ?? -1,
        flags: mat >= 0 ? data.readUInt16LE(mat) : 0,
        blend: mat >= 0 ? data.readUInt16LE(mat + 2) : 0,
        opacity: Math.max(0, Math.min(1, opacity)),
        priority: skin.readInt8(o + 1),
        envMap: texCoordLookup[texCoordCombo] === -1,
        colorIndex: colorIndex < colors.count ? colorIndex : -1,
        weightIndex: weightIndex < weights.count ? weightIndex : -1,
        uvAnim: uvCombo === 0xffff ? -1 : (uvAnimLookup[uvCombo] ?? -1),
        ...(textureCount >= 2
          ? {
              texture2: textureLookup[textureCombo + 1] ?? -1,
              uvSet2: texCoordLookup[texCoordCombo + 1] ?? 0,
              uvAnim2: uvCombo === 0xffff ? -1 : (uvAnimLookup[uvCombo + 1] ?? -1),
              shader: skin.readUInt16LE(o + 2)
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
      particles: this.emitters(),
      animation: null,
      bounds: { min: box(160), max: box(172) }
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
    const emitterArr = arr(data, 296)
    const emitters: EmitterTracks[] = []
    for (let i = 0; i < emitterArr.count; i++) {
      const o = emitterArr.offset + i * EMITTER_SIZE
      const tracks: EmitterTracks = {}
      for (const [name, at, kind] of EMITTER_TRACKS) {
        const t = read(o + at, kind)
        if (t) tracks[name] = t
      }
      emitters.push(tracks)
    }
    const uvArr = arr(data, 96)
    const uv: BoneTracks[] = []
    for (let i = 0; i < uvArr.count; i++) {
      const o = uvArr.offset + i * UV_ANIM_SIZE
      const tracks: BoneTracks = {}
      const translation = read(o, 'vec3')
      const rotation = read(o + 20, 'quatf')
      const scale = read(o + 40, 'vec3')
      if (translation) tracks.translation = translation
      if (rotation) tracks.rotation = rotation
      if (scale) tracks.scale = scale
      uv.push(tracks)
    }
    const colorArr = arr(data, 72)
    const colors: ExtraTracks['colors'] = []
    for (let i = 0; i < colorArr.count; i++) {
      const o = colorArr.offset + i * COLOR_SIZE
      const color = read(o, 'vec3')
      const alpha = read(o + 20, 'short')
      colors.push({ ...(color ? { color } : {}), ...(alpha ? { alpha } : {}) })
    }
    const weightArr = arr(data, 88)
    const weights: (KeyTrack | undefined)[] = []
    for (let i = 0; i < weightArr.count; i++) weights.push(read(weightArr.offset + i * 20, 'short'))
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
      const o = list.offset + i * EMITTER_SIZE
      if (o + EMITTER_SIZE > d.length) break
      out.push({
        flags: d.readUInt32LE(o + 4),
        position: [d.readFloatLE(o + 8), d.readFloatLE(o + 12), d.readFloatLE(o + 16)],
        bone: d.readUInt16LE(o + 20),
        texture: d.readUInt16LE(o + 22),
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
   * A track of any value type. With sequence -1 only tracks on global sequences are read;
   * otherwise only the others, from `buffer` (the model or the sequence's .anim file).
   */
  private anyTrack(at: number, sequence: number, buffer: Buffer | null, kind: TrackKind): KeyTrack | undefined {
    const data = this.data
    const interpolation = data.readUInt16LE(at)
    const globalSequence = data.readInt16LE(at + 2)
    if (sequence < 0 !== globalSequence >= 0) return undefined
    const times = arr(data, at + 4)
    const values = arr(data, at + 12)
    const index = sequence < 0 ? 0 : sequence
    if (index >= times.count || index >= values.count) return undefined
    const source = globalSequence >= 0 ? data : buffer
    if (!source) return undefined
    const t = arr(data, times.offset + index * 8)
    const v = arr(data, values.offset + index * 8)
    if (!t.count || !v.count) return undefined
    if (t.offset + t.count * 4 > source.length) return undefined
    const { size, width } = KIND[kind]
    const keys = Math.min(t.count, v.count)
    const spline = interpolation >= 2 ? 3 : 1
    if (v.offset + keys * size * spline > source.length) return undefined
    const out: KeyTrack = {
      interpolation,
      globalSequence,
      times: new Uint32Array(keys),
      values: new Float32Array(keys * width)
    }
    for (let k = 0; k < keys; k++) {
      out.times[k] = source.readUInt32LE(t.offset + k * 4)
      const o = v.offset + k * size * spline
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
    const bones = arr(this.data, 44)
    let buffer: Buffer | null = this.data
    if (sequence >= 0 && !(this.sequenceFlags[sequence]! & SEQUENCE_IN_MODEL)) {
      const s = this.model?.sequences[sequence] ?? null
      buffer = s ? this.readAnim(s.id, s.variation) : null
    }
    const result: BoneTracks[] = []
    for (let i = 0; i < bones.count; i++) {
      const o = bones.offset + i * BONE_SIZE
      const tracks: BoneTracks = {}
      const translation = this.track(o + 16, sequence, buffer, 'vec3')
      const rotation = this.track(o + 36, sequence, buffer, 'quat')
      const scale = this.track(o + 56, sequence, buffer, 'vec3')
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
    const times = arr(data, at + 4)
    const values = arr(data, at + 12)
    const index = sequence < 0 ? 0 : sequence
    if (index >= times.count || index >= values.count) return undefined
    const source = globalSequence >= 0 || !external ? data : external
    if (!source) return undefined
    const t = arr(data, times.offset + index * 8)
    const v = arr(data, values.offset + index * 8)
    if (!t.count || !v.count) return undefined
    if (t.offset + t.count * 4 > source.length) return undefined

    const keys = Math.min(t.count, v.count)
    const stride = kind === 'quat' ? 4 : 3
    const elementSize = kind === 'quat' ? 8 : 12
    const spline = interpolation >= 2 ? 3 : 1 // hermite/bezier store value, in- and out-tangent
    if (v.offset + keys * elementSize * spline > source.length) return undefined
    const out: KeyTrack = {
      interpolation,
      globalSequence,
      times: new Uint32Array(keys),
      values: new Float32Array(keys * stride)
    }
    for (let k = 0; k < keys; k++) {
      out.times[k] = source.readUInt32LE(t.offset + k * 4)
      const o = v.offset + k * elementSize * spline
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
