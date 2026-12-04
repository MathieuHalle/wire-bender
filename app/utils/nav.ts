// Navigation rules for the dashboard: which board lists and settings tabs each mode shows,
// where `/` sends you, and the wording of sign-in errors. Pure: no Vue.
import { SIGN_IN_FIRST, dashboardPage, dashboardTarget, isDashboardPath, isExplorePath, loginPath, normalPath, type Asker, type Viewer } from '#shared/dashboard'
import { isSitePath } from '#shared/sitePath'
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

/** The public browse page, as the sidebar and the search show it (only on a server that has it). */
export const EXPLORE_LINK = { label: 'Explore', to: '/explore', icon: 'i-lucide-compass' }

/**
 * Whether the app shows its links to the browse page: what `/api/me` says once it is loaded,
 * and until then what the server stated with the page it rendered (`stated`,
 * app/plugins/serverMode.ts), so the link is in the first HTML. Unknown counts as off.
 */
export function showsExplore(me: Me | null, stated: boolean | null | undefined): boolean {
  return me?.explore ?? stated ?? false
}

/**
 * Who the sidebar is drawn for: from `/api/me` once it is loaded (an account waiting for its
 * deletion is a guest: it may only restore itself or sign out), and until then who the
 * server drew the page for (`stated`). Unknown is a guest: nobody is shown an account's
 * entries on a guess.
 */
export function viewerNow(me: Me | null, stated: Viewer | null | undefined): Viewer {
  if (!me) return stated ?? 'guest'
  if (me.mode === 'local') return 'local'
  return me.user && !me.user.deletedAt ? 'account' : 'guest'
}

/**
 * A navigation entry an app that extends this one adds (app config `wirebender.nav`).
 * `to` is a path of the same site or an `https:` address; `external` opens it in a new tab
 * (always so for an `https:` address).
 */
export interface NavLink { label: string, to: string, icon?: string, external?: boolean }

/** At most this many configured entries are shown in each place. */
export const MAX_NAV_LINKS = 12
const MAX_LABEL = 60
const MAX_TO = 2000
/** An icon of a bundled set, by its class name (`i-lucide-book-open`). */
const ICON = /^i-[a-z0-9]+(?:-[a-z0-9]+)+$/
/** `to` as given if it is a same-site path or an `https:` address, else null (`javascript:`, `http:`, `//host`, anything odd). */
function navTarget(to: unknown): { to: string, offSite: boolean } | null {
  if (typeof to !== 'string' || to === '' || to.length > MAX_TO) return null
  if (isSitePath(to)) return { to, offSite: false }
  if (!/^https:\/\/[^\s\\]+$/i.test(to)) return null
  try {
    const u = new URL(to)
    return u.protocol === 'https:' && u.hostname !== '' && u.username === '' && u.password === '' ? { to, offSite: true } : null
  } catch {
    return null
  }
}

/**
 * The entries in a configured list (`wirebender.nav.main` or `.foot`) that can be shown, in
 * order. The list comes from configuration, so nothing about it is trusted: anything that
 * is not a list is no entries, and an entry without a text label, or whose `to` is neither a
 * same-site path nor an `https:` address, is left out. An icon that is not an icon's name is
 * dropped, the entry kept. Never throws.
 */
export function navLinks(raw: unknown): NavLink[] {
  if (!Array.isArray(raw)) return []
  const out: NavLink[] = []
  for (const item of raw as unknown[]) {
    if (out.length >= MAX_NAV_LINKS) break
    if (typeof item !== 'object' || item === null) continue
    const { label, to, icon, external } = item as Record<string, unknown>
    const text = typeof label === 'string' ? label.trim() : ''
    const target = navTarget(to)
    if (text === '' || text.length > MAX_LABEL || !target) continue
    out.push({
      label: text,
      to: target.to,
      ...(typeof icon === 'string' && ICON.test(icon) ? { icon } : {}),
      ...(target.offSite || external === true ? { external: true } : {})
    })
  }
  return out
}

/** An entry of the sidebar. `account`: it leads to a page that needs an account (never given to a guest). */
export interface SidebarEntry extends NavLink {
  icon: string
  account?: true
  /** The current page (set where the router would not say so by itself: a page under the entry's own). */
  active?: boolean
  children?: SidebarEntry[]
}

export interface SidebarFacts {
  viewer: Viewer
  /** The server's mode, null when unknown. */
  mode: 'local' | 'public' | null
  /** This server has the browse page. */
  explore: boolean
  /** The page being shown, with its query (`route.fullPath`). */
  path: string
  /** App config `wirebender.nav`, as found: `{ main, foot, help }`. */
  extra?: unknown
}

export interface Sidebar {
  main: SidebarEntry[]
  /** Above the account control: help (unless the configuration switches it off), then the configured foot links. */
  foot: SidebarEntry[]
  /**
   * The foot's control: the account menu, local mode's, a sign-in link, or none (a guest while
   * the mode is unknown, and on the pages where a sign-in link would lead nowhere: SIGN_IN_PAGES).
   */
  control: AccountControl | null
  /** Where the sign-in link goes: back to this page afterwards when it is a browse page. */
  signIn: string
  /** The search (the person's boards and pages): not for a guest. */
  search: boolean
}

export const HELP_LINK = { label: 'Help & docs', to: 'https://github.com/WireBenderNetOrg/wire-bender#readme', icon: 'i-lucide-circle-help', external: true }

/**
 * Whether the built-in "Help & docs" entry shows (`wirebender.nav.help`): yes, unless the
 * configuration says exactly `false`. An app that extends this one and has its own footer or
 * help page switches it off; anything else found there (a string, a number, nothing) keeps it.
 */
export function showsHelp(raw: unknown): boolean {
  return raw !== false
}

/**
 * Whether the page at `path` is the entry's own or one under it (`/guides/self-host` for
 * `/guides`), read as the router reads a path. Never for an address of another site, and the
 * start page is only itself.
 */
export function isUnder(path: string, to: string): boolean {
  if (!isSitePath(to)) return false
  const page = normalPath(path)
  const entry = normalPath(to)
  return page === entry || (entry !== '/' && page.startsWith(`${entry}/`))
}

/** A configured entry with the icon it shows when it names none, and whether it is the current page. */
const configured = (path: string) => (l: NavLink): SidebarEntry => ({
  ...l,
  icon: l.icon ?? (l.external ? 'i-lucide-external-link' : 'i-lucide-file-text'),
  ...(l.external ? {} : { active: isUnder(path, l.to) })
})

/**
 * The pages where a guest is given no "Sign in" entry: the sign-in page itself (the entry
 * would point at the page being shown), and the page of an account waiting for its deletion
 * (it is signed in; that page has its own Restore and Sign out).
 */
const SIGN_IN_PAGES = new Set(['/login', '/account/deleted'])

/**
 * The way back to a browse page after signing in, or null for any other page: its normal
 * path (shared/dashboard.ts `normalPath`, the dashboard rule's own: `/Explore/` is
 * `/explore`), which is the spelling the sign-in page accepts (returnPath), with the query
 * (the filter and the page) as written and no fragment.
 */
export function exploreReturn(path: string): string | null {
  if (!isExplorePath(path)) return null
  const query = path.split('#')[0]!.split('?').slice(1).join('?')
  return `${normalPath(path)}${query ? `?${query}` : ''}`
}

/**
 * What the sidebar holds, for who is looking.
 * - A guest (nobody signed in; also a suspended account, one waiting for its deletion, a
 *   session whose account is gone, and anyone the app could not identify): only public
 *   entries. "Explore" on a server that has it, then the configured ones; at the foot a
 *   sign-in link (not on the sign-in page itself). Never Boards, Shared with me, Trash or
 *   Settings, and no search. A device local mode has not paired yet is such a guest, with no
 *   sign-in link (local mode has none): on the pairing page it is shown none of the owner's sections.
 * - An account: Boards (My boards, Shared with me, Trash), Explore, the configured entries,
 *   Settings last; the account menu at the foot.
 * - The local user: the same without "Shared with me" (and without Explore: local mode
 *   never has it); the configured entries show, they are only links.
 */
export function sidebarNav(f: SidebarFacts): Sidebar {
  const extra = (typeof f.extra === 'object' && f.extra !== null ? f.extra : {}) as { main?: unknown, foot?: unknown, help?: unknown }
  const guest = f.viewer !== 'account' && f.viewer !== 'local'
  const lists: BoardList[] = f.viewer === 'local' ? ['mine', 'trash'] : ['mine', 'shared', 'trash']
  const main: SidebarEntry[] = [
    ...(guest ? [] : [{ label: 'Boards', to: '/boards', icon: 'i-lucide-layout-grid', account: true as const, children: lists.map(k => ({ ...BOARD_LIST_LINKS[k], account: true as const })) }]),
    ...(f.explore ? [{ ...EXPLORE_LINK, active: isExplorePath(f.path) }] : []),
    ...navLinks(extra.main).map(configured(f.path)),
    ...(guest ? [] : [{ label: 'Settings', to: '/settings', icon: 'i-lucide-settings', account: true as const }])
  ]
  const control: AccountControl | null = f.viewer === 'local'
    ? 'local'
    : f.viewer === 'account' ? 'account' : f.mode === 'public' && !SIGN_IN_PAGES.has(normalPath(f.path)) ? 'sign-in' : null
  return {
    main,
    foot: [...(showsHelp(extra.help) ? [HELP_LINK] : []), ...navLinks(extra.foot).map(configured(f.path))],
    control,
    signIn: loginPath({ next: exploreReturn(f.path) }),
    search: !guest
  }
}
