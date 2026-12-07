import type { LightBand, LightParamsData, MapLighting } from './world'

/** LightIntBand times are half-minutes since midnight: 2880 to the day. */
export const DAY = 2880

/** Minutes since midnight (0–1440) → LightIntBand time. */
export const toBandTime = (minutes: number): number => Math.round(minutes * 2) % DAY

/** "13:05" for 785 minutes. */
export function clockText(minutes: number): string {
  const m = Math.round(minutes) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/**
 * A light band's colour at `time` (half-minutes): its keys are (time, value) pairs over the day;
 * colours are interpolated per channel between the keys around the time, wrapping past midnight,
 * as the client and Noggit do. 0xRRGGBB.
 */
export function sampleBand(band: LightBand, time: number): number {
  const count = Math.min(band.times.length, band.values.length)
  if (count === 0) return 0
  if (count === 1) return band.values[0]!
  let after = band.times.findIndex((t, i) => i < count && t > time)
  if (after < 0) after = 0
  const before = (after - 1 + count) % count
  const t0 = band.times[before]!
  let t1 = band.times[after]!
  let t = time
  if (t1 <= t0) t1 += DAY
  if (t < t0) t += DAY
  const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0)
  const a = band.values[before]!
  const b = band.values[after]!
  let out = 0
  for (let shift = 0; shift <= 16; shift += 8) {
    const ca = (a >> shift) & 0xff
    const cb = (b >> shift) & 0xff
    out |= Math.round(ca + (cb - ca) * f) << shift
  }
  return out
}

type Rgb = [number, number, number]
const rgb = (c: number): Rgb => [((c >> 16) & 0xff) / 255, ((c >> 8) & 0xff) / 255, (c & 0xff) / 255]

/** A LightParams record's colours at `time` (half-minutes since midnight). */
export function sampleParams(p: LightParamsData, time: number): MapLighting {
  const color = (band: number): Rgb => rgb(sampleBand(p.bands[band]!, time))
  return {
    diffuse: color(0),
    ambient: color(1),
    sky: [2, 3, 4, 5, 6].map(color),
    fog: color(7),
    oceanClose: color(14),
    oceanFar: color(15),
    riverClose: color(16),
    riverFar: color(17),
    riverShallowAlpha: p.riverShallowAlpha,
    riverDeepAlpha: p.riverDeepAlpha,
    oceanShallowAlpha: p.oceanShallowAlpha,
    oceanDeepAlpha: p.oceanDeepAlpha,
    skybox: p.skybox
  }
}

/**
 * Which way the light travels at a time of day (render space, Y up, normalized).
 *
 * The sun is Noggit's noon vector at 12:00 and turns around the sky in a day: it comes up in the
 * east at 06:00 and goes down in the west at 18:00. At night the light is the moon's: the sun's
 * path mirrored above the horizon, so the ground is never lit from below (the bands make it dim
 * and blue). The client's own sun path is not in the DBC files; this is an approximation.
 */
export function sunDirection(minutes: number): [number, number, number] {
  const noon = [0.5677, 0.5677, 0.5962]
  const length = Math.hypot(noon[0]!, noon[2]!)
  // Horizontal, at right angles to the noon sun: east is at -side, west at +side.
  const side = [-noon[2]! / length, 0, noon[0]! / length]
  const a = ((minutes - 720) / 1440) * Math.PI * 2
  const s = [0, 1, 2].map((i) => Math.cos(a) * noon[i]! + Math.sin(a) * side[i]!)
  // Under the horizon: the moon, on the same circle's far side, shown above it. Never fully flat.
  s[1] = Math.max(0.12, Math.abs(s[1]!))
  const n = Math.hypot(s[0]!, s[1]!, s[2]!)
  return [-s[0]! / n, -s[1]! / n, -s[2]! / n]
}
