import { Matrix3, Quaternion, Vector3, type BufferGeometry, type DataTexture, type ShaderMaterial } from 'three'
import type { BoneTracks, ExtraTracks, KeyTrack, M2Batch, M2Model } from '@shared/model'
import { Skeleton, skin, vertexBillboards } from '../model-view/skeleton'
import { sample, sequenceTime, trackTime } from '../model-view/tracks'

/**
 * Animation of world models. Every instance of a model plays the same pose at the same moment,
 * so the pose is worked out once per model (not per instance) about 30 times a second, and the
 * shared geometry is updated in place. Batches animate their texture coordinates, tint and
 * opacity through the material's uniforms.
 */

/** Models animate 30 times a second, whatever the frame rate. */
const STEP_MS = 1000 / 30

/** Per vertex billboard data the world shader reads (see vertexBillboards). */
export interface BillboardAttributes {
  modes: Float32Array
  pivots: Float32Array
}

export interface AnimatedBatch {
  batch: M2Batch
  material: ShaderMaterial
}

/** One of a model's extra tracks: the playing animation's, else the global one's. */
function extra<T>(model: M2Model, pick: (e: ExtraTracks) => T | undefined): T | undefined {
  return (
    (model.animation?.extra ? pick(model.animation.extra) : undefined) ??
    (model.globalExtra ? pick(model.globalExtra) : undefined)
  )
}

function uvTracks(model: M2Model, index: number): BoneTracks {
  const out: BoneTracks = {}
  for (const key of ['translation', 'rotation', 'scale'] as const) {
    const track = extra(model, (e) => e.uv[index]?.[key])
    if (track) out[key] = track
  }
  return out
}

/** A track's value when it never changes (every key the same), else null. */
function constantValue(track: KeyTrack, width: number): number[] | null {
  const v = track.values
  if (v.length < width) return null
  const first = Array.from(v.subarray(0, width))
  for (let k = width; k < v.length; k++) if (Math.abs(v[k]! - first[k % width]!) > 1e-4) return null
  return first
}

const UV_IDENTITY = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const

/**
 * Whether a batch has animated texture coordinates, colour, or transparency. Tracks that hold
 * one value throughout (most models have a transparency track that's always 1) don't count:
 * their value is baked in (see staticLook).
 */
export function animates(model: M2Model, b: M2Batch): boolean {
  if ((b.uvAnim ?? -1) >= 0) {
    const uv = uvTracks(model, b.uvAnim!)
    for (const key of ['translation', 'rotation', 'scale'] as const) {
      const track = uv[key]
      if (!track) continue
      const identity = UV_IDENTITY[key]
      const value = constantValue(track, identity.length)
      if (!value || value.some((x, i) => Math.abs(x - identity[i]!) > 1e-4)) return true
    }
  }
  if ((b.colorIndex ?? -1) >= 0) {
    const color = extra(model, (e) => e.colors[b.colorIndex!]?.color)
    if (color && !constantValue(color, 3)) return true
    const alpha = extra(model, (e) => e.colors[b.colorIndex!]?.alpha)
    if (alpha && !constantValue(alpha, 1)) return true
  }
  const weight = (b.weightIndex ?? -1) >= 0 ? extra(model, (e) => e.weights[b.weightIndex!]) : undefined
  return !!weight && !constantValue(weight, 1)
}

/** Sets a still batch's material to its look (see staticLook). */
export function applyLook(material: ShaderMaterial, look: { tint: [number, number, number]; opacity: number }): void {
  ;(material.uniforms.uTint!.value as Vector3).set(look.tint[0], look.tint[1], look.tint[2])
  material.uniforms.uOpacity!.value = look.opacity
}

/** The tint and opacity of a batch that doesn't animate: its constant tracks applied. */
export function staticLook(model: M2Model, b: M2Batch): { tint: [number, number, number]; opacity: number } {
  let tint: [number, number, number] = [1, 1, 1]
  let alpha = 1
  if ((b.colorIndex ?? -1) >= 0) {
    const color = extra(model, (e) => e.colors[b.colorIndex!]?.color)
    const c = color ? constantValue(color, 3) : null
    if (c) tint = [c[0]!, c[1]!, c[2]!]
    const a = extra(model, (e) => e.colors[b.colorIndex!]?.alpha)
    alpha *= (a ? constantValue(a, 1)?.[0] : undefined) ?? 1
  }
  if ((b.weightIndex ?? -1) >= 0) {
    const w = extra(model, (e) => e.weights[b.weightIndex!])
    alpha *= (w ? constantValue(w, 1)?.[0] : undefined) ?? 1
  }
  return { tint, opacity: Math.max(0, Math.min(1, b.opacity * alpha)) }
}

/** Poses one model and animates its batches. Shared by every instance of the model. */
export class ModelAnimator {
  readonly skeleton: Skeleton | null
  private readonly batches: AnimatedBatch[]
  private start = performance.now()
  private last = -Infinity
  private readonly uvMatrix = new Matrix3()
  private readonly quat = new Quaternion()
  private readonly axis = new Vector3()

  /**
   * `positions` and `normals` are the arrays the geometry draws from; posing writes into them.
   * Only the batches that animate are kept.
   */
  constructor(
    private readonly model: M2Model,
    private readonly geometry: BufferGeometry,
    private readonly positions: Float32Array,
    private readonly normals: Float32Array,
    batches: AnimatedBatch[],
    /** The model's billboard attributes; their pivots move with the pose. */
    private readonly billboards: BillboardAttributes | null = null,
    /** The vertices the drawn batches use (the others are never seen, so not posed). */
    private readonly used?: Uint32Array,
    /** Set when the shader skins the model: the pose goes here (a row per bone) instead of the vertices. */
    private readonly bones: DataTexture | null = null,
    /**
     * Copies of vertices (pairs: source, copy) made for batches sharing them with different
     * textures; posing on the CPU fills the copies from their sources.
     */
    private readonly copies: Uint32Array | null = null
  ) {
    this.skeleton = model.bones.length ? new Skeleton(model) : null
    this.skeleton?.setAnimation(model.animation)
    this.batches = batches.filter((a) => animates(model, a.batch))
  }

  /** Whether anything moves: bones with keys, or batch tracks. */
  get animated(): boolean {
    return !!this.skeleton?.animated || this.batches.length > 0
  }

  /** Plays from the beginning again. */
  restart(): void {
    this.start = performance.now()
    this.last = -Infinity
  }

  /** Poses the model if its step is due (`step` ms: longer for models small on screen). Returns true when it did something. */
  update(now: number, step = STEP_MS): boolean {
    if (!this.animated || now - this.last < step) return false
    this.last = now
    const elapsed = now - this.start
    const model = this.model
    if (this.skeleton?.animated) {
      this.skeleton.update(elapsed, elapsed)
      if (this.bones) {
        const data = this.bones.image.data as Float32Array
        const mats = this.skeleton.matrices
        for (let i = 0; i < mats.length; i++) data.set(mats[i]!.elements, i * 16)
        this.bones.needsUpdate = true
      } else {
        skin(model, this.skeleton.matrices, this.positions, this.normals, this.used)
        if (this.billboards) vertexBillboards(model, this.skeleton, this.billboards.modes, this.billboards.pivots)
        const copies = this.copies
        if (copies) {
          const p = this.positions
          const n = this.normals
          const pivots = this.billboards?.pivots
          for (let k = 0; k < copies.length; k += 2) {
            const s = copies[k]! * 3
            const d = copies[k + 1]! * 3
            p[d] = p[s]!
            p[d + 1] = p[s + 1]!
            p[d + 2] = p[s + 2]!
            n[d] = n[s]!
            n[d + 1] = n[s + 1]!
            n[d + 2] = n[s + 2]!
            if (pivots) {
              pivots[d] = pivots[s]!
              pivots[d + 1] = pivots[s + 1]!
              pivots[d + 2] = pivots[s + 2]!
            }
          }
        }
        this.geometry.attributes.position!.needsUpdate = true
        this.geometry.attributes.normal!.needsUpdate = true
        if (this.billboards) this.geometry.attributes.billboardPivot!.needsUpdate = true
      }
    }
    if (this.batches.length) {
      const time = sequenceTime(model, model.animation, elapsed)
      const at = (track: KeyTrack): number => trackTime(model, track, time, elapsed)
      for (const a of this.batches) this.animateBatch(a, at)
    }
    return true
  }

  private animateBatch(a: AnimatedBatch, at: (track: KeyTrack) => number): void {
    const { batch: b, material } = a
    const model = this.model
    let alpha = 1
    if ((b.colorIndex ?? -1) >= 0) {
      const color = extra(model, (e) => e.colors[b.colorIndex!]?.color)
      if (color) {
        const t = at(color)
        ;(material.uniforms.uTint!.value as Vector3).set(sample(color, t, 0), sample(color, t, 1), sample(color, t, 2))
      }
      const alphaTrack = extra(model, (e) => e.colors[b.colorIndex!]?.alpha)
      if (alphaTrack) alpha *= sample(alphaTrack, at(alphaTrack))
    }
    if ((b.weightIndex ?? -1) >= 0) {
      const weight = extra(model, (e) => e.weights[b.weightIndex!])
      if (weight) alpha *= sample(weight, at(weight))
    }
    material.uniforms.uOpacity!.value = Math.max(0, Math.min(1, b.opacity * alpha))
    if ((b.uvAnim ?? -1) >= 0) {
      this.textureMatrix(uvTracks(model, b.uvAnim!), at)
      material.uniforms.uUv!.value.copy(this.uvMatrix)
    }
  }

  /** The texture matrix for one set of texture coordinate tracks: T(t) · T(0.5) · R · S · T(−0.5). */
  private textureMatrix(tr: BoneTracks, at: (track: KeyTrack) => number): void {
    let tx = 0
    let ty = 0
    let sx = 1
    let sy = 1
    let angle = 0
    if (tr.translation) {
      const t = at(tr.translation)
      tx = sample(tr.translation, t, 0)
      ty = sample(tr.translation, t, 1)
    }
    if (tr.scale) {
      const t = at(tr.scale)
      sx = sample(tr.scale, t, 0)
      sy = sample(tr.scale, t, 1)
    }
    if (tr.rotation) {
      const r = tr.rotation
      const t = at(r)
      this.quat.set(sample(r, t, 0), sample(r, t, 1), sample(r, t, 2), sample(r, t, 3)).normalize()
      this.axis.set(1, 0, 0).applyQuaternion(this.quat)
      angle = Math.atan2(this.axis.y, this.axis.x)
    }
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    this.uvMatrix.set(
      c * sx,
      -s * sy,
      0.5 + tx - 0.5 * (c * sx - s * sy),
      s * sx,
      c * sy,
      0.5 + ty - 0.5 * (s * sx + c * sy),
      0,
      0,
      1
    )
  }
}
