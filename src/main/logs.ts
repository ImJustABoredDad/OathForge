import { app, ipcMain } from 'electron'
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync
} from 'node:fs'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import { LOG_FILE_NAME, logText, type LogEntry, type LogLevel } from '@shared/logs'
import { dataFolder } from './folders'
import { openFolder, openPath } from './open-path'

/**
 * The log files, in a logs folder next to settings.json:
 *
 *   logs/OathForge.log               everything that goes wrong in the app, plugins included
 *   logs/plugins/<id>.log            what a plugin logs (core.logger, ctx.logger)
 *   logs/plugins/<id>.<name>.log     a plugin's own extra files (core.logger.file(name))
 *
 * Lines are added to the end. A file that reaches MAX_SIZE becomes <name>.1.log (and that one .2.log), and a new
 * one is started. Writing is synchronous, so the last words before a crash are in the file.
 */
const MAX_SIZE = 5 * 1024 * 1024
const OLD_FILES = 2
const MAX_TEXT = 20_000
/** An entry that comes again within this time is counted instead of written (an error on every frame, a retry…). */
const REPEAT_TIME = 10_000
const LABEL: Record<LogLevel, string> = { info: 'INFO ', warn: 'WARN ', error: 'ERROR' }
const PLUGIN_ID = /^[a-z0-9][a-z0-9-]{0,62}$/

export const logsFolder = (): string => join(dataFolder(), 'logs')

const two = (n: number, width = 2): string => String(n).padStart(width, '0')
function timestamp(d = new Date()): string {
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  return `${day} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${two(d.getMilliseconds(), 3)}`
}

class LogFile {
  private size: number | null = null
  /** What was written in the last REPEAT_TIME: the same entry again is counted, not written. */
  private readonly recent = new Map<string, { until: number; again: number }>()

  constructor(private readonly path: string) {}

  write(level: LogLevel, source: string, text: string): void {
    // Lines after the first are indented, so every line that starts with a date is an entry of its own.
    const body = text.slice(0, MAX_TEXT).trimEnd().replace(/\r?\n/g, '\n    ')
    const line = `${LABEL[level]} [${source}] ${body}`
    this.flush(Date.now())
    const before = this.recent.get(line)
    if (before) {
      before.again++
      return
    }
    this.recent.set(line, { until: Date.now() + REPEAT_TIME, again: 0 })
    this.append(line)
  }

  /** Lets go of the entries whose time is up (without `now`: all of them) and writes how often they came again. */
  flush(now = Infinity): void {
    for (const [line, { until, again }] of this.recent) {
      if (until > now) continue
      this.recent.delete(line)
      if (again) this.append(`${LABEL.info} [log] ${again} more of: ${line.split('\n')[0]!.slice(6, 200)}`)
    }
  }

  private append(line: string): void {
    const data = `${timestamp()} ${line}\n`
    try {
      if (this.size === null) {
        mkdirSync(dirname(this.path), { recursive: true })
        this.size = existsSync(this.path) ? statSync(this.path).size : 0
      }
      if (this.size > MAX_SIZE) this.rotate()
      appendFileSync(this.path, data)
      this.size += Buffer.byteLength(data)
    } catch {
      // A log that can't be written (disk full, folder deleted) must never stop the app; the next line tries afresh.
      this.size = null
    }
  }

  private rotate(): void {
    const old = (n: number): string => this.path.replace(/\.log$/, `.${n}.log`)
    rmSync(old(OLD_FILES), { force: true })
    for (let n = OLD_FILES - 1; n > 0; n--) if (existsSync(old(n))) renameSync(old(n), old(n + 1))
    renameSync(this.path, old(1))
    this.size = 0
  }
}

const files = new Map<string, LogFile>()
function fileOf(name: string): LogFile {
  let file = files.get(name)
  if (!file) files.set(name, (file = new LogFile(join(logsFolder(), name))))
  return file
}

/** Adds an entry to the app's log. */
export function logApp(level: LogLevel, source: string, ...values: unknown[]): void {
  fileOf('OathForge.log').write(level, source, logText(...values))
}

/** Adds an entry to a plugin's log (or its extra file `name`). Its errors are in the app's log too. */
export function logPlugin(plugin: string, level: LogLevel, values: unknown[], name?: string): void {
  if (!PLUGIN_ID.test(plugin)) throw new Error(`"${plugin}" is not a plugin id.`)
  if (name !== undefined && !LOG_FILE_NAME.test(name))
    throw new Error(
      'A log file name starts with a letter and has letters, digits, dashes and underscores only (up to 41).'
    )
  const text = logText(...values)
  fileOf(join('plugins', `${plugin}${name ? `.${name}` : ''}.log`)).write(level, plugin, text)
  if (level === 'error') logApp('error', `plugin ${plugin}`, text)
}

type Writer = Record<LogLevel, (...values: unknown[]) => void>

/** A plugin's log (or its extra file `name`), for its code in the main process. */
export function pluginLog(plugin: string, name?: string): Writer {
  const write =
    (level: LogLevel) =>
    (...values: unknown[]): void =>
      logPlugin(plugin, level, values, name)
  return { info: write('info'), warn: write('warn'), error: write('error') }
}

/** The app's log, with entries marked as the plugin's. */
export function appLog(plugin: string): Writer {
  const write =
    (level: LogLevel) =>
    (...values: unknown[]): void =>
      logApp(level, `plugin ${plugin}`, ...values)
  return { info: write('info'), warn: write('warn'), error: write('error') }
}

/** Opens the app's log in the program .log files open with, or the logs folder. */
export async function openLogs(what: 'file' | 'folder'): Promise<void> {
  await (what === 'file' ? openPath(join(logsFolder(), 'OathForge.log')) : openFolder(logsFolder()))
}

/** The last lines of the app's log, up to `most` bytes of them; '' when there is none. */
export function readLogEnd(most: number): string {
  const path = join(logsFolder(), 'OathForge.log')
  if (!existsSync(path)) return ''
  const file = openSync(path, 'r')
  try {
    const { size } = statSync(path)
    const start = Math.max(0, size - most)
    const data = Buffer.alloc(size - start)
    const text = data.toString('utf8', 0, readSync(file, data, 0, data.length, start))
    return (start ? text.slice(text.indexOf('\n') + 1) : text).trim()
  } finally {
    closeSync(file)
  }
}

/** An entry a window sends: checked, as plugins can call this too. */
export function logFromWindow(entry: LogEntry): void {
  const level: LogLevel = entry.level === 'error' || entry.level === 'warn' ? entry.level : 'info'
  const text = String(entry.text ?? '')
  // A folder in Plugins whose name isn't a plugin id is a problem of its own: the app's log has it.
  if (entry.plugin !== undefined && !PLUGIN_ID.test(entry.plugin)) return logApp(level, 'plugins', text)
  if (entry.plugin !== undefined) return logPlugin(String(entry.plugin), level, [text], entry.file)
  logApp(
    level,
    String(entry.source ?? 'window')
      .replace(/[\r\n\]]+/g, ' ')
      .slice(0, 100),
    text
  )
}

/**
 * Starts the app's log. Call it first: from here on every console.warn and console.error of the main process, every
 * call from a window that fails, and every crash is in it.
 */
export function startLogging(): void {
  logApp(
    'info',
    'app',
    `──── Oath Forge ${app.getVersion()} started (Electron ${process.versions.electron}, Windows ${release()}) ────`
  )
  for (const [method, level] of [
    ['warn', 'warn'],
    ['error', 'error']
  ] as const) {
    const original = console[method].bind(console)
    console[method] = (...values: unknown[]) => {
      original(...values)
      const first = String(values[0])
      // Electron's own report of a failed call: ipcMain.handle below has logged it.
      if (first.startsWith('Error occurred in handler for')) return
      // Node's warnings (deprecated, experimental) come through console.error.
      logApp(/^\(node:\d+\)/.test(first) ? 'warn' : level, 'app', ...values)
    }
  }

  // The monitor only watches: what the app does about the error stays the same.
  process.on('uncaughtExceptionMonitor', (err) => logApp('error', 'app', 'Uncaught error:', err))
  process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason))

  // Every call from a window goes through ipcMain.handle: the ones that fail are logged with the name of the call.
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) =>
    handle(channel, async (event, ...args) => {
      try {
        return await listener(event, ...args)
      } catch (err) {
        // AbortError: the app stopped the work itself (closing, or another game version picked).
        if (!(err instanceof Error && err.name === 'AbortError')) logApp('error', channel, err)
        throw err
      }
    })

  app.on('render-process-gone', (_e, _contents, d) => {
    if (d.reason !== 'clean-exit') logApp('error', 'app', `A window crashed: ${d.reason} (exit code ${d.exitCode}).`)
  })
  app.on('child-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit')
      logApp('error', 'app', `The ${d.name ?? d.type} process stopped: ${d.reason} (exit code ${d.exitCode}).`)
  })
  app.on('web-contents-created', (_e, contents) => {
    contents.on('unresponsive', () => logApp('warn', 'app', 'A window does not respond.'))
    contents.on('preload-error', (_e, path, err) => logApp('error', 'app', `Preload script ${path}:`, err))
    contents.on('did-fail-load', (_e, code, description, url) => {
      // -3: the load was replaced by another one (a reload).
      if (code !== -3) logApp('error', 'app', `Could not load ${url}: ${description} (${code}).`)
    })
  })
  app.on('quit', () => {
    logApp('info', 'app', 'Oath Forge closed.')
    for (const file of files.values()) file.flush()
  })
}
