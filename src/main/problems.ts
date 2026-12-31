import { ClientFilesUnavailable } from './client/client-files'
import { ClientDataUnavailable } from './dbc/client-data'

/**
 * Logs an error the app goes on without (a list stays empty, a model isn't drawn). What is only missing (no client
 * folder set, a file nobody made yet) is no problem and is left out.
 */
export function noteProblem(what: string, err: unknown): void {
  if (err instanceof ClientFilesUnavailable || err instanceof ClientDataUnavailable) return
  if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return
  console.warn(`${what}:`, err)
}
