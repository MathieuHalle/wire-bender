import { describe, expect, it } from 'vitest'
import { dashboardTarget, isDashboardPath, loginPath } from '../../shared/dashboard'

const PAGES = ['/boards', '/boards/shared', '/boards/trash', '/settings', '/settings/account', '/settings/devices', '/settings/connections']

describe('who is shown the dashboard', () => {
  it('knows the dashboard\'s pages from the rest', () => {
    for (const p of [...PAGES, '/settings/admin', '/boards/', '/boards/anything/else']) expect(isDashboardPath(p), p).toBe(true)
    for (const p of ['/', '/login', '/logout', '/b/abc', '/explore', '/pair', '/setup', '/account/deleted', '/oauth/authorize', '/boardsx', '/api/boards', '/trash']) expect(isDashboardPath(p), p).toBe(false)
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
