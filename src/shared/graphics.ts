/**
 * How much the Editor's 3D view draws, and how finely: the Graphics window's settings (settings.mapView.graphics, and
 * the view distance next to it) and its presets.
 */
export interface GraphicsSettings {
  /** Pixels drawn, as a percentage of the window's in each direction (over 100: smoother edges). */
  resolution: number
  /** How sharp textures stay when seen at an angle: anisotropic filtering, 1 (off) to 16. */
  textureFilter: number
  /** How far away models and buildings are still drawn, as a percentage of the normal distance for their size. */
  modelDistance: number
  /** How far away the ground keeps its full detail, as a percentage of the normal distance. */
  terrainDetail: number
  /** The furthest creatures are drawn, in yards. */
  creatureDistance: number
  /** How far the ground effects layer (grass, flowers) reaches, in yards. */
  grassDistance: number
  /** How thick the ground effects grow, as a percentage. */
  grassDensity: number
  /** How many fires, smokes and glows run at once, as a percentage of the usual (0: none). */
  effects: number
  /** How many creatures walk at once (the nearest ones). */
  walkers: number
  /** The most frames a second while the camera moves (0: as many as it can). */
  frameLimit: number
}

/** What a preset sets: all of it but the frame limit, which goes with the screen, not the graphics card. */
export type GraphicsPreset = { viewDistance: number } & Omit<GraphicsSettings, 'frameLimit'>

/** The presets, lowest first. Medium is the default. */
export const GRAPHICS_PRESETS: readonly { name: string; about: string; values: GraphicsPreset }[] = [
  {
    name: 'Low',
    about: 'For older or built-in graphics cards, and very busy places.',
    values: {
      viewDistance: 1000,
      resolution: 75,
      textureFilter: 2,
      modelDistance: 60,
      terrainDetail: 50,
      creatureDistance: 150,
      grassDistance: 40,
      grassDensity: 50,
      effects: 25,
      walkers: 15
    }
  },
  {
    name: 'Medium',
    about: 'Smooth on most computers. The default.',
    values: {
      viewDistance: 1500,
      resolution: 100,
      textureFilter: 4,
      modelDistance: 80,
      terrainDetail: 75,
      creatureDistance: 220,
      grassDistance: 60,
      grassDensity: 75,
      effects: 60,
      walkers: 35
    }
  },
  {
    name: 'High',
    about: 'Sharper, and you see further. For a good graphics card.',
    values: {
      viewDistance: 2000,
      resolution: 100,
      textureFilter: 8,
      modelDistance: 100,
      terrainDetail: 100,
      creatureDistance: 300,
      grassDistance: 90,
      grassDensity: 100,
      effects: 100,
      walkers: 60
    }
  },
  {
    name: 'Ultra',
    about: 'Everything further and finer. Needs a strong computer.',
    values: {
      viewDistance: 4000,
      resolution: 100,
      textureFilter: 16,
      modelDistance: 150,
      terrainDetail: 150,
      creatureDistance: 450,
      grassDistance: 140,
      grassDensity: 130,
      effects: 100,
      walkers: 100
    }
  }
]

/** What a new copy of the app starts with, and one from before there were graphics settings: Medium. */
const { viewDistance, ...medium } = GRAPHICS_PRESETS.find((p) => p.name === 'Medium')!.values
export const DEFAULT_VIEW_DISTANCE = viewDistance
export const DEFAULT_GRAPHICS: GraphicsSettings = { ...medium, frameLimit: 0 }

/** What each setting can be: a slider from `min` to `max`. Settings from a file are kept within it. */
export const GRAPHICS_LIMITS: Record<keyof GraphicsSettings, { min: number; max: number }> = {
  resolution: { min: 50, max: 200 },
  textureFilter: { min: 1, max: 16 },
  modelDistance: { min: 40, max: 300 },
  terrainDetail: { min: 25, max: 400 },
  creatureDistance: { min: 100, max: 1000 },
  grassDistance: { min: 30, max: 300 },
  grassDensity: { min: 25, max: 300 },
  effects: { min: 0, max: 200 },
  walkers: { min: 0, max: 250 },
  frameLimit: { min: 0, max: 240 }
}

/** Every setting there and within its limits: what is missing or no number is the default. */
export function wholeGraphics(some: Partial<GraphicsSettings> | null | undefined): GraphicsSettings {
  const out = { ...DEFAULT_GRAPHICS }
  for (const key of Object.keys(GRAPHICS_LIMITS) as (keyof GraphicsSettings)[]) {
    const value = some?.[key]
    const { min, max } = GRAPHICS_LIMITS[key]
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(max, Math.max(min, value))
  }
  return out
}

/** The preset these settings are (its index), or -1 when they are the user's own. */
export function presetOf(viewDistance: number, graphics: GraphicsSettings): number {
  const now: GraphicsPreset = { viewDistance, ...graphics }
  return GRAPHICS_PRESETS.findIndex(({ values }) =>
    (Object.keys(values) as (keyof GraphicsPreset)[]).every((key) => values[key] === now[key])
  )
}
