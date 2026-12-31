import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Unpacks a ZIP into a folder with Windows' own tar, which also reads ZIP files (and refuses paths that lead out of it). */
export async function unzip(zip: string, folder: string, signal?: AbortSignal): Promise<void> {
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  await run(tar, ['-xf', zip, '-C', folder], { signal, windowsHide: true })
}
