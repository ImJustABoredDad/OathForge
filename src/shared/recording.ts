/** SQL recording (the Record button): see main/database/recorder.ts. */
export interface RecordingState {
  recording: boolean
  /** When it started (ms since 1970), or null. */
  startedAt: number | null
  /** Statements that changed a database since it started. */
  statements: number
}

/** What stopping wrote. */
export interface RecordingResult {
  /** The session folder, or null when nothing was recorded (no folder is made). */
  folder: string | null
  statements: number
  /** The .sql files in it, one per database. */
  files: string[]
}
