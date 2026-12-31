import {
  app,
  BrowserWindow,
  nativeTheme,
  screen,
  shell,
  type BrowserWindowConstructorOptions,
  type Event
} from 'electron'
import { join } from 'node:path'
import type { WindowSettings } from '@shared/settings'
import type { SettingsStore } from './settings/store'
import { IpcChannel } from '@shared/ipc'
import { recorder } from './database/recorder'
import { APP_VERSION } from '../app-version'

/**
 * A window showing the app's renderer: the main window, or a window of its own for a plugin
 * view or a page (`hash` tells the renderer which; see main.ts there).
 */
function appWindow(options: BrowserWindowConstructorOptions, hash?: string): BrowserWindow {
  const win = new BrowserWindow({
    minWidth: 320,
    minHeight: 240,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181c' : '#f3f4f6',
    icon: join(app.getAppPath(), 'assets', 'oath-forge.ico'),
    title: 'Oath Forge',
    autoHideMenuBar: true,
    ...options,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.setMenu(null)

  // Links open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // The page stays where it is: another one in this window would get everything window.api can do. (A reload is fine.)
  const stay = (e: Event & { url: string }): void => {
    const page = (url: string): string => url.split('#')[0]!
    if (page(e.url) === page(win.webContents.getURL())) return
    e.preventDefault()
    console.warn(`A link to ${e.url.slice(0, 200)} was not opened in the app's window.`)
    if (e.url.startsWith('https://')) void shell.openExternal(e.url)
  }
  win.webContents.on('will-navigate', stay)
  win.webContents.on('will-redirect', stay)

  // `npm run dev` serves the renderer from electron-vite's dev server (hot reload); the packaged app loads the built file.
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : {})
  return win
}

export function createMainWindow(settings: SettingsStore): BrowserWindow {
  const saved = settings.section('window')
  const position = isOnScreen(saved) ? { x: saved.x!, y: saved.y! } : {}

  const win = appWindow({
    ...position,
    title: `Oath Forge ${APP_VERSION}`,
    width: saved.width,
    height: saved.height,
    minWidth: 900,
    minHeight: 600
  })
  // Keeps the version (the page's <title> has none).
  win.on('page-title-updated', (e) => e.preventDefault())
  win.once('ready-to-show', () => {
    if (saved.maximized) win.maximize()
    win.show()
  })

  // Remember size, position and maximized state for next time. The write happens
  // synchronously inside update(), so it completes before the app quits.
  win.on('close', (e) => {
    // A session is being recorded: the window stays, and asks to stop it first (it closes itself after).
    if (recorder.state.recording && !win.webContents.isCrashed()) {
      e.preventDefault()
      win.webContents.send(IpcChannel.recordingCloseRequested)
      return
    }
    const bounds = win.getNormalBounds()
    settings
      .update('window', { ...bounds, maximized: win.isMaximized() })
      .catch((err) => console.error('Could not save the window position:', err))
  })
  return win
}

/** A window of its own for a plugin view or a page (see PluginHost.openWindow). */
export function createAppWindow(options: {
  title: string
  width: number
  height: number
  hash: string
}): BrowserWindow {
  const win = appWindow({ title: options.title, width: options.width, height: options.height }, options.hash)
  // Keeps the title asked for (the page's <title> is Oath Forge).
  win.on('page-title-updated', (e) => e.preventDefault())
  win.once('ready-to-show', () => win.show())
  return win
}

/** False when no saved position exists or it's off every screen (for example a monitor was unplugged). */
function isOnScreen(w: WindowSettings): boolean {
  if (w.x === null || w.y === null) return false
  const { x, y } = w
  return screen.getAllDisplays().some(({ workArea: a }) => {
    // At least the top 100 x 40 px of the window (where the title bar is) must be visible.
    return x + 100 > a.x && x < a.x + a.width - 100 && y >= a.y - 10 && y < a.y + a.height - 40
  })
}
