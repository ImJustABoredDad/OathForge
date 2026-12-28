/** The log files in the logs folder (main/logs.ts writes them): the app's own and the plugins'. */

export type LogLevel = 'info' | 'warn' | 'error'

/** One entry as a window sends it. The time is the moment it is written. */
export interface LogEntry {
  level: LogLevel
  /** The message; an error's stack on the lines after it. */
  text: string
  /** Where it comes from, shown in brackets ("window", "plugin chests"). */
  source?: string
  /** The plugin whose log it goes in. Without it: the app's log. */
  plugin?: string
  /** One of that plugin's extra log files (core.logger.file(name)). */
  file?: string
}

/** What an extra log file of a plugin may be called (a letter first: <id>.1.log is the plugin's log before this one). */
export const LOG_FILE_NAME = /^[a-z][a-z0-9_-]{0,40}$/i

const MAX_VALUE = 4000

/** Anything as text for a log: errors with their stack (and the SQL that failed), objects as JSON. */
export function logText(...values: unknown[]): string {
  return values.map(valueText).join(' ')
}

function valueText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) {
    const stack = value.stack?.includes(value.message)
      ? value.stack
      : `${value.name}: ${value.message}\n${value.stack ?? ''}`
    const { sql } = value as { sql?: unknown }
    const cause = value.cause === undefined ? '' : `\nCaused by: ${valueText(value.cause)}`
    return stack.trimEnd() + (typeof sql === 'string' ? `\nSQL: ${sql.slice(0, 1000)}` : '') + cause
  }
  try {
    return (JSON.stringify(value) ?? String(value)).slice(0, MAX_VALUE)
  } catch {
    return String(value)
  }
}
