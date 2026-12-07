import type { KeyTrack, LifeCurve, M2Animation, M2Model } from '@shared/model'

/**
 * Sampling of M2 animation tracks other than bones (particle parameters, colors,
 * transparency, texture animation) and of particle life curves.
 */

/** Milliseconds into the track: the animation's clock, or its global sequence's. */
export function trackTime(model: M2Model, track: KeyTrack, time: number, global: number): number {
  if (track.globalSequence < 0) return time
  const loop = model.globalLoops[track.globalSequence] ?? 0
  return loop > 0 ? global % loop : global
}

function keyIndex(times: Uint32Array, time: number): number {
  let lo = 0
  let hi = times.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid]! <= time) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Component `c` of a track at `time` (linear between keys, steps for interpolation 0). */
export function sample(track: KeyTrack, time: number, c = 0): number {
  const width = track.values.length / track.times.length
  const n = track.times.length
  const v = track.values
  if (n === 1 || time <= track.times[0]!) return v[c]!
  const k = keyIndex(track.times, time)
  if (k >= n - 1 || track.interpolation === 0) return v[k * width + c]!
  const t0 = track.times[k]!
  const t1 = track.times[k + 1]!
  const f = t1 > t0 ? (time - t0) / (t1 - t0) : 0
  return v[k * width + c]! + (v[(k + 1) * width + c]! - v[k * width + c]!) * f
}

/** Component `c` of a life curve at `life` (0–1). */
export function sampleCurve(curve: LifeCurve, life: number, c = 0, fallback = 0): number {
  const { times, values, width } = curve
  const n = times.length
  if (!n) return fallback
  if (n === 1 || life <= times[0]!) return values[c]!
  for (let k = 0; k < n - 1; k++) {
    const t0 = times[k]!
    const t1 = times[k + 1]!
    if (life <= t1) {
      const f = t1 > t0 ? (life - t0) / (t1 - t0) : 0
      return values[k * width + c]! + (values[(k + 1) * width + c]! - values[k * width + c]!) * f
    }
  }
  return values[(n - 1) * width + c]!
}

/** Milliseconds into the playing sequence. */
export function sequenceTime(model: M2Model, animation: M2Animation | null, elapsed: number): number {
  const duration = animation ? (model.sequences[animation.sequence]?.duration ?? 0) : 0
  return duration > 0 ? elapsed % duration : 0
}
