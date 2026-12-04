// The browse pages are drawn in the app's frame for everyone since 2026-12-03, with a
// person's sidebar or a guest's. Here: who the server says it draws `/explore` for, and the
// cache headers the page leaves with, for each kind of session (the tests' stand-in for
// nuxt-auth-utils), with the access middleware and the browse middleware run as the server
// runs them. The pages themselves are rendered in tests/server/exploreRender.test.ts.
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { statedViewer, type Viewer } from '../../shared/dashboard'
import { closeDb, useDb } from '../../server/db'
import { users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import { resetListings } from '../../server/utils/listable'
import { mintToken } from '../../server/utils/tokens'
import type { NodeReqLike } from '../../server/utils/peerAddress'
import type { SessionData, Who } from '../../server/utils/who'

interface FakeEvent {
  node: { req: NodeReqLike }
  method: string
  path: string
  context: Record<string, unknown>
  status?: number
  headers: Record<string, string>
}

let session: SessionData = {}

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('setResponseStatus', (event: FakeEvent, status: number) => {
  event.status = status
})
vi.stubGlobal('sendRedirect', (_event: FakeEvent, location: string, status: number) => ({ redirect: location, status }))
vi.stubGlobal('getUserSession', async () => session)
vi.stubGlobal('useRuntimeConfig', () => ({ session: { name: 'nuxt-auth-session' } }))
vi.stubGlobal('replaceUserSession', async (_event: unknown, data: SessionData) => {
  session = data
})
vi.stubGlobal('clearUserSession', async () => {
  session = {}
})
vi.stubGlobal('getRequestHeader', (event: FakeEvent, name: string) => event.node.req.headers[name])
vi.stubGlobal('getQuery', (event: FakeEvent) => Object.fromEntries(new URLSearchParams(event.path.split('?')[1] ?? '')))
vi.stubGlobal('setResponseHeader', (event: FakeEvent, name: string, value: string) => {
  event.headers[name.toLowerCase()] = value
})
vi.stubGlobal('appendResponseHeader', (event: FakeEvent, name: string, value: string) => {
  const key = name.toLowerCase()
  event.headers[key] = event.headers[key] ? `${event.headers[key]}, ${value}` : value
})

type Handler = (event: FakeEvent) => unknown
let access: Handler
let browse: Handler
let dir: string

beforeAll(async () => {
  access = (await import('../../server/middleware/access')).default as unknown as Handler
  browse = (await import('../../server/middleware/explore')).default as unknown as Handler
})
afterAll(() => {
  vi.unstubAllGlobals()
})

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-frame-'))
  vi.stubEnv('WIREBENDER_DATA', dir)
  vi.stubEnv('WIREBENDER_MODE', 'public')
  vi.stubEnv('WIREBENDER_URL', 'https://wire.example.org')
  vi.stubEnv('NUXT_OAUTH_GITHUB_CLIENT_ID', 'id')
  vi.stubEnv('NUXT_OAUTH_GITHUB_CLIENT_SECRET', 'secret')
  vi.stubEnv('WIREBENDER_EXPLORE', 'on')
  session = {}
  resetListings()
})
afterEach(() => {
  closeDb()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const SESSION_COOKIE = 'nuxt-auth-session=Fe26.2**sealed'

function event(url: string, headers: Record<string, string> = { cookie: SESSION_COOKIE }, remoteAddress = '203.0.113.9', host = 'wire.example.org'): FakeEvent {
  return { node: { req: { method: 'GET', socket: { remoteAddress, localPort: 3002 }, headers: { host, ...headers } } }, method: 'GET', path: url, context: {}, headers: {} }
}

/** A request as the server takes it: the access middleware, then (if it let the request by) the browse middleware. */
async function ask(e: FakeEvent): Promise<{ stopped: unknown, viewer: Viewer, e: FakeEvent }> {
  const stopped = await access(e) ?? await browse(e)
  return { stopped, viewer: statedViewer(e.context.mode as 'local' | 'public', e.context.who as Who | undefined), e }
}

function newUser(name = 'Ada'): string {
  const r = signIn(useDb(), 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  return r.userId
}

const GUEST = { 'cache-control': 'private, no-cache', 'vary': 'Cookie' }
const ACCOUNT = { 'cache-control': 'private, no-store', 'vary': 'Cookie' }

describe('who a browse page is drawn for, and what may keep it', () => {
  for (const url of ['/explore', '/explore?type=stripboard']) {
    it(`${url}: nobody signed in is a guest; the page is no shared cache's, and a browser asks again`, async () => {
      for (const e of [event(url, {}), event(url)]) {
        const r = await ask(e)
        expect(r.stopped).toBeUndefined()
        expect(r.viewer).toBe('guest')
        expect(e.status).toBeUndefined()
        expect(e.headers).toEqual(GUEST)
        expect(e.context.exploreOn).toBe(true)
        expect((e.context.explore as { kind: string }).kind).toBe('page')
      }
    })

    it(`${url}: a valid session is an account; nothing keeps its page`, async () => {
      session = { user: { id: newUser() } }
      const r = await ask(event(url))
      expect(r.stopped).toBeUndefined()
      expect(r.viewer).toBe('account')
      expect(r.e.status).toBeUndefined()
      expect(r.e.headers).toEqual(ACCOUNT)
      // The listing is the one a guest is given: the same kept answer.
      const guest = await ask(event(url, {}))
      expect(guest.e.context.explore).toBe(r.e.context.explore)
      expect(guest.e.headers).toEqual(GUEST)
      expect(guest.viewer).toBe('guest')
    })
  }

  it('a suspended account is a guest (and its session is ended)', async () => {
    const id = newUser()
    useDb().update(users).set({ suspendedAt: Date.now() }).where(eq(users.id, id)).run()
    session = { user: { id } }
    const r = await ask(event('/explore'))
    expect(r.stopped).toBeUndefined()
    expect(r.viewer).toBe('guest')
    expect(r.e.headers).toEqual(GUEST)
    expect(session.user).toBeUndefined()
  })

  it('a session whose account is gone is a guest', async () => {
    session = { user: { id: 'no-such-user' } }
    const r = await ask(event('/explore'))
    expect(r.viewer).toBe('guest')
    expect(r.e.headers).toEqual(GUEST)
    // So is one naming the local user, who never signs in.
    session = { user: { id: 'local' } }
    expect((await ask(event('/explore'))).viewer).toBe('guest')
  })

  it('a deleted account is a guest; waiting for its deletion it is sent to its own page, never the frame', async () => {
    const id = newUser()
    useDb().update(users).set({ deletedAt: Date.now() }).where(eq(users.id, id)).run()
    session = { user: { id } }
    const plain = await ask(event('/explore'))
    expect(plain.viewer).toBe('guest')
    expect(plain.e.headers).toEqual(GUEST)

    session = { user: { id }, pendingDeletion: true }
    const pending = await ask(event('/explore/tag/fuzz'))
    expect(pending.stopped).toEqual({ redirect: '/account/deleted', status: 302 })
    expect(pending.viewer).toBe('guest')
    expect(pending.e.context.explore).toBeUndefined()
  })

  it('a request made with a token is not a browser\'s session: a guest\'s page', async () => {
    const id = newUser()
    const token = mintToken(useDb(), id, 'CI')
    const r = await ask(event('/explore', { authorization: `Bearer ${token.token}` }))
    expect(r.stopped).toBeUndefined()
    expect((r.e.context.who as Who).kind).toBe('user')
    expect(r.viewer).toBe('guest')
    expect(r.e.headers).toEqual(GUEST)
  })

  it('an address that is no page is 404 for both, kept by nothing shared', async () => {
    const guest = await ask(event('/explore/tag/featured', {}))
    expect(guest.e.status).toBe(404)
    expect(guest.e.headers).toEqual(GUEST)
    for (const url of ['/explore/tag/x', '/explore/tag/unused-tag?page=2', '/explore?page=0']) expect((await ask(event(url, {}))).e.status, url).toBe(404)
    session = { user: { id: newUser() } }
    const account = await ask(event('/explore?page=9'))
    expect(account.e.status).toBe(404)
    expect(account.viewer).toBe('account')
    expect(account.e.headers).toEqual(ACCOUNT)
  })

  it('a tag no listed board carries is a page all the same: 200, empty, for both', async () => {
    const guest = await ask(event('/explore/tag/nobody-uses-this', {}))
    expect(guest.e.status).toBeUndefined()
    expect(guest.e.context.explore).toMatchObject({ kind: 'page', tag: 'nobody-uses-this', boards: [] })
    expect(guest.e.headers).toEqual(GUEST)
    session = { user: { id: newUser() } }
    const account = await ask(event('/explore/tag/nobody-uses-this'))
    expect(account.e.status).toBeUndefined()
    expect(account.e.headers).toEqual(ACCOUNT)
  })

  it('with the browse page off: 404 for a guest and for an account, and the server says it has no such page', async () => {
    vi.stubEnv('WIREBENDER_EXPLORE', 'off')
    for (const url of ['/explore', '/explore/tag/fuzz']) {
      session = {}
      const guest = await ask(event(url, {}))
      expect(guest.e.status, url).toBe(404)
      expect(guest.e.context.exploreOn, url).toBe(false)
      expect(guest.e.context.explore, url).toEqual({ kind: 'missing' })
      expect(guest.e.headers, url).toEqual(GUEST)
      session = { user: { id: newUser(`Ada ${url}`) } }
      const account = await ask(event(url))
      expect(account.e.status, url).toBe(404)
      expect(account.viewer, url).toBe('account')
      expect(account.e.headers, url).toEqual(ACCOUNT)
    }
  })

  it('every other request is only told whether the server has the page', async () => {
    for (const url of ['/', '/login', '/b/abc', '/api/explore', '/explorer']) {
      const r = await ask(event(url, {}))
      expect(r.stopped, url).toBeUndefined()
      expect(r.e.context.exploreOn, url).toBe(true)
      expect(r.e.context.explore, url).toBeUndefined()
      expect(r.e.headers, url).toEqual({})
    }
  })

  it('the browse pages are not dashboard pages: a guest is never sent to sign in from them', async () => {
    for (const url of ['/explore', '/explore/', '/explore/tag/fuzz']) expect((await ask(event(url, {}))).stopped, url).toBeUndefined()
    // Another spelling goes to the page's one address, the same for a guest and an account.
    session = { user: { id: newUser() } }
    for (const [url, to] of [['/Explore', '/explore'], ['/EXPLORE/Tag/fuzz?page=2', '/explore/tag/fuzz?page=2']] as const) {
      for (const e of [event(url, {}), event(url)]) {
        expect((await ask(e)).stopped, url).toEqual({ redirect: to, status: 301 })
        expect(e.context.explore, url).toBeUndefined()
      }
    }
    // What the router reads as no page is left to it.
    for (const url of ['/explore/other', '/Explore/tag/a/b', '/explorer']) expect((await ask(event(url, {}))).stopped, url).toBeUndefined()
    session = {}
    for (const url of ['/boards', '/settings/account']) expect((await ask(event(url, {}))).stopped, url).toEqual({ redirect: `/login?next=${encodeURIComponent(url)}`, status: 302 })
  })

  it('local mode never has the page, whatever the setting says: 404 for this computer, pairing for a stranger', async () => {
    vi.stubEnv('WIREBENDER_MODE', 'local')
    const own = await ask(event('/explore', {}, '127.0.0.1', 'localhost:3002'))
    expect(own.stopped).toBeUndefined()
    expect(own.viewer).toBe('local')
    expect(own.e.status).toBe(404)
    expect(own.e.context.exploreOn).toBe(false)
    expect(own.e.headers).toEqual(GUEST)
    const stranger = await ask(event('/explore', {}, '192.168.1.20', 'localhost:3002'))
    expect(stranger.stopped).toEqual({ redirect: '/pair', status: 302 })
    expect(stranger.viewer).toBe('guest')
  })
})
