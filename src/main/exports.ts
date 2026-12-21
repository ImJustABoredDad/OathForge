import { app } from 'electron'
import { join } from 'node:path'
import type { ExportFolders } from '@shared/exports'
import { appFolder, canWrite } from './folders'
import { dbcExportFolder } from '@shared/settings'
import type { SettingsStore } from './settings/store'

/**
 * Where everything the app exports goes. One main Exports folder (Settings, else an "Exports"
 * folder next to Oath Forge, else Exports in the user's Documents when neither can be written to:
 * Program Files, a macOS app bundle, a read-only install) with a subfolder per kind:
 *   Exports\Sessions  recorded SQL sessions (the Record button)
 *   Exports\DBC       exported DBC files, unless the DBC export folder is set in Settings
 *   Exports\Maps      edited ADT files (the Editor's edit mode), laid out like the client's World\Maps\…
 */

export function exportFolders(settings: SettingsStore): ExportFolders {
  const chosen = settings.section('exports').path.trim()
  const candidates: { path: string; source: ExportFolders['source'] }[] = [
    ...(chosen ? [{ path: chosen, source: 'settings' as const }] : []),
    { path: join(appFolder(), 'Exports'), source: 'app' },
    { path: join(app.getPath('documents'), 'Oath Forge', 'Exports'), source: 'documents' }
  ]
  // The last one is used even when it can't be written: the export then fails with its own error.
  const found = candidates.find((c) => canWrite(c.path)) ?? candidates[candidates.length - 1]!
  return {
    root: found.path,
    source: found.source,
    sessions: join(found.path, 'Sessions'),
    dbc: dbcExportFolder(settings.section('clientData')) || join(found.path, 'DBC'),
    maps: join(found.path, 'Maps')
  }
}
