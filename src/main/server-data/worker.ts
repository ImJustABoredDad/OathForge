import { parentPort } from 'node:worker_threads'
import { logText, type LogLevel } from '@shared/logs'
import { errorText } from '@shared/text'
import { ServerData, type ServerDataSettings } from '.'

/** The thread that reads the server's maps, vmaps and mmaps (thread.ts starts it and asks). One question at a time. */

/** The questions it answers: ServerData's own methods. */
export type ServerDataMethod = 'status' | 'heights' | 'path' | 'raycast' | 'navmesh' | 'lineOfSight'

export interface ServerDataRequest {
  method: ServerDataMethod
  args: unknown[]
  settings: ServerDataSettings
}

export type ServerDataResponse =
  | { result: unknown }
  | { error: string; stack?: string }
  /** A line for the app's log: only the main process writes the log files. */
  | { log: LogLevel; text: string }

const tell = (message: ServerDataResponse): void => parentPort!.postMessage(message)
console.warn = (...values: unknown[]) => tell({ log: 'warn', text: logText(...values) })
console.error = (...values: unknown[]) => tell({ log: 'error', text: logText(...values) })

let settings: ServerDataSettings
const data = new ServerData(() => settings)

parentPort!.on('message', (request: ServerDataRequest) => {
  settings = request.settings
  try {
    const answer = data[request.method] as (...args: unknown[]) => unknown
    tell({ result: answer.apply(data, request.args) })
  } catch (err) {
    tell({ error: errorText(err), stack: err instanceof Error ? err.stack : undefined })
  }
})
