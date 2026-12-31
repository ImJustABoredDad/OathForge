import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DEFAULT_VIEW_DISTANCE } from '@shared/graphics'
import {
  defaultSettings,
  normalizeAppearance,
  normalizePluginSettings,
  type MySqlSettings,
  type Settings,
  type SettingsSection
} from '@shared/settings'

/** How settings.json looks on disk: like Settings, but the MySQL password is encrypted. */
interface SettingsFile extends Omit<Settings, 'mysql'> {
  version: string
  mysql: Omit<MySqlSettings, 'password'> & { passwordEncrypted?: string }
}

/** The encrypted form of a password, kept so it's only re-encrypted when the password changes. */
interface EncryptedPassword {
  plain: string
  base64: string
}

/**
 * Owns settings.json. The main process reads settings with get(); the renderer reaches the
 * store over IPC. The file is rewritten on every update.
 */
export class SettingsStore {
  private constructor(
    readonly filePath: string,
    private settings: Settings,
    private encrypted: EncryptedPassword | null
  ) {}

  static async open(directory: string): Promise<SettingsStore> {
    const filePath = join(directory, 'settings.json')
    const { settings, encrypted } = await readSettingsFile(filePath)
    const store = new SettingsStore(filePath, settings, encrypted)
    // Creates the file on first run and normalizes a hand-edited one.
    await store.save().catch((err) => console.error('Could not write settings.json:', err))
    return store
  }

  /** A copy of every setting, safe to change (what the renderer gets). */
  get(): Settings {
    return structuredClone(this.settings)
  }

  /**
   * One section, not copied: cheap enough for hot paths (every query, every client file read).
   * Don't change it; update() replaces the section object, so a held reference never changes either.
   */
  section<K extends SettingsSection>(name: K): Readonly<Settings[K]> {
    return this.settings[name]
  }

  /**
   * Replaces one section and writes the file. When the password hasn't changed, the file is
   * written before this returns (no await is hit), so it's safe to call while the app is closing.
   */
  async update<K extends SettingsSection>(section: K, value: Settings[K]): Promise<Settings> {
    if (!Object.hasOwn(defaultSettings, section)) throw new Error(`Unknown settings section "${section}".`)
    // Plugin settings have no fixed keys: each plugin's own values are kept as they are.
    const merged =
      section === 'pluginSettings' ? normalizePluginSettings(value) : mergeSection(defaultSettings[section], value)
    this.settings = {
      ...this.settings,
      [section]: section === 'appearance' ? normalizeAppearance(merged as Settings['appearance']) : merged
    }
    await this.save()
    return this.get()
  }

  private async save(): Promise<void> {
    // Encrypt first, then build the file from the current settings, so an update that
    // arrives while encrypting is not lost.
    while (this.settings.mysql.password && this.encrypted?.plain !== this.settings.mysql.password) {
      const plain = this.settings.mysql.password
      if (!(await safeStorage.isAsyncEncryptionAvailable())) {
        throw new Error('Windows encryption is not available, so the password cannot be stored safely.')
      }
      this.encrypted = { plain, base64: (await safeStorage.encryptStringAsync(plain)).toString('base64') }
    }

    const { password, ...mysql } = this.settings.mysql
    const file: SettingsFile = { version: app.getVersion(), ...this.settings, mysql }
    if (password && this.encrypted) file.mysql.passwordEncrypted = this.encrypted.base64

    mkdirSync(dirname(this.filePath), { recursive: true })
    // Write a temp file and rename it, so a crash can never leave a half-written settings.json.
    const temp = this.filePath + '.tmp'
    writeFileSync(temp, JSON.stringify(file, null, 2) + '\n', 'utf8')
    renameSync(temp, this.filePath)
  }
}

async function readSettingsFile(
  filePath: string
): Promise<{ settings: Settings; encrypted: EncryptedPassword | null }> {
  const defaults = { settings: structuredClone(defaultSettings), encrypted: null }
  if (!existsSync(filePath)) return defaults

  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (err) {
    // Keep the broken file for the user to look at instead of silently overwriting it.
    const backup = filePath.replace(/\.json$/, `.invalid-${Date.now()}.json`)
    renameSync(filePath, backup)
    console.error(`settings.json could not be read and was moved to ${backup}:`, err)
    return defaults
  }

  const settings = {} as Record<SettingsSection, unknown>
  for (const section of Object.keys(defaultSettings) as SettingsSection[]) {
    settings[section] = mergeSection(defaultSettings[section], raw[section])
  }
  const result = settings as Settings
  result.appearance = normalizeAppearance(result.appearance)
  result.pluginSettings = normalizePluginSettings(raw['pluginSettings'])
  migrate(raw, result)

  // A plain "password" typed into the file by hand was taken by mergeSection; it's encrypted on the next save.
  const base64 = (raw['mysql'] as Record<string, unknown> | undefined)?.['passwordEncrypted']
  if (typeof base64 !== 'string' || !base64) return { settings: result, encrypted: null }

  try {
    const { result: plain, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(base64, 'base64'))
    result.mysql.password = plain
    return { settings: result, encrypted: shouldReEncrypt ? null : { plain, base64 } }
  } catch (err) {
    console.error('The stored MySQL password could not be decrypted; it has been cleared.', err)
    result.mysql.password = ''
    return { settings: result, encrypted: null }
  }
}

/** Carries settings over from older versions of the file. */
function migrate(raw: Record<string, unknown>, settings: Settings): void {
  const client = (raw['clientData'] ?? {}) as Record<string, unknown>
  const c = settings.clientData
  // Older versions used the DBC export folder whenever it was set, with no checkbox.
  if (typeof client['customDbcExport'] !== 'boolean' && c.dbcExportPath.trim()) c.customDbcExport = true
  // Older versions had one Data folder that held maps, vmaps and mmaps; now each has its own folder.
  const old = client['serverDataPath']
  if (typeof client['customServerData'] !== 'boolean' && typeof old === 'string' && old.trim()) {
    const folder = old.trim()
    c.customServerData = true
    c.mapsPath = join(folder, 'maps')
    c.vmapsPath = join(folder, 'vmaps')
    c.mmapsPath = join(folder, 'mmaps')
  }
  // Older versions had no graphics settings, and always saved the view distance: their default (2000) was no choice.
  const map = (raw['mapView'] ?? {}) as Record<string, unknown>
  if (!map['graphics'] && map['viewDistance'] === 2000) settings.mapView.viewDistance = DEFAULT_VIEW_DISTANCE
}

/**
 * Takes each key of `defaults` from `value` when it has the right type, otherwise keeps the
 * default. Unknown keys are dropped. A default of null accepts a number or null.
 */
function mergeSection<T extends object>(defaults: T, value: unknown): T {
  const result = { ...defaults }
  if (typeof value !== 'object' || value === null) return result
  const source = value as Record<string, unknown>
  for (const key of Object.keys(defaults) as (keyof T & string)[]) {
    const def = defaults[key]
    const val = source[key]
    const fits =
      def === null
        ? val === null || (typeof val === 'number' && Number.isFinite(val))
        : val !== null && typeof val === typeof def && (typeof val !== 'number' || Number.isFinite(val))
    if (fits) result[key] = val as T[typeof key]
  }
  return result
}
