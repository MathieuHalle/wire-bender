// The authorization server for assistants that connect to /mcp (spec 2026-11-29): OAuth 2.1
// with PKCE, for public mode only. What an assistant ends up with is a *connection*: a row
// in `oauth_grants` with short-lived access tokens (`wbo_`) and rotating refresh tokens
// (`wbr_`). To the rest of the server a connection is a token (`who.token`): the same
// deny-list, the same author in the history, the same live-socket closing.
//
// Only sha256 hashes of codes, tokens and client secrets are stored. Nothing here reads a
// request: the routes pass plain values in, and send the `OAuthResult` back.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, count, eq, inArray, lt, ne, notInArray } from 'drizzle-orm'
import type { Db } from '../db'
import { oauthClients, oauthCodes, oauthGrants, oauthTokens } from '../db/schema'
import { MAX_NAME } from './accounts'
import { isDocumentUrl } from './clientDocument'
import { tokensRevoked } from './tokenEvents'

export const ACCESS_TTL_MS = 60 * 60_000
export const REFRESH_TTL_MS = 60 * 24 * 60 * 60_000
export const CODE_TTL_MS = 5 * 60_000
/** A used refresh token still works this long: two refreshes sent at once both succeed. */
export const REFRESH_GRACE_MS = 60_000
export const MAX_CONNECTIONS = 20
export const CONNECTION_LIMIT = `Connection limit reached (${MAX_CONNECTIONS}). Disconnect one first.`
/** A registered client nobody approved is removed after this long. */
export const UNUSED_CLIENT_MS = 30 * 24 * 60 * 60_000
export const SCOPE = 'boards'
export const UNNAMED_CLIENT = 'Unnamed assistant'
const MAX_REDIRECTS = 10
const MAX_URI = 2000

export const ACCESS_FORMAT = /^wbo_[A-Za-z0-9_-]{43}$/
const REFRESH_FORMAT = /^wbr_[A-Za-z0-9_-]{43}$/

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex')
const secret = (prefix: string): string => `${prefix}${randomBytes(32).toString('base64url')}`

export interface OAuthResult {
  status: number
  body: Record<string, unknown>
}

const oauthError = (error: string, description: string, status = 400): OAuthResult => ({ status, body: { error, error_description: description } })

// Discovery.

/** The MCP endpoint: what tokens are for. `base` is `WIREBENDER_URL` without a trailing slash. */
export const resourceUrl = (base: string): string => `${base}/mcp`

/** RFC 9728. */
export function protectedResourceMetadata(base: string): Record<string, unknown> {
  return {
    resource: resourceUrl(base),
    authorization_servers: [base],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'WireBender'
  }
}

/** RFC 8414. */
export function authorizationServerMetadata(base: string): Record<string, unknown> {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true
  }
}

/** The `WWW-Authenticate` of a 401 from /mcp: where a client learns how to sign in. */
export function mcpChallenge(base: string, invalidToken = false): string {
  const where = `resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="${SCOPE}"`
  return invalidToken ? `Bearer error="invalid_token", ${where}` : `Bearer ${where}`
}

// Clients.

export interface OAuthClient {
  id: string
  name: string
  redirectUris: string[]
  /** Null for a public client. */
  secretHash: string | null
  /** `document`: named by its metadata document URL; `registered`: a row in `oauth_clients`. */
  source: 'registered' | 'document'
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function parseUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > MAX_URI) return null
  try {
    return new URL(value)
  } catch {
    return null
  }
}

const isLoopbackRedirect = (url: URL): boolean => url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)

/** A redirect address a client may register: https, or http on loopback (a desktop client); no fragment, no credentials. */
export function validRedirectUri(value: unknown): value is string {
  const url = parseUrl(value)
  if (!url || url.hash !== '' || url.username !== '' || url.password !== '') return false
  return url.protocol === 'https:' || isLoopbackRedirect(url)
}

/**
 * Whether `uri` is one of the client's redirect addresses: the exact string, or for http on
 * loopback the same address on any port (RFC 8252: a desktop client listens on a free one).
 */
export function redirectAllowed(client: Pick<OAuthClient, 'redirectUris'>, uri: string): boolean {
  if (!validRedirectUri(uri)) return false
  if (client.redirectUris.includes(uri)) return true
  const asked = new URL(uri)
  if (!isLoopbackRedirect(asked)) return false
  return client.redirectUris.some((r) => {
    const known = parseUrl(r)
    return !!known && isLoopbackRedirect(known) && known.hostname === asked.hostname && known.pathname === asked.pathname && known.search === asked.search
  })
}

/** A client's own name for itself, cleaned and cut to 60 characters; a placeholder if it gives none. */
export function clientName(name: unknown): string {
  if (typeof name !== 'string') return UNNAMED_CLIENT
  const clean = [...name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, '').trim()].slice(0, MAX_NAME).join('').trim()
  return clean === '' ? UNNAMED_CLIENT : clean
}

function redirectList(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REDIRECTS) return null
  return value.every(validRedirectUri) ? value as string[] : null
}

/**
 * `POST /oauth/register` (RFC 7591). A client that asks for `client_secret_post` or
 * `client_secret_basic` gets a secret, shown in this answer only; any other is public.
 */
export function registerClient(db: Db, body: unknown, now = Date.now()): OAuthResult {
  const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>
  const redirectUris = redirectList(b.redirect_uris)
  if (!redirectUris) return oauthError('invalid_redirect_uri', `redirect_uris: 1 to ${MAX_REDIRECTS} addresses, each https (or http on localhost), without a fragment`)
  const grants = b.grant_types
  if (grants !== undefined && !(Array.isArray(grants) && grants.includes('authorization_code'))) return oauthError('invalid_client_metadata', 'grant_types: must include authorization_code')
  const method = b.token_endpoint_auth_method === 'client_secret_post' || b.token_endpoint_auth_method === 'client_secret_basic' ? b.token_endpoint_auth_method : 'none'
  const clientSecret = method === 'none' ? null : secret('wbs_')
  const name = clientName(b.client_name)
  const id = randomUUID()
  pruneOAuth(db, now)
  db.insert(oauthClients).values({ id, name, redirectUris: JSON.stringify(redirectUris), secretHash: clientSecret === null ? null : sha256(clientSecret), createdAt: now }).run()
  return {
    status: 201,
    body: {
      client_id: id,
      client_id_issued_at: Math.floor(now / 1000),
      client_name: name,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: method,
      ...(clientSecret === null ? {} : { client_secret: clientSecret, client_secret_expires_at: 0 })
    }
  }
}

/** The client a metadata document describes, or null unless it names `url` as its own id and lists usable redirect addresses. */
export function clientFromDocument(url: string, doc: unknown): OAuthClient | null {
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) return null
  const d = doc as Record<string, unknown>
  if (d.client_id !== url) return null
  const redirectUris = redirectList(d.redirect_uris)
  if (!redirectUris) return null
  // Public clients only: a document cannot hold a secret, and signed assertions are not read.
  if (d.token_endpoint_auth_method !== undefined && d.token_endpoint_auth_method !== 'none') return null
  return { id: url, name: clientName(d.client_name), redirectUris, secretHash: null, source: 'document' }
}

export interface ClientDeps {
  /** Fetches a metadata document (server/utils/clientDocument.ts); null on any failure. */
  fetchDocument?: (url: string) => Promise<unknown>
}

const DOCUMENT_CACHE_MS = 10 * 60_000
const DOCUMENT_CACHE_MAX = 200
const documents = new Map<string, { client: OAuthClient | null, at: number }>()

/** Tests only: forget the fetched metadata documents. */
export function resetClientDocuments(): void {
  documents.clear()
}

function registeredClient(db: Db, id: string): OAuthClient | null {
  const row = db.select().from(oauthClients).where(eq(oauthClients.id, id)).get()
  if (!row) return null
  let redirectUris: string[] = []
  try {
    redirectUris = (JSON.parse(row.redirectUris) as unknown[]).filter((u): u is string => typeof u === 'string')
  } catch {
    // An unreadable row is a client with no redirect address: every request is refused.
  }
  return { id: row.id, name: row.name, redirectUris, secretHash: row.secretHash, source: 'registered' }
}

/**
 * The client a `client_id` names: a registered one, or (an https URL, with `fetchDocument`)
 * the one its metadata document describes, remembered for ten minutes. Without
 * `fetchDocument` nothing is fetched: only a remembered document counts.
 */
export async function resolveClient(db: Db, clientId: unknown, deps: ClientDeps = {}, now = Date.now()): Promise<OAuthClient | null> {
  if (typeof clientId !== 'string' || clientId === '' || clientId.length > MAX_URI) return null
  if (!isDocumentUrl(clientId)) return registeredClient(db, clientId)
  const known = documents.get(clientId)
  if (known && now - known.at < DOCUMENT_CACHE_MS) return known.client
  if (!deps.fetchDocument) return null
  const client = clientFromDocument(clientId, await deps.fetchDocument(clientId))
  if (documents.size >= DOCUMENT_CACHE_MAX) documents.delete(documents.keys().next().value!)
  documents.set(clientId, { client, at: now })
  return client
}

// The authorization request.

export type AuthorizeQuery = Record<string, unknown>

export type AuthorizeCheck
  = | { ok: true, client: OAuthClient, redirectUri: string, state: string | undefined, challenge: string }
    /** Nothing can be sent back to the client (unknown client, or not its redirect address): the page says so. */
    | { ok: false, error: string }
    /** The client's own mistake: it is told, at its redirect address. */
    | { ok: false, redirect: string }

const str = (v: unknown): string | undefined => typeof v === 'string' && v !== '' ? v : undefined

function withParams(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v)
  return url.href
}

/** The `resource` a client names must be this server's MCP endpoint (or the server itself). */
function resourceOk(base: string, resource: unknown): boolean {
  if (resource === undefined || resource === '') return true
  if (typeof resource !== 'string') return false
  const r = resource.replace(/\/+$/, '')
  return r === base || r === resourceUrl(base)
}

/** Checks an authorization request, in the order OAuth asks: the client and its redirect address first, never redirecting to an unchecked one. */
export async function checkAuthorize(db: Db, base: string, q: AuthorizeQuery, deps: ClientDeps = {}, now = Date.now()): Promise<AuthorizeCheck> {
  const client = await resolveClient(db, q.client_id, deps, now)
  if (!client) return { ok: false, error: 'This assistant is not known to this server. Remove the connector in the assistant and add it again.' }
  const redirectUri = str(q.redirect_uri) ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : undefined)
  if (!redirectUri || !redirectAllowed(client, redirectUri)) return { ok: false, error: 'This request would send you to an address the assistant did not register. Nothing was connected.' }
  const state = str(q.state)
  const back = (error: string, description: string): AuthorizeCheck => ({ ok: false, redirect: withParams(redirectUri, { error, error_description: description, state, iss: base }) })
  if (q.response_type !== 'code') return back('unsupported_response_type', 'response_type must be code')
  const challenge = str(q.code_challenge)
  if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || q.code_challenge_method !== 'S256') return back('invalid_request', 'PKCE is required: code_challenge with code_challenge_method=S256')
  if (!resourceOk(base, q.resource)) return back('invalid_target', `resource must be ${resourceUrl(base)}`)
  return { ok: true, client, redirectUri, state, challenge }
}

/** The redirect that tells the client the person said no. */
export function denied(base: string, check: AuthorizeCheck & { ok: true }): string {
  return withParams(check.redirectUri, { error: 'access_denied', error_description: 'The request was refused.', state: check.state, iss: base })
}

export type ApproveResult = { ok: true, redirect: string } | { ok: false, status: 409, error: string }

/**
 * The person approved: a single-use code, sent to the client at its redirect address. 409
 * when the account already has MAX_CONNECTIONS other connections.
 */
export function approve(db: Db, base: string, userId: string, check: AuthorizeCheck & { ok: true }, now = Date.now()): ApproveResult {
  pruneOAuth(db, now)
  const others = db.select({ n: count() }).from(oauthGrants).where(and(eq(oauthGrants.userId, userId), ne(oauthGrants.clientId, check.client.id))).get()?.n ?? 0
  if (others >= MAX_CONNECTIONS) return { ok: false, status: 409, error: CONNECTION_LIMIT }
  const code = secret('wbc_')
  db.insert(oauthCodes).values({
    hash: sha256(code), userId, clientId: check.client.id, clientName: check.client.name, redirectUri: check.redirectUri, challenge: check.challenge, expiresAt: now + CODE_TTL_MS
  }).run()
  return { ok: true, redirect: withParams(check.redirectUri, { code, state: check.state, iss: base }) }
}

// The token endpoint.

/** A client's id and secret from the form, or from `Authorization: Basic` (which wins). */
export interface ClientAuth { id?: string, secret?: string }

function tokenBody(db: Db, grantId: string, now: number): OAuthResult {
  const access = secret('wbo_')
  const refresh = secret('wbr_')
  db.insert(oauthTokens).values([
    { hash: sha256(access), grantId, kind: 'access', expiresAt: now + ACCESS_TTL_MS },
    { hash: sha256(refresh), grantId, kind: 'refresh', expiresAt: now + REFRESH_TTL_MS }
  ]).run()
  return { status: 200, body: { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope: SCOPE } }
}

/** The client of a token request, with its secret checked if it has one; else the error to answer with. */
function tokenClient(db: Db, auth: ClientAuth): OAuthClient | OAuthResult {
  // A document client is not fetched again here: it is public (no secret to check), and its id
  // is checked against the code or the connection, which only its approval could have made.
  const client: OAuthClient | null = auth.id && isDocumentUrl(auth.id)
    ? { id: auth.id, name: UNNAMED_CLIENT, redirectUris: [], secretHash: null, source: 'document' }
    : auth.id ? registeredClient(db, auth.id) : null
  if (!client) return oauthError('invalid_client', 'unknown client', 401)
  if (client.secretHash !== null && (auth.secret === undefined || sha256(auth.secret) !== client.secretHash)) return oauthError('invalid_client', 'wrong client secret', 401)
  return client
}

const pkceOk = (verifier: string, challenge: string): boolean =>
  /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) && createHash('sha256').update(verifier).digest('base64url') === challenge

/** `POST /oauth/token`: a code for a new connection's tokens, or a refresh token for the next pair. */
export function tokenRequest(db: Db, base: string, form: Record<string, string | undefined>, auth: ClientAuth, now = Date.now()): OAuthResult {
  const grantType = form.grant_type
  if (grantType !== 'authorization_code' && grantType !== 'refresh_token') return oauthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token')
  if (!resourceOk(base, form.resource)) return oauthError('invalid_target', `resource must be ${resourceUrl(base)}`)
  const client = tokenClient(db, auth)
  if ('status' in client) return client
  pruneOAuth(db, now)

  if (grantType === 'authorization_code') {
    const code = form.code
    const verifier = form.code_verifier
    if (!code || !verifier) return oauthError('invalid_request', 'code and code_verifier are required')
    const hash = sha256(code)
    // Single-use: the code is gone whatever happens next.
    const row = db.transaction((tx) => {
      const found = tx.select().from(oauthCodes).where(eq(oauthCodes.hash, hash)).get()
      if (found) tx.delete(oauthCodes).where(eq(oauthCodes.hash, hash)).run()
      return found
    })
    const bad = oauthError('invalid_grant', 'the code is wrong, used or expired')
    if (!row || row.expiresAt <= now || row.clientId !== client.id) return bad
    if (form.redirect_uri !== undefined && form.redirect_uri !== row.redirectUri) return bad
    if (!pkceOk(verifier, row.challenge)) return oauthError('invalid_grant', 'code_verifier does not match')
    // The same assistant connected again: its earlier connection is replaced.
    const earlier = db.select({ id: oauthGrants.id }).from(oauthGrants).where(and(eq(oauthGrants.userId, row.userId), eq(oauthGrants.clientId, client.id))).all().map(g => g.id)
    removeGrants(db, earlier)
    const grantId = randomUUID()
    db.insert(oauthGrants).values({ id: grantId, userId: row.userId, clientId: client.id, name: row.clientName, createdAt: now, lastUsedAt: null }).run()
    return tokenBody(db, grantId, now)
  }

  const refresh = form.refresh_token
  const bad = oauthError('invalid_grant', 'the refresh token is wrong, used or expired')
  if (!refresh || !REFRESH_FORMAT.test(refresh)) return bad
  const hash = sha256(refresh)
  const row = db.select().from(oauthTokens).where(and(eq(oauthTokens.hash, hash), eq(oauthTokens.kind, 'refresh'))).get()
  if (!row || row.expiresAt <= now) return bad
  const grant = db.select().from(oauthGrants).where(eq(oauthGrants.id, row.grantId)).get()
  if (!grant || grant.clientId !== client.id) return bad
  // Rotation: the used token stops working after a short grace (two refreshes sent at once).
  if (row.expiresAt > now + REFRESH_GRACE_MS) db.update(oauthTokens).set({ expiresAt: now + REFRESH_GRACE_MS }).where(eq(oauthTokens.hash, hash)).run()
  return tokenBody(db, grant.id, now)
}

/** `POST /oauth/revoke` (RFC 7009): the connection a token belongs to ends. Always 200, whatever the token was. */
export function revokeRequest(db: Db, form: Record<string, string | undefined>): OAuthResult {
  const token = form.token
  if (token && (ACCESS_FORMAT.test(token) || REFRESH_FORMAT.test(token))) {
    const row = db.select({ grantId: oauthTokens.grantId }).from(oauthTokens).where(eq(oauthTokens.hash, sha256(token))).get()
    if (row) removeGrants(db, [row.grantId])
  }
  return { status: 200, body: {} }
}

// Connections.

export type GrantRow = typeof oauthGrants.$inferSelect

/** The connection a bearer string is the unexpired access token of, or null. The lookup is by hash. */
export function grantByAccess(db: Db, bearer: string, now = Date.now()): GrantRow | null {
  if (!ACCESS_FORMAT.test(bearer)) return null
  const row = db.select().from(oauthTokens).where(and(eq(oauthTokens.hash, sha256(bearer)), eq(oauthTokens.kind, 'access'))).get()
  if (!row || row.expiresAt <= now) return null
  return db.select().from(oauthGrants).where(eq(oauthGrants.id, row.grantId)).get() ?? null
}

export const GRANT_TOUCH_MS = 60_000

/** Record a use, at most once a minute per connection. */
export function touchGrant(db: Db, row: Pick<GrantRow, 'id' | 'lastUsedAt'>, now = Date.now()): void {
  if (row.lastUsedAt !== null && now - row.lastUsedAt < GRANT_TOUCH_MS) return
  db.update(oauthGrants).set({ lastUsedAt: now }).where(eq(oauthGrants.id, row.id)).run()
}

export interface ConnectionListing { id: string, name: string, client: string, createdAt: number, lastUsedAt: number | null }

/** Where a client is from, for the list: a document client's host, else nothing (a registered client has only its name). */
function clientHost(clientId: string): string {
  return isDocumentUrl(clientId) ? new URL(clientId).host : ''
}

/** A user's connections, newest first. Never a token or its hash. */
export function listConnections(db: Db, userId: string, now = Date.now()): ConnectionListing[] {
  pruneOAuth(db, now)
  return db.select().from(oauthGrants).where(eq(oauthGrants.userId, userId)).all()
    .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
    .map(g => ({ id: g.id, name: g.name, client: clientHost(g.clientId), createdAt: g.createdAt, lastUsedAt: g.lastUsedAt }))
}

/** Connections end: their tokens are deleted and their live sockets close at once (as a revoked token's). */
function removeGrants(db: Db, ids: string[]): void {
  if (ids.length === 0) return
  db.transaction((tx) => {
    tx.delete(oauthTokens).where(inArray(oauthTokens.grantId, ids)).run()
    tx.delete(oauthGrants).where(inArray(oauthGrants.id, ids)).run()
  })
  tokensRevoked(ids)
}

/** Disconnect one of the user's own connections; false if it is not theirs or is gone. */
export function revokeConnection(db: Db, userId: string, id: string): boolean {
  const row = db.select({ id: oauthGrants.id }).from(oauthGrants).where(and(eq(oauthGrants.id, id), eq(oauthGrants.userId, userId))).get()
  if (!row) return false
  removeGrants(db, [row.id])
  return true
}

/** The ids of a user's connections (they stop with the account, like its tokens). */
export const userGrantIds = (db: Db, userId: string): string[] =>
  db.select({ id: oauthGrants.id }).from(oauthGrants).where(eq(oauthGrants.userId, userId)).all().map(g => g.id)

/** Everything OAuth of a user, for the purge of a deleted account. Run inside its transaction. */
export function deleteUserOAuth(tx: Pick<Db, 'select' | 'delete'>, userId: string): void {
  const ids = tx.select({ id: oauthGrants.id }).from(oauthGrants).where(eq(oauthGrants.userId, userId)).all().map(g => g.id)
  if (ids.length > 0) tx.delete(oauthTokens).where(inArray(oauthTokens.grantId, ids)).run()
  tx.delete(oauthGrants).where(eq(oauthGrants.userId, userId)).run()
  tx.delete(oauthCodes).where(eq(oauthCodes.userId, userId)).run()
}

/**
 * Housekeeping, run with the OAuth writes: expired codes and tokens go; a connection with no
 * token left is over; a registered client nobody approved in UNUSED_CLIENT_MS is removed.
 */
export function pruneOAuth(db: Db, now = Date.now()): void {
  db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, now)).run()
  db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, now)).run()
  const live = db.selectDistinct({ id: oauthTokens.grantId }).from(oauthTokens)
  const over = db.select({ id: oauthGrants.id }).from(oauthGrants).where(notInArray(oauthGrants.id, live)).all().map(g => g.id)
  removeGrants(db, over)
  const used = db.selectDistinct({ id: oauthGrants.clientId }).from(oauthGrants)
  const pending = db.selectDistinct({ id: oauthCodes.clientId }).from(oauthCodes)
  db.delete(oauthClients).where(and(lt(oauthClients.createdAt, now - UNUSED_CLIENT_MS), notInArray(oauthClients.id, used), notInArray(oauthClients.id, pending))).run()
}

// Registration is open to anyone: a limit per address.

export const REGISTER_MAX = 10
export const REGISTER_WINDOW_MS = 10 * 60_000
const registrations = new Map<string, { count: number, since: number }>()

/** Tests only. */
export function resetRegistrations(): void {
  registrations.clear()
}

/** Whether this address may register another client now (and counts it). */
export function registerAllowed(address: string | undefined, now = Date.now()): boolean {
  const key = address ?? 'unknown'
  for (const [k, v] of registrations) if (now - v.since >= REGISTER_WINDOW_MS) registrations.delete(k)
  const seen = registrations.get(key) ?? { count: 0, since: now }
  if (seen.count >= REGISTER_MAX) return false
  seen.count++
  registrations.set(key, seen)
  return true
}
