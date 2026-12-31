import { execFile, spawn } from 'node:child_process'
import { rmSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { once } from 'node:events'
import { promisify } from 'node:util'
import type { ClientDataSettings } from '@shared/settings'
import { errorText } from '@shared/text'

const execFileAsync = promisify(execFile)

/**
 * Starts Wow.exe from the client folder, or the program set in its place (launchExe), in that
 * program's own folder (sidebar → Launch Client).
 * - closeRunningOnLaunch: first closes the Wow.exe processes started from this client folder and
 *   the set program's (a launcher starts Wow.exe itself), so there's only ever one client open.
 * - clearCacheOnLaunch: then deletes the client's Cache folder (WDB files with creature, item and
 *   quest data the client remembers from the server), so changes made here show up in game.
 * Returns an error message, or null when the game was started.
 */
export async function launchClient({
  clientPath,
  launchExe,
  clearCacheOnLaunch,
  closeRunningOnLaunch
}: ClientDataSettings): Promise<string | null> {
  const folder = clientPath.trim()
  const custom = launchExe.trim()
  // Only a full path to another program does without the client folder (and its Cache).
  if (!folder && (!isAbsolute(custom) || clearCacheOnLaunch)) return 'No client folder set (Settings → Data Settings).'
  const exe = custom ? resolve(folder, custom) : join(folder, 'Wow.exe')
  const name = basename(exe)
  if (extname(exe).toLowerCase() !== '.exe')
    return `${name} is not an .exe file (Settings → Data Settings → Launch Program).`
  if (!statSync(exe, { throwIfNoEntry: false })?.isFile()) return `${name} not found in ${dirname(exe)}.`

  if (closeRunningOnLaunch) {
    const error = await closeClients(folder ? [exe, join(folder, 'Wow.exe')] : [exe])
    if (error) return error
  }

  if (clearCacheOnLaunch) {
    try {
      rmSync(join(folder, 'Cache'), { recursive: true, force: true })
    } catch (err) {
      return `Could not delete the Cache folder (is the client still running?): ${errorText(err)}`
    }
  }

  try {
    const child = spawn(exe, [], { cwd: dirname(exe), detached: true, stdio: 'ignore' })
    await once(child, 'spawn') // Throws what 'error' reports.
    child.unref()
    return null
  } catch (err) {
    const admin = (err as NodeJS.ErrnoException).code === 'EACCES' ? ' It may have to be run as administrator.' : ''
    return `Could not start ${name}: ${errorText(err)}.${admin}`
  }
}

/** Ends every running process started from one of `exes` and waits until they're gone. Error message, or null. */
async function closeClients(exes: string[]): Promise<string | null> {
  let pids: number[]
  try {
    pids = await runningClients(exes)
  } catch (err) {
    return `Could not look for a running client: ${errorText(err)}`
  }
  for (const pid of pids) {
    try {
      process.kill(pid)
    } catch (err) {
      // Already gone is fine; anything else (e.g. the client running as administrator) is not.
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH')
        return `Could not close the running client (process ${pid}): ${errorText(err)}`
    }
  }
  // Wait for them to exit, so their files (the Cache folder) are released before going on.
  const deadline = Date.now() + 5000
  while (pids.some(isRunning)) {
    if (Date.now() > deadline) return 'The running client did not close within 5 seconds.'
    await new Promise((r) => setTimeout(r, 100))
  }
  return null
}

/**
 * Process ids of the processes started from one of `exes`. One with the same name whose path can't
 * be read (running as administrator) is counted too.
 */
async function runningClients(exes: string[]): Promise<number[]> {
  // The names go in as an environment variable, never as part of the script: a file name can hold quotes and $.
  const script =
    `$names = $env:OATHFORGE_EXES -split '\\|'; Get-CimInstance Win32_Process | ` +
    `Where-Object { $names -contains $_.Name } | ForEach-Object { "$($_.ProcessId)|$($_.ExecutablePath)" }`
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    env: { ...process.env, OATHFORGE_EXES: exes.map((exe) => basename(exe)).join('|') }
  })
  const targets = exes.map((exe) => resolve(exe).toLowerCase())
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [pid, path = ''] = line.split('|')
      const match = !path || targets.includes(resolve(path).toLowerCase())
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
