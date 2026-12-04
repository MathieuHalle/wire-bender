import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { dashboardPage, dashboardTarget, frameCacheHeaders, isDashboardPath, isExplorePath, loginPath, normalPath, statedViewer } from '../../shared/dashboard'

const PAGES_DIR = path.resolve(__dirname, '../../app/pages')

/** Every page file under app/pages with the route Nuxt gives it (`boards/index.vue` is `/boards`). */
function pageRoutes(dir = PAGES_DIR): { route: string, source: string }[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name)
    if (statSync(file).isDirectory()) return pageRoutes(file)
    if (!name.endsWith('.vue')) return []
    const rel = path.relative(PAGES_DIR, file).replace(/\.vue$/, '').split(path.sep).filter(s => s !== 'index')
    return [{ route: `/${rel.join('/')}`, source: readFileSync(file, 'utf8') }]
  })
}

/** Spellings of a route the router routes to the same page. */
const spellings = (route: string) => [
  route,
  route.toUpperCase(),
  route.replace(/\/(\w)/g, (_, c: string) => `/${c.toUpperCase()}`),
  `${route}/`,
  `${route}?x=1`,
  `${route}/#top`,
  route.replace(/^\//, '//'),
  route.replace(/\/(\w)/, (_, c: string) => `/%${c.charCodeAt(0).toString(16)}`)
]

const PAGES = ['/boards', '/boards/shared', '/boards/trash', '/settings', '/settings/account', '/settings/devices', '/settings/connections']

describe('who is shown the dashboard', () => {
  it('knows the dashboard\'s pages from the rest', () => {
    for (const p of [...PAGES, '/settings/admin', '/boards/', '/boards/anything/else']) expect(isDashboardPath(p), p).toBe(true)
    for (const p of ['/', '/login', '/logout', '/b/abc', '/explore', '/pair', '/setup', '/account/deleted', '/oauth/authorize', '/boardsx', '/api/boards', '/trash']) expect(isDashboardPath(p), p).toBe(false)
  })

  it('reads a path as the router does', () => {
    for (const p of ['/boards', '/Boards', '/BOARDS/', '//boards', '/boards//', '/%62oards', '/%42OARDS?x=1', '/boards#top', '/boards/?next=/x']) expect(normalPath(p), p).toBe('/boards')
    expect(normalPath('/Boards//Shared/')).toBe('/boards/shared')
    expect(normalPath('/boards%2Fshared')).toBe('/boards/shared')
    expect(normalPath('/')).toBe('/')
    // Malformed encoding is read as written; it names no page.
    expect(normalPath('/boards%')).toBe('/boards%')
    expect(normalPath('/%E0%A4%A')).toBe('/%e0%a4%a')
    expect(dashboardPage('/boards%00')).toBeNull()
    expect(dashboardPage('/boards;x')).toBeNull()
    // Dot segments are not resolved here (the server refuses such a path outright); under the prefix it is still decided.
    expect(dashboardPage('/boards/../settings/admin')).toBe('/boards/../settings/admin')
    expect(dashboardPage('/Settings/Admin/')).toBe('/settings/admin')
  })

  // Read from the pages directory, so a page added later is covered.
  //
  // Since 2026-12-04 every page but the board editor is drawn in the dashboard layout, so the
  // layout no longer says "this page needs an account". What says it is the page's own
  // `middleware: 'signed-in'`, and the rule is now: a page that needs an account is in the
  // frame AND under a prefix the server redirects a guest away from (`/boards`, `/settings`),
  // and a page in the frame that is NOT under one is public and named here, one by one.
  it('a page that needs an account is under a prefix the server refuses a guest; every other page in the frame is public and named', () => {
    const pages = pageRoutes()
    const inLayout = pages.filter(p => /layout:\s*'dashboard'/.test(p.source))
    const needsAccount = pages.filter(p => /middleware:\s*'signed-in'/.test(p.source))
    // The pages of the frame that anyone may open. A page added to the layout later is either
    // under a redirected prefix (and carries the middleware), or must be added to this list by
    // someone who has checked that it shows a guest nothing of an account.
    const PUBLIC_IN_FRAME = ['/', '/account/deleted', '/account/goodbye', '/explore', '/explore/tag/[tag]', '/login', '/logout', '/oauth/authorize', '/pair', '/setup']
    expect(needsAccount.length).toBeGreaterThanOrEqual(4)
    // Every page that needs an account is drawn in the frame.
    for (const p of needsAccount) expect(inLayout, p.route).toContain(p)
    expect(inLayout.filter(p => !needsAccount.includes(p)).map(p => p.route).sort()).toEqual(PUBLIC_IN_FRAME)
    for (const route of PUBLIC_IN_FRAME) {
      expect(isDashboardPath(route), route).toBe(false)
      expect(dashboardTarget(route, { mode: 'public', user: null }), route).toBeNull()
    }
    // A public page of the frame asks for nothing that is an account's: no board list, no
    // account search, no settings. (What its sidebar holds is `sidebarNav`'s: tests/app/nav.test.ts.)
    for (const p of inLayout.filter(p => !needsAccount.includes(p))) expect(p.source, p.route).not.toMatch(/<BoardList|<DashboardSearch|<TokensPanel|<DevicesPanel|<SharingPanel|useBoardList/)
    // A page that needs an account, and every page nested under one (the settings tabs), is under the rule.
    const dashboard = pages.filter(p => needsAccount.some(f => p.route === f.route || p.route.startsWith(`${f.route}/`)))
    expect(dashboard.map(p => p.route)).toEqual(expect.arrayContaining(['/boards', '/boards/shared', '/boards/trash', '/settings', '/settings/account', '/settings/admin']))
    for (const { route } of dashboard) {
      for (const spelt of spellings(route)) {
        expect(dashboardPage(spelt), spelt).toBe(route)
        // Signed out in public mode: the sign-in page, with the page's normal path to come back to.
        expect(dashboardTarget(spelt, { mode: 'public', user: null }), spelt).toBe(`/login?next=${encodeURIComponent(route)}`)
        expect(dashboardTarget(spelt, { mode: 'public', user: null, ended: 'suspended' }), spelt).toBe('/login?error=suspended')
        expect(dashboardTarget(spelt, null), spelt).toBe(`/login?next=${encodeURIComponent(route)}`)
        expect(dashboardTarget(spelt, { mode: 'local', trusted: false }), spelt).toBe('/pair')
        expect(dashboardTarget(spelt, { mode: 'local', trusted: true }), spelt).toBeNull()
        // Signed in: shown, but the admin's tab only to an admin.
        expect(dashboardTarget(spelt, { mode: 'public', user: { isAdmin: true } }), spelt).toBeNull()
        expect(dashboardTarget(spelt, { mode: 'public', user: { isAdmin: false } }), spelt).toBe(route === '/settings/admin' ? '/settings/account' : null)
      }
    }
    // The other way round: a page under a redirected prefix says it needs an account (itself
    // or the page it is nested in), and no page outside those prefixes is caught by the rule.
    for (const p of pages.filter(p => isDashboardPath(p.route))) expect(dashboard, p.route).toContain(p)
    for (const { route } of pages.filter(p => !dashboard.includes(p))) expect(isDashboardPath(route), route).toBe(false)
  })

  it('every page is in the frame but the board editor; a page in the frame is a frame panel, so it ends with the site\'s footer', () => {
    const pages = pageRoutes()
    const framed = pages.filter(p => /layout:\s*'dashboard'/.test(p.source))
    // Not in the layout: the editor (full screen, its own toolbar), and the settings tabs,
    // which are drawn inside the settings page's panel.
    const outside = pages.filter(p => !framed.includes(p)).map(p => p.route).sort()
    expect(framed.map(p => p.route)).toContain('/settings')
    expect(outside.filter(r => r !== '/settings' && !r.startsWith('/settings/'))).toEqual(['/b/[id]'])
    expect(pages.find(p => p.route === '/b/[id]')!.source).not.toMatch(/definePageMeta|FramePanel|FramePage|SiteFooter/)
    // No layout but these two is left (the editor's `default`, and the frame).
    expect(readdirSync(path.resolve(PAGES_DIR, '../layouts')).sort()).toEqual(['dashboard.vue', 'default.vue'])
    const component = (name: string) => readFileSync(path.resolve(PAGES_DIR, '../components', name), 'utf8')
    for (const p of framed) {
      expect(p.source, p.route).toMatch(/<(FramePanel|FramePage|ExplorePage)\b/)
      expect(p.source, p.route).not.toContain('<UDashboardPanel')
    }
    expect(component('ExplorePage.vue')).toContain('<FramePanel')
    expect(component('FramePage.vue')).toContain('<FramePanel')
    expect(component('FramePanel.vue')).toContain('<SiteFooter />')
    // The error page is outside the pages directory: it names the layout itself.
    const error = readFileSync(path.resolve(PAGES_DIR, '../error.vue'), 'utf8')
    expect(error).toContain('<NuxtLayout name="dashboard">')
    expect(error).toContain('<FramePage')
  })

  it('a page drawn in the frame tells caches it differs by viewer', () => {
    expect(frameCacheHeaders('guest')).toEqual({ cacheControl: 'private, no-cache', vary: 'Cookie' })
    expect(frameCacheHeaders('account')).toEqual({ cacheControl: 'private, no-store', vary: 'Cookie' })
    expect(frameCacheHeaders('local')).toEqual({ cacheControl: 'private, no-store', vary: 'Cookie' })
    // `Cookie` joins what the response already varies by, once.
    expect(frameCacheHeaders('guest', 'Cookie').vary).toBe('Cookie')
    expect(frameCacheHeaders('guest', 'cookie').vary).toBe('cookie')
    expect(frameCacheHeaders('guest', 'Accept, Sec-Fetch-Mode').vary).toBe('Accept, Sec-Fetch-Mode, Cookie')
    expect(frameCacheHeaders('guest', ['Accept', 'Cookie']).vary).toBe('Accept, Cookie')
    expect(frameCacheHeaders('guest', '*').vary).toBe('*')
    for (const none of [undefined, null, '', 7]) expect(frameCacheHeaders('account', none).vary).toBe('Cookie')
  })

  it('public mode with a session: shown', () => {
    for (const p of PAGES) expect(dashboardTarget(p, { mode: 'public', user: { isAdmin: false } }), p).toBeNull()
  })

  it('public mode with no session: the sign-in page, with the way back', () => {
    for (const p of PAGES) expect(dashboardTarget(p, { mode: 'public', user: null }), p).toBe(`/login?next=${encodeURIComponent(p)}`)
    expect(dashboardTarget('/settings/admin', { mode: 'public', user: null })).toBe('/login?next=%2Fsettings%2Fadmin')
  })

  it('public mode, a suspended account\'s ended session: the sign-in page with the reason', () => {
    for (const p of PAGES) expect(dashboardTarget(p, { mode: 'public', user: null, ended: 'suspended' }), p).toBe('/login?error=suspended')
  })

  it('who is asking could not be read: counts as signed out', () => {
    for (const p of PAGES) expect(dashboardTarget(p, null), p).toBe(`/login?next=${encodeURIComponent(p)}`)
  })

  it('local mode: this computer and paired devices need no sign-in; a device that is not paired goes to pairing', () => {
    for (const p of [...PAGES, '/settings/admin']) {
      expect(dashboardTarget(p, { mode: 'local', trusted: true }), p).toBeNull()
      expect(dashboardTarget(p, { mode: 'local', trusted: false }), p).toBe('/pair')
    }
  })

  it('the admin\'s tab is drawn for the admin only', () => {
    expect(dashboardTarget('/settings/admin', { mode: 'public', user: { isAdmin: true } })).toBeNull()
    expect(dashboardTarget('/settings/admin', { mode: 'public', user: { isAdmin: false } })).toBe('/settings/account')
    expect(dashboardTarget('/settings/admin/', { mode: 'public', user: { isAdmin: false } })).toBe('/settings/account')
  })

  it('other pages are not decided here', () => {
    for (const p of ['/', '/login', '/b/abc', '/explore', '/trash']) {
      expect(dashboardTarget(p, { mode: 'public', user: null }), p).toBeNull()
      expect(dashboardTarget(p, null), p).toBeNull()
    }
  })

  it('the sign-in page\'s address', () => {
    expect(loginPath()).toBe('/login')
    expect(loginPath({ next: '/boards/trash' })).toBe('/login?next=%2Fboards%2Ftrash')
    expect(loginPath({ next: '/boards', ended: 'suspended' })).toBe('/login?error=suspended')
  })
})

describe('who the server says it drew a page for', () => {
  it('public mode: only a browser\'s valid session is an account', () => {
    expect(statedViewer('public', { kind: 'user' })).toBe('account')
    for (const who of [undefined, null, { kind: 'anonymous' }, { kind: 'local' }, { kind: 'user', token: { id: 't', name: 'CI' } }]) expect(statedViewer('public', who), JSON.stringify(who)).toBe('guest')
  })

  it('local mode: this computer and paired devices, never an account', () => {
    expect(statedViewer('local', { kind: 'local' })).toBe('local')
    for (const who of [undefined, null, { kind: 'anonymous' }, { kind: 'user' }]) expect(statedViewer('local', who), JSON.stringify(who)).toBe('guest')
  })

  it('knows a browse page in any spelling, and that it is no dashboard page', () => {
    for (const p of ['/explore', '/Explore/', '//explore', '/explore?page=2', '/explore/tag/fuzz', '/%65xplore/tag/fuzz#x']) {
      expect(isExplorePath(p), p).toBe(true)
      // The access rule's allow-list stays `/boards` and `/settings`: the browse pages are public.
      expect(isDashboardPath(p), p).toBe(false)
      expect(dashboardTarget(p, { mode: 'public', user: null }), p).toBeNull()
      expect(dashboardTarget(p, null), p).toBeNull()
    }
    for (const p of ['/explorer', '/api/explore', '/b/explore', '/', '/boards']) expect(isExplorePath(p), p).toBe(false)
  })
})
