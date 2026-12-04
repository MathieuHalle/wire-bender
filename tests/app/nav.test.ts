import { describe, expect, it } from 'vitest'
import type { Me } from '../../app/composables/useMe'
import { returnEntry, returnPath } from '../../app/utils/boardView'
import { MAX_NAV_LINKS, SIGN_IN_ERRORS, WAIT, accountControl, exploreReturn, apiRefusalTarget, askerOf, boardLists, dashboardStep, homeStep, homeTarget, isUnder, listFailureTarget, menuUser, needsLogin, pendingDeletionTarget, sessionOverTarget, settingsTabs, navLinks, showsExplore, showsHelp, sidebarNav, signInError, suspendedContact, viewerNow, type SidebarEntry } from '../../app/utils/nav'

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

// One frame for everyone on the browse pages (2026-12-03): the sidebar is a person's or a guest's.
describe('the sidebar, by who is looking', () => {
  const facts = { mode: 'public' as const, explore: true, path: '/boards', extra: undefined }

  // Review of pull request 14: `/Explore` gave `next=/Explore`, which the sign-in page refuses.
  it('the way back from signing in is the page\'s normal path, which the sign-in page accepts', () => {
    const cases: [string, string][] = [
      ['/Explore', '/explore'],
      ['/explore/', '/explore'],
      ['//EXPLORE//', '/explore'],
      ['/%65xplore', '/explore'],
      ['/Explore/Tag/fuzz/', '/explore/tag/fuzz'],
      ['/EXPLORE?type=stripboard&page=2', '/explore?type=stripboard&page=2'],
      ['/explore/tag/fuzz/?page=2#top', '/explore/tag/fuzz?page=2']
    ]
    for (const [path, back] of cases) {
      expect(exploreReturn(path), path).toBe(back)
      expect(sidebarNav({ ...facts, viewer: 'guest', path }).signIn, path).toBe(`/login?next=${encodeURIComponent(back)}`)
      expect(returnPath(returnEntry(back, 1000), 1000), path).toBe(back)
    }
    for (const path of ['/', '/boards', '/explorer', '/b/explore']) expect(exploreReturn(path), path).toBeNull()
    // A query the sign-in page would not take back is refused there, not here: the board list after signing in.
    expect(returnPath(returnEntry(exploreReturn('/explore?next=//evil.example')!, 1000), 1000)).toBeNull()
  })
  const flat = (entries: SidebarEntry[]): SidebarEntry[] => entries.flatMap(e => [e, ...flat(e.children ?? [])])
  const labels = (entries: SidebarEntry[]) => flat(entries).map(e => e.label)
  const EXTRA = {
    main: [{ label: 'Guides', to: '/guides', icon: 'i-lucide-book-open' }, { label: 'Open source', to: 'https://github.com/example/app' }],
    foot: [{ label: 'Terms', to: '/terms' }, { label: 'Privacy', to: '/privacy' }]
  }

  it('who is looking: `me` once loaded, the server\'s word until then, a guest when nobody knows', () => {
    expect(viewerNow(null, null)).toBe('guest')
    expect(viewerNow(null, undefined)).toBe('guest')
    for (const v of ['account', 'guest', 'local'] as const) expect(viewerNow(null, v)).toBe(v)
    expect(viewerNow(ada, 'guest')).toBe('account')
    expect(viewerNow(local, 'guest')).toBe('local')
    // Signed out in this tab since the page was drawn: `me` wins over what the server stated.
    expect(viewerNow(anon, 'account')).toBe('guest')
    expect(viewerNow({ ...anon, ended: 'suspended' }, 'account')).toBe('guest')
    // An account waiting for its deletion may only restore itself or sign out.
    expect(viewerNow({ ...ada, user: { ...ada.user!, deletedAt: 5 } }, 'account')).toBe('guest')
  })

  it('a signed-in person: their sections, then Explore and the configured entries, Settings last', () => {
    const nav = sidebarNav({ ...facts, viewer: 'account', extra: EXTRA })
    expect(labels(nav.main)).toEqual(['Boards', 'My boards', 'Shared with me', 'Trash', 'Explore', 'Guides', 'Open source', 'Settings'])
    expect(labels(nav.foot)).toEqual(['Help & docs', 'Terms', 'Privacy'])
    expect(nav.control).toBe('account')
    expect(nav.search).toBe(true)
  })

  it('a guest never gets an entry that needs an account, whatever else is true', () => {
    for (const explore of [true, false]) {
      for (const mode of ['public', 'local', null] as const) {
        for (const path of ['/explore', '/explore/tag/fuzz?page=2', '/boards', '/settings/admin', '/']) {
          for (const extra of [undefined, EXTRA, 'nonsense', { main: 7 }]) {
            const nav = sidebarNav({ viewer: 'guest', mode, explore, path, extra })
            const all = [...flat(nav.main), ...flat(nav.foot)]
            const where = JSON.stringify({ explore, mode, path })
            expect(all.filter(e => e.account), where).toEqual([])
            expect(all.filter(e => /^\/(boards|settings)(\/|$)/.test(e.to)), where).toEqual([])
            for (const l of ['Boards', 'My boards', 'Shared with me', 'Trash', 'Settings', 'Server Admin']) expect(labels(all), where).not.toContain(l)
            expect(nav.search, where).toBe(false)
            expect(nav.control, where).not.toBe('account')
            expect(nav.control, where).not.toBe('local')
          }
        }
      }
    }
    // A viewer that is none of the three is a guest too.
    expect(labels(sidebarNav({ ...facts, viewer: 'nobody' as unknown as 'guest' }).main)).toEqual(['Explore'])
  })

  it('a guest: Explore, the configured entries, and a sign-in link that comes back to the page', () => {
    const at = '/explore/tag/fuzz?type=stripboard&page=2'
    const nav = sidebarNav({ ...facts, viewer: 'guest', path: at, extra: EXTRA })
    expect(labels(nav.main)).toEqual(['Explore', 'Guides', 'Open source'])
    expect(labels(nav.foot)).toEqual(['Help & docs', 'Terms', 'Privacy'])
    expect(nav.control).toBe('sign-in')
    expect(nav.signIn).toBe(`/login?next=${encodeURIComponent(at)}`)
    // The sign-in page takes it back (app/utils/boardView.ts returnPath).
    expect(returnPath(returnEntry(at, 1000), 1000)).toBe(at)
    expect(sidebarNav({ ...facts, viewer: 'guest', path: '/explore#top' }).signIn).toBe('/login?next=%2Fexplore')
    // From a page that is no browse page there is nowhere to come back to.
    expect(sidebarNav({ ...facts, viewer: 'guest', path: '/somewhere' }).signIn).toBe('/login')
    // No control for a guest unless the server is known to have a sign-in: never local mode's on a guess.
    expect(sidebarNav({ ...facts, viewer: 'guest', mode: null }).control).toBeNull()
    expect(sidebarNav({ ...facts, viewer: 'guest', mode: 'local' }).control).toBeNull()
  })

  it('Explore is there only on a server that has the page, and is the current page on it and on tag pages', () => {
    for (const viewer of ['account', 'guest', 'local'] as const) {
      expect(labels(sidebarNav({ ...facts, viewer, explore: false, extra: EXTRA }).main), viewer).not.toContain('Explore')
      expect(labels(sidebarNav({ ...facts, viewer, explore: true }).main), viewer).toContain('Explore')
    }
    const active = (path: string) => sidebarNav({ ...facts, viewer: 'guest', path }).main.find(e => e.label === 'Explore')!.active
    for (const p of ['/explore', '/explore/', '/Explore', '/explore?type=stripboard', '/explore/tag/fuzz', '/explore/tag/fuzz?page=2']) expect(active(p), p).toBe(true)
    for (const p of ['/boards', '/explorer', '/b/explore', '/']) expect(active(p), p).toBe(false)
    expect(showsExplore(null, null)).toBe(false)
    expect(showsExplore(null, true)).toBe(true)
    expect(showsExplore({ ...anon, explore: false }, true)).toBe(false)
    expect(showsExplore({ ...anon, explore: true }, false)).toBe(true)
    expect(showsExplore(anon, true)).toBe(true)
  })

  it('local mode: unchanged sections (no "Shared with me", no Explore); the configured entries show', () => {
    const nav = sidebarNav({ viewer: 'local', mode: 'local', explore: false, path: '/boards', extra: EXTRA })
    expect(labels(nav.main)).toEqual(['Boards', 'My boards', 'Trash', 'Guides', 'Open source', 'Settings'])
    expect(labels(nav.foot)).toEqual(['Help & docs', 'Terms', 'Privacy'])
    expect(nav.control).toBe('local')
    expect(labels(sidebarNav({ viewer: 'local', mode: 'local', explore: false, path: '/boards' }).main)).toEqual(['Boards', 'My boards', 'Trash', 'Settings'])
  })

  it('a configured entry: a same-site path, or an https address that opens in a new tab', () => {
    expect(navLinks(EXTRA.main)).toEqual([
      { label: 'Guides', to: '/guides', icon: 'i-lucide-book-open' },
      { label: 'Open source', to: 'https://github.com/example/app', external: true }
    ])
    expect(navLinks([{ label: '  Terms ', to: '/terms?v=2#top', external: true }])).toEqual([{ label: 'Terms', to: '/terms?v=2#top', external: true }])
    // `external: false` cannot keep another site in this window; anything but `true` is not "external".
    expect(navLinks([{ label: 'X', to: 'https://example.org/', external: false }, { label: 'Y', to: '/y', external: 'yes' }])).toEqual([{ label: 'X', to: 'https://example.org/', external: true }, { label: 'Y', to: '/y' }])
    // An entry without an icon gets one in the sidebar (collapsed, it shows icons only).
    const main = sidebarNav({ ...facts, viewer: 'guest', explore: false, extra: EXTRA }).main
    expect(main.map(e => e.icon)).toEqual(['i-lucide-book-open', 'i-lucide-external-link'])
    expect(sidebarNav({ ...facts, viewer: 'guest', extra: EXTRA }).foot.map(e => e.icon)).toEqual(['i-lucide-circle-help', 'i-lucide-file-text', 'i-lucide-file-text'])
  })

  // 2026-12-04: every page but the editor is in the frame, and an extending app may have a footer.
  it('"Help & docs" shows unless the configuration says exactly `help: false`, for every viewer', () => {
    for (const [viewer, mode] of [['guest', 'public'], ['account', 'public'], ['local', 'local'], ['guest', 'local']] as const) {
      const foot = (extra: unknown) => labels(sidebarNav({ ...facts, viewer, mode, extra }).foot)
      const where = `${viewer} in ${mode} mode`
      expect(foot(undefined), where).toEqual(['Help & docs'])
      expect(foot(EXTRA), where).toEqual(['Help & docs', 'Terms', 'Privacy'])
      expect(foot({ ...EXTRA, help: true }), where).toEqual(['Help & docs', 'Terms', 'Privacy'])
      expect(foot({ ...EXTRA, help: false }), where).toEqual(['Terms', 'Privacy'])
      // The hosted site's own setting: nothing at the foot but the account control.
      expect(foot({ main: [], foot: [], help: false }), where).toEqual([])
      // Only `false` switches it off: anything else found in a configuration keeps it.
      for (const help of [0, '', 'false', 'off', null, undefined, {}, []]) expect(foot({ help }), `${where}: ${JSON.stringify(help)}`).toEqual(['Help & docs'])
      // Switching help off changes nothing else.
      const on = sidebarNav({ ...facts, viewer, mode, extra: EXTRA })
      const off = sidebarNav({ ...facts, viewer, mode, extra: { ...EXTRA, help: false } })
      expect({ ...off, foot: [] }, where).toEqual({ ...on, foot: [] })
    }
    expect(showsHelp(false)).toBe(false)
    expect(showsHelp(undefined)).toBe(true)
  })

  it('a guest has no "Sign in" entry on the sign-in page itself, nor an account waiting for its deletion on its page', () => {
    for (const path of ['/login', '/login?next=%2Fboards', '/login?error=suspended', '/Login/', '/account/deleted']) {
      const nav = sidebarNav({ ...facts, viewer: 'guest', path, extra: EXTRA })
      expect(nav.control, path).toBeNull()
      // The rest of the guest's sidebar is as on any page.
      expect(labels(nav.main), path).toEqual(['Explore', 'Guides', 'Open source'])
    }
    for (const path of ['/', '/setup', '/logout', '/account/goodbye', '/no-such-page', '/loginx', '/explore']) expect(sidebarNav({ ...facts, viewer: 'guest', path }).control, path).toBe('sign-in')
    // Someone signed in keeps their account menu wherever they are.
    expect(sidebarNav({ ...facts, viewer: 'account', path: '/login' }).control).toBe('account')
    expect(sidebarNav({ viewer: 'local', mode: 'local', explore: false, path: '/login' }).control).toBe('local')
  })

  it('a device local mode has not paired is a guest: none of the owner\'s sections, no search, no control', () => {
    const nav = sidebarNav({ viewer: 'guest', mode: 'local', explore: false, path: '/pair', extra: EXTRA })
    expect(labels(nav.main)).toEqual(['Guides', 'Open source'])
    expect(nav.control).toBeNull()
    expect(nav.search).toBe(false)
    const bare = sidebarNav({ viewer: 'guest', mode: 'local', explore: false, path: '/pair' })
    expect(bare.main).toEqual([])
    expect(labels(bare.foot)).toEqual(['Help & docs'])
    // Once paired (`/api/me` answers), the same page would get local mode's sidebar.
    expect(viewerNow(null, 'guest')).toBe('guest')
    expect(viewerNow(local, 'guest')).toBe('local')
  })

  it('a configured entry is the current page on its own page and on the pages under it', () => {
    const active = (path: string) => Object.fromEntries([...sidebarNav({ ...facts, viewer: 'guest', path, extra: EXTRA }).main, ...sidebarNav({ ...facts, viewer: 'guest', path, extra: EXTRA }).foot].map(e => [e.label, e.active]))
    expect(active('/guides')).toMatchObject({ Guides: true, Terms: false, Privacy: false })
    expect(active('/guides/self-host?x=1#top')).toMatchObject({ Guides: true, Terms: false })
    expect(active('/Guides/')).toMatchObject({ Guides: true })
    expect(active('/terms')).toMatchObject({ Guides: false, Terms: true, Privacy: false })
    expect(active('/guidesx')).toMatchObject({ Guides: false })
    // An entry that leads to another site is never the current page; the built-in help neither.
    expect(active('/guides')['Open source']).toBeUndefined()
    expect(active('/guides')['Help & docs']).toBeUndefined()
    expect(isUnder('/anything', '/')).toBe(false)
    expect(isUnder('/', '/')).toBe(true)
    expect(isUnder('/x', 'https://example.org/x')).toBe(false)
  })

  it('configured entries with a bad shape are left out, and nothing throws', () => {
    for (const raw of [undefined, null, 7, 'x', {}, { 0: { label: 'A', to: '/a' } }, () => []]) expect(navLinks(raw)).toEqual([])
    const bad = [
      null, 7, 'x', [], {},
      { label: 'No target' },
      { to: '/no-label' },
      { label: '', to: '/empty' },
      { label: '   ', to: '/blank' },
      { label: 7, to: '/number' },
      { label: { toString: () => 'Obj' }, to: '/object' },
      { label: 'x'.repeat(61), to: '/long' },
      { label: 'Script', to: 'javascript:alert(1)' },
      { label: 'Script', to: ' javascript:alert(1)' },
      { label: 'Data', to: 'data:text/html,x' },
      { label: 'Plain http', to: 'http://example.org/' },
      { label: 'Other host', to: '//example.org/x' },
      { label: 'Other host', to: '/\\example.org' },
      { label: 'Backslash', to: '\\\\example.org' },
      { label: 'Relative', to: 'terms' },
      { label: 'Space', to: '/a b' },
      { label: 'Newline', to: '/a\nb' },
      { label: 'Mail', to: 'mailto:a@example.org' },
      { label: 'No host', to: 'https://' },
      { label: 'Credentials', to: 'https://user:pw@example.org/' },
      { label: 'Https space', to: 'https://example.org/a b' },
      { label: 'Number', to: 5 },
      { label: 'Long', to: `/${'a'.repeat(2001)}` }
    ]
    expect(navLinks(bad)).toEqual([])
    expect(navLinks([...bad, { label: 'Good', to: '/good' }])).toEqual([{ label: 'Good', to: '/good' }])
    // An icon that is no icon's name is dropped; the entry stays.
    expect(navLinks([{ label: 'A', to: '/a', icon: 'x" onload="y' }, { label: 'B', to: '/b', icon: 7 }])).toEqual([{ label: 'A', to: '/a' }, { label: 'B', to: '/b' }])
    const many = Array.from({ length: 40 }, (_, i) => ({ label: `L${i}`, to: `/l${i}` }))
    expect(navLinks(many)).toHaveLength(MAX_NAV_LINKS)
    const nav = sidebarNav({ ...facts, viewer: 'guest', extra: { main: bad, foot: 'x' } })
    expect(labels(nav.main)).toEqual(['Explore'])
    expect(labels(nav.foot)).toEqual(['Help & docs'])
    for (const extra of [null, 7, 'x', [], { main: null, foot: {} }]) expect(labels(sidebarNav({ ...facts, viewer: 'account', extra }).main)).toEqual(['Boards', 'My boards', 'Shared with me', 'Trash', 'Explore', 'Settings'])
  })
})
