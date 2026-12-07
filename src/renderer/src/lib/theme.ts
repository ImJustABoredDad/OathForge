import type { Dispose } from '@shared/plugin-api'
import { defaultSettings, normalizeAppearance, type AppearanceSettings } from '@shared/settings'

/** Mixes `hex` with white (amount > 0) or black (amount < 0): 0.2 is 20% of the way to white. */
function shade(hex: string, amount: number): string {
  const target = amount < 0 ? 0 : 255
  const mix = Math.abs(amount)
  const channel = (i: number): string =>
    Math.round(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) * (1 - mix) + target * mix)
      .toString(16)
      .padStart(2, '0')
  return `#${channel(0)}${channel(1)}${channel(2)}`
}

/** Relative luminance of #rrggbb (0 black … 1 white), as WCAG defines it. */
function luminance(hex: string): number {
  const linear = (i: number): number => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(0) + 0.7152 * linear(1) + 0.0722 * linear(2)
}

/** The colours the UI takes from one accent colour, for a theme. */
export function accentColors(accentColor: string, theme: 'dark' | 'light'): Record<string, string> {
  const dark = theme === 'dark'
  return {
    '--accent': accentColor,
    '--accent-hover': dark ? shade(accentColor, 0.2) : shade(accentColor, -0.14),
    // The accent as text: lighter on the dark theme and darker on the light one, so it stays readable.
    '--accent-text': dark ? shade(accentColor, 0.2) : shade(accentColor, -0.32),
    // Text on a button filled with the accent: dark or white, whichever reads better.
    '--accent-contrast': luminance(accentColor) > 0.35 ? '#1b1208' : '#ffffff'
  }
}

let current: AppearanceSettings = { ...defaultSettings.appearance }
const listeners = new Set<(appearance: AppearanceSettings) => void>()

/** The theme and accent colour being shown now (a preview on the Settings page counts). */
export function getAppearance(): AppearanceSettings {
  return { ...current }
}

/** Calls `handler` whenever the theme or accent colour changes. */
export function onAppearanceChange(handler: (appearance: AppearanceSettings) => void): Dispose {
  listeners.add(handler)
  return () => void listeners.delete(handler)
}

/** Applies the theme and accent colour to this window. Called at start and whenever they change. */
export function applyAppearance(appearance: AppearanceSettings): void {
  current = normalizeAppearance(appearance)
  const root = document.documentElement
  root.dataset.theme = current.theme
  for (const [name, value] of Object.entries(accentColors(current.accentColor, current.theme)))
    root.style.setProperty(name, value)
  for (const fn of [...listeners]) {
    try {
      fn(getAppearance())
    } catch (err) {
      console.error('An appearance handler failed:', err)
    }
  }
}
