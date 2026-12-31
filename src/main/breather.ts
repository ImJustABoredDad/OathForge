/**
 * For long loops in the main process, where everything else the app does waits while one runs: call the function it
 * returns at every step and await what it gives. Once the loop has run for `ms`, that lets the others have their turn.
 */
export function breather(ms = 8): () => Promise<void> | undefined {
  let since = performance.now()
  return () => {
    if (performance.now() - since < ms) return undefined
    return new Promise((resolve) =>
      setImmediate(() => {
        since = performance.now()
        resolve()
      })
    )
  }
}
