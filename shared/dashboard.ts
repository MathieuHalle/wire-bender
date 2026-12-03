// Who may be shown the dashboard (the board lists and the settings: the pages inside the
// app's signed-in frame), decided the same way by the server before it renders a page
// (server/middleware/access.ts) and by the app for a link followed inside it
// (app/middleware/signed-in.ts). Pure: no Vue, no h3.

/** Why a session ended, when the server can say: the account was suspended. */
export type SessionEnded = 'suspended'

/** The 401 an API route answers a browser with no session (the access middleware's wording). */
export const SIGN_IN_FIRST = 'Sign in first.'

/**
 * A path as the app's router reads it, so no spelling of a page gets by the rule: without
 * its query and fragment, percent-encoding decoded (left as written when it is malformed),
 * in lower case (the router matches without regard to case), repeated slashes as one, and no
 * trailing slash. `/Boards/`, `//boards` and `/%62oards?x=1` are all `/boards`.
 */
export function normalPath(path: string): string {
  let p = path.split(/[?#]/)[0]!
  try {
    p = decodeURIComponent(p)
  } catch {
    // Malformed encoding: no page has such an address; read it as written.
  }
  p = p.toLowerCase().replace(/\/{2,}/g, '/')
  return p.length > 1 ? p.replace(/\/$/, '') : p
}

/**
 * The dashboard page a path names, as its normal path (`/boards/trash`), or null: `/boards`,
 * `/settings` and everything under them. By prefix, not by a list of pages: an address
 * under them that is no page is decided like a page (which pages exist is the router's to
 * say, and an app that extends this one may add its own there).
 */
export function dashboardPage(path: string): string | null {
  const p = normalPath(path)
  return /^\/(boards|settings)(\/|$)/.test(p) ? p : null
}

/** A dashboard page, in any spelling. */
export function isDashboardPath(path: string): boolean {
  return dashboardPage(path) !== null
}

/** The Server Admin tab: the admin's alone. */
const ADMIN_PAGE = '/settings/admin'

/**
 * The sign-in page's address. A suspended account is told so (`?error=suspended`); anyone
 * else comes back to `next` after signing in (the login page checks it is a page of this app).
 */
export function loginPath(o: { next?: string | null, ended?: SessionEnded | null } = {}): string {
  if (o.ended) return `/login?error=${o.ended}`
  return o.next ? `/login?next=${encodeURIComponent(o.next)}` : '/login'
}

/**
 * Who is asking for a page. Public mode: the session's user or none, and why the session
 * ended if the server knows. Local mode: this computer or a paired device (`trusted`), or
 * a device that is not paired. `null`: who is asking could not be read (the app's own load
 * of `/api/me` failed).
 */
export type Asker
  = | { mode: 'public', user: { isAdmin: boolean } | null, ended?: SessionEnded | null }
    | { mode: 'local', trusted: boolean }
    | null

/**
 * Where a request for the page `path` goes instead of being shown, or null to show it.
 * Only dashboard pages are decided here, in any spelling the router would route to one
 * (normalPath). Public mode without a session: the sign-in page, never the frame, with the
 * page's normal path to come back to; an unknown asker counts as signed out. The admin's tab
 * for anyone else: the account tab. Local mode: a device that is not paired goes to pairing.
 */
export function dashboardTarget(path: string, asker: Asker): string | null {
  const page = dashboardPage(path)
  if (page === null) return null
  if (asker === null) return loginPath({ next: page })
  if (asker.mode === 'local') return asker.trusted ? null : '/pair'
  if (!asker.user) return loginPath({ next: page, ended: asker.ended })
  if (page === ADMIN_PAGE && !asker.user.isAdmin) return '/settings/account'
  return null
}
