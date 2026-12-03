// Who may be shown the dashboard (the board lists and the settings: the pages inside the
// app's signed-in frame), decided the same way by the server before it renders a page
// (server/middleware/access.ts) and by the app for a link followed inside it
// (app/middleware/signed-in.ts). Pure: no Vue, no h3.

/** Why a session ended, when the server can say: the account was suspended. */
export type SessionEnded = 'suspended'

/** The 401 an API route answers a browser with no session (the access middleware's wording). */
export const SIGN_IN_FIRST = 'Sign in first.'

/** A dashboard page: `/boards`, `/settings` and everything under them. */
export function isDashboardPath(pathname: string): boolean {
  return /^\/(boards|settings)(\/|$)/.test(pathname)
}

/** The Server Admin tab: the admin's alone. */
const ADMIN_PAGE = /^\/settings\/admin\/?$/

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
 * Where a request for the page `pathname` goes instead of being shown, or null to show it.
 * Only dashboard pages are decided here. Public mode without a session: the sign-in page,
 * never the frame; an unknown asker counts as signed out. The admin's tab for anyone else:
 * the account tab. Local mode: a device that is not paired goes to pairing.
 */
export function dashboardTarget(pathname: string, asker: Asker): string | null {
  if (!isDashboardPath(pathname)) return null
  if (asker === null) return loginPath({ next: pathname })
  if (asker.mode === 'local') return asker.trusted ? null : '/pair'
  if (!asker.user) return loginPath({ next: pathname, ended: asker.ended })
  if (ADMIN_PAGE.test(pathname) && !asker.user.isAdmin) return '/settings/account'
  return null
}
