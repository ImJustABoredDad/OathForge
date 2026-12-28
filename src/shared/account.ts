/**
 * The Oath Forge account: the same one as on the website, which holds it (functions/auth.js of the site). The main
 * process does the talking (main/account/service.ts); the page only ever sees what is in `Account`.
 */

export const ACCOUNT_SITE = 'https://oathforge.steede.app'
/** Where the name, email and password are changed: only on the website. */
export const ACCOUNT_PAGE = `${ACCOUNT_SITE}/account.html`

/** The signed-in account. */
export interface Account {
  name: string
  email: string
  /** Security level, 0 to 99 (1 is a subscriber, 99 an admin). For showing: the website checks it itself. */
  level: number
  /** When the account was made, in seconds since 1970. */
  createdAt: number
  /** Whether they pay for the subscription. For showing: what it unlocks must be checked by the website itself. */
  subscribed: boolean
  /** The picture as a `data:` address, '' without one. */
  avatar: string
}

/** The website stores a picture as a small JPEG, in base64 (40 KB at most). */
const PICTURE = /^[A-Za-z0-9+/]{1,54000}={0,2}$/

/** Reads the website's answer. It comes from the internet: anything unexpected in it is an error. */
export function parseAccount(value: unknown): Account {
  const { name, email, level, created_at: createdAt, avatar, subscribed } = (value ?? {}) as Record<string, unknown>
  if (typeof name !== 'string' || typeof email !== 'string' || !Number.isInteger(level) || !Number.isInteger(createdAt))
    throw new Error('The website’s answer about your account could not be read.')
  return {
    name: name.slice(0, 100),
    email: email.slice(0, 300),
    level: level as number,
    createdAt: createdAt as number,
    subscribed: subscribed === true,
    avatar: typeof avatar === 'string' && PICTURE.test(avatar) ? `data:image/jpeg;base64,${avatar}` : ''
  }
}
