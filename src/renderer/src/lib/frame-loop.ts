/**
 * Runs a 3D view's frames. The app doesn't wait for the screen (main/index.ts turns vsync off), so a plain
 * requestAnimationFrame loop would run as often as the machine can, with nothing to show for it. `frame` returns how
 * many milliseconds to rest before the next one (0: at once). Returns how to stop.
 */
export function frameLoop(frame: (now: number) => number): () => void {
  let request = 0
  let timer = 0
  let stopped = false
  const next = (): void => {
    request = requestAnimationFrame(run)
  }
  const run = (now: number): void => {
    let rest = 100 // a frame that failed: not again at once
    try {
      rest = frame(now)
    } finally {
      if (!stopped) {
        if (rest > 0) timer = window.setTimeout(next, rest)
        else next()
      }
    }
  }
  next()
  return () => {
    stopped = true
    cancelAnimationFrame(request)
    window.clearTimeout(timer)
  }
}

/** Time between frames (ms) of a view where nothing but animations moves. */
export const CALM_FRAME_MS = 1000 / 60
/** How long a view that isn't on screen waits before it looks again (ms). */
export const HIDDEN_FRAME_MS = 100
