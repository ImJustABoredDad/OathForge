import { PerspectiveCamera, Vector3 } from 'three'

/**
 * The Map page's camera, made to move and feel like Noggit's (Camera.cpp and MapView.cpp in
 * Noggit Red):
 *
 *   W / S        fly forward / back along the view (pitch included)
 *   A / D        strafe left / right (horizontal)
 *   Q / E        up / down (world up)
 *   ← → ↑ ↓      turn and look up/down (45°/s)
 *   Right mouse  hold and drag to look around (1/15° per pixel); L held looks without a button
 *   Shift+wheel  faster / slower, a step of CAMERA_SPEEDS at a time
 *   Shift+R      turn around (180°)
 *   I            invert mouse look up/down
 *   Home         jump above the point under the cursor (50 yards up)
 *
 * Mouse look is ignored while Shift, Ctrl, Alt or Space is held, as in Noggit. Movement uses
 * the keys' positions (KeyW…), so it works the same on AZERTY keyboards.
 */

/** Noggit's XSENS / YSENS: pixels per degree. */
const SENSITIVITY = 15
/** Noggit turns 0.75° per tick at 60 ticks/s with the arrow keys. */
const ARROW_DEGREES_PER_SECOND = 45
const PITCH_LIMIT = 80
/** The camera speeds of the slider and Shift+wheel, yards per second. */
export const CAMERA_SPEEDS = [5, 10, 15, 25, 35, 50, 75, 100, 150, 200, 300, 400, 600, 800, 1200, 2000]
const SLOWEST = CAMERA_SPEEDS[0]!
const FASTEST = CAMERA_SPEEDS.at(-1)!
/** How far the wheel turns (pixels) before the speed goes a step on: touchpads send many small turns. */
const WHEEL_STEP = 30

/** The step of CAMERA_SPEEDS nearest to a speed (0 is the slowest). */
export function speedLevel(speed: number): number {
  const off = CAMERA_SPEEDS.map((s) => Math.abs(Math.log(s / speed)))
  return off.indexOf(Math.min(...off))
}

/** The speed a step faster (1) or slower (-1), from any speed. */
export function stepSpeed(speed: number, direction: 1 | -1): number {
  const next = CAMERA_SPEEDS[speedLevel(speed) + direction]
  return next ?? (direction > 0 ? FASTEST : SLOWEST)
}

export interface CameraState {
  position: Vector3
  /** Degrees; 0 looks along +Z (south), turning right lowers it. */
  yaw: number
  /** Degrees, ±80; positive looks down. */
  pitch: number
}

export class NoggitCamera implements CameraState {
  readonly position = new Vector3()
  yaw = 0
  pitch = 0
  /** Yards per second. */
  speed = 200.6
  /** Noggit's mousedir: 1 = moving the mouse down looks down. */
  mouseDirection = 1

  private readonly forward = new Vector3()
  private readonly right = new Vector3()
  private static readonly UP = new Vector3(0, 1, 0)

  setYaw(value: number): void {
    let y = value
    while (y >= 180) y -= 360
    while (y < -180) y += 360
    this.yaw = y
  }

  setPitch(value: number): void {
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, value))
  }

  /** Noggit's add_to_yaw / add_to_pitch subtract. */
  addYaw(degrees: number): void {
    this.setYaw(this.yaw - degrees)
  }

  addPitch(degrees: number): void {
    this.setPitch(this.pitch - degrees)
  }

  /** Unit view direction: Ry(yaw) · Rx(pitch) · (0, 0, 1). */
  direction(out = new Vector3()): Vector3 {
    const yaw = (this.yaw * Math.PI) / 180
    const pitch = (this.pitch * Math.PI) / 180
    return out.set(Math.cos(pitch) * Math.sin(yaw), -Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw))
  }

  moveForward(sign: number, dt: number): void {
    this.position.addScaledVector(this.direction(this.forward), sign * this.speed * dt)
  }

  moveHorizontal(sign: number, dt: number): void {
    this.direction(this.forward)
    this.right.crossVectors(this.forward, NoggitCamera.UP)
    if (this.right.lengthSq() < 1e-8) return
    this.position.addScaledVector(this.right.normalize(), sign * this.speed * dt)
  }

  moveVertical(sign: number, dt: number): void {
    this.position.y += sign * this.speed * dt
  }

  /** Points a three.js camera the same way. */
  apply(camera: PerspectiveCamera): void {
    camera.position.copy(this.position)
    camera.up.set(0, 1, 0)
    camera.lookAt(this.position.clone().add(this.direction(this.forward)))
    camera.updateMatrixWorld()
  }
}

export interface ControlEvents {
  /** The camera moved or turned (to redraw and save its place). */
  moved(): void
  /** Speed or mouse direction changed (shown in the status bar, saved). */
  changed(): void
  /** Home: the render position under the cursor, or null when there's no ground there. */
  pick(clientX: number, clientY: number): Vector3 | null
}

/** Keyboard and mouse input for a NoggitCamera on one canvas. */
export class CameraControls {
  private readonly keys = new Set<string>()
  private looking = false
  private freelook = false
  private lastX = 0
  private lastY = 0
  private mouseX = 0
  private mouseY = 0
  private space = false
  /** Shift+wheel turned since the last step. */
  private turned = 0
  private readonly listeners: [EventTarget, string, EventListener][] = []

  constructor(
    private readonly camera: NoggitCamera,
    private readonly canvas: HTMLCanvasElement,
    private readonly events: ControlEvents
  ) {
    this.on(window, 'keydown', (e) => this.keyDown(e as KeyboardEvent))
    this.on(window, 'keyup', (e) => this.keyUp(e as KeyboardEvent))
    this.on(window, 'blur', () => this.releaseAll())
    this.on(canvas, 'pointerdown', (e) => this.pointerDown(e as PointerEvent))
    this.on(canvas, 'pointerup', (e) => this.pointerUp(e as PointerEvent))
    this.on(canvas, 'pointercancel', () => (this.looking = false))
    this.on(canvas, 'pointermove', (e) => this.pointerMove(e as PointerEvent))
    this.on(canvas, 'wheel', (e) => this.wheel(e as WheelEvent))
    this.on(canvas, 'contextmenu', (e) => e.preventDefault())
  }

  /** Whether a movement key is held (the view keeps drawing while it is). */
  get active(): boolean {
    return this.keys.size > 0
  }

  /** Applies held keys; call every frame with the seconds since the last one. */
  update(dt: number): void {
    if (!this.keys.size) return
    const step = Math.min(dt, 1)
    const held = (code: string): number => (this.keys.has(code) ? 1 : 0)
    const moving = held('KeyW') - held('KeyS')
    const strafing = held('KeyD') - held('KeyA')
    const updown = held('KeyQ') - held('KeyE')
    const turn = held('ArrowRight') - held('ArrowLeft')
    const look = held('ArrowUp') - held('ArrowDown')
    const c = this.camera
    if (turn) c.addYaw(turn * ARROW_DEGREES_PER_SECOND * step)
    if (look) c.addPitch(look * ARROW_DEGREES_PER_SECOND * step)
    if (moving) c.moveForward(moving, step)
    if (strafing) c.moveHorizontal(strafing, step)
    if (updown) c.moveVertical(updown, step)
    if (turn || look || moving || strafing || updown) this.events.moved()
  }

  dispose(): void {
    for (const [target, type, fn] of this.listeners) target.removeEventListener(type, fn)
    this.listeners.length = 0
    this.keys.clear()
  }

  private on(target: EventTarget, type: string, fn: EventListener): void {
    target.addEventListener(type, fn)
    this.listeners.push([target, type, fn])
  }

  /** Keys typed into a field or dropdown are theirs, not the camera's. */
  private ignored(e: KeyboardEvent): boolean {
    if (!this.canvas.isConnected) return true
    const target = e.target as HTMLElement | null
    return !!target?.closest?.('input, select, textarea, [contenteditable], .modal')
  }

  private keyDown(e: KeyboardEvent): void {
    if (this.ignored(e) || e.ctrlKey || e.metaKey) return
    const code = e.code
    if (code === 'Space') this.space = true
    if (MOVEMENT.has(code)) {
      this.keys.add(code)
      e.preventDefault()
      return
    }
    if (e.repeat) return
    const c = this.camera
    if (e.shiftKey && code === 'KeyR') {
      c.addYaw(180)
      this.events.moved()
    } else if (code === 'KeyI' && !e.shiftKey && !e.altKey) {
      c.mouseDirection *= -1
      this.events.changed()
    } else if (code === 'KeyL') {
      this.freelook = true
      this.lastX = this.mouseX
      this.lastY = this.mouseY
    } else if (code === 'Home') {
      const at = this.events.pick(this.mouseX, this.mouseY)
      if (at) {
        c.position.set(at.x, at.y + 50, at.z)
        this.events.moved()
      }
    } else return
    e.preventDefault()
  }

  private keyUp(e: KeyboardEvent): void {
    if (e.code === 'Space') this.space = false
    if (e.code === 'KeyL') this.freelook = false
    this.keys.delete(e.code)
  }

  /** Shift+wheel: up is faster, down slower. */
  private wheel(e: WheelEvent): void {
    if (!e.shiftKey || e.ctrlKey || e.altKey) return
    e.preventDefault()
    // With Shift held, Chromium on Windows calls it a sideways turn.
    const by = e.deltaY || e.deltaX
    if (Math.sign(by) !== Math.sign(this.turned)) this.turned = 0
    this.turned += by
    if (Math.abs(this.turned) < WHEEL_STEP) return
    this.turned = 0
    this.camera.speed = stepSpeed(this.camera.speed, by < 0 ? 1 : -1)
    this.events.changed()
  }

  private releaseAll(): void {
    this.keys.clear()
    this.looking = false
    this.freelook = false
    this.space = false
  }

  private pointerDown(e: PointerEvent): void {
    this.canvas.focus()
    if (e.button !== 2) return
    this.looking = true
    this.lastX = e.clientX
    this.lastY = e.clientY
    // Keep getting moves while the button is held, even outside the window.
    this.canvas.setPointerCapture(e.pointerId)
  }

  private pointerUp(e: PointerEvent): void {
    if (e.button !== 2) return
    this.looking = false
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId)
  }

  private pointerMove(e: PointerEvent): void {
    this.mouseX = e.clientX
    this.mouseY = e.clientY
    const dx = e.clientX - this.lastX
    const dy = e.clientY - this.lastY
    this.lastX = e.clientX
    this.lastY = e.clientY
    if (!(this.looking || this.freelook) || e.shiftKey || e.ctrlKey || e.altKey || this.space) return
    if (!dx && !dy) return
    this.camera.addYaw(dx / SENSITIVITY)
    // Noggit: add_to_pitch(mousedir · dy / YSENS) with mousedir −1, and add_to_pitch subtracts.
    this.camera.addPitch((-this.camera.mouseDirection * dy) / SENSITIVITY)
    this.events.moved()
  }
}

const MOVEMENT = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight'
])
