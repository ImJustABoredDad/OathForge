import { app } from 'electron'
import { homedir, release } from 'node:os'
import { BUG_LIMITS, type BugReport } from '@shared/bugs'
import { builtInVersion } from '@shared/versions'
import type { AccountService } from './account/service'
import { readLogEnd } from './logs'
import type { SettingsStore } from './settings/store'
import type { VersionService } from './versions'

/**
 * Report a Bug: sends what the user wrote to the website, with the app's version, Windows' and the game version. As the
 * signed-in account, or as nobody. Nothing is sent before the user presses Send.
 */
export class BugReports {
  constructor(
    private readonly account: AccountService,
    private readonly settings: SettingsStore,
    private readonly versions: VersionService
  ) {}

  /** The end of the app's log as a report holds it: the user's own folder, and with it their Windows name, is only "~". */
  log(): string {
    const home = homedir()
      .split(/[\\/]+/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      // Also as in a link (/) or written out in JSON (\\).
      .join('[\\\\/]+')
    // Longer names that only start the same (C:\Users\Al and C:\Users\Alice) are other folders.
    const text = readLogEnd(BUG_LIMITS.log * 2).replace(new RegExp(`${home}(?![\\w-])`, 'gi'), '~')
    if (text.length <= BUG_LIMITS.log) return text
    const end = text.slice(-BUG_LIMITS.log)
    return end.slice(end.indexOf('\n') + 1)
  }

  async send({ title, details, place, contact, log }: BugReport): Promise<void> {
    await this.account.ask('/api/bugs', { title, details, place, contact, log, ...this.about() })
  }

  /** What goes with every report. */
  about(): { version: string; system: string } {
    const id = this.settings.section('gameVersion').selected
    const game = builtInVersion(id)?.name ?? this.versions.packs().find((pack) => pack.id === id)?.name ?? id
    return { version: app.getVersion(), system: `Windows ${release()}, ${game}`.slice(0, 200) }
  }
}
