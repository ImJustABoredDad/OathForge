/** Where the app's exports go (see main/exports.ts). */
export interface ExportFolders {
  /** The main Exports folder. */
  root: string
  /** Where the root came from: the Settings folder, the Exports folder next to Oath Forge, or the fallback in Documents. */
  source: 'settings' | 'app' | 'documents'
  /** Recorded SQL sessions: <root>\Sessions. */
  sessions: string
  /** Exported DBC files: the DBC export folder setting, else <root>\DBC. */
  dbc: string
}
