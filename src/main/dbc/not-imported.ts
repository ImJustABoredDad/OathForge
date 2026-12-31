/** Whether a query failed because its table (or the whole DBC database) isn't there: the DBC file was never imported. */
export function notImported(err: unknown): boolean {
  return ['ER_NO_SUCH_TABLE', 'ER_BAD_DB_ERROR'].includes((err as { code?: string } | null)?.code ?? '')
}

/** The error to throw: `message`, which says what to import, when that is the reason; else the error as it is. */
export function askToImport(err: unknown, message: string): unknown {
  return notImported(err) ? new Error(message) : err
}
