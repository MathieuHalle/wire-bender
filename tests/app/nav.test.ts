import { describe, expect, it } from 'vitest'
import type { Me } from '../../app/composables/useMe'
import { SIGN_IN_ERRORS, WAIT, accountControl, apiRefusalTarget, askerOf, boardLists, dashboardStep, homeStep, homeTarget, listFailureTarget, menuUser, needsLogin, pendingDeletionTarget, sessionOverTarget, settingsTabs, signInError, suspendedContact } from '../../app/utils/nav'

const local: Me = { mode: 'local', user: null, providers: [] }
const anon: Me = { mode: 'public', user: null, providers: ['github'] }
const ada: Me = { mode: 'public', providers: ['github'], user: { id: 'u1', name: 'Ada', avatar: null, isAdmin: false, isPremium: false, providers: ['github'], deletedAt: null, isOnlyAdmin: false } }
const admin: Me = { ...ada, user: { ...ada.user!, isAdmin: true } }

describe('navigation rules', () => {
  it('shows the account menu user only in public mode', () => {
    // The real local /api/me has the seeded admin `Local` user, not null.
    const localUser = { ...local, user: { ...ada.user!, name: 'Local', isAdmin: true } }
    expect(menuUser(localUser)).toBeNull()
    expect(menuUser(ada)).toBe(ada.user)
    expect(menuUser(anon)).toBeNull()
  })

  it('the sidebar\'s foot follows the server\'s stated mode; an unknown user is never local mode', () => {
    expect(accountControl(ada)).toBe('account')
    expect(accountControl(anon)).toBe('sign-in')
    expect(accountControl({ ...anon, ended: 'suspended' })).toBe('sign-in')
    expect(accountControl(local)).toBe('local')
    expect(accountControl({ ...local, user: { ...ada.user!, name: 'Local' } })).toBe('local')
    // `me` not loaded, or its load failed: nothing is drawn there.
    expect(accountControl(null)).toBeNull()
  })

  it('a dashboard page followed inside the app, `me` loaded: shown, or where to go instead', () => {
    const pages = ['/boards', '/boards/shared', '/boards/trash', '/settings/account', '/settings/connections']
    for (const p of pages) {
      // Public mode with a session; local mode on a trusted computer.
      expect(dashboardStep(p, ada, { mode: 'public' }), p).toBeNull()
      expect(dashboardStep(p, local, { mode: 'local' }), p).toBeNull()
      // Public mode, no session.
      expect(dashboardStep(p, anon, { mode: 'public' }), p).toBe(`/login?next=${encodeURIComponent(p)}`)
      // Public mode, the session ended by suspension.
      expect(dashboardStep(p, { ...anon, ended: 'suspended' }), p).toBe('/login?error=suspended')
      // A page the server rendered whose browser turns out signed out (a kept copy) still leaves.
      expect(dashboardStep(p, anon, { rendered: true }), p).toBe(`/login?next=${encodeURIComponent(p)}`)
    }
    expect(dashboardStep('/settings/admin', ada)).toBe('/settings/account')
    expect(dashboardStep('/settings/admin', admin)).toBeNull()
    expect(dashboardStep('/settings/admin', anon)).toBe('/login?next=%2Fsettings%2Fadmin')
    // Any spelling the router routes to the page; the way back is the page's normal path.
    expect(dashboardStep('/Boards/Trash/', anon)).toBe('/login?next=%2Fboards%2Ftrash')
    expect(dashboardStep('/SETTINGS/Admin', ada)).toBe('/settings/account')
    // Not dashboard pages: nothing to decide here, whatever is known.
    for (const p of ['/', '/login', '/b/abc', '/explore', '/boardsx']) {
      expect(dashboardStep(p, anon), p).toBeNull()
      expect(dashboardStep(p, null, { failed: true, mode: 'public' }), p).toBeNull()
      expect(dashboardStep(p, null), p).toBeNull()
    }
    expect(askerOf(null)).toBeNull()
    expect(askerOf(local)).toEqual({ mode: 'local', trusted: true })
  })

  it('`me` not yet loaded: nothing is decided in public mode; local mode shows the page', () => {
    for (const p of ['/boards', '/boards/trash', '/settings/account']) {
      expect(dashboardStep(p, null, { mode: 'public' }), p).toBe(WAIT)
      expect(dashboardStep(p, null, { mode: 'public', failed: false }), p).toBe(WAIT)
      // The mode itself unknown: wait too, never the frame and never a guess.
      expect(dashboardStep(p, null), p).toBe(WAIT)
      expect(dashboardStep(p, null, { mode: null }), p).toBe(WAIT)
      // Local mode has no sign-in: this computer's user stays on the page.
      expect(dashboardStep(p, null, { mode: 'local' }), p).toBeNull()
      // The server rendered this very page for this browser: it let it in already.
      expect(dashboardStep(p, null, { mode: 'public', rendered: true }), p).toBeNull()
    }
  })

  it('`me` failed to load: public mode counts as signed out; local mode never goes to a login page', () => {
    for (const p of ['/boards', '/boards/trash', '/settings/account']) {
      const login = `/login?next=${encodeURIComponent(p)}`
      expect(dashboardStep(p, null, { mode: 'public', failed: true }), p).toBe(login)
      // With the mode unknown too, an unknown asker is never shown the frame.
      expect(dashboardStep(p, null, { failed: true }), p).toBe(login)
      expect(dashboardStep(p, null, { mode: null, failed: true }), p).toBe(login)
      expect(dashboardStep(p, null, { mode: 'local', failed: true }), p).toBeNull()
      expect(dashboardStep(p, null, { mode: 'local', failed: true, rendered: true }), p).toBeNull()
      // A page the server rendered stays through a network failure.
      expect(dashboardStep(p, null, { mode: 'public', failed: true, rendered: true }), p).toBeNull()
    }
  })

  it('a refused API call from an open page: suspended goes to the sign-in page with the reason, from any page', () => {
    const suspended = { error: 'Sign in first.', reason: 'suspended' }
    for (const p of ['/boards/trash', '/b/abc', '/explore']) expect(apiRefusalTarget(401, suspended, p), p).toBe('/login?error=suspended')
    // An ordinary signed-out 401 leaves a dashboard page, and comes back after the sign-in.
    expect(apiRefusalTarget(401, { error: 'Sign in first.' }, '/boards/trash')).toBe('/login?next=%2Fboards%2Ftrash')
    expect(apiRefusalTarget(401, { error: 'Sign in first.' }, '/Boards/Trash/')).toBe('/login?next=%2Fboards%2Ftrash')
    // Elsewhere it is the page's own matter (a board page shows "Sign in to edit").
    expect(apiRefusalTarget(401, { error: 'Sign in first.' }, '/b/abc')).toBeNull()
    // Other 401s (a link's password, a token) and other statuses are not a session's end.
    expect(apiRefusalTarget(401, { error: 'Invalid token.' }, '/boards')).toBeNull()
    expect(apiRefusalTarget(401, { error: 'password needed' }, '/boards')).toBeNull()
    expect(apiRefusalTarget(403, suspended, '/boards')).toBeNull()
    expect(apiRefusalTarget(404, { error: 'not found' }, '/boards')).toBeNull()
    for (const body of [undefined, null, 'Sign in first.', 42]) expect(apiRefusalTarget(401, body, '/boards')).toBeNull()
    expect(apiRefusalTarget(undefined, suspended, '/boards')).toBeNull()
  })

  it('who is signed in, read again on an open page: a session that is over leaves for the sign-in page', () => {
    const suspended: Me = { ...anon, ended: 'suspended' }
    expect(sessionOverTarget(ada, suspended, '/boards/trash')).toBe('/login?error=suspended')
    expect(sessionOverTarget(ada, suspended, '/b/abc')).toBe('/login?error=suspended')
    expect(sessionOverTarget(ada, anon, '/boards/trash')).toBe('/login?next=%2Fboards%2Ftrash')
    expect(sessionOverTarget(ada, anon, '/Settings/Account/')).toBe('/login?next=%2Fsettings%2Faccount')
    // Signed out elsewhere while looking at a board: the tab was signed in, so it leaves; no way back is kept for it.
    expect(sessionOverTarget(ada, anon, '/b/abc')).toBe('/login')
    // A visitor who was never signed in here stays where they are.
    expect(sessionOverTarget(anon, suspended, '/b/abc')).toBeNull()
    expect(sessionOverTarget(null, anon, '/explore')).toBeNull()
    // Still signed in, local mode, an unreadable `me`, or the sign-in page itself: nothing.
    expect(sessionOverTarget(ada, ada, '/boards')).toBeNull()
    expect(sessionOverTarget(local, local, '/boards')).toBeNull()
    expect(sessionOverTarget(ada, null, '/boards')).toBeNull()
    expect(sessionOverTarget(ada, suspended, '/login')).toBeNull()
  })

  it('the suspended message offers the operator\'s address when the server has one', () => {
    expect(signInError('suspended')).toBe('This account is suspended.')
    expect(suspendedContact('suspended', 'admin@wb.example')).toEqual({
      text: 'To ask about it, write to',
      address: 'admin@wb.example',
      href: 'mailto:admin@wb.example?subject=My%20WireBender%20account%20is%20suspended'
    })
    for (const none of [null, undefined, '']) expect(suspendedContact('suspended', none)).toBeNull()
    // Only that message: a failed sign-in of another kind names no address.
    for (const code of ['oauth', 'taken', 'deleted', 'gone', null]) expect(suspendedContact(code, 'admin@wb.example'), String(code)).toBeNull()
  })

  it('lists boards per mode', () => {
    expect(boardLists(local)).toEqual(['mine', 'trash'])
    expect(boardLists(ada)).toEqual(['mine', 'shared', 'trash'])
  })

  it('lists settings tabs per mode and role', () => {
    expect(settingsTabs(local)).toEqual(['account', 'devices', 'connections'])
    expect(settingsTabs(ada)).toEqual(['account', 'connections'])
    expect(settingsTabs(admin)).toEqual(['account', 'connections', 'admin'])
    // The local user is an admin, but local mode has no Server Admin tab.
    expect(settingsTabs({ ...local, user: { ...ada.user!, isAdmin: true } })).toEqual(['account', 'devices', 'connections'])
  })

  it('needs a login in public mode without a user only', () => {
    expect(needsLogin(anon)).toBe(true)
    expect(needsLogin(local)).toBe(false)
    expect(needsLogin(ada)).toBe(false)
  })

  it('sends / to the boards, the return path, or the signed-out home', () => {
    expect(homeTarget(anon, null)).toBeNull()
    expect(homeTarget(ada, null)).toBe('/boards')
    expect(homeTarget(local, null)).toBe('/boards')
    expect(homeTarget(ada, '/settings/connections')).toBe('/settings/connections')
    expect(homeTarget(anon, '/b/abc')).toBeNull()
  })

  it('/ uses up the return path once signed in, and keeps it while signed out', () => {
    expect(homeStep(ada, '/b/abc')).toEqual({ to: '/b/abc', clearStored: true })
    expect(homeStep(local, '/settings/devices')).toEqual({ to: '/settings/devices', clearStored: true })
    expect(homeStep(ada, null)).toEqual({ to: '/boards', clearStored: true })
    // Signed out: the intro, and the path stays for the sign-in that follows.
    expect(homeStep(anon, '/b/abc')).toEqual({ to: null, clearStored: false })
  })

  it('a board list 401 goes to /login only when nobody is signed in any more', async () => {
    const reload = (now: Me | null) => async () => now
    // Signed out in another tab.
    expect(await listFailureTarget(401, ada, reload(anon))).toBe('/login')
    // Still signed in, or /api/me unreachable: the list shows its error.
    expect(await listFailureTarget(401, ada, reload(ada))).toBeNull()
    expect(await listFailureTarget(401, ada, reload(null))).toBeNull()
    // Not a 401, or local mode: no reload at all.
    let reloaded = false
    const spy = async () => {
      reloaded = true
      return anon
    }
    expect(await listFailureTarget(500, ada, spy)).toBeNull()
    expect(await listFailureTarget(401, local, spy)).toBeNull()
    expect(reloaded).toBe(false)
  })

  it('a deleted account\'s session only follows links to /account/deleted and /logout (R1)', () => {
    const deleted: Me = { ...ada, user: { ...ada.user!, deletedAt: 1234 } }
    expect(pendingDeletionTarget(deleted, '/boards')).toBe('/account/deleted')
    expect(pendingDeletionTarget(deleted, '/settings/account')).toBe('/account/deleted')
    expect(pendingDeletionTarget(deleted, '/account/deleted')).toBeNull()
    expect(pendingDeletionTarget(deleted, '/logout')).toBeNull()
    expect(pendingDeletionTarget(ada, '/boards')).toBeNull()
    expect(pendingDeletionTarget(null, '/boards')).toBeNull()
  })

  it('words sign-in errors', () => {
    expect(signInError(null)).toBeNull()
    expect(signInError('suspended')).toBe(SIGN_IN_ERRORS.suspended)
    expect(signInError('nonsense')).toBe(SIGN_IN_ERRORS.oauth)
    expect(signInError('gone')).toBe(SIGN_IN_ERRORS.gone)
  })
})
