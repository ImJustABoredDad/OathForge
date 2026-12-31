import { app, BrowserWindow } from 'electron'
import { isAppLink, LINK_PROTOCOL, linkedPlugin } from '@shared/app-link'
import { IpcChannel } from '@shared/ipc'

const pluginIn = (args: string[]): string | null => args.map(linkedPlugin).find((id) => id !== null) ?? null

/** Has Windows open the links with this copy. */
function register(): void {
  if (app.isPackaged) {
    if (!app.setAsDefaultProtocolClient(LINK_PROTOCOL))
      console.warn('Could not register for the website’s Install buttons.')
    return
  }
  // Run from source: only while it runs, and never in place of an installed copy.
  const args = [app.getAppPath()]
  const ours = app.isDefaultProtocolClient(LINK_PROTOCOL, process.execPath, args)
  if (!ours && app.getApplicationNameForProtocol(`${LINK_PROTOCOL}://`)) return
  app.setAsDefaultProtocolClient(LINK_PROTOCOL, process.execPath, args)
  app.on('will-quit', () => app.removeAsDefaultProtocolClient(LINK_PROTOCOL, process.execPath, args))
}

/**
 * The website's Install buttons (shared/app-link.ts). Windows starts the copy of Oath Forge that was opened last with
 * the link; when that copy runs already, the new one hands it over and closes. The page asks before anything is
 * installed (components/plugin-link.ts there).
 */
export class AppLinks {
  /** The plugin asked for, until the page takes it. */
  private asked = pluginIn(process.argv)

  /** Call before the app is ready, with its profile folder set. False: another copy has the link, and this one closes. */
  start(openWindow: () => BrowserWindow | null): boolean {
    // Per profile folder, so per copy. Opening the same copy a second time by hand still works: only a link is handed over.
    const first = app.requestSingleInstanceLock()
    if (!first && process.argv.some(isAppLink)) {
      app.quit()
      return false
    }
    app.on('second-instance', (_e, args) => {
      if (!args.some(isAppLink)) return
      this.asked = pluginIn(args)
      void app.whenReady().then(() => {
        const win = openWindow()
        if (!win) return // still starting: the page asks for the link itself
        if (win.isMinimized()) win.restore()
        win.focus()
        win.webContents.send(IpcChannel.pluginLinked)
      })
    })
    register()
    return true
  }

  /** The plugin a link asked for, once. */
  take(): string | null {
    const id = this.asked
    this.asked = null
    return id
  }
}
