// The general request rate limit (guard rails spec): the buckets, what is counted, the keys,
// and the two middleware that answer 429.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addressKey, countRequest, rateBuckets, rateClass, rateRefusal, resetRateLimit, tooManyRequests } from '../../server/utils/rateLimit'
import type { NodeReqLike } from '../../server/utils/peerAddress'

const PUBLIC = { WIREBENDER_MODE: 'public' }
const RATE = { all: 600, writes: 120, signIn: 20 }
const READ = { write: false, signIn: false }
const WRITE = { write: true, signIn: false }
const T0 = 1_000_000

beforeEach(() => resetRateLimit())
afterEach(() => vi.unstubAllEnvs())

const refused = (seconds: number) => ({ status: 429, body: { error: tooManyRequests(seconds) }, retryAfter: seconds })

describe('what is counted', () => {
  it('every /api and /auth request; a write is anything but GET and HEAD', () => {
    expect(rateClass('GET', '/api/boards')).toEqual({ write: false, signIn: false })
    expect(rateClass('HEAD', '/api/boards/abc?x=1')).toEqual({ write: false, signIn: false })
    expect(rateClass('PUT', '/api/boards/abc')).toEqual({ write: true, signIn: false })
    expect(rateClass('post', '/api/boards')).toEqual({ write: true, signIn: false })
    expect(rateClass('DELETE', '/api/_auth/session')).toEqual({ write: true, signIn: false })
    expect(rateClass('GET', '/api')).toEqual({ write: false, signIn: false })
    expect(rateClass('GET', '/auth/github?code=abc')).toEqual({ write: false, signIn: true })
    expect(rateClass('GET', '/auth/google')).toEqual({ write: false, signIn: true })
    // The remote MCP endpoint is one request, never a write: its tool calls are counted as the API calls they make.
    expect(rateClass('POST', '/mcp')).toEqual({ write: false, signIn: false })
    expect(rateClass('GET', '/mcp')).toEqual({ write: false, signIn: false })
    // An assistant connecting (`/oauth/*`) counts as sign-in.
    expect(rateClass('POST', '/oauth/token')).toEqual({ write: true, signIn: true })
    expect(rateClass('POST', '/oauth/register')).toEqual({ write: true, signIn: true })
    expect(rateClass('GET', '/oauth/authorize?client_id=x')).toEqual({ write: false, signIn: true })
    expect(rateClass('GET', '/mcpx')).toBeNull()
    expect(rateClass('GET', '/oauthx')).toBeNull()
  })

  it('whatever the spelling of the path', () => {
    expect(rateClass('GET', '/API/boards')).not.toBeNull()
    expect(rateClass('GET', '//api//boards')).not.toBeNull()
    expect(rateClass('GET', '/Auth/GitHub')).toEqual({ write: false, signIn: true })
  })

  it('not pages, static files, the healthcheck or the icon files', () => {
    for (const path of ['/', '/boards', '/b/abc', '/_nuxt/entry.js', '/icon.svg', '/apiary', '/authors', '/api/health', '/api/health?x=1', '/api/_nuxt_icon/lucide.json?icons=plus']) {
      expect(rateClass('GET', path), path).toBeNull()
    }
    // Only the healthcheck itself.
    expect(rateClass('GET', '/api/healthy')).not.toBeNull()
  })
})

describe('the key an address is counted under', () => {
  it('an IPv4 address as it is, also written as IPv6', () => {
    expect(addressKey('203.0.113.7')).toBe('203.0.113.7')
    expect(addressKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
  })

  it('an IPv6 address by its /64', () => {
    expect(addressKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:0DB8:0001:0002::9')).toBe('2001:db8:1:2::/64')
    expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(addressKey('2001:db8:1:3::1')).not.toBe(addressKey('2001:db8:1:2::1'))
    expect(addressKey('::1')).toBe('0:0:0:0::/64')
    expect(addressKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
    expect(addressKey('64:ff9b::203.0.113.7')).toBe('64:ff9b:0:0::/64')
  })

  it('unknown when it can\'t be known; anything else as given', () => {
    expect(addressKey(undefined)).toBe('unknown')
    expect(addressKey('')).toBe('unknown')
    expect(addressKey('not-an-address')).toBe('not-an-address')
  })
})

describe('the buckets', () => {
  it('a burst up to the minute\'s allowance passes, the next is refused with the seconds to wait', () => {
    for (let i = 0; i < 600; i++) expect(countRequest('address:a', READ, RATE, T0)).toBeNull()
    // 600 a minute is one every 100 ms.
    expect(countRequest('address:a', READ, RATE, T0)).toEqual(refused(1))
    expect(tooManyRequests(1)).toBe('Too many requests. Wait 1 second and try again.')
    expect(tooManyRequests(3)).toBe('Too many requests. Wait 3 seconds and try again.')
  })

  it('refills evenly; a refused request uses nothing', () => {
    const slow = { all: 6, writes: 0, signIn: 0 }
    for (let i = 0; i < 6; i++) expect(countRequest('address:a', READ, slow, T0)).toBeNull()
    // One every 10 s: refused until then, however often it is tried.
    for (let i = 0; i < 50; i++) expect(countRequest('address:a', READ, slow, T0 + 1000)).toEqual(refused(9))
    expect(countRequest('address:a', READ, slow, T0 + 9_999)).toEqual(refused(1))
    expect(countRequest('address:a', READ, slow, T0 + 10_000)).toBeNull()
    expect(countRequest('address:a', READ, slow, T0 + 10_001)).toEqual(refused(10))
    // A minute idle: the whole allowance again, never more.
    for (let i = 0; i < 6; i++) expect(countRequest('address:a', READ, slow, T0 + 500_000)).toBeNull()
    expect(countRequest('address:a', READ, slow, T0 + 500_000)).not.toBeNull()
  })

  it('each key has its own', () => {
    const one = { all: 1, writes: 0, signIn: 0 }
    expect(countRequest('address:a', READ, one, T0)).toBeNull()
    expect(countRequest('address:a', READ, one, T0)).toEqual(refused(60))
    expect(countRequest('address:b', READ, one, T0)).toBeNull()
    expect(countRequest('account:a', READ, one, T0)).toBeNull()
  })

  it('writes have a smaller allowance of their own; reads go on when it is used up', () => {
    for (let i = 0; i < 120; i++) expect(countRequest('address:a', WRITE, RATE, T0)).toBeNull()
    expect(countRequest('address:a', WRITE, RATE, T0)).toEqual(refused(1))
    // The refused writes took nothing from the general allowance: 480 reads are left.
    for (let i = 0; i < 480; i++) expect(countRequest('address:a', READ, RATE, T0)).toBeNull()
    expect(countRequest('address:a', READ, RATE, T0)).not.toBeNull()
  })

  it('sign-in has the smallest', () => {
    const signIn = { write: false, signIn: true }
    for (let i = 0; i < 20; i++) expect(countRequest('address:a', signIn, RATE, T0)).toBeNull()
    expect(countRequest('address:a', signIn, RATE, T0)).toEqual(refused(3))
    expect(countRequest('address:a', READ, RATE, T0)).toBeNull()
  })

  it('0 turns a limit off', () => {
    for (let i = 0; i < 1000; i++) expect(countRequest('address:a', WRITE, { all: 0, writes: 0, signIn: 0 }, T0)).toBeNull()
    expect(rateBuckets()).toBe(0)
    for (let i = 0; i < 500; i++) expect(countRequest('address:b', WRITE, { all: 1000, writes: 0, signIn: 20 }, T0)).toBeNull()
  })

  it('idle buckets are swept once there are many', () => {
    const one = { all: 5, writes: 0, signIn: 0 }
    for (let i = 0; i < 10_001; i++) countRequest(`address:${i}`, READ, one, T0)
    expect(rateBuckets()).toBe(10_001)
    // A minute later they are all full again: the next request drops them.
    countRequest('address:new', READ, one, T0 + 60_000)
    expect(rateBuckets()).toBe(1)
  })
})

describe('the answer for a request', () => {
  it('a person editing a board and an AI replacing it several times a minute never meet it', () => {
    // A minute of heavy use from one address and account: a board list of 200 thumbnails, twenty
    // board pages of ten requests, and an AI that reads, replaces and checks a board 20 times.
    const requests: [string, string][] = [
      ['GET', '/api/me'], ['GET', '/api/boards'],
      ...Array.from({ length: 200 }, (_, i): [string, string] => ['GET', `/api/boards/b${i}/thumbnail`]),
      ...Array.from({ length: 20 }, () => Array.from({ length: 10 }, (): [string, string] => ['GET', '/api/boards/abc'])).flat(),
      ...Array.from({ length: 20 }, (): [string, string][] => [['GET', '/api/boards/abc'], ['PUT', '/api/boards/abc'], ['GET', '/api/boards/abc/check']]).flat(),
      ['GET', '/auth/github'], ['GET', '/auth/github?code=x']
    ]
    requests.forEach(([method, path], i) => {
      const now = T0 + i * 100
      expect(rateRefusal('address', '203.0.113.7', method, path, PUBLIC, now)).toBeNull()
      expect(rateRefusal('account', 'u1', method, path, PUBLIC, now)).toBeNull()
    })
  })

  it('the defaults: 600 requests, 120 writes and 20 sign-in requests a minute', () => {
    for (let i = 0; i < 120; i++) expect(rateRefusal('address', 'a', 'PUT', '/api/boards/x', PUBLIC, T0)).toBeNull()
    expect(rateRefusal('address', 'a', 'PUT', '/api/boards/x', PUBLIC, T0)).toEqual(refused(1))
    for (let i = 0; i < 20; i++) expect(rateRefusal('address', 'a', 'GET', '/auth/github', PUBLIC, T0)).toBeNull()
    expect(rateRefusal('address', 'a', 'GET', '/auth/github', PUBLIC, T0)).toEqual(refused(3))
    for (let i = 0; i < 460; i++) expect(rateRefusal('address', 'a', 'GET', '/api/me', PUBLIC, T0)).toBeNull()
    expect(rateRefusal('address', 'a', 'GET', '/api/me', PUBLIC, T0)).toEqual(refused(1))
    // Never the healthcheck, a page or a static file.
    expect(rateRefusal('address', 'a', 'GET', '/api/health', PUBLIC, T0)).toBeNull()
    expect(rateRefusal('address', 'a', 'GET', '/b/abc', PUBLIC, T0)).toBeNull()
  })

  it('the settings change the numbers, and 0 turns it off', () => {
    const env = { ...PUBLIC, WIREBENDER_RATE_LIMIT: '2' }
    expect(rateRefusal('address', 'a', 'GET', '/api/me', env, T0)).toBeNull()
    expect(rateRefusal('address', 'a', 'GET', '/api/me', env, T0)).toBeNull()
    expect(rateRefusal('address', 'a', 'GET', '/api/me', env, T0)).toEqual(refused(30))
    const off = { ...PUBLIC, WIREBENDER_RATE_LIMIT: '0' }
    for (let i = 0; i < 2000; i++) expect(rateRefusal('address', 'b', 'POST', '/api/boards', off, T0)).toBeNull()
  })

  it('local mode is never limited', () => {
    const env = { WIREBENDER_MODE: 'local', WIREBENDER_RATE_LIMIT: '1' }
    for (let i = 0; i < 2000; i++) expect(rateRefusal('address', '127.0.0.1', 'PUT', '/api/boards/x', env, T0)).toBeNull()
    expect(rateBuckets()).toBe(0)
  })
})

interface FakeEvent {
  node: { req: NodeReqLike }
  method: string
  path: string
  context: Record<string, unknown>
  status?: number
  headers: Record<string, string>
}

describe('the middleware', () => {
  type Handler = (event: FakeEvent) => unknown
  let byAddress: Handler
  let byAccount: Handler

  beforeEach(async () => {
    vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
    vi.stubGlobal('setResponseStatus', (event: FakeEvent, status: number) => {
      event.status = status
    })
    vi.stubGlobal('setResponseHeader', (event: FakeEvent, name: string, value: string | number) => {
      event.headers[name] = String(value)
    })
    byAddress = (await import('../../server/middleware/0.rateLimit')).default as unknown as Handler
    byAccount = (await import('../../server/middleware/rateLimitAccount')).default as unknown as Handler
    vi.stubEnv('WIREBENDER_MODE', 'public')
    vi.stubEnv('WIREBENDER_RATE_LIMIT', '3')
    vi.stubEnv('WIREBENDER_TRUST_PROXY', '10.0.0.2')
  })
  afterEach(() => vi.unstubAllGlobals())

  const event = (path: string, remoteAddress: string, forwarded?: string, who?: unknown): FakeEvent => ({
    node: { req: { method: 'GET', socket: { remoteAddress, localPort: 3000 }, headers: forwarded ? { 'x-forwarded-for': forwarded } : {} } },
    method: 'GET', path, context: who ? { who } : {}, headers: {}
  })
  const TOO_MANY = { error: 'Too many requests. Wait 20 seconds and try again.' }

  it('per address: 429 with Retry-After past the allowance, before anything else runs', () => {
    for (let i = 0; i < 3; i++) expect(byAddress(event('/api/boards', '198.51.100.1'))).toBeUndefined()
    const e = event('/api/boards', '198.51.100.1')
    expect(byAddress(e)).toEqual(TOO_MANY)
    expect(e.status).toBe(429)
    expect(e.headers['retry-after']).toBe('20')
    expect(e.headers['cache-control']).toBe('no-store')
    // Another address, a page and the healthcheck go on.
    expect(byAddress(event('/api/boards', '198.51.100.2'))).toBeUndefined()
    expect(byAddress(event('/boards', '198.51.100.1'))).toBeUndefined()
    expect(byAddress(event('/api/health', '198.51.100.1'))).toBeUndefined()
  })

  it('behind a trusted proxy the visitor\'s address counts, not the proxy\'s', () => {
    for (let i = 0; i < 3; i++) expect(byAddress(event('/api/boards', '10.0.0.2', '203.0.113.5'))).toBeUndefined()
    expect(byAddress(event('/api/boards', '10.0.0.2', '203.0.113.5'))).toEqual(TOO_MANY)
    expect(byAddress(event('/api/boards', '10.0.0.2', '203.0.113.6'))).toBeUndefined()
    // From anywhere else the header means nothing.
    for (let i = 0; i < 3; i++) expect(byAddress(event('/api/boards', '198.51.100.9', `203.0.113.${i}`))).toBeUndefined()
    expect(byAddress(event('/api/boards', '198.51.100.9', '203.0.113.99'))).toEqual(TOO_MANY)
  })

  it('per account: a signed-in or token request is counted for its account, from any address', () => {
    const ada = { kind: 'user', userId: 'ada', author: 'Ada', isAdmin: false, isPremium: false }
    const adaToken = { ...ada, author: 'Claude · Ada', token: { id: 't1', name: 'Claude' } }
    expect(byAccount(event('/api/boards', '198.51.100.1', undefined, ada))).toBeUndefined()
    expect(byAccount(event('/api/boards', '198.51.100.2', undefined, adaToken))).toBeUndefined()
    expect(byAccount(event('/api/boards', '198.51.100.3', undefined, ada))).toBeUndefined()
    const e = event('/api/boards', '198.51.100.4', undefined, adaToken)
    expect(byAccount(e)).toEqual(TOO_MANY)
    expect(e.status).toBe(429)
    expect(e.headers['retry-after']).toBe('20')
    // Another account, and anonymous visitors (counted by address only), go on.
    expect(byAccount(event('/api/boards', '198.51.100.4', undefined, { ...ada, userId: 'bob' }))).toBeUndefined()
    expect(byAccount(event('/api/boards', '198.51.100.4', undefined, { kind: 'anonymous' }))).toBeUndefined()
    expect(byAccount(event('/api/boards', '198.51.100.4'))).toBeUndefined()
  })

  it('local mode: nothing is counted', () => {
    vi.stubEnv('WIREBENDER_MODE', 'local')
    for (let i = 0; i < 50; i++) expect(byAddress(event('/api/boards', '192.168.1.20'))).toBeUndefined()
    expect(byAccount(event('/api/boards', '127.0.0.1', undefined, { kind: 'local', userId: 'local', author: 'Local' }))).toBeUndefined()
    expect(rateBuckets()).toBe(0)
  })
})
