import { app, BrowserWindow, net, powerMonitor, type WebContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ACCOUNT_SITE } from '@shared/account'
import { CORE_PLUGIN_META } from '@shared/core-plugins'
import { errorText } from '@shared/text'
import type { SettingsStore } from './settings/store'

const MINUTE = 60_000
/** How often an open copy reports. The website counts one as open for ten minutes after a report. */
const EVERY = 5 * MINUTE
/** Away from the keyboard and mouse this long (seconds): not in use. */
const IDLE = 300
/** Minutes kept for the next report while the website can't be reached. */
const MOST_KEPT = 600

/**
 * Reports to the website (functions/usage.js of the site) that this copy is open, in front or not, and the minutes each
 * tool was worked in, for its admin panel. A report holds a random number made for this copy, the open tool and the minutes: nothing about the
 * account, the computer or the work itself. A plugin the website doesn't offer is only "custom", its name stays here.
 * Settings → Other Settings turns it off, and nothing is counted before the user was told of it (settings.usage).
 */
export class UsageService {
  /** The tool open in each window, by its page's id. */
  private readonly open = new Map<number, string>()
  private readonly minutes = new Map<string, number>()
  /** The tool worked in last. */
  private current = ''
  private sent = 0
  private failed = false

  constructor(
    private readonly settings: SettingsStore,
    /** The ids of the plugins the website offers. */
    private readonly offered: () => Promise<Set<string>>
  ) {}

  start(): void {
    setInterval(() => void this.tick(), MINUTE)
  }

  /** A window shows a tool: a core plugin's or a plugin's id, '' for the app's own pages. */
  opened(page: WebContents, tool: string): void {
    if (!this.open.has(page.id)) page.once('destroyed', () => this.open.delete(page.id))
    this.open.set(page.id, tool)
  }

  private async tick(): Promise<void> {
    const { share, told } = this.settings.section('usage')
    if (!share || !told) return this.minutes.clear()
    const win = BrowserWindow.getFocusedWindow()
    const kept = [...this.minutes.values()].reduce((sum, n) => sum + n, 0)
    if (win && powerMonitor.getSystemIdleTime() < IDLE && kept < MOST_KEPT) {
      const tool = (this.current = this.open.get(win.webContents.id) ?? '')
      this.minutes.set(tool, (this.minutes.get(tool) ?? 0) + 1)
    }
    if (Date.now() - this.sent < EVERY) return
    this.sent = Date.now()
    const report = new Map(this.minutes)
    try {
      // Not worked in yet: what its window shows.
      await this.send(report, this.current || ([...this.open.values()][0] ?? ''))
      this.failed = false
    } catch (err) {
      // Offline, most likely: the minutes go with the next report. One line in the log, not one every five minutes.
      if (!this.failed) console.warn('Usage report not sent:', errorText(err))
      this.failed = true
      return
    }
    for (const [tool, n] of report) {
      const left = (this.minutes.get(tool) ?? 0) - n
      if (left > 0) this.minutes.set(tool, left)
      else this.minutes.delete(tool)
    }
  }

  private async send(report: Map<string, number>, current: string): Promise<void> {
    const isOwn = (tool: string): boolean => !tool || Object.hasOwn(CORE_PLUGIN_META, tool)
    const offered = [...report.keys(), current].every(isOwn) ? null : await this.offered()
    const nameOf = (tool: string): string => (isOwn(tool) || offered?.has(tool) ? tool : 'custom')
    const minutes: Record<string, number> = {}
    for (const [tool, n] of report) minutes[nameOf(tool)] = (minutes[nameOf(tool)] ?? 0) + n
    // Not through the account's session: the report must not say who sent it.
    const response = await net.fetch(`${ACCOUNT_SITE}/api/usage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ copy: this.copy(), now: nameOf(current), minutes }),
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000)
    })
    if (!response.ok) throw new Error(`The website answered ${response.status}.`)
  }

  /** The random number that stands for this copy of the app. */
  private copy(): string {
    const file = join(app.getPath('userData'), 'usage-id')
    try {
      const id = readFileSync(file, 'utf8').trim()
      if (/^[a-f0-9]{32}$/.test(id)) return id
    } catch {
      // The first report.
    }
    const id = randomBytes(16).toString('hex')
    writeFileSync(file, id)
    return id
  }
}
