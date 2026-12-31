import { logText, type LogEntry, type LogLevel } from '@shared/logs'

/**
 * The window's side of the app's log (logs/OathForge.log, written by main/logs.ts): console warnings and errors,
 * errors nothing caught, and every error message the user is shown. Calls to the main process that fail are logged
 * there, with the call's name, so they are not sent again from here.
 */
const IPC_PREFIX = /^Error invoking remote method '[^']+': (?:\w*Error: )?/

/** Messages logged a moment ago: the same problem is often caught, then shown in a status text or toast. */
const recent: { text: string; until: number }[] = []
function remember(text: string): void {
  recent.push({ text, until: performance.now() + 5000 })
  if (recent.length > 30) recent.shift()
}
const isRecent = (text: string): boolean => {
  const now = performance.now()
  return recent.some((r) => r.until > now && r.text !== '' && text.includes(r.text))
}

export function writeLog(entry: LogEntry): void {
  // Losing a log line is not worth an error of its own (and would log itself for ever).
  void window.api.logs.write(entry).catch(() => {})
}

/** Errors that were just logged: showing them to the user afterwards doesn't log them again. */
export function noteLogged(values: unknown[]): void {
  for (const value of values) if (value instanceof Error) remember(value.message.replace(IPC_PREFIX, ''))
}

function report(level: LogLevel, source: string, ...values: unknown[]): void {
  noteLogged(values)
  writeLog({ level, source, text: logText(...values) })
}

const caught = new WeakSet<Error>()

/** An error on its way to the user (errorMessage calls this): logged once, with its stack. */
export function noteCaught(err: unknown): void {
  if (!(err instanceof Error) || caught.has(err)) return
  caught.add(err)
  const text = err.message.replace(IPC_PREFIX, '')
  // One from the main process is in the log already.
  if (text !== err.message) return remember(text)
  if (isRecent(text)) return
  report('error', 'window', err)
}

/**
 * An error message shown to the user (a toast, a status text, a dialog's error). `level` is 'info' where they are mostly
 * hints ("Click on the ground to place it."): what really failed there came through errorMessage, which logs the error.
 */
export function noteShown(message: string, level: LogLevel = 'error'): void {
  if (!message.trim() || isRecent(message)) return
  remember(message)
  writeLog({ level, source: 'message', text: message })
}

for (const [method, level] of [
  ['warn', 'warn'],
  ['error', 'error']
] as const) {
  const original = console[method].bind(console)
  console[method] = (...values: unknown[]) => {
    original(...values)
    report(level, 'window', ...values)
  }
}
window.addEventListener('error', (e) => {
  if (e.error || e.message)
    report('error', 'window', 'Uncaught error:', e.error ?? `${e.message} (${e.filename}:${e.lineno})`)
})
window.addEventListener('unhandledrejection', (e) => report('error', 'window', 'Unhandled rejection:', e.reason))
