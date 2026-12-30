/** A bug report on its way to the website (functions/bugs.js of the site), which shows it in its admin panel. */
export interface BugReport {
  /** What went wrong, in a few words. */
  title: string
  details: string
  /** The page it happened on, by its name; '' for none in particular. */
  place: string
  /** How to reach someone who isn't signed in; '' for not at all. */
  contact: string
  /** The end of the app's log as `bugs.log()` gave it, '' to leave it out. */
  log: string
}

/** The most characters of each part. The website refuses more (lib/bugs.js there has the same numbers). */
export const BUG_LIMITS = { title: 120, details: 5000, place: 60, contact: 200, log: 12000 }
