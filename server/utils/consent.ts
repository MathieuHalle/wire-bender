// The consent page's two calls (spec 2026-11-29): what an authorization request asks, and
// the person's answer. Both are the signed-in browser session's alone (never a token), and
// both check the whole request again: the page is only a view of what the server decided.
import type { Db } from '../db'
import { approve, checkAuthorize, denied, type AuthorizeQuery, type ClientDeps } from './oauthServer'

export interface ConsentResult {
  status: number
  body: Record<string, unknown>
}

const host = (url: string): string => new URL(url).host

/**
 * `GET /api/oauth/request?<the authorization request>`: `{ client: { name, from }, redirectHost }`
 * to show, `{ redirect }` when the request is the client's mistake (it is told at its own
 * address), or 400 `{ error }` when nothing can be sent back.
 */
export async function consentRequest(db: Db, base: string, query: AuthorizeQuery, deps: ClientDeps): Promise<ConsentResult> {
  const check = await checkAuthorize(db, base, query, deps)
  if (!check.ok) return 'redirect' in check ? { status: 200, body: { redirect: check.redirect } } : { status: 400, body: { error: check.error } }
  return {
    status: 200,
    body: {
      client: { name: check.client.name, from: check.client.source === 'document' ? host(check.client.id) : null },
      redirectHost: host(check.redirectUri)
    }
  }
}

/**
 * `POST /api/oauth/consent` `{ query, approve }`: `{ redirect }`, the client's address with a
 * code (approved) or `access_denied` (refused). 409 at the connection limit.
 */
export async function consentAnswer(db: Db, base: string, userId: string, body: unknown, deps: ClientDeps): Promise<ConsentResult> {
  const b = (typeof body === 'object' && body !== null ? body : {}) as { query?: unknown, approve?: unknown }
  if (typeof b.query !== 'object' || b.query === null || Array.isArray(b.query) || typeof b.approve !== 'boolean') {
    return { status: 422, body: { errors: ['send { query, approve }: the authorization request and true or false'] } }
  }
  const check = await checkAuthorize(db, base, b.query as AuthorizeQuery, deps)
  if (!check.ok) return 'redirect' in check ? { status: 200, body: { redirect: check.redirect } } : { status: 400, body: { error: check.error } }
  if (!b.approve) return { status: 200, body: { redirect: denied(base, check) } }
  const r = approve(db, base, userId, check)
  return r.ok ? { status: 200, body: { redirect: r.redirect } } : { status: r.status, body: { error: r.error } }
}
