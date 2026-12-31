import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { MpqArchive } from './mpq'
import { errorText } from '@shared/text'
import { engine, engineVersion, setEngineDefault, type ClientFilesLike } from '../engine'

/** Raised when the client folder isn't set or has no archives; shown to the user as a hint. */
export class ClientFilesUnavailable extends Error {}

interface Source {
  name: string
  /** undefined: not here; null: deleted by this source. */
  read(file: string): Buffer | null | undefined
  /** Whether it has the file, without reading it; null: deleted by this source. */
  has(file: string): boolean | null
  /** The names of the files it holds, as far as it can tell (an archive's (listfile)). */
  names?(): string[]
  close(): void
}

/** A folder named like an archive (Data\patch-4.MPQ\…), which patched clients read as one. */
class FolderSource implements Source {
  private files: Map<string, string> | null = null

  constructor(
    readonly name: string,
    private readonly root: string
  ) {}

  private scan(): Map<string, string> {
    if (!this.files) {
      this.files = new Map()
      const walk = (dir: string, prefix: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const rel = prefix ? `${prefix}\\${entry.name}` : entry.name
          if (entry.isDirectory()) walk(join(dir, entry.name), rel)
          else this.files!.set(rel.toLowerCase(), join(dir, entry.name))
        }
      }
      walk(this.root, '')
    }
    return this.files
  }

  private pathOf(file: string): string | undefined {
    return this.scan().get(file.toLowerCase().replace(/\//g, '\\'))
  }

  read(file: string): Buffer | undefined {
    const path = this.pathOf(file)
    return path ? readFileSync(path) : undefined
  }

  has(file: string): boolean {
    return this.pathOf(file) !== undefined
  }

  names(): string[] {
    return [...this.scan().keys()]
  }

  close(): void {}
}

/**
 * Priority of an archive, highest first, as the 3.3.5 client loads them: locale patches,
 * patches (custom patch-x/patch-4… above patch-3), locale archives, then the base archives.
 */
function priority(name: string, locale: boolean): number {
  const base = name.toLowerCase().replace(/\.mpq$/, '')
  const patch = /^patch(?:-[a-z]{2}[a-z]{2})?(?:-(\w))?$/.exec(base)
  if (patch) {
    const suffix = patch[1]
    // patch < patch-2 < patch-3 < patch-4 … < patch-a … < patch-z
    const rank = !suffix ? 0 : /\d/.test(suffix) ? Number(suffix) : 10 + suffix.charCodeAt(0) - 96
    return (locale ? 2000 : 1000) + rank
  }
  const order = ['common', 'common-2', 'expansion', 'lichking']
  const i = order.indexOf(base)
  if (i >= 0) return 100 + i
  return locale ? 500 : 50
}

/** Every file of the client's Data folder, read through its archives in load order. */
export class ClientFiles {
  private sources: Source[] = []
  private openedFor = ''
  private failures: string[] = []
  private readonly listed = new Map<string, string[]>()

  constructor(private readonly clientPath: () => string) {}

  /** The folder holding the archives: the client folder's Data, or the folder itself. */
  static dataFolder(path: string): string | null {
    if (!path || !existsSync(path)) return null
    const data = join(path, 'Data')
    if (existsSync(data) && statSync(data).isDirectory()) return data
    return readdirSync(path).some((f) => /\.mpq$/i.test(f)) ? path : null
  }

  /**
   * A mark that changes when the client's archives do (their names, sizes and times): what was made from their files
   * can be kept until then. Of a folder named like an archive, only the files under `prefix` count.
   */
  static fingerprint(path: string, prefix: string): string {
    const data = ClientFiles.dataFolder(path)
    if (!data) return ''
    const marks: string[] = []
    const add = (file: string): void => {
      const stat = statSync(file)
      marks.push(`${file.slice(data.length)}:${stat.size}:${stat.mtimeMs}`)
    }
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(join(dir, entry.name))
        else add(join(dir, entry.name))
      }
    }
    for (const archive of ClientFiles.archives(data)) {
      if (!statSync(archive.path).isDirectory()) add(archive.path)
      else {
        const dir = join(archive.path, ...prefix.split('\\'))
        if (existsSync(dir)) walk(dir)
      }
    }
    return createHash('sha1').update(marks.join('\n')).digest('hex')
  }

  /** The archives of a Data folder (and the folders named like one), highest priority first. */
  private static archives(data: string): { name: string; path: string; locale: boolean }[] {
    const found: { name: string; path: string; locale: boolean }[] = []
    const scan = (dir: string, locale: boolean): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (/\.mpq$/i.test(entry.name)) found.push({ name: entry.name, path: join(dir, entry.name), locale })
        else if (!locale && entry.isDirectory() && /^[a-z]{2}[A-Z]{2}$/.test(entry.name))
          scan(join(dir, entry.name), true)
      }
    }
    scan(data, false)
    return found.sort((a, b) => priority(b.name, b.locale) - priority(a.name, a.locale) || b.name.localeCompare(a.name))
  }

  /** Whether a file exists (and isn't deleted by a patch). */
  has(file: string): boolean {
    for (const source of this.open()) {
      const found = source.has(file)
      if (found === null) return false
      if (found) return true
    }
    return false
  }

  /** The file from the highest-priority archive that has it, or null. */
  read(file: string): Buffer | null {
    for (const source of this.open()) {
      try {
        const data = source.read(file)
        if (data === null) return null
        if (data) return data
      } catch (err) {
        throw new Error(`${file} in ${source.name}: ${errorText(err)}`)
      }
    }
    return null
  }

  /**
   * The names of the files whose path starts with `prefix` (case aside), from the archives' (listfile)s: an archive
   * without one adds nothing. One name once, whatever archives have it.
   */
  list(prefix: string): string[] {
    const start = prefix.toLowerCase().replace(/\//g, '\\')
    const known = this.listed.get(start)
    if (known) return known
    const found = new Map<string, string>()
    for (const source of this.open()) {
      for (const name of source.names?.() ?? []) {
        const key = name.toLowerCase()
        if (key.startsWith(start) && !found.has(key)) found.set(key, name)
      }
    }
    const names = [...found.values()]
    this.listed.set(start, names)
    return names
  }

  /** How many archives (and archive folders) are open. */
  count(): number {
    return this.open().length
  }

  /** Archives that could not be opened (listed under the 3D view). */
  problems(): string[] {
    this.open()
    return this.failures
  }

  private open(): Source[] {
    const path = this.clientPath()
    if (path === this.openedFor && this.sources.length) return this.sources
    this.close()
    const data = ClientFiles.dataFolder(path)
    if (!path) throw new ClientFilesUnavailable('Set the client folder under Settings → Data Settings to see models.')
    if (!data) throw new ClientFilesUnavailable(`No Data folder with .MPQ archives in ${path}.`)

    this.failures = []
    for (const f of ClientFiles.archives(data)) {
      try {
        if (statSync(f.path).isDirectory()) this.sources.push(new FolderSource(f.name, f.path))
        else {
          const archive = new MpqArchive(f.path)
          this.sources.push({
            name: f.name,
            read: (file) => archive.read(file),
            has: (file) => archive.has(file),
            names: () => {
              const list = archive.read('(listfile)')
              return list
                ? list
                    .toString('latin1')
                    .split(/[\r\n;]+/)
                    .filter(Boolean)
                : []
            },
            close: () => archive.close()
          })
        }
      } catch (err) {
        console.warn(`Client archive ${f.name}:`, err)
        this.failures.push(`${f.name}: ${errorText(err)}`)
      }
    }
    if (!this.sources.length) throw new ClientFilesUnavailable(`No readable .MPQ archives in ${data}.`)
    this.openedFor = path
    return this.sources
  }

  close(): void {
    for (const source of this.sources) source.close()
    this.sources = []
    this.listed.clear()
    this.openedFor = ''
  }
}

setEngineDefault('client.files', (clientPath) => new ClientFiles(clientPath))

/** The client's files, through whatever the engine has for them (the MPQ archives unless a plugin brings another loader). */
export function createClientFiles(clientPath: () => string): ClientFilesLike {
  let current: ClientFilesLike | null = null
  let built = -1
  // Rebuilt when a plugin replaces or lets go of the loader, so a version switch needs no restart.
  const files = (): ClientFilesLike => {
    if (!current || built !== engineVersion()) {
      current?.close()
      current = engine('client.files')(clientPath)
      built = engineVersion()
    }
    return current
  }
  return {
    has: (file) => files().has(file),
    read: (file) => files().read(file),
    list: (prefix) => files().list?.(prefix) ?? [],
    count: () => files().count(),
    problems: () => files().problems(),
    close: () => {
      current?.close()
      current = null
    }
  }
}
