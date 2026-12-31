import { faGaugeHigh } from '@fortawesome/free-solid-svg-icons'
import { h } from '../../lib/dom'
import { fa } from '../../lib/icons'
import { CAMERA_SPEEDS, speedLevel, stepSpeed } from '../world/camera'

/**
 * The camera speed in the layer bar: a button with the speed on it, and under it (once pressed) a slider: up is
 * faster, one step for each of CAMERA_SPEEDS.
 * `onChange` gets a speed the user picked; `show` puts the slider where the camera's speed is now.
 */
export function speedSlider(onChange: (speed: number) => void): { el: HTMLElement; show(speed: number): void } {
  const value = h('output', { class: 'map-speed-value' })
  const slider = h('input', {
    type: 'range',
    class: 'map-speed-slider',
    min: '0',
    max: String(CAMERA_SPEEDS.length - 1),
    step: '1',
    'aria-label': 'Camera speed'
  })
  const button = h(
    'button',
    {
      class: 'map-layer map-speed-btn',
      type: 'button',
      title: 'Camera speed, in yards a second.\nShift+wheel over the view changes it too.',
      'aria-expanded': 'false'
    },
    fa(faGaugeHigh),
    value
  )
  const drop = h('div', { class: 'map-speed-drop panel', hidden: true }, slider)
  const el = h('div', { class: 'map-speed' }, button, drop)

  const setOpen = (open: boolean): void => {
    drop.hidden = !open
    button.classList.toggle('active', open)
    button.setAttribute('aria-expanded', String(open))
    // A press anywhere else, or Escape, closes it.
    const listen = open ? document.addEventListener : document.removeEventListener
    listen.call(document, 'pointerdown', onPress, true)
    listen.call(document, 'keydown', onKey as EventListener, true)
  }
  const onPress = (e: Event): void => {
    if (!el.isConnected || !el.contains(e.target as Node)) setOpen(false)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (el.isConnected && e.key !== 'Escape') return
    setOpen(false)
    if (el.isConnected) e.stopPropagation()
  }
  button.addEventListener('click', () => {
    setOpen(drop.hidden === true)
    button.blur()
  })
  let now = 0
  const show = (speed: number): void => {
    if (speed === now) return
    now = speed
    slider.value = String(speedLevel(speed))
    value.textContent = String(speed < 10 ? Math.round(speed * 10) / 10 : Math.round(speed))
  }
  const pick = (speed: number): void => {
    show(speed)
    onChange(speed)
  }
  slider.addEventListener('input', () => pick(CAMERA_SPEEDS[Number(slider.value)]!))
  // The keys fly the camera again once it is let go.
  slider.addEventListener('pointerup', () => slider.blur())
  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const turned = e.deltaY || e.deltaX
      if (turned) pick(stepSpeed(now, turned < 0 ? 1 : -1))
    },
    { passive: false }
  )
  return { el, show }
}
