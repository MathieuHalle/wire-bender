// The general request rate limit (guard rails spec, 2026-11-29), in public mode: every
// `/api/*`, `/auth/*`, `/oauth/*` and `/mcp` request is counted for its client address (server/middleware/
// 0.rateLimit.ts, before anything else runs), and a signed-in or token request for its
// account too (server/middleware/rateLimitAccount.ts, once access.ts knows who asks).
//
// Three allowances a minute per key (utils/limits.ts): every request, the writes among them
// (anything but GET and HEAD), and sign-in (`/auth/*`, `/oauth/*`). Each is a token bucket: it holds one
// minute's allowance and refills evenly, so a burst up to the whole allowance passes. A
// refused request (429 with Retry-After) uses nothing.
//
// The narrower limits stay where they are: wrong codes and passwords, exports, creates.
// The buckets live in memory; a restart drops them.
import { isIP } from 'node:net'
import { limitSettings, type LimitSettings } from './limits'

type Env = Record<string, string | undefined>

/** Not counted: the healthcheck (monitoring is never throttled) and the icon files pages load. */
const HEALTH = '/api/health'
const ICONS = '/api/_nuxt_icon/'

export interface RateClass { write: boolean, signIn: boolean }

/** How a request counts, or null when it is not counted (pages, static files, the two above). */
export function rateClass(method: string, path: string): RateClass | null {
  // As a router would read it: no query, repeated slashes as one, any case.
  const pathname = path.split('?')[0]!.replace(/\/{2,}/g, '/').toLowerCase()
  const under = (root: string) => pathname === root || pathname.startsWith(`${root}/`)
  // The remote MCP endpoint: counted as one request, never as a write. Each tool call is an
  // API call made in process as the same caller (selfCall.ts), and that call is counted for
  // what it is, so a read through /mcp does not use the write allowance.
  if (under('/mcp')) return { write: false, signIn: false }
  // `/oauth/*` (an assistant registering, the consent page, tokens) counts as sign-in, like `/auth/*`.
  const signIn = under('/auth') || under('/oauth')
  if (!signIn && !under('/api')) return null
  if (pathname === HEALTH || pathname.startsWith(ICONS)) return null
  const m = method.toUpperCase()
  return { write: m !== 'GET' && m !== 'HEAD', signIn }
}

/**
 * The key an address is counted under: an IPv4 address as it is (an IPv4-mapped IPv6 one
 * too), an IPv6 address by its /64 (one home or one server usually holds the whole block),
 * `unknown` when it can't be known.
 */
export function addressKey(address: string | undefined): string {
  if (address === undefined || address === '') return 'unknown'
  const bare = address.split('%')[0]!.toLowerCase()
  if (isIP(bare) !== 6) return bare
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(bare)
  if (mapped) return mapped[1]!
  // Written out: `::` stands for as many zero groups as are missing (an IPv4 tail is two groups).
  const [head = '', tail] = bare.split('::')
  const groups = (part: string) => part === '' ? [] : part.split(':').flatMap(g => g.includes('.') ? ['0', '0'] : [g])
  const left = groups(head)
  const right = tail === undefined ? [] : groups(tail)
  const all = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return `${all.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
}

interface Bucket { tokens: number, at: number }

const WINDOW_MS = 60_000
/** Past this many buckets, the full ones (idle for a minute) are swept, at most once every SWEEP_EVERY_MS. */
const SWEEP_AT = 10_000
const SWEEP_EVERY_MS = 10_000
const buckets = new Map<string, Bucket>()
let sweptAt = 0

/** Tests only: forget every bucket. */
export function resetRateLimit(): void {
  buckets.clear()
  sweptAt = 0
}

/** Tests only: how many buckets are kept. */
export const rateBuckets = (): number => buckets.size

/** A bucket's tokens at `now`, refilled since it was last used. A new bucket is full. */
function level(key: string, perMinute: number, now: number): number {
  const b = buckets.get(key)
  if (!b) return perMinute
  return Math.min(perMinute, b.tokens + Math.max(0, now - b.at) * perMinute / WINDOW_MS)
}

function sweep(now: number): void {
  if (buckets.size <= SWEEP_AT || now - sweptAt < SWEEP_EVERY_MS) return
  sweptAt = now
  // Whatever its allowance, a bucket untouched for a minute is full again: the same as none.
  for (const [key, b] of buckets) if (now - b.at >= WINDOW_MS) buckets.delete(key)
}

export const tooManyRequests = (seconds: number): string => `Too many requests. Wait ${seconds} ${seconds === 1 ? 'second' : 'seconds'} and try again.`

export interface RateRefusal { status: 429, body: { error: string }, retryAfter: number }

/**
 * Count one request for `key` (`address:<addressKey>` or `account:<user id>`): null when it
 * passes, else the 429 with the seconds to wait. All of a request's allowances must have room;
 * a refused request takes from none.
 */
export function countRequest(key: string, cls: RateClass, rate: LimitSettings['rate'], now = Date.now()): RateRefusal | null {
  if (rate.all === 0) return null
  const wanted: [string, number][] = [[`${key}\nall`, rate.all]]
  if (cls.write && rate.writes > 0) wanted.push([`${key}\nwrites`, rate.writes])
  if (cls.signIn && rate.signIn > 0) wanted.push([`${key}\nsign-in`, rate.signIn])
  const levels = wanted.map(([k, perMinute]) => level(k, perMinute, now))
  let wait = 0
  wanted.forEach(([, perMinute], i) => {
    if (levels[i]! < 1) wait = Math.max(wait, (1 - levels[i]!) * WINDOW_MS / perMinute)
  })
  if (wait > 0) {
    const retryAfter = Math.max(1, Math.ceil(wait / 1000))
    return { status: 429, body: { error: tooManyRequests(retryAfter) }, retryAfter }
  }
  sweep(now)
  wanted.forEach(([k], i) => buckets.set(k, { tokens: levels[i]! - 1, at: now }))
  return null
}

/**
 * The rate limit's answer for a request, or null to go on: nothing in local mode, for paths
 * that are not counted, or with the limit turned off.
 */
export function rateRefusal(scope: 'address' | 'account', id: string, method: string, path: string, env: Env = process.env, now = Date.now()): RateRefusal | null {
  if (env.WIREBENDER_MODE !== 'public') return null
  const cls = rateClass(method, path)
  if (!cls) return null
  return countRequest(`${scope}:${id}`, cls, limitSettings(env).rate, now)
}
