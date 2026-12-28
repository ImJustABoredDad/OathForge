import { app, net } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, open, readdir, readFile, statfs, writeFile, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { promises as originalFs } from 'node:original-fs'
import { errorText } from '@shared/text'
import {
  isNewerVersion,
  parseRelease,
  RELEASES_URL,
  type Release,
  type ReleasePart,
  type UpdateInfo,
  type UpdateProgress,
  type UpdateResult
} from '@shared/updates'
import { APP_VERSION } from '../../app-version'
import { defaultQueryFiles } from '../database/query-files'
import { appFolder, canWrite, dataFolder } from '../folders'
import type { UpdatePlan } from './apply'

const run = promisify(execFile)

/** How long the website may take to say what the newest version is. */
const CHECK_TIMEOUT = 8000
const PART_TIMEOUT = 15 * 60 * 1000
const PART_TRIES = 3

/**
 * Finds, downloads and installs a newer Oath Forge. Everything happens in the .update folder next to the exe until the
 * new version is complete and checked; then apply.ts swaps the files once the app has closed, and starts it again.
 */
export class UpdateService {
  private release: Release | null = null
  private cancelled: AbortController | null = null
  private ready = false
  private last: UpdateResult | null = null

  private readonly folder = join(appFolder(), '.update')

  /** Call once at startup: reads how the last update went and clears what it left behind. */
  start(): void {
    if (!app.isPackaged || !existsSync(this.folder)) return
    try {
      this.last = JSON.parse(readFileSync(join(this.folder, 'result.json'), 'utf8')) as UpdateResult
    } catch {
      // No update was installed: a download that was stopped.
    }
    if (this.last?.kept) return // the only copy of those files
    // The program that swapped the files may need a moment to close.
    setTimeout(() => {
      if (!this.cancelled && !this.ready)
        void this.clear().catch((err) => console.error('Update folder:', errorText(err)))
    }, 5000)
  }

  /** How the update before this start went. Told once. */
  finished(): UpdateResult | null {
    const result = this.last
    this.last = null
    return result
  }

  /** The newer version, or null when this is the newest (and always when run from source). */
  async check(): Promise<UpdateInfo | null> {
    if (!app.isPackaged || process.platform !== 'win32') return null
    const response = await net.fetch(RELEASES_URL + 'latest.json', {
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(CHECK_TIMEOUT)
    })
    if (response.status === 404) return null // nothing published
    if (!response.ok) throw new Error(`The website answered ${response.status}.`)
    const release = parseRelease(await response.json())
    if (!isNewerVersion(release.version, APP_VERSION)) return null
    this.release = release
    const { version, notes, size } = release
    return { current: APP_VERSION, version, notes, size, canInstall: canWrite(appFolder()) }
  }

  /** Downloads the version check() found, and closes the app to install it. The app starts again by itself. */
  async install(progress: (state: UpdateProgress) => void): Promise<void> {
    const release = this.release
    if (!release) throw new Error('There is no update to install.')
    if (this.ready) return app.quit()
    if (this.cancelled) throw new Error('The update is already being downloaded.')
    const cancelled = (this.cancelled = new AbortController())
    try {
      const plan = await this.prepare(release, cancelled.signal, progress)
      this.ready = true
      app.once('will-quit', () => startSwap(plan, this.folder))
    } catch (err) {
      await this.clear().catch(() => {})
      if (cancelled.signal.aborted) throw new Error('The update was cancelled.')
      throw err
    } finally {
      this.cancelled = null
    }
    // After the answer to the page has gone out.
    setTimeout(() => app.quit(), 100)
  }

  cancel(): void {
    this.cancelled?.abort()
  }

  private async clear(): Promise<void> {
    await originalFs.rm(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }

  private async prepare(
    release: Release,
    signal: AbortSignal,
    progress: (state: UpdateProgress) => void
  ): Promise<UpdatePlan> {
    await this.clear()
    await mkdir(this.folder, { recursive: true })
    // The ZIP, the app unpacked (about two and a half times the ZIP), and some room.
    const disk = await statfs(this.folder)
    if (disk.bavail * disk.bsize < release.size * 4)
      throw new Error(`The update needs ${Math.ceil((release.size * 4) / 1048576)} MB of free disk space.`)

    const zip = join(this.folder, 'update.zip')
    const file = await open(zip, 'w')
    try {
      let start = 0
      for (const part of release.parts) {
        const from = start
        await downloadPart(part, file, from, signal, (done) =>
          progress({ phase: 'download', done: from + done, total: release.size })
        )
        start += part.size
      }
    } finally {
      await file.close()
    }

    progress({ phase: 'unpack', done: release.size, total: release.size })
    const unpacked = join(this.folder, 'new')
    await mkdir(unpacked)
    // Windows' own tar, which also reads ZIP files (and refuses paths that lead out of the folder).
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    await run(tar, ['-xf', zip, '-C', unpacked], { signal, windowsHide: true })
    await originalFs.rm(zip)

    const exe = basename(process.execPath)
    const inside = await readdir(unpacked)
    const from = inside.includes(exe) ? unpacked : join(unpacked, inside[0] ?? '')
    if (!existsSync(join(from, exe))) throw new Error('The update has no Oath Forge in it.')
    // The version it will say it is: with another one, it would offer the same update forever.
    const { version } = JSON.parse(await readFile(join(from, 'resources', 'app.asar', 'package.json'), 'utf8')) as {
      version: string
    }
    if (version !== release.version) throw new Error(`The update says it is ${release.version}, but it is ${version}.`)

    signal.throwIfAborted()
    const plan: UpdatePlan = {
      version,
      app: appFolder(),
      from,
      old: join(this.folder, 'old'),
      undone: join(this.folder, 'undone'),
      result: join(this.folder, 'result.json'),
      exe,
      args: process.argv.slice(1),
      pid: process.pid,
      unchangedQueries: await unchangedQueries()
    }
    await writeFile(join(this.folder, 'plan.json'), JSON.stringify(plan))
    await copyFile(join(__dirname, 'apply-update.js'), join(this.folder, 'apply.cjs'))
    return plan
  }
}

/** Downloads one part into its place in the ZIP and checks it. Tried again when the connection drops. */
async function downloadPart(
  part: ReleasePart,
  file: FileHandle,
  at: number,
  signal: AbortSignal,
  progress: (done: number) => void
): Promise<void> {
  for (let tries = 1; ; tries++) {
    try {
      const response = await net.fetch(RELEASES_URL + part.key, {
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.any([signal, AbortSignal.timeout(PART_TIMEOUT)])
      })
      if (!response.ok || !response.body) throw new Error(`The website answered ${response.status}.`)
      const hash = createHash('sha256')
      let done = 0
      for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
        if (done + bytes.length > part.size) throw new Error('The website sent more than it should.')
        await file.write(bytes, 0, bytes.length, at + done)
        hash.update(bytes)
        done += bytes.length
        progress(done)
      }
      if (done !== part.size || hash.digest('hex') !== part.sha256) throw new Error('The download arrived damaged.')
      return
    } catch (err) {
      if (signal.aborted || tries >= PART_TRIES) throw err
      await new Promise((next) => setTimeout(next, 1500 * tries))
    }
  }
}

/** The query set files that are still what this version ships: the new version's replace them. Changed ones stay. */
async function unchangedQueries(): Promise<string[]> {
  const lines = (text: string): string => text.replace(/\r\n/g, '\n').trim()
  const same: string[] = []
  for (const [path, shipped] of Object.entries(defaultQueryFiles())) {
    const text = await readFile(join(dataFolder(), 'queries', path), 'utf8').catch(() => null)
    if (text !== null && lines(text) === lines(shipped)) same.push(path)
  }
  return same
}

/** Runs apply.ts with the new version's exe as plain Node: this app's own files are about to be moved. */
function startSwap(plan: UpdatePlan, folder: string): void {
  spawn(join(plan.from, plan.exe), [join(folder, 'apply.cjs'), join(folder, 'plan.json')], {
    cwd: tmpdir(), // a program holds on to the folder it runs in
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    detached: true,
    stdio: 'ignore',
    windowsHide: true
  }).unref()
}
