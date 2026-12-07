import { config, icon, type IconDefinition } from '@fortawesome/fontawesome-svg-core'

// Font Awesome's CSS is imported by styles/index.css. Its own <style> injection is turned
// off because the Content Security Policy would block it.
config.autoAddCss = false

/** A Font Awesome icon as an SVG element, e.g. fa(faGear) or fa(faSpinner, 'fa-spin'). */
export function fa(def: IconDefinition, ...classes: string[]): Element {
  return icon(def, { classes: ['icon', ...classes] }).node[0] as Element
}
