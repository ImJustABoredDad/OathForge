import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { UpdateResult } from '@shared/updates'

/**
 * Swaps the app's files for a new version's, after the app has closed: a running exe can't be replaced. It is built
 * as a file of its own, copied into the update folder and run there by the new version's exe as plain Node
 * (service.ts starts it), so it may use nothing of the app but types.
 *
 * Only what the new version brings is replaced. The user's own files next to the exe (KEEP) are never touched,
 * except query set files nobody changed. The old files are moved aside first: if anything fails, they are
 * moved back and the old version starts again.
 */

/** Written by service.ts, read here. */
export interface UpdatePlan {
  version: string
  /** The folder the app runs from. */
  app: string
  /** The new version, unpacked. */
  from: string
  /** Where the old files go until the new ones are in place. */
  old: string
  /** Where new files go when the update is undone. */
  undone: string
  /** Where to say how it went (an UpdateResult). */
  result: string
  exe: string
  args: string[]
  /** The app's process: nothing happens before it has ended. */
  pid: number
  /** Query set files (paths inside queries) that are still as the old version shipped them. */
  unchangedQueries: string[]
}

/** The user's own files and folders next to the exe, in lower case. */
const KEEP = new Set(['settings.json', 'queries', 'plugin-data', 'data', 'logs', 'plugins', 'exports', '.update'])

/** The update failed, and so did putting an old file back: the old files are kept. */
class NotRestored extends Error {}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Moves a file or folder. Windows holds on to files for a moment after a program closes: it is tried for a while. */
async function move(from: string, to: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      renameSync(from, to)
      return
    } catch (err) {
      if (tries >= 40) throw err
      await sleep(500)
    }
  }
}

/** Puts a new file or folder in place: moved, or copied when it is in use (this program runs from the new exe). */
function place(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch {
    cpSync(from, to, { recursive: true })
  }
}

async function apply(plan: UpdatePlan): Promise<void> {
  /** Undoes what was done, newest first. */
  const undo: (() => void | Promise<void>)[] = []
  mkdirSync(plan.old, { recursive: true })
  mkdirSync(plan.undone, { recursive: true })
  try {
    for (const name of readdirSync(plan.from)) {
      if (KEEP.has(name.toLowerCase())) continue
      const target = join(plan.app, name)
      const aside = join(plan.old, name)
      if (existsSync(target)) {
        await move(target, aside)
        undo.push(() => move(aside, target))
      }
      // Moved away, not deleted: this program runs from these files, and Windows only lets them be moved.
      undo.push(() => (existsSync(target) ? move(target, join(plan.undone, name)) : undefined))
      place(join(plan.from, name), target)
    }

    const queries = join(plan.from, 'queries')
    const unchanged = new Set(plan.unchangedQueries)
    for (const entry of existsSync(queries) ? readdirSync(queries, { recursive: true, withFileTypes: true }) : []) {
      if (!entry.isFile()) continue
      const file = join(entry.parentPath, entry.name)
      const path = file.slice(queries.length + 1).replaceAll('\\', '/')
      const target = join(plan.app, 'queries', path)
      const before = existsSync(target) ? readFileSync(target) : null
      if (before && !unchanged.has(path)) continue
      undo.push(() => (before ? writeFileSync(target, before) : rmSync(target, { force: true })))
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, readFileSync(file))
    }
  } catch (err) {
    let left = 0
    for (const step of undo.reverse()) {
      try {
        await step()
      } catch {
        left++ // the others still go back
      }
    }
    if (left) throw new NotRestored()
    throw err
  }
}

async function run(): Promise<void> {
  // app.asar is a file here, not the folder Electron makes of it.
  ;(process as { noAsar?: boolean }).noAsar = true
  const plan = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as UpdatePlan
  while (isRunning(plan.pid)) await sleep(200)
  let error: string | undefined
  let kept: string | undefined
  try {
    await apply(plan)
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException
    if (err instanceof NotRestored) kept = plan.old
    error = kept
      ? `Some old files could not be put back. They are in ${kept}: copy them over, or download Oath Forge from the website.`
      : code === 'EPERM' || code === 'EBUSY' || code === 'EACCES'
        ? 'Its files are in use. Close every Oath Forge window that runs from this folder and try again.'
        : message
  }
  writeFileSync(plan.result, JSON.stringify({ version: plan.version, error, kept } satisfies UpdateResult))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  spawn(join(plan.app, plan.exe), plan.args, { cwd: plan.app, env, detached: true, stdio: 'ignore' }).unref()
}

void run()
