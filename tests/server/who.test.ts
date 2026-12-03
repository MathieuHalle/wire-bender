import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, type Db } from '../../server/db'
import { users } from '../../server/db/schema'
import { refusal } from '../../server/utils/access'
import type { NodeReqLike } from '../../server/utils/peerAddress'
import { signIn } from '../../server/utils/accounts'
import { checkMode, configuredProviders, devAppSecret, MODE_ERRORS, resolveSessionSecret, sessionSecret, startupSecretProblem } from '../../server/utils/mode'
import { presenceOf, resolveSession, setupOkOf, unlockedOf, whoIs, type SessionData } from '../../server/utils/who'

let dir: string
let db: Db

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-who-'))
  db = openDb(dir)
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function event(remoteAddress: string | undefined, headers: Record<string, string> = {}, method = 'GET') {
  const req: NodeReqLike = { method, socket: { remoteAddress, localPort: 3002 }, headers }
  return { node: { req } }
}

const GITHUB = { NUXT_OAUTH_GITHUB_CLIENT_ID: 'id', NUXT_OAUTH_GITHUB_CLIENT_SECRET: 'secret' }
const GOOGLE = { NUXT_OAUTH_GOOGLE_CLIENT_ID: 'id', NUXT_OAUTH_GOOGLE_CLIENT_SECRET: 'secret' }
const URL_ = { WIREBENDER_URL: 'https://wire.example.org' }

describe('presenceOf', () => {
  it('a signed-in user is their account name and avatar, anonymous is Guest, local names itself', () => {
    const r = signIn(db, 'github', { id: 'gh-ada', name: 'Ada', avatar: 'https://avatars.githubusercontent.com/u/1' })
    if (!r.ok) throw new Error('sign-in failed')
    expect(presenceOf(db, { kind: 'user', userId: r.userId, author: 'Ada', isAdmin: false, isPremium: false }))
      .toEqual({ name: 'Ada', avatar: 'https://avatars.githubusercontent.com/u/1' })
    expect(presenceOf(db, { kind: 'anonymous' })).toEqual({ name: 'Guest' })
    expect(presenceOf(db, { kind: 'local', userId: 'local', author: 'Local · This computer' })).toBeUndefined()
  })

  it('a request made with a token is the token, by name, in either mode', () => {
    const token = { id: 't1', name: 'Claude' }
    expect(presenceOf(db, { kind: 'user', userId: 'u1', author: 'Claude · Ada', isAdmin: false, isPremium: false, token })).toEqual({ name: 'Claude', kind: 'token' })
    expect(presenceOf(db, { kind: 'local', userId: 'local', author: 'Claude · Local', token })).toEqual({ name: 'Claude', kind: 'token' })
  })
})

describe('checkMode', () => {
  it('local passes; anything but local or public stops with the exact message', () => {
    expect(checkMode({ WIREBENDER_MODE: 'local' })).toBe('local')
    for (const env of [{}, { WIREBENDER_MODE: 'foo' }, { WIREBENDER_MODE: 'Public' }]) {
      expect(() => checkMode(env)).toThrow(MODE_ERRORS.mode)
    }
    expect(MODE_ERRORS.mode).toBe('WIREBENDER_MODE must be local or public')
  })

  it('public needs WIREBENDER_URL', () => {
    expect(() => checkMode({ WIREBENDER_MODE: 'public', ...GITHUB })).toThrow(MODE_ERRORS.url)
    expect(() => checkMode({ WIREBENDER_MODE: 'public', WIREBENDER_URL: 'not a url', ...GITHUB })).toThrow(MODE_ERRORS.url)
    expect(MODE_ERRORS.url).toBe('public mode needs WIREBENDER_URL, the address people use to reach this server')
  })

  it('public needs a whole provider pair', () => {
    for (const env of [{}, { NUXT_OAUTH_GITHUB_CLIENT_ID: 'id' }, { NUXT_OAUTH_GOOGLE_CLIENT_SECRET: 's' }]) {
      expect(() => checkMode({ WIREBENDER_MODE: 'public', ...URL_, ...env })).toThrow(MODE_ERRORS.provider)
    }
    expect(MODE_ERRORS.provider).toBe('public mode needs a sign-in provider: set NUXT_OAUTH_GITHUB_CLIENT_ID and NUXT_OAUTH_GITHUB_CLIENT_SECRET, or the Google pair')
    expect(checkMode({ WIREBENDER_MODE: 'public', ...URL_, ...GITHUB })).toBe('public')
    expect(checkMode({ WIREBENDER_MODE: 'public', ...URL_, ...GOOGLE })).toBe('public')
  })

  it('lists the configured providers', () => {
    expect(configuredProviders({})).toEqual([])
    expect(configuredProviders({ ...GOOGLE })).toEqual(['google'])
    expect(configuredProviders({ ...GITHUB, ...GOOGLE })).toEqual(['github', 'google'])
  })
})

/** whoIs with an in-memory session. */
function asker(session: SessionData = {}) {
  const clear = vi.fn(async () => {})
  const end = vi.fn(async () => {})
  const read = vi.fn(async () => session)
  return { clear, end, read, deps: (mode: 'local' | 'public') => ({ mode, db, sessionCookie: 'nuxt-auth-session', readSession: read, clearSession: clear, endSession: end }) }
}

/** A public-mode request that carries a session cookie (its sealed value is the session above). */
const signedIn = () => event('203.0.113.9', { cookie: 'theme=dark; nuxt-auth-session=Fe26.2**sealed' })

describe('whoIs', () => {
  it('local mode: the machine is the local user, a stranger is anonymous', async () => {
    const a = asker()
    expect(await whoIs(event('127.0.0.1'), a.deps('local'))).toEqual({ kind: 'local', userId: 'local', author: 'Local · This computer' })
    expect(await whoIs(event('192.168.1.20'), a.deps('local'))).toEqual({ kind: 'anonymous' })
  })

  it('public mode does not trust loopback', async () => {
    const a = asker()
    for (const address of ['127.0.0.1', '::1']) {
      expect(await whoIs(event(address), a.deps('public'))).toEqual({ kind: 'anonymous' })
    }
  })

  it('without a session cookie the session is never read, so no cookie is set', async () => {
    const a = asker({ user: { id: 'anyone' } })
    expect(await whoIs(event('203.0.113.9', { cookie: 'theme=dark; nuxt-auth-session-x=1' }), a.deps('public'))).toEqual({ kind: 'anonymous' })
    expect(await whoIs(event('203.0.113.9'), a.deps('public'))).toEqual({ kind: 'anonymous' })
    // A crossws upgrade request: the Node request's headers are read.
    expect(await whoIs({ _req: { headers: {} } }, a.deps('public'))).toEqual({ kind: 'anonymous' })
    expect(a.read).not.toHaveBeenCalled()
    expect(a.clear).not.toHaveBeenCalled()
    await whoIs(signedIn(), a.deps('public'))
    expect(a.read).toHaveBeenCalledOnce()
  })

  it('local mode never reads the session, even with a session cookie', async () => {
    const a = asker({ user: { id: 'anyone' }, unlocked: ['link-1'], setupOk: 'tag' })
    const cookie = event('127.0.0.1', { cookie: 'nuxt-auth-session=Fe26.2**from-another-port' })
    expect(await unlockedOf(cookie, a.deps('local'))).toEqual([])
    expect(await setupOkOf(cookie, a.deps('local'))).toBeNull()
    expect(await whoIs(cookie, a.deps('local'))).toMatchObject({ kind: 'local' })
    expect(a.read).not.toHaveBeenCalled()
    expect(a.clear).not.toHaveBeenCalled()
    // Public mode does read it.
    expect(await unlockedOf(cookie, a.deps('public'))).toEqual(['link-1'])
  })

  it('public mode: the session user, loaded from the db', async () => {
    const r = signIn(db, 'github', { id: '42', name: 'Ada' })
    if (!r.ok) throw new Error('sign-in failed')
    db.update(users).set({ isPremium: 1 }).where(eq(users.id, r.userId)).run()
    const a = asker({ user: { id: r.userId } })
    expect(await whoIs(signedIn(), a.deps('public'))).toEqual({ kind: 'user', userId: r.userId, author: 'Ada', isAdmin: false, isPremium: true })
    // A rename shows at once: nothing but the id is kept in the session.
    db.update(users).set({ name: 'Ada L.' }).where(eq(users.id, r.userId)).run()
    expect(await whoIs(signedIn(), a.deps('public'))).toMatchObject({ author: 'Ada L.' })
  })

  it('suspended user is anonymous and can\'t sign in', async () => {
    const r = signIn(db, 'github', { id: '42', name: 'Ada' })
    if (!r.ok) throw new Error('sign-in failed')
    db.update(users).set({ suspendedAt: Date.now() }).where(eq(users.id, r.userId)).run()
    const a = asker({ user: { id: r.userId } })
    expect(await whoIs(signedIn(), a.deps('public'))).toEqual({ kind: 'anonymous' })
    // Signed out: the session is replaced by the mark of why, which names no one as signed in.
    expect(a.end).toHaveBeenCalledExactlyOnceWith(expect.anything(), { reason: 'suspended', user: r.userId })
    expect(a.clear).not.toHaveBeenCalled()
    expect(signIn(db, 'github', { id: '42', name: 'Ada' })).toEqual({ ok: false, reason: 'suspended' })
  })

  it('a session that ended by suspension says so while the account is suspended, and never names a user', async () => {
    const r = signIn(db, 'github', { id: '42', name: 'Ada' })
    if (!r.ok) throw new Error('sign-in failed')
    db.update(users).set({ suspendedAt: Date.now() }).where(eq(users.id, r.userId)).run()
    expect(await resolveSession(signedIn(), asker({ user: { id: r.userId } }).deps('public'))).toEqual({ who: { kind: 'anonymous' }, account: null, pendingDeletion: false, ended: 'suspended' })
    const marked = asker({ ended: { reason: 'suspended', user: r.userId } })
    expect(await resolveSession(signedIn(), marked.deps('public'))).toEqual({ who: { kind: 'anonymous' }, account: null, pendingDeletion: false, ended: 'suspended' })
    expect(marked.end).not.toHaveBeenCalled()
    // Lifted, an unknown account, or a mark of another shape: an ordinary signed-out visitor.
    for (const session of [{ ended: { reason: 'suspended', user: 'nobody' } }, { ended: 'suspended' }, { ended: null }, { ended: { reason: 'suspended' } }]) {
      expect(await resolveSession(signedIn(), asker(session).deps('public'))).toEqual({ who: { kind: 'anonymous' }, account: null, pendingDeletion: false })
    }
    db.update(users).set({ suspendedAt: null }).where(eq(users.id, r.userId)).run()
    expect(await resolveSession(signedIn(), marked.deps('public'))).toEqual({ who: { kind: 'anonymous' }, account: null, pendingDeletion: false })
  })

  it('an unknown session user is anonymous and the session is cleared', async () => {
    const a = asker({ user: { id: 'gone' } })
    expect(await whoIs(signedIn(), a.deps('public'))).toEqual({ kind: 'anonymous' })
    expect(a.clear).toHaveBeenCalledOnce()
  })

  it('a deleted user is anonymous; with pendingDeletion the session is kept for /account (R1)', async () => {
    const r = signIn(db, 'github', { id: '42', name: 'Ada' })
    if (!r.ok) throw new Error('sign-in failed')
    db.update(users).set({ deletedAt: Date.now() }).where(eq(users.id, r.userId)).run()

    const pending = asker({ user: { id: r.userId }, pendingDeletion: true })
    const s = await resolveSession(signedIn(), pending.deps('public'))
    expect(s.who).toEqual({ kind: 'anonymous' })
    expect(s.pendingDeletion).toBe(true)
    expect(s.account?.id).toBe(r.userId)
    expect(pending.clear).not.toHaveBeenCalled()

    // Deleted elsewhere while this session was signed in: it is simply signed out.
    const stale = asker({ user: { id: r.userId } })
    expect(await whoIs(signedIn(), stale.deps('public'))).toEqual({ kind: 'anonymous' })
    expect(stale.clear).toHaveBeenCalledOnce()
  })
})

describe('sessionSecret', () => {
  it('session secret is created once and reused', () => {
    const first = sessionSecret(dir, {})
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    const file = path.join(dir, 'session-secret')
    expect(readFileSync(file, 'utf8').trim()).toBe(first)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(sessionSecret(dir, {})).toBe(first)
  })

  it('the secret comes from NUXT_APP_SECRET, then NUXT_SESSION_PASSWORD, then the file', () => {
    const other = mkdtempSync(path.join(os.tmpdir(), 'wirebender-who-'))
    try {
      const app = 'a'.repeat(40)
      const password = 'p'.repeat(40)
      expect(resolveSessionSecret(other, { NUXT_APP_SECRET: app, NUXT_SESSION_PASSWORD: password })).toMatchObject({ secret: app, from: 'NUXT_APP_SECRET' })
      expect(resolveSessionSecret(other, { NUXT_SESSION_PASSWORD: password })).toMatchObject({ secret: password, from: 'NUXT_SESSION_PASSWORD' })
      // Neither env var writes anything.
      expect(() => statSync(path.join(other, 'session-secret'))).toThrow()
      expect(resolveSessionSecret(other, {})).toMatchObject({ from: 'file', file: path.join(other, 'session-secret') })
      expect(() => resolveSessionSecret(other, { NUXT_APP_SECRET: 'short' })).toThrow(/NUXT_APP_SECRET/)
      expect(() => resolveSessionSecret(other, { NUXT_APP_SECRET: `replace-me-${'0'.repeat(40)}` })).toThrow(/placeholder.*openssl rand -hex 32/)
      expect(() => resolveSessionSecret(other, { NUXT_SESSION_PASSWORD: `replace-me-${'0'.repeat(40)}` })).toThrow(/NUXT_SESSION_PASSWORD is still the placeholder/)
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('public mode starts with NUXT_APP_SECRET alone', () => {
    const app = 'a'.repeat(64)
    expect(startupSecretProblem('public', app, dir, { NUXT_APP_SECRET: app })).toBeNull()
    expect(() => statSync(path.join(dir, 'session-secret'))).toThrow()
  })

  it('public mode with no secret set writes no file and says to make one with openssl (N1)', () => {
    expect(startupSecretProblem('public', 'generated-by-the-build'.repeat(2), dir, {}))
      .toBe('public mode needs NUXT_APP_SECRET set to the session secret when the server starts: set NUXT_APP_SECRET to the output of openssl rand -hex 32')
    expect(startupSecretProblem('public', undefined, dir, {})).toMatch(/openssl rand -hex 32/)
    expect(() => statSync(path.join(dir, 'session-secret'))).toThrow()
  })

  it('the placeholder is refused whatever its case or leading whitespace (N1)', () => {
    for (const given of [`REPLACE-ME-${'0'.repeat(40)}`, `  replace-me-${'0'.repeat(40)}`, `\tRePlAcE-mE${'0'.repeat(40)}`]) {
      expect(() => resolveSessionSecret(dir, { NUXT_APP_SECRET: given })).toThrow(/placeholder.*openssl rand -hex 32/)
    }
  })

  it('public mode refuses a build secret that is not the session secret, naming the fix', () => {
    const file = path.join(dir, 'session-secret')
    // A file made earlier by `pnpm dev:public` on this data folder: point at it, so its sessions survive.
    sessionSecret(dir, {})
    expect(startupSecretProblem('public', 'generated-by-the-build'.repeat(2), dir, {}))
      .toBe(`public mode needs NUXT_APP_SECRET set to the session secret when the server starts: NUXT_APP_SECRET=$(cat ${file})`)
    expect(startupSecretProblem('public', undefined, dir, { NUXT_SESSION_PASSWORD: 'p'.repeat(40) }))
      .toBe('public mode needs NUXT_APP_SECRET set to the session secret when the server starts: NUXT_APP_SECRET="$NUXT_SESSION_PASSWORD"')
    expect(startupSecretProblem('public', sessionSecret(dir, {}), dir, {})).toBeNull()
  })

  it('local mode never touches the secret', () => {
    // No file is made, and a bad secret setting never stops a local server.
    expect(startupSecretProblem('local', undefined, dir, {})).toBeNull()
    expect(startupSecretProblem('local', undefined, dir, { NUXT_SESSION_PASSWORD: 'short' })).toBeNull()
    expect(devAppSecret('local', dir, { NUXT_SESSION_PASSWORD: 'short' })).toBeUndefined()
    writeFileSync(path.join(dir, 'unrelated'), '')
    expect(() => statSync(path.join(dir, 'session-secret'))).toThrow()
    // Public mode under `nuxt dev`: the module hands the worker the session secret.
    expect(devAppSecret('public', dir, {})).toBe(readFileSync(path.join(dir, 'session-secret'), 'utf8').trim())
  })

  it('a short or empty secret file is refused, never overwritten', () => {
    writeFileSync(path.join(dir, 'session-secret'), 'short\n')
    expect(() => sessionSecret(dir, {})).toThrow(/session-secret/)
    expect(readFileSync(path.join(dir, 'session-secret'), 'utf8')).toBe('short\n')
  })
})

describe('refusal in public mode', () => {
  const pub = 'https://wire.example.org'

  it('public refusal compares Host with WIREBENDER_URL', () => {
    expect(refusal(event('203.0.113.9', { host: 'wire.example.org' }), pub)).toBeNull()
    expect(refusal(event('203.0.113.9', { host: 'WIRE.example.org:443' }), pub)).toBeNull()
    // The machine's own names are not the public server's.
    expect(refusal(event('127.0.0.1', { host: 'localhost' }), pub)).toBe(403)
    expect(refusal(event('203.0.113.9', { host: 'evil.example' }), pub)).toBe(403)
    expect(refusal(event('203.0.113.9', { host: 'wire.example.org:8443' }), pub)).toBe(403)
    expect(refusal(event('203.0.113.9', {}), pub)).toBe(403)
    // An explicit port must be the one people use.
    expect(refusal(event('203.0.113.9', { host: 'wire.example.org:8443' }), 'https://wire.example.org:8443')).toBeNull()
    expect(refusal(event('203.0.113.9', { host: 'wire.example.org' }), 'https://wire.example.org:8443')).toBe(403)
  })

  it('a write from another site is still refused', () => {
    expect(refusal(event('203.0.113.9', { host: 'wire.example.org', origin: 'https://wire.example.org' }, 'POST'), pub)).toBeNull()
    expect(refusal(event('203.0.113.9', { host: 'wire.example.org', origin: 'https://evil.example' }, 'POST'), pub)).toBe(403)
  })
})
