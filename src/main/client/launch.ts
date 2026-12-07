import { execFile, spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { ClientDataSettings } from '@shared/settings'
import { errorText } from '@shared/text'

const execFileAsync = promisify(execFile)

/**
 * Starts Wow.exe from the client folder (sidebar → Launch WoW).
 * - closeRunningOnLaunch: first closes the Wow.exe processes started from this client folder,
 *   so there's only ever one client open.
 * - clearCacheOnLaunch: then deletes the client's Cache folder (WDB files with creature, item and
 *   quest data the client remembers from the server), so changes made here show up in game.
 * Returns an error message, or null when the game was started.
 */
export async function launchClient({
  clientPath,
  clearCacheOnLaunch,
  closeRunningOnLaunch
}: ClientDataSettings): Promise<string | null> {
  const folder = clientPath.trim()
  if (!folder) return 'No client folder set (Settings → Data Settings).'
  const exe = join(folder, 'Wow.exe')
  if (!existsSync(exe)) return `Wow.exe not found in ${folder}.`

  if (closeRunningOnLaunch) {
    const error = await closeClients(exe)
    if (error) return error
  }

  if (clearCacheOnLaunch) {
    try {
      rmSync(join(folder, 'Cache'), { recursive: true, force: true })
    } catch (err) {
      return `Could not delete the Cache folder (is WoW still running?): ${errorText(err)}`
    }
  }

  try {
    const child = spawn(exe, [], { cwd: folder, detached: true, stdio: 'ignore' })
    child.on('error', (err) => console.error('Could not start Wow.exe:', err))
    child.unref()
    return null
  } catch (err) {
    return `Could not start Wow.exe: ${errorText(err)}`
  }
}

/** Ends every running Wow.exe started from `exe` and waits until they're gone. Error message, or null. */
async function closeClients(exe: string): Promise<string | null> {
  let pids: number[]
  try {
    pids = await runningClients(exe)
  } catch (err) {
    return `Could not look for a running WoW: ${errorText(err)}`
  }
  for (const pid of pids) {
    try {
      process.kill(pid)
    } catch (err) {
      // Already gone is fine; anything else (e.g. WoW running as administrator) is not.
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH')
        return `Could not close the running WoW (process ${pid}): ${errorText(err)}`
    }
  }
  // Wait for them to exit, so their files (the Cache folder) are released before going on.
  const deadline = Date.now() + 5000
  while (pids.some(isRunning)) {
    if (Date.now() > deadline) return 'The running WoW did not close within 5 seconds.'
    await new Promise((r) => setTimeout(r, 100))
  }
  return null
}

/**
 * Process ids of the Wow.exe processes started from `exe`. A process whose path can't be read
 * (one running as administrator) is counted too: it's still a Wow.exe.
 */
async function runningClients(exe: string): Promise<number[]> {
  const script =
    `Get-CimInstance Win32_Process -Filter "Name='Wow.exe'" | ` +
    `ForEach-Object { "$($_.ProcessId)|$($_.ExecutablePath)" }`
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true
  })
  const target = resolve(exe).toLowerCase()
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [pid, path = ''] = line.split('|')
      const match = !path || resolve(path).toLowerCase() === target
      return match && Number(pid) > 0 ? [Number(pid)] : []
    })
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // EPERM: it exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}
