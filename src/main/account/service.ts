import { app, safeStorage, session, type Session } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ACCOUNT_SITE, parseAccount, type Account } from '@shared/account'
import { errorText } from '@shared/text'

const TIMEOUT = 20_000
/** The website's session cookie (functions/auth.js of the site). */
const COOKIE = '__Host-of_session'

/** What stays on disk between starts, encrypted for this Windows user. Never the password. */
interface Saved {
  token: string
  /** When the session ends, in seconds since 1970. */
  expires: number
  account: Account
}

/** The website said no: `status` 401 means signed out. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

/**
 * Signs in to the Oath Forge website and remembers it. The session cookie lives in a browser session of its own, in
 * memory, that no page of the app uses, so neither the app's page nor a plugin's can read it.
 */
export class AccountService {
  private account: Account | null = null
  private browser: Session | null = null
  private last: Promise<unknown> = Promise.resolve()
  private readonly file = join(app.getPath('userData'), 'account.dat')

  constructor(private readonly changed: (account: Account | null) => void) {}

  /** The account signed in when the app was last open, without asking the website. Call once at startup. */
  async start(): Promise<void> {
    let saved: Saved
    try {
      saved = JSON.parse((await safeStorage.decryptStringAsync(readFileSync(this.file))).result) as Saved
      if (!(saved.expires > Date.now() / 1000)) throw new Error('The session is over.')
      await this.cookies().set({
        url: ACCOUNT_SITE,
        name: COOKIE,
        value: saved.token,
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        expirationDate: saved.expires
      })
    } catch {
      return // Never signed in, signed in too long ago, or a copy of another computer's folder.
    }
    this.account = saved.account
  }

  get(): Account | null {
    return this.account
  }

  /** Asks the website who is signed in. Without internet it stays as it was. */
  refresh(): Promise<Account | null> {
    return this.inTurn(async () => {
      if (!this.account) return null
      try {
        await this.load()
      } catch (err) {
        if (!(err instanceof Refused) || err.status !== 401) throw err
        await this.forget()
      }
      return this.account
    })
  }

  login(email: string, password: string): Promise<void> {
    return this.enter({ action: 'login', email, password })
  }

  signup(name: string, email: string, password: string): Promise<void> {
    return this.enter({ action: 'signup', name, email, password })
  }

  /** Signs out here, or with `everywhere` on every device. */
  logout(everywhere: boolean): Promise<void> {
    return this.inTurn(async () => {
      try {
        await this.call({ action: everywhere ? 'logout-all' : 'logout' })
      } catch (err) {
        // This computer forgets the session either way. The other devices are only out if the website said so.
        if (everywhere && !(err instanceof Refused && err.status === 401)) throw err
      }
      await this.forget()
    })
  }

  /**
   * Asks one of the website's functions (`/api/…`) as the signed-in account, or as nobody. Without `body` it is a GET.
   * Throws Refused when the website says no, a plain Error when it can't be reached.
   */
  ask(path: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call(body, path)
  }

  private enter(body: Record<string, string>): Promise<void> {
    return this.inTurn(async () => {
      await this.call(body)
      await this.load()
    })
  }

  /** One request after another: an answer about the old session must not undo a new one. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work)
    this.last = next.catch(() => {})
    return next
  }

  private async load(): Promise<void> {
    const { account } = await this.call({ action: 'me' })
    this.account = parseAccount(account)
    await this.save()
    this.changed(this.account)
  }

  private async save(): Promise<void> {
    const [cookie] = await this.cookies().get({ url: ACCOUNT_SITE, name: COOKIE })
    // Without the system's encryption the session is only kept until the app closes.
    if (!cookie || !this.account || !(await safeStorage.isAsyncEncryptionAvailable())) return
    const saved: Saved = { token: cookie.value, expires: cookie.expirationDate ?? 0, account: this.account }
    try {
      writeFileSync(this.file, await safeStorage.encryptStringAsync(JSON.stringify(saved)))
    } catch (err) {
      console.error('Could not remember the account:', errorText(err))
    }
  }

  private async forget(): Promise<void> {
    this.account = null
    rmSync(this.file, { force: true })
    await this.cookies().remove(ACCOUNT_SITE, COOKIE)
    this.changed(null)
  }

  private get ses(): Session {
    return (this.browser ??= session.fromPartition('account')) // no "persist:": Chromium would write the cookie down as it is
  }

  private cookies(): Session['cookies'] {
    return this.ses.cookies
  }

  private async call(body?: Record<string, unknown>, path = '/api/auth'): Promise<Record<string, unknown>> {
    let response: Response
    try {
      response = await this.ses.fetch(`${ACCOUNT_SITE}${path}`, {
        ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT)
      })
    } catch (err) {
      // The cause (no such host, timed out, a bad certificate…) is for the log.
      throw new Error('The Oath Forge website could not be reached. Check your internet connection and try again.', {
        cause: err
      })
    }
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
    if (response.ok && data) return data
    const reason =
      typeof data?.error === 'string' ? data.error.slice(0, 500) : `The website answered ${response.status}.`
    throw new Refused(reason, response.status)
  }
}
