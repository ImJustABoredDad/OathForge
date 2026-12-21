import { Color, Vector3, Vector4 } from 'three'
import { sampleParams, sunDirection, toBandTime } from '@shared/light'
import type { MapLight, MapLighting, WorldMapInfo } from '@shared/world'

/**
 * Light shared by every world material (terrain, models, water, sky), set from the map's
 * Light.dbc values at the chosen time of day: the global light, with local lights blended in by
 * distance from the camera as the client does. Colours are used as they are, like the client does (no sRGB conversion:
 * the view's output is not colour-managed).
 */
export interface WorldUniforms {
  uAmbient: { value: Color }
  uDiffuse: { value: Color }
  /** Direction the sunlight travels (normalized, pointing down). */
  uLightDir: { value: Vector3 }
  /** 1: surfaces are lit by the sun and ambient light; 0: drawn as their textures. */
  uShade: { value: number }
  /** 1: the baked shadows show (terrain shadow maps, building vertex paint); 0: they are left out. */
  uShadow: { value: number }
  /** 1: edit mode's grid (chunk and tile edges) is drawn on the terrain. */
  uGrid: { value: number }
  /** Height contour lines on the terrain every this many yards (0: none). */
  uContour: { value: number }
  /** 1: ground too steep to walk on is tinted red. */
  uSlope: { value: number }
  uFogColor: { value: Color }
  uFogNear: { value: number }
  uFogFar: { value: number }
  uRiverClose: { value: Color }
  uRiverFar: { value: Color }
  uOceanClose: { value: Color }
  uOceanFar: { value: Color }
  /** River shallow, river deep, ocean shallow, ocean deep alpha. */
  uWaterAlpha: { value: Vector4 }
}

/** Noggit's start time (12:05), minutes since midnight. */
export const DEFAULT_MINUTES = 725

export function createWorldUniforms(): WorldUniforms {
  return {
    uAmbient: { value: new Color(0.41, 0.51, 0.6) },
    uDiffuse: { value: new Color(0.6, 0.53, 0.4) },
    uLightDir: { value: new Vector3(...sunDirection(DEFAULT_MINUTES)) },
    uShade: { value: 1 },
    uShadow: { value: 1 },
    uGrid: { value: 0 },
    uContour: { value: 0 },
    uSlope: { value: 0 },
    uFogColor: { value: new Color(0.7, 0.78, 0.86) },
    uFogNear: { value: 1200 },
    uFogFar: { value: 2000 },
    uRiverClose: { value: new Color() },
    uRiverFar: { value: new Color() },
    uOceanClose: { value: new Color() },
    uOceanFar: { value: new Color() },
    uWaterAlpha: { value: new Vector4(0.5, 0.85, 0.6, 0.95) }
  }
}

export function applyLighting(uniforms: WorldUniforms, l: MapLighting): void {
  uniforms.uAmbient.value.setRGB(...l.ambient)
  uniforms.uDiffuse.value.setRGB(...l.diffuse)
  uniforms.uFogColor.value.setRGB(...l.fog)
  uniforms.uRiverClose.value.setRGB(...l.riverClose)
  uniforms.uRiverFar.value.setRGB(...l.riverFar)
  uniforms.uOceanClose.value.setRGB(...l.oceanClose)
  uniforms.uOceanFar.value.setRGB(...l.oceanFar)
  uniforms.uWaterAlpha.value.set(l.riverShallowAlpha, l.riverDeepAlpha, l.oceanShallowAlpha, l.oceanDeepAlpha)
}

/** The sun's direction for a time of day, whether surfaces are lit, and whether baked shadows show. */
export function applySun(uniforms: WorldUniforms, minutes: number, lit: boolean, shadows: boolean): void {
  uniforms.uLightDir.value.set(...sunDirection(minutes))
  uniforms.uShade.value = lit ? 1 : 0
  uniforms.uShadow.value = shadows ? 1 : 0
}

type Rgb = [number, number, number]

/**
 * A map's lights at a time of day. `at` works out the light at a position the way the client
 * does: the lights whose reach covers it are taken smallest first, each with weight 1 inside its
 * inner radius falling linearly to 0 at its outer one, but never more than what is left of 1;
 * what is left after them goes to the global light.
 */
export class LightField {
  private time = 0
  private readonly sampled = new Map<number, MapLighting>()
  private readonly positions: Vector3[]
  /** Smallest reach first. */
  private readonly lights: MapLight[]

  constructor(
    private readonly map: Pick<WorldMapInfo, 'lightParams' | 'globalLight' | 'lights'>,
    minutes: number
  ) {
    this.lights = [...map.lights].sort((a, b) => a.outer - b.outer)
    this.positions = this.lights.map((l) => new Vector3(...l.position))
    this.setTime(minutes)
  }

  /** Shows another time of day (minutes since midnight). */
  setTime(minutes: number): void {
    this.time = toBandTime(minutes)
    this.sampled.clear()
  }

  private params(id: number): MapLighting {
    let l = this.sampled.get(id)
    if (!l) {
      const data = this.map.lightParams[id] ?? this.map.lightParams[0]!
      l = sampleParams(data, this.time)
      this.sampled.set(id, l)
    }
    return l
  }

  /** The global light alone (what is far from every local light). */
  global(): MapLighting {
    return this.params(this.map.globalLight)
  }

  at(position: Vector3): MapLighting {
    const parts: { light: MapLighting; weight: number }[] = []
    let left = 1
    for (let i = 0; i < this.lights.length && left > 1e-4; i++) {
      const light = this.lights[i]!
      const d = position.distanceTo(this.positions[i]!)
      if (d >= light.outer) continue
      const raw = d <= light.inner ? 1 : (light.outer - d) / Math.max(1e-6, light.outer - light.inner)
      const weight = Math.min(raw, left)
      if (weight <= 0) continue
      parts.push({ light: this.params(light.params), weight })
      left -= weight
    }
    if (left > 1e-4 || parts.length === 0) parts.push({ light: this.global(), weight: left > 1e-4 ? left : 1 })
    return mixLights(parts)
  }
}

/** The weighted mix of lightings (weights add up to 1). The sky model is the heaviest one's. */
function mixLights(parts: { light: MapLighting; weight: number }[]): MapLighting {
  if (parts.length === 1) return parts[0]!.light
  const sum = (pick: (l: MapLighting) => Rgb): Rgb => {
    const out: Rgb = [0, 0, 0]
    for (const { light, weight } of parts) {
      const c = pick(light)
      for (let k = 0; k < 3; k++) out[k]! += c[k]! * weight
    }
    return out
  }
  const num = (pick: (l: MapLighting) => number): number =>
    parts.reduce((total, { light, weight }) => total + pick(light) * weight, 0)
  const heaviest = parts.reduce((a, b) => (b.weight > a.weight ? b : a))
  return {
    ambient: sum((l) => l.ambient),
    diffuse: sum((l) => l.diffuse),
    fog: sum((l) => l.fog),
    sky: [0, 1, 2, 3, 4].map((k) => sum((l) => l.sky[k]!)),
    riverClose: sum((l) => l.riverClose),
    riverFar: sum((l) => l.riverFar),
    oceanClose: sum((l) => l.oceanClose),
    oceanFar: sum((l) => l.oceanFar),
    riverShallowAlpha: num((l) => l.riverShallowAlpha),
    riverDeepAlpha: num((l) => l.riverDeepAlpha),
    oceanShallowAlpha: num((l) => l.oceanShallowAlpha),
    oceanDeepAlpha: num((l) => l.oceanDeepAlpha),
    skybox: heaviest.light.skybox
  }
}

/** Fog starts at 60% of the view distance and is full at its end; "off" pushes it out of reach. */
export function applyFog(uniforms: WorldUniforms, viewDistance: number, on: boolean): void {
  uniforms.uFogNear.value = on ? viewDistance * 0.6 : 1e9
  uniforms.uFogFar.value = on ? viewDistance : 2e9
}

/** GLSL shared by the world shaders: Noggit's terrain lighting and the fog. */
export const LIGHTING_GLSL = /* glsl */ `
uniform vec3 uAmbient;
uniform vec3 uDiffuse;
uniform vec3 uLightDir;
uniform float uShade;
uniform float uShadow;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;

vec3 worldLight(vec3 normal) {
  float nDotL = clamp(dot(normalize(normal), -uLightDir), 0.0, 1.0);
  vec3 ambient = mix(uAmbient * 0.7, uAmbient * 1.1, 0.5 + 0.5 * nDotL);
  return mix(vec3(1.0), ambient + uDiffuse * nDotL, uShade);
}

vec3 applyFog(vec3 color, float distance) {
  return mix(color, uFogColor, smoothstep(uFogNear, uFogFar, distance));
}
`

/**
 * Neutral daylight for drawing minimap tiles, as the client's own minimaps look: even light from the north-west,
 * clear blue water, whatever the zone's light is. Returns a function that puts the view's light back.
 */
export function applyMinimapLight(uniforms: WorldUniforms): () => void {
  const keys = ['uAmbient', 'uDiffuse', 'uRiverClose', 'uRiverFar', 'uOceanClose', 'uOceanFar'] as const
  const colors = keys.map((k) => uniforms[k].value.clone())
  const dir = uniforms.uLightDir.value.clone()
  const alpha = uniforms.uWaterAlpha.value.clone()
  const shade = uniforms.uShade.value
  uniforms.uAmbient.value.setRGB(0.55, 0.55, 0.55)
  uniforms.uDiffuse.value.setRGB(0.55, 0.55, 0.52)
  uniforms.uRiverClose.value.setRGB(0.2, 0.5, 0.52)
  uniforms.uRiverFar.value.setRGB(0.1, 0.34, 0.44)
  uniforms.uOceanClose.value.setRGB(0.2, 0.52, 0.56)
  uniforms.uOceanFar.value.setRGB(0.1, 0.34, 0.46)
  uniforms.uWaterAlpha.value.set(0.3, 0.85, 0.3, 0.9)
  // Mostly from above, leaning in from the north-west (render −x, −z) so slopes still read.
  uniforms.uLightDir.value.set(0.35, -0.85, 0.35).normalize()
  uniforms.uShade.value = 1
  return () => {
    keys.forEach((k, i) => uniforms[k].value.copy(colors[i]!))
    uniforms.uLightDir.value.copy(dir)
    uniforms.uWaterAlpha.value.copy(alpha)
    uniforms.uShade.value = shade
  }
}
