import { shell } from 'electron'
import { mkdirSync } from 'node:fs'

/** Opens a file or folder in the program Windows has for it. */
export async function openPath(path: string): Promise<void> {
  const error = await shell.openPath(path)
  if (error) throw new Error(error)
}

/** Opens one of the app's folders in Explorer, made first when it isn't there yet. */
export async function openFolder(folder: string): Promise<void> {
  mkdirSync(folder, { recursive: true })
  await openPath(folder)
}
