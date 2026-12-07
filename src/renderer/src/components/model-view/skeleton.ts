import { Matrix4, Quaternion, Vector3 } from 'three'
import type { BoneTracks, KeyTrack, M2Animation, M2Model } from '@shared/model'

/**
 * Billboard bones (M2Bone flags) turn to face the camera, whatever their parents do: spherical
 * ones fully, cylindrical ones only about one axis. Mage portals, flames and glows are made this
 * way. Models face +X, so a billboard turns its X axis to the camera.
 */
export const BILLBOARD_NONE = 0
export const BILLBOARD_SPHERICAL = 1
export const BILLBOARD_LOCK_X = 2
export const BILLBOARD_LOCK_Y = 3
export const BILLBOARD_LOCK_Z = 4

export function billboardOf(flags: number): number {
  if (flags & 0x8) return BILLBOARD_SPHERICAL
  if (flags & 0x10) return BILLBOARD_LOCK_X
  if (flags & 0x20) return BILLBOARD_LOCK_Y
  if (flags & 0x40) return BILLBOARD_LOCK_Z
  return BILLBOARD_NONE
}

/** Per bone: the nearest billboard bone among it and its parents (-1: none). */
export function billboardBones(model: M2Model): Int16Array {
  const out = new Int16Array(model.bones.length).fill(-2)
  const find = (i: number, depth: number): number => {
    if (out[i] !== -2) return out[i]!
    const bone = model.bones[i]!
    let b = -1
    if (billboardOf(bone.flags) !== BILLBOARD_NONE) b = i
    else if (bone.parent >= 0 && bone.parent < model.bones.length && depth < 256) b = find(bone.parent, depth + 1)
    out[i] = b
    return b
  }
  for (let i = 0; i < model.bones.length; i++) find(i, 0)
  return out
}

/**
 * The turn that makes a billboard face the eye: its columns are the bone's new X, Y and Z axes.
 * `to` points from the bone's pivot to the eye and `up` is the camera's up, both in model space.
 * The same maths is in the world shader (materials.ts).
 */
export function billboardRotation(mode: number, to: Vector3, up: Vector3, out: Matrix4): Matrix4 {
  const x = new Vector3()
  const y = new Vector3()
  const z = new Vector3()
  if (mode === BILLBOARD_SPHERICAL) {
    x.copy(to).normalize()
    y.crossVectors(up, x).normalize()
    z.crossVectors(x, y)
  } else if (mode === BILLBOARD_LOCK_X) {
    // X stays; the bone turns about it so its Z points as near the eye as it can.
    x.set(1, 0, 0)
    z.set(0, to.y, to.z).normalize()
    y.crossVectors(z, x)
  } else if (mode === BILLBOARD_LOCK_Y) {
    y.set(0, 1, 0)
    x.set(to.x, 0, to.z).normalize()
    z.crossVectors(x, y)
  } else {
    z.set(0, 0, 1)
    x.set(to.x, to.y, 0).normalize()
    y.crossVectors(z, x)
  }
  if (!Number.isFinite(x.x + x.y + x.z + y.x + y.y + y.z + z.x + z.y + z.z) || y.lengthSq() < 0.5) return out.identity()
  return out.makeBasis(x, y, z)
}

/**
 * Plays an M2 animation: works out every bone's matrix for a moment in time and moves
 * the vertices with them (skinning on the CPU; models have a few thousand vertices).
 *
 * Billboard bones are left unturned here (their parents' turn taken out, their pivot where the
 * pose puts it), because which way they face depends on the camera: faceCamera turns them for
 * one view (the model viewer), and the world shader turns them per instance.
 */
export class Skeleton {
  /** Bone matrices in model space, 16 floats each. */
  readonly matrices: Matrix4[]
  private animation: M2Animation | null = null
  private duration = 0
  private readonly done: Uint8Array
  private readonly t = new Vector3()
  private readonly s = new Vector3()
  private readonly q = new Quaternion()
  private readonly local = new Matrix4()
  private readonly temp = new Matrix4()
  private readonly tmpQuat = new Quaternion()
  /** False when nothing moves (most items): skinning runs once. */
  animated = false
  /** Per bone: its billboard bone (itself or a parent), or -1. */
  readonly billboards: Int16Array
  /** Whether any bone is a billboard. */
  readonly hasBillboards: boolean
  /** Billboard bones' pivots where the pose puts them (model space); unused for the others. */
  readonly pivots: Vector3[]

  constructor(private readonly model: M2Model) {
    this.matrices = model.bones.map(() => new Matrix4())
    this.done = new Uint8Array(model.bones.length)
    this.billboards = billboardBones(model)
    this.hasBillboards = this.billboards.some((b) => b >= 0)
    this.pivots = model.bones.map((b) => new Vector3(...b.pivot))
  }

  setAnimation(animation: M2Animation | null): void {
    this.animation = animation
    this.duration = animation ? (this.model.sequences[animation.sequence]?.duration ?? 0) : 0
    const hasKeys = (tracks: BoneTracks[] | undefined): boolean =>
      !!tracks?.some((b) => [b.translation, b.rotation, b.scale].some((t) => t && t.times.length > 1))
    this.animated = hasKeys(animation?.bones) || hasKeys(this.model.globalTracks)
  }

  /** `time` in ms since the animation started; `global` in ms since the model was shown. */
  update(time: number, global: number): void {
    const localTime = this.duration > 0 ? time % this.duration : 0
    this.done.fill(0)
    for (let i = 0; i < this.model.bones.length; i++) this.bone(i, localTime, global, 0)
  }

  private bone(i: number, time: number, global: number, depth: number): Matrix4 {
    const m = this.matrices[i]!
    if (this.done[i]) return m
    const bone = this.model.bones[i]!
    const tracks = this.animation?.bones[i]
    const globalTracks = this.model.globalTracks[i]
    const pick = (key: keyof BoneTracks): KeyTrack | undefined => tracks?.[key] ?? globalTracks?.[key]

    const translation = pick('translation')
    const rotation = pick('rotation')
    const scale = pick('scale')
    const [px, py, pz] = bone.pivot
    if (translation || rotation || scale) {
      if (translation) this.sampleVec(translation, this.timeFor(translation, time, global), this.t)
      else this.t.set(0, 0, 0)
      if (rotation) this.sampleQuat(rotation, this.timeFor(rotation, time, global), this.q)
      else this.q.identity()
      if (scale) this.sampleVec(scale, this.timeFor(scale, time, global), this.s)
      else this.s.set(1, 1, 1)
      // pivot · translation · rotation · scale · -pivot
      this.local.compose(this.t.set(this.t.x + px, this.t.y + py, this.t.z + pz), this.q, this.s)
      this.local.multiply(this.temp.makeTranslation(-px, -py, -pz))
    } else {
      this.local.identity()
    }
    if (bone.parent >= 0 && bone.parent < this.model.bones.length && depth < 256) {
      m.multiplyMatrices(this.bone(bone.parent, time, global, depth + 1), this.local)
    } else {
      m.copy(this.local)
    }
    if (this.billboards[i] === i) {
      // Keep where the pivot went and the scale, drop the turn: T(pivot') · S · T(−pivot).
      const at = this.pivots[i]!.set(px, py, pz).applyMatrix4(m)
      const e = m.elements
      const sx = Math.hypot(e[0]!, e[1]!, e[2]!)
      const sy = Math.hypot(e[4]!, e[5]!, e[6]!)
      const sz = Math.hypot(e[8]!, e[9]!, e[10]!)
      m.makeScale(sx, sy, sz)
      m.premultiply(this.temp.makeTranslation(at.x, at.y, at.z))
      m.multiply(this.temp.makeTranslation(-px, -py, -pz))
    }
    this.done[i] = 1
    return m
  }

  private timeFor(track: KeyTrack, time: number, global: number): number {
    if (track.globalSequence < 0) return time
    const loop = this.model.globalLoops[track.globalSequence] ?? 0
    return loop > 0 ? global % loop : global
  }

  private keyIndex(track: KeyTrack, time: number): number {
    const times = track.times
    let lo = 0
    let hi = times.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (times[mid]! <= time) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  private sampleVec(track: KeyTrack, time: number, out: Vector3): void {
    const v = track.values
    const n = track.times.length
    if (n === 1 || time <= track.times[0]!) return void out.set(v[0]!, v[1]!, v[2]!)
    const k = this.keyIndex(track, time)
    if (k >= n - 1 || track.interpolation === 0) return void out.set(v[k * 3]!, v[k * 3 + 1]!, v[k * 3 + 2]!)
    const t0 = track.times[k]!
    const t1 = track.times[k + 1]!
    const f = t1 > t0 ? (time - t0) / (t1 - t0) : 0
    out.set(
      v[k * 3]! + (v[k * 3 + 3]! - v[k * 3]!) * f,
      v[k * 3 + 1]! + (v[k * 3 + 4]! - v[k * 3 + 1]!) * f,
      v[k * 3 + 2]! + (v[k * 3 + 5]! - v[k * 3 + 2]!) * f
    )
  }

  private sampleQuat(track: KeyTrack, time: number, out: Quaternion): void {
    const v = track.values
    const n = track.times.length
    const k = n === 1 || time <= track.times[0]! ? 0 : this.keyIndex(track, time)
    out.set(v[k * 4]!, v[k * 4 + 1]!, v[k * 4 + 2]!, v[k * 4 + 3]!)
    if (n > 1 && k < n - 1 && time > track.times[0]! && track.interpolation !== 0) {
      const t0 = track.times[k]!
      const t1 = track.times[k + 1]!
      const f = t1 > t0 ? (time - t0) / (t1 - t0) : 0
      this.tmpQuat.set(v[k * 4 + 4]!, v[k * 4 + 5]!, v[k * 4 + 6]!, v[k * 4 + 7]!)
      out.slerp(this.tmpQuat, f)
    }
    out.normalize()
  }
}

/**
 * The skeleton's matrices with its billboards turned to face `eye` (`up` is the camera's up;
 * both in model space), written into `out`. Without billboards: the skeleton's own matrices.
 */
export function faceCamera(skeleton: Skeleton, model: M2Model, eye: Vector3, up: Vector3, out: Matrix4[]): Matrix4[] {
  if (!skeleton.hasBillboards) return skeleton.matrices
  const turn = new Matrix4()
  const step = new Matrix4()
  const to = new Vector3()
  const turns = new Map<number, Matrix4>()
  const mats = skeleton.matrices
  for (let i = 0; i < mats.length; i++) {
    const target = (out[i] ??= new Matrix4())
    const b = skeleton.billboards[i]!
    if (b < 0) {
      target.copy(mats[i]!)
      continue
    }
    let around = turns.get(b)
    if (!around) {
      const p = skeleton.pivots[b]!
      billboardRotation(billboardOf(model.bones[b]!.flags), to.subVectors(eye, p), up, turn)
      // T(p) · R · T(−p): turn about the posed pivot.
      around = new Matrix4()
        .makeTranslation(p.x, p.y, p.z)
        .multiply(turn)
        .multiply(step.makeTranslation(-p.x, -p.y, -p.z))
      turns.set(b, around)
    }
    target.multiplyMatrices(around, mats[i]!)
  }
  out.length = mats.length
  return out
}

/**
 * Per vertex, the billboard its main bone hangs from: its mode (0: none) and posed pivot, for
 * the world shader, which turns those vertices to face the camera per instance.
 */
export function vertexBillboards(model: M2Model, skeleton: Skeleton, modes: Float32Array, pivots: Float32Array): void {
  const idx = model.boneIndices
  const wts = model.boneWeights
  const count = model.positions.length / 3
  for (let i = 0; i < count; i++) {
    let best = -1
    let weight = 0
    for (let k = 0; k < 4; k++) {
      const w = wts[i * 4 + k]!
      if (w > weight) {
        weight = w
        best = idx[i * 4 + k]!
      }
    }
    const b = best >= 0 && best < skeleton.billboards.length ? skeleton.billboards[best]! : -1
    if (b < 0) {
      modes[i] = 0
      continue
    }
    modes[i] = billboardOf(model.bones[b]!.flags)
    const p = skeleton.pivots[b]!
    pivots[i * 3] = p.x
    pivots[i * 3 + 1] = p.y
    pivots[i * 3 + 2] = p.z
  }
}

/**
 * Moves vertices by their bones: out = Σ weight × bone matrix × vertex. `only`: just these
 * vertices (the ones drawn; character models hold every hair style and armour shape).
 */
export function skin(
  model: M2Model,
  mats: Matrix4[],
  positions: Float32Array,
  normals: Float32Array,
  only?: Uint32Array
): void {
  const src = model.positions
  const srcN = model.normals
  const idx = model.boneIndices
  const wts = model.boneWeights
  const count = only ? only.length : src.length / 3
  const hasBones = mats.length > 0
  for (let v = 0; v < count; v++) {
    const i = only ? only[v]! : v
    const x = src[i * 3]!
    const y = src[i * 3 + 1]!
    const z = src[i * 3 + 2]!
    const nx = srcN[i * 3]!
    const ny = srcN[i * 3 + 1]!
    const nz = srcN[i * 3 + 2]!
    let ox = 0
    let oy = 0
    let oz = 0
    let onx = 0
    let ony = 0
    let onz = 0
    let total = 0
    if (hasBones) {
      for (let b = 0; b < 4; b++) {
        const w = wts[i * 4 + b]!
        if (!w) continue
        const m = mats[idx[i * 4 + b]!]
        if (!m) continue
        const e = m.elements
        const f = w / 255
        ox += (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) * f
        oy += (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) * f
        oz += (e[2]! * x + e[6]! * y + e[10]! * z + e[14]!) * f
        onx += (e[0]! * nx + e[4]! * ny + e[8]! * nz) * f
        ony += (e[1]! * nx + e[5]! * ny + e[9]! * nz) * f
        onz += (e[2]! * nx + e[6]! * ny + e[10]! * nz) * f
        total += f
      }
    }
    if (total < 0.001) {
      ox = x
      oy = y
      oz = z
      onx = nx
      ony = ny
      onz = nz
    }
    positions[i * 3] = ox
    positions[i * 3 + 1] = oy
    positions[i * 3 + 2] = oz
    const len = Math.hypot(onx, ony, onz) || 1
    normals[i * 3] = onx / len
    normals[i * 3 + 1] = ony / len
    normals[i * 3 + 2] = onz / len
  }
}
