// Navigation rules for the dashboard: which board lists and settings tabs each mode shows,
// where `/` sends you, and the wording of sign-in errors. Pure: no Vue.
import { SIGN_IN_FIRST, dashboardPage, dashboardTarget, isDashboardPath, loginPath, type Asker } from '#shared/dashboard'
import type { Me } from '../composables/useMe'

export type BoardList = 'mine' | 'shared' | 'trash'
export type SettingsTab = 'account' | 'devices' | 'connections' | 'admin'

/** The board lists this mode shows: "shared with me" only exists with accounts. */
export function boardLists(me: Me): BoardList[] {
  return me.mode === 'local' ? ['mine', 'trash'] : ['mine', 'shared', 'trash']
}

/** The settings tabs this mode and user see, in display order. */
export function settingsTabs(me: Me): SettingsTab[] {
  const tabs: SettingsTab[] = me.mode === 'local' ? ['account', 'devices', 'connections'] : ['account', 'connections']
  if (me.mode === 'public' && me.user?.isAdmin) tabs.push('admin')
  return tabs
}

/** Public mode with nobody signed in: the dashboard pages need a sign-in first. */
export function needsLogin(me: Me): boolean {
  return me.mode === 'public' && !me.user
}

/** The user the account menu shows: only public mode has accounts; local mode's `Local` row is not one. */
export function menuUser(me: Me): Me['user'] {
  return me.mode === 'public' ? me.user : null
}

/**
 * What the foot of the sidebar shows, from the mode the server states: the account menu
 * (public mode, signed in), a sign-in link (public mode, nobody signed in), or local mode's
 * `Local` control. Nothing while who is asking is not known: an unknown user is never taken
 * for local mode.
 */
export type AccountControl = 'account' | 'sign-in' | 'local'
export function accountControl(me: Me | null): AccountControl | null {
  if (!me) return null
  if (me.mode === 'local') return 'local'
  return me.user ? 'account' : 'sign-in'
}

/** Who is asking, as the dashboard's rule reads it (shared/dashboard.ts): a `me` that could not be loaded is unknown. */
export function askerOf(me: Me | null): Asker {
  if (!me) return null
  // Local mode only answers /api/me to this computer and paired devices.
  if (me.mode === 'local') return { mode: 'local', trusted: true }
  return { mode: 'public', user: me.user ? { isAdmin: me.user.isAdmin } : null, ended: me.ended }
}

/** `dashboardStep`'s answer while who is asking is still being read: decide nothing yet. */
export const WAIT = Symbol('wait')

/** What the app knows besides `me` when it decides a dashboard link. */
export interface StepFacts {
  /** The load of `/api/me` failed (the server could not be reached). */
  failed?: boolean
  /** The mode the server stated with the page it rendered (app/plugins/serverMode.ts); null when unknown. */
  mode?: 'local' | 'public' | null
  /** The server drew this very page for this browser, so it already let it in. */
  rendered?: boolean
}

/**
 * Where a link to the dashboard page `path` goes instead, null to show it, or WAIT while
 * `me` is still being read (the caller waits for it: nothing is decided on an unknown asker).
 * With `me` loaded, the shared rule decides. Without it:
 * - local mode (as the server stated it) shows the page, loaded or not: this computer's user
 *   is never sent to a sign-in page local mode does not have;
 * - a page the server rendered stays (it let this browser in; a network failure changes nothing);
 * - a load that failed, in public mode or with the mode unknown, counts as signed out.
 */
export function dashboardStep(path: string, me: Me | null, facts: StepFacts = {}): string | null | typeof WAIT {
  if (!isDashboardPath(path)) return null
  if (me) return dashboardTarget(path, askerOf(me))
  if (facts.mode === 'local' || facts.rendered) return null
  return facts.failed ? dashboardTarget(path, null) : WAIT
}

/**
 * An API call from an open page was refused with `status` and `body`: where the page goes,
 * or null to let the caller show its error. A 401 that says the account is suspended goes to
 * the sign-in page with that message, from any page; an ordinary "Sign in first." (signed
 * out in another tab, a session that ran out) leaves a dashboard page for the sign-in page.
 */
export function apiRefusalTarget(status: number | undefined, body: unknown, path: string): string | null {
  if (status !== 401 || typeof body !== 'object' || body === null) return null
  const { error, reason } = body as { error?: unknown, reason?: unknown }
  if (reason === 'suspended') return loginPath({ ended: 'suspended' })
  const page = dashboardPage(path)
  return error === SIGN_IN_FIRST && page ? loginPath({ next: page }) : null
}

/**
 * `me` was read again while a page was open (the window came back into view): where the page
 * goes when the session it had is over, or null. Only a tab that was signed in, or a
 * dashboard page, is moved: a visitor looking at a shared board stays on it.
 */
export function sessionOverTarget(before: Me | null, now: Me | null, path: string): string | null {
  if (!now || !needsLogin(now) || path === '/login') return null
  const page = dashboardPage(path)
  if (!before?.user && !page) return null
  return loginPath({ next: page, ended: now.ended })
}

/** Where `/` goes: the page to return to, else the boards; null shows the signed-out home page. */
export function homeTarget(me: Me, back: string | null): string | null {
  return needsLogin(me) ? null : (back ?? '/boards')
}

/**
 * What `/` does with the stored return path (`stored`, already checked by returnPath):
 * signed in (or local mode), it goes there and the path is used up; signed out, it shows the
 * intro and keeps the path, which the sign-in that follows still needs.
 */
export function homeStep(me: Me, stored: string | null): { to: string | null, clearStored: boolean } {
  const signedOut = needsLogin(me)
  return { to: homeTarget(me, signedOut ? null : stored), clearStored: !signedOut }
}

/**
 * A board list request failed with `status`. A 401 in public mode may mean this browser
 * signed out meanwhile (another tab): `reloadMe` reads who we are again, and if nobody is
 * signed in now the list goes to /login. Anything else (or /api/me unreachable, or still
 * signed in) is a real failure: null, and the list shows its error, never "Loading…" for ever.
 */
export async function listFailureTarget(status: number | undefined, me: Me | null, reloadMe: () => Promise<Me | null>): Promise<string | null> {
  if (status !== 401 || me?.mode !== 'public') return null
  const now = await reloadMe()
  return now && needsLogin(now) ? '/login' : null
}

/** Pages a deleted account waiting for its restore (ruling R1) may open. */
const PENDING_DELETION_PAGES = new Set(['/account/deleted', '/logout'])

/** Where a link to `path` must go instead: /account/deleted for a deleted account's session, else null. */
export function pendingDeletionTarget(me: Me | null, path: string): string | null {
  return me?.user?.deletedAt && !PENDING_DELETION_PAGES.has(path) ? '/account/deleted' : null
}

/** What each sign-in error code (`?error=`) says. */
export const SIGN_IN_ERRORS: Record<string, string> = {
  taken: 'That sign-in is already used by another WireBender account, so it was not linked.',
  suspended: 'This account is suspended.',
  deleted: 'This account is deleted.',
  gone: 'The account this sign-in belonged to no longer exists.',
  oauth: 'Sign-in did not finish. Try again.'
}

/** The text for an error code; an unknown code reads as a sign-in that did not finish. */
export function signInError(code: string | null): string | null {
  return code ? SIGN_IN_ERRORS[code] ?? SIGN_IN_ERRORS.oauth! : null
}

/**
 * What the sign-in page says under a suspended account's message: how to reach whoever runs
 * this server, when it has a contact address (`contactEmail` of /api/me); else null.
 */
export function suspendedContact(code: string | null, address: string | null | undefined): { text: string, address: string, href: string } | null {
  if (code !== 'suspended' || !address) return null
  return { text: 'To ask about it, write to', address, href: `mailto:${address}?subject=${encodeURIComponent('My WireBender account is suspended')}` }
}

/** How each board list shows in the sidebar and the search. */
export const BOARD_LIST_LINKS: Record<BoardList, { label: string, to: string, icon: string }> = {
  mine: { label: 'My boards', to: '/boards', icon: 'i-lucide-circuit-board' },
  shared: { label: 'Shared with me', to: '/boards/shared', icon: 'i-lucide-users' },
  trash: { label: 'Trash', to: '/boards/trash', icon: 'i-lucide-trash-2' }
}
