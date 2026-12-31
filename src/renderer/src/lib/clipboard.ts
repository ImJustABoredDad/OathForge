/** Puts text on the clipboard. Says whether it worked: the browser refuses when the window isn't in front. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch (err) {
    console.warn('Could not copy to the clipboard:', err)
    return false
  }
}
