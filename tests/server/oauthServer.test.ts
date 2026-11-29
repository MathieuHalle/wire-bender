// The authorization server for assistants (spec 2026-11-29): clients, the authorization
// request, codes, tokens, connections. Plain functions on a real database.
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { OAuthClientInformationFullSchema, OAuthMetadataSchema, OAuthProtectedResourceMetadataSchema, OAuthTokensSchema } from '@modelcontextprotocol/sdk/shared/auth.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb, type Db } from '../../server/db'
import { oauthClients, oauthGrants, users } from '../../server/db/schema'
import { signIn, userTokenIds } from '../../server/utils/accounts'
import { isDocumentUrl, isInsideAddress } from '../../server/utils/clientDocument'
import { consentAnswer, consentRequest } from '../../server/utils/consent'
import { deleteAccount, purge } from '../../server/utils/lifecycle'
import {
  ACCESS_TTL_MS, CODE_TTL_MS, MAX_CONNECTIONS, REFRESH_GRACE_MS, REFRESH_TTL_MS, REGISTER_MAX, REGISTER_WINDOW_MS, UNUSED_CLIENT_MS,
  approve, authorizationServerMetadata, checkAuthorize, clientName, grantByAccess, listConnections, mcpChallenge, protectedResourceMetadata,
  pruneOAuth, redirectAllowed, registerAllowed, registerClient, resetClientDocuments, resetRegistrations, resolveClient, revokeConnection,
  revokeRequest, tokenRequest, validRedirectUri, type AuthorizeCheck, type OAuthResult
} from '../../server/utils/oauthServer'
import { onTokensRevoked } from '../../server/utils/tokenEvents'

const BASE = 'https://wire.example.org'
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback'
const T0 = 1_800_000_000_000

let dir: string
let db: Db

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-oauth-'))
  db = openDb(dir)
  resetClientDocuments()
  resetRegistrations()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function userId(name: string): string {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  return r.userId
}

function register(extra: Record<string, unknown> = {}, now = T0): { id: string, secret?: string } {
  const r = registerClient(db, { client_name: 'Claude', redirect_uris: [CLAUDE], ...extra }, now)
  expect(r.status).toBe(201)
  return { id: r.body.client_id as string, secret: r.body.client_secret as string | undefined }
}

function pkce(): { verifier: string, challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

const query = (clientId: string, challenge: string, extra: Record<string, unknown> = {}) =>
  ({ client_id: clientId, redirect_uri: CLAUDE, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', ...extra })

async function checked(clientId: string, challenge: string, now = T0): Promise<AuthorizeCheck & { ok: true }> {
  const c = await checkAuthorize(db, BASE, query(clientId, challenge), {}, now)
  if (!c.ok) throw new Error('authorize refused')
  return c
}

/** The code in an approval's redirect. */
function codeOf(redirect: string): string {
  return new URL(redirect).searchParams.get('code')!
}

/** Register, approve and exchange: one connection of `user` to a new client. */
async function connect(user: string, now = T0): Promise<{ clientId: string, tokens: { access_token: string, refresh_token: string }, result: OAuthResult }> {
  const { id: clientId } = register({}, now)
  const p = pkce()
  const a = approve(db, BASE, user, await checked(clientId, p.challenge, now), now)
  if (!a.ok) throw new Error('approve refused')
  const result = tokenRequest(db, BASE, { grant_type: 'authorization_code', code: codeOf(a.redirect), code_verifier: p.verifier, redirect_uri: CLAUDE }, { id: clientId }, now)
  expect(result.status).toBe(200)
  return { clientId, tokens: result.body as { access_token: string, refresh_token: string }, result }
}

describe('discovery', () => {
  it('the two documents are what the MCP SDK expects, and name this server', () => {
    const prm = OAuthProtectedResourceMetadataSchema.parse(protectedResourceMetadata(BASE))
    expect(prm.resource).toBe(`${BASE}/mcp`)
    expect(prm.authorization_servers).toEqual([BASE])
    const as = OAuthMetadataSchema.parse(authorizationServerMetadata(BASE))
    expect(as).toMatchObject({
      issuer: BASE,
      authorization_endpoint: `${BASE}/oauth/authorize`,
      token_endpoint: `${BASE}/oauth/token`,
      registration_endpoint: `${BASE}/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true
    })
    expect(as.grant_types_supported).toEqual(['authorization_code', 'refresh_token'])
    expect(as.token_endpoint_auth_methods_supported).toContain('none')
  })

  it('the 401 challenge points at the resource document', () => {
    expect(mcpChallenge(BASE)).toBe(`Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp", scope="boards"`)
    expect(mcpChallenge(BASE, true)).toMatch(/^Bearer error="invalid_token", resource_metadata=/)
  })
})

describe('clients', () => {
  it('redirect addresses: https, or http on loopback; never a fragment, credentials or another scheme', () => {
    for (const ok of [CLAUDE, 'https://chatgpt.com/connector_platform_oauth_redirect', 'http://localhost:33418/callback', 'http://127.0.0.1/cb', 'http://[::1]:9/cb']) expect(validRedirectUri(ok), ok).toBe(true)
    for (const bad of ['http://claude.ai/cb', 'https://claude.ai/cb#x', 'https://u:p@claude.ai/cb', 'javascript:alert(1)', 'claude://cb', 'http://localhost.evil.example/cb', '', 7, null]) expect(validRedirectUri(bad), String(bad)).toBe(false)
  })

  it('a redirect address must be registered exactly; on loopback the port may differ', () => {
    const client = { redirectUris: [CLAUDE, 'http://localhost:1/callback'] }
    expect(redirectAllowed(client, CLAUDE)).toBe(true)
    expect(redirectAllowed(client, `${CLAUDE}/`)).toBe(false)
    expect(redirectAllowed(client, `${CLAUDE}?x=1`)).toBe(false)
    expect(redirectAllowed(client, 'https://claude.ai.evil.example/api/mcp/auth_callback')).toBe(false)
    expect(redirectAllowed(client, 'http://localhost:54321/callback')).toBe(true)
    expect(redirectAllowed(client, 'http://localhost:54321/other')).toBe(false)
    expect(redirectAllowed(client, 'http://127.0.0.1:54321/callback')).toBe(false)
  })

  it('registration gives a public client; the answer is what the MCP SDK expects', () => {
    const r = registerClient(db, { client_name: '  Claude‮  ', redirect_uris: [CLAUDE], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' }, T0)
    expect(r.status).toBe(201)
    const info = OAuthClientInformationFullSchema.parse(r.body)
    expect(info).toMatchObject({ client_name: 'Claude', redirect_uris: [CLAUDE], token_endpoint_auth_method: 'none' })
    expect(info.client_secret).toBeUndefined()
    expect(db.select().from(oauthClients).all()).toMatchObject([{ id: info.client_id, name: 'Claude', secretHash: null }])
  })

  it('registration refuses a bad redirect address or no authorization_code grant', () => {
    expect(registerClient(db, { redirect_uris: ['http://evil.example/cb'] })).toMatchObject({ status: 400, body: { error: 'invalid_redirect_uri' } })
    expect(registerClient(db, { redirect_uris: [] })).toMatchObject({ status: 400, body: { error: 'invalid_redirect_uri' } })
    expect(registerClient(db, 'nope')).toMatchObject({ status: 400 })
    expect(registerClient(db, { redirect_uris: [CLAUDE], grant_types: ['client_credentials'] })).toMatchObject({ status: 400, body: { error: 'invalid_client_metadata' } })
    expect(db.select().from(oauthClients).all()).toHaveLength(0)
  })

  it('a client that asks for a secret gets one, stored hashed, and must send it', async () => {
    const { id, secret } = register({ token_endpoint_auth_method: 'client_secret_post' })
    expect(secret).toMatch(/^wbs_/)
    expect(JSON.stringify(db.select().from(oauthClients).all())).not.toContain(secret!)
    const ann = userId('ann')
    const exchange = async (auth: { id: string, secret?: string }) => {
      const p = pkce()
      const a = approve(db, BASE, ann, await checked(id, p.challenge), T0)
      if (!a.ok) throw new Error('refused')
      return tokenRequest(db, BASE, { grant_type: 'authorization_code', code: codeOf(a.redirect), code_verifier: p.verifier }, auth, T0)
    }
    expect(await exchange({ id })).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
    expect(await exchange({ id, secret: 'wbs_wrong' })).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
    expect((await exchange({ id, secret })).status).toBe(200)
  })

  it('a missing or odd name becomes a placeholder; a long one is cut to 60', () => {
    expect(clientName(undefined)).toBe('Unnamed assistant')
    expect(clientName(' ​ ')).toBe('Unnamed assistant')
    expect([...clientName('x'.repeat(200))]).toHaveLength(60)
  })

  it('registration is limited per address', () => {
    for (let i = 0; i < REGISTER_MAX; i++) expect(registerAllowed('203.0.113.9', T0 + i)).toBe(true)
    expect(registerAllowed('203.0.113.9', T0 + 100)).toBe(false)
    expect(registerAllowed('203.0.113.10', T0 + 100)).toBe(true)
    expect(registerAllowed('203.0.113.9', T0 + REGISTER_WINDOW_MS)).toBe(true)
  })
})

describe('Client ID Metadata Documents', () => {
  const URL_ID = 'https://assistant.example/oauth/client.json'
  const doc = { client_id: URL_ID, client_name: 'Example Assistant', redirect_uris: ['https://assistant.example/cb'], token_endpoint_auth_method: 'none' }

  it('only an https URL with a path and a host name is a document id', () => {
    expect(isDocumentUrl(URL_ID)).toBe(true)
    for (const bad of ['http://assistant.example/c.json', 'https://assistant.example', 'https://assistant.example/', 'https://127.0.0.1/c.json', 'https://[::1]/c.json', 'https://localhost/c.json', 'https://intranet/c.json', 'https://a.example/c.json#f', 'https://u:p@a.example/c.json', 'https://a.example/a/../c.json', 'abc']) {
      expect(isDocumentUrl(bad), bad).toBe(false)
    }
  })

  it('addresses inside this server\'s network are never fetched', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.5', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::ffff:10.0.0.1', 'fe80::1', 'fd00::1', 'not-an-address']) expect(isInsideAddress(a), a).toBe(true)
    for (const a of ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946', '::ffff:93.184.216.34']) expect(isInsideAddress(a), a).toBe(false)
  })

  it('the document is fetched once, must name its own URL, and its redirect addresses bind', async () => {
    const fetchDocument = vi.fn(async () => doc as unknown)
    const client = await resolveClient(db, URL_ID, { fetchDocument }, T0)
    expect(client).toMatchObject({ id: URL_ID, name: 'Example Assistant', source: 'document', secretHash: null })
    await resolveClient(db, URL_ID, { fetchDocument }, T0 + 1000)
    expect(fetchDocument).toHaveBeenCalledTimes(1)
    const p = pkce()
    expect(await checkAuthorize(db, BASE, { ...query(URL_ID, p.challenge), redirect_uri: 'https://assistant.example/cb' }, { fetchDocument }, T0)).toMatchObject({ ok: true })
    expect(await checkAuthorize(db, BASE, query(URL_ID, p.challenge), { fetchDocument }, T0)).toMatchObject({ ok: false, error: expect.stringMatching(/did not register/) })
  })

  it('a document for another id, with a secret method, or that cannot be fetched is no client', async () => {
    for (const bad of [{ ...doc, client_id: 'https://other.example/c.json' }, { ...doc, token_endpoint_auth_method: 'private_key_jwt' }, { ...doc, redirect_uris: ['http://evil.example/cb'] }, null, 'text']) {
      resetClientDocuments()
      expect(await resolveClient(db, URL_ID, { fetchDocument: async () => bad }, T0)).toBeNull()
    }
  })

  it('nothing is fetched without a fetcher (the token endpoint never fetches)', async () => {
    expect(await resolveClient(db, URL_ID, {}, T0)).toBeNull()
  })

  it('a document client connects, and refreshes after the server forgot the document', async () => {
    const ann = userId('ann')
    const p = pkce()
    const q = { ...query(URL_ID, p.challenge), redirect_uri: 'https://assistant.example/cb' }
    const answer = await consentAnswer(db, BASE, ann, { query: q, approve: true }, { fetchDocument: async () => doc })
    expect(answer.status).toBe(200)
    resetClientDocuments()
    const tok = tokenRequest(db, BASE, { grant_type: 'authorization_code', code: codeOf(answer.body.redirect as string), code_verifier: p.verifier, client_id: URL_ID }, { id: URL_ID })
    expect(tok.status).toBe(200)
    expect(listConnections(db, ann)).toMatchObject([{ name: 'Example Assistant', client: 'assistant.example' }])
    expect(tokenRequest(db, BASE, { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token as string }, { id: URL_ID }).status).toBe(200)
    expect(tokenRequest(db, BASE, { grant_type: 'refresh_token', refresh_token: tok.body.refresh_token as string }, { id: 'https://other.example/c.json' })).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
  })
})

describe('the authorization request', () => {
  it('an unknown client or an unregistered redirect address is never redirected to', async () => {
    const p = pkce()
    expect(await checkAuthorize(db, BASE, query('nobody', p.challenge))).toEqual({ ok: false, error: expect.stringMatching(/not known/) })
    const { id } = register()
    const r = await checkAuthorize(db, BASE, query(id, p.challenge, { redirect_uri: 'https://evil.example/cb' }))
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/did not register/) })
  })

  it('the client\'s own mistakes go back to it, with its state and this server as iss', async () => {
    const { id } = register()
    const p = pkce()
    const cases: [Record<string, unknown>, string][] = [
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ code_challenge: undefined }, 'invalid_request'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ code_challenge: 'short' }, 'invalid_request'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target']
    ]
    for (const [extra, error] of cases) {
      const r = await checkAuthorize(db, BASE, query(id, p.challenge, extra))
      if (r.ok || !('redirect' in r)) throw new Error(`expected a redirect for ${error}`)
      const url = new URL(r.redirect)
      expect(`${url.origin}${url.pathname}`).toBe(CLAUDE)
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ error, state: 'st-1', iss: BASE })
    }
  })

  it('a good request names the client; the resource may be this server\'s /mcp', async () => {
    const { id } = register()
    const p = pkce()
    for (const resource of [undefined, `${BASE}/mcp`, `${BASE}/mcp/`, BASE]) {
      expect(await checkAuthorize(db, BASE, query(id, p.challenge, { resource }))).toMatchObject({ ok: true, client: { id, name: 'Claude' }, redirectUri: CLAUDE, state: 'st-1' })
    }
    expect(await consentRequest(db, BASE, query(id, p.challenge), {})).toEqual({ status: 200, body: { client: { name: 'Claude', from: null }, redirectHost: 'claude.ai' } })
  })

  it('refusing sends access_denied back; a malformed answer is 422', async () => {
    const { id } = register()
    const p = pkce()
    const ann = userId('ann')
    const no = await consentAnswer(db, BASE, ann, { query: query(id, p.challenge), approve: false }, {})
    expect(Object.fromEntries(new URL(no.body.redirect as string).searchParams)).toEqual({ error: 'access_denied', error_description: 'The request was refused.', state: 'st-1', iss: BASE })
    expect((await consentAnswer(db, BASE, ann, { query: query(id, p.challenge) }, {})).status).toBe(422)
    expect((await consentAnswer(db, BASE, ann, { query: query('nobody', p.challenge), approve: true }, {})).status).toBe(400)
    expect(db.$client.prepare('select count(*) as n from oauth_codes').get()).toEqual({ n: 0 })
  })
})

describe('codes and tokens', () => {
  it('a code is exchanged once, with the right verifier, for tokens the MCP SDK accepts', async () => {
    const ann = userId('ann')
    const { result, tokens } = await connect(ann)
    const parsed = OAuthTokensSchema.parse(result.body)
    expect(parsed).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'boards' })
    expect(tokens.access_token).toMatch(/^wbo_[A-Za-z0-9_-]{43}$/)
    expect(tokens.refresh_token).toMatch(/^wbr_[A-Za-z0-9_-]{43}$/)
    expect(grantByAccess(db, tokens.access_token, T0)).toMatchObject({ userId: ann, name: 'Claude' })
    // A refresh token is not an access token.
    expect(grantByAccess(db, tokens.refresh_token, T0)).toBeNull()
  })

  it('nothing readable is stored: no code, token or secret appears in the database', async () => {
    const ann = userId('ann')
    const { id } = register()
    const p = pkce()
    const a = approve(db, BASE, ann, await checked(id, p.challenge), T0)
    if (!a.ok) throw new Error('refused')
    const code = codeOf(a.redirect)
    const dumpAll = () => JSON.stringify(['oauth_clients', 'oauth_codes', 'oauth_grants', 'oauth_tokens'].map(t => db.$client.prepare(`select * from ${t}`).all()))
    expect(dumpAll()).not.toContain(code)
    const tok = tokenRequest(db, BASE, { grant_type: 'authorization_code', code, code_verifier: p.verifier }, { id }, T0)
    const dump = dumpAll()
    expect(dump).not.toContain(tok.body.access_token)
    expect(dump).not.toContain(tok.body.refresh_token)
    expect(JSON.stringify(listConnections(db, ann, T0))).not.toMatch(/wbo_|wbr_|hash/)
  })

  it('a code fails when used twice, expired, for another client, another redirect, or a wrong verifier', async () => {
    const ann = userId('ann')
    const { id } = register()
    const other = register()
    const fresh = async () => {
      const p = pkce()
      const a = approve(db, BASE, ann, await checked(id, p.challenge), T0)
      if (!a.ok) throw new Error('refused')
      return { code: codeOf(a.redirect), verifier: p.verifier }
    }
    const grant = { grant_type: 'authorization_code' }
    const bad = { status: 400, body: { error: 'invalid_grant' } }

    const once = await fresh()
    expect(tokenRequest(db, BASE, { ...grant, code: once.code, code_verifier: once.verifier }, { id }, T0).status).toBe(200)
    expect(tokenRequest(db, BASE, { ...grant, code: once.code, code_verifier: once.verifier }, { id }, T0)).toMatchObject(bad)

    const late = await fresh()
    expect(tokenRequest(db, BASE, { ...grant, code: late.code, code_verifier: late.verifier }, { id }, T0 + CODE_TTL_MS)).toMatchObject(bad)

    const stolen = await fresh()
    expect(tokenRequest(db, BASE, { ...grant, code: stolen.code, code_verifier: stolen.verifier }, { id: other.id }, T0)).toMatchObject(bad)
    // The code is gone after any attempt.
    expect(tokenRequest(db, BASE, { ...grant, code: stolen.code, code_verifier: stolen.verifier }, { id }, T0)).toMatchObject(bad)

    const moved = await fresh()
    expect(tokenRequest(db, BASE, { ...grant, code: moved.code, code_verifier: moved.verifier, redirect_uri: 'https://claude.ai/other' }, { id }, T0)).toMatchObject(bad)

    const guessed = await fresh()
    expect(tokenRequest(db, BASE, { ...grant, code: guessed.code, code_verifier: pkce().verifier }, { id }, T0)).toMatchObject(bad)

    const none = await fresh()
    expect(tokenRequest(db, BASE, { ...grant, code: none.code }, { id }, T0)).toMatchObject({ status: 400, body: { error: 'invalid_request' } })
  })

  it('other requests are refused by name', async () => {
    const { id } = register()
    expect(tokenRequest(db, BASE, { grant_type: 'client_credentials' }, { id })).toMatchObject({ status: 400, body: { error: 'unsupported_grant_type' } })
    expect(tokenRequest(db, BASE, { grant_type: 'authorization_code', code: 'x', code_verifier: 'y' }, { id: 'nobody' })).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
    expect(tokenRequest(db, BASE, { grant_type: 'authorization_code', code: 'x', code_verifier: 'y' }, {})).toMatchObject({ status: 401, body: { error: 'invalid_client' } })
    expect(tokenRequest(db, BASE, { grant_type: 'authorization_code', code: 'x', code_verifier: 'y', resource: 'https://other.example/mcp' }, { id })).toMatchObject({ status: 400, body: { error: 'invalid_target' } })
  })

  it('an access token works for an hour', async () => {
    const { tokens } = await connect(userId('ann'))
    expect(grantByAccess(db, tokens.access_token, T0 + ACCESS_TTL_MS - 1)).not.toBeNull()
    expect(grantByAccess(db, tokens.access_token, T0 + ACCESS_TTL_MS)).toBeNull()
  })

  it('a refresh gives a new pair; the used refresh token works one more minute, then never', async () => {
    const ann = userId('ann')
    const { clientId, tokens } = await connect(ann)
    const refresh = (token: string, now: number, id = clientId) => tokenRequest(db, BASE, { grant_type: 'refresh_token', refresh_token: token }, { id }, now)
    const later = T0 + 30 * 60_000
    const next = refresh(tokens.refresh_token, later)
    expect(next.status).toBe(200)
    expect(next.body.access_token).not.toBe(tokens.access_token)
    expect(next.body.refresh_token).not.toBe(tokens.refresh_token)
    expect(grantByAccess(db, next.body.access_token as string, later)).toMatchObject({ userId: ann })
    // Two refreshes sent at once: the second still gets an answer.
    expect(refresh(tokens.refresh_token, later + REFRESH_GRACE_MS - 1).status).toBe(200)
    expect(refresh(tokens.refresh_token, later + REFRESH_GRACE_MS)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    // Another client cannot use it, nor is an access token a refresh token.
    expect(refresh(next.body.refresh_token as string, later, register().id)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    expect(refresh(next.body.access_token as string, later)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    // Still one connection.
    expect(listConnections(db, ann, later)).toHaveLength(1)
  })

  it('a connection not used for 60 days is over, and removed', async () => {
    const ann = userId('ann')
    const { clientId, tokens } = await connect(ann)
    const end = T0 + REFRESH_TTL_MS
    expect(tokenRequest(db, BASE, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token }, { id: clientId }, end)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    expect(listConnections(db, ann, end + 1)).toEqual([])
    expect(db.select().from(oauthGrants).all()).toEqual([])
  })
})

describe('connections', () => {
  it('lists a user\'s own connections and disconnects only their own', async () => {
    const ann = userId('ann')
    const bob = userId('bob')
    const a = await connect(ann)
    await connect(bob)
    const [mine] = listConnections(db, ann, T0)
    expect(mine).toEqual({ id: expect.any(String), name: 'Claude', client: '', createdAt: T0, lastUsedAt: null })
    expect(revokeConnection(db, bob, mine!.id)).toBe(false)
    expect(grantByAccess(db, a.tokens.access_token, T0)).not.toBeNull()

    const gone = vi.fn()
    const off = onTokensRevoked(gone)
    expect(revokeConnection(db, ann, mine!.id)).toBe(true)
    off()
    expect(gone).toHaveBeenCalledWith(new Set([mine!.id]))
    expect(grantByAccess(db, a.tokens.access_token, T0)).toBeNull()
    expect(tokenRequest(db, BASE, { grant_type: 'refresh_token', refresh_token: a.tokens.refresh_token }, { id: a.clientId }, T0)).toMatchObject({ status: 400 })
    expect(listConnections(db, bob, T0)).toHaveLength(1)
  })

  it('the same assistant connecting again replaces its earlier connection', async () => {
    const ann = userId('ann')
    const first = await connect(ann)
    const p = pkce()
    const a = approve(db, BASE, ann, await checked(first.clientId, p.challenge), T0 + 5)
    if (!a.ok) throw new Error('refused')
    const second = tokenRequest(db, BASE, { grant_type: 'authorization_code', code: codeOf(a.redirect), code_verifier: p.verifier }, { id: first.clientId }, T0 + 5)
    expect(second.status).toBe(200)
    expect(listConnections(db, ann, T0 + 5)).toHaveLength(1)
    expect(grantByAccess(db, first.tokens.access_token, T0 + 5)).toBeNull()
    expect(grantByAccess(db, second.body.access_token as string, T0 + 5)).not.toBeNull()
  })

  it('the 21st connection is refused with the limit message', async () => {
    const ann = userId('ann')
    for (let i = 0; i < MAX_CONNECTIONS; i++) await connect(ann)
    const { id } = register()
    const p = pkce()
    expect(approve(db, BASE, ann, await checked(id, p.challenge), T0)).toEqual({ ok: false, status: 409, error: 'Connection limit reached (20). Disconnect one first.' })
    expect((await consentAnswer(db, BASE, ann, { query: query(id, p.challenge), approve: true }, {})).status).toBe(409)
  })

  it('the assistant giving a token back (revoke) ends the connection; an unknown token is still 200', async () => {
    const ann = userId('ann')
    const { tokens } = await connect(ann)
    expect(revokeRequest(db, { token: 'wbr_nope' })).toEqual({ status: 200, body: {} })
    expect(revokeRequest(db, {})).toEqual({ status: 200, body: {} })
    expect(listConnections(db, ann, T0)).toHaveLength(1)
    expect(revokeRequest(db, { token: tokens.refresh_token })).toEqual({ status: 200, body: {} })
    expect(listConnections(db, ann, T0)).toEqual([])
    expect(grantByAccess(db, tokens.access_token, T0)).toBeNull()
  })

  it('a deleted account\'s connections stop at once and are purged with it', async () => {
    const ann = userId('ann')
    const { tokens } = await connect(ann)
    const [c] = listConnections(db, ann, T0)
    expect(userTokenIds(db, ann)).toContain(c!.id)
    const gone = vi.fn()
    const off = onTokensRevoked(gone)
    deleteAccount(db, ann, T0)
    off()
    expect([...gone.mock.calls[0]![0] as Set<string>]).toContain(c!.id)
    purge(db, T0 + 31 * 24 * 3600_000)
    expect(db.select().from(users).all().map(u => u.id)).not.toContain(ann)
    for (const t of ['oauth_grants', 'oauth_tokens', 'oauth_codes']) expect(db.$client.prepare(`select count(*) as n from ${t}`).get(), t).toEqual({ n: 0 })
    expect(grantByAccess(db, tokens.access_token, T0)).toBeNull()
  })

  it('a registered client nobody approved is removed after 30 days; one in use stays', async () => {
    const ann = userId('ann')
    const used = await connect(ann)
    const unused = register()
    pruneOAuth(db, T0 + UNUSED_CLIENT_MS - 1)
    expect(db.select().from(oauthClients).all()).toHaveLength(2)
    // Keep the connection alive past the 30 days.
    const r = tokenRequest(db, BASE, { grant_type: 'refresh_token', refresh_token: used.tokens.refresh_token }, { id: used.clientId }, T0 + UNUSED_CLIENT_MS + 1)
    expect(r.status).toBe(200)
    const left = db.select().from(oauthClients).all().map(c => c.id)
    expect(left).toEqual([used.clientId])
    expect(left).not.toContain(unused.id)
  })
})
