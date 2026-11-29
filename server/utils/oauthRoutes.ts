// What the OAuth routes share: they exist in public mode only, read small bodies, and never
// let an answer be cached.
import type { H3Event } from 'h3'
import { publicBase } from './mode'
import type { ClientAuth, OAuthResult } from './oauthServer'
import { readCapped } from './readCapped'

/** No OAuth body is larger than this (a registration with ten redirect addresses fits easily). */
export const MAX_OAUTH_BODY = 32 * 1024

/**
 * `WIREBENDER_URL` without a trailing slash, in public mode. In local mode there is no
 * sign-in, so no OAuth: the response becomes the plain 404 and this is null.
 */
export function oauthBase(event: H3Event): string | null {
  setResponseHeader(event, 'cache-control', 'no-store')
  const base = publicBase()
  if (base === null) setResponseStatus(event, 404)
  return base
}

export const NOT_FOUND = { error: 'not found' }

/** The body as text, or null past MAX_OAUTH_BODY. */
async function bodyText(event: H3Event): Promise<string | null> {
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_OAUTH_BODY) return null
  return await readCapped(event.node.req, MAX_OAUTH_BODY)
}

/** A form body (`application/x-www-form-urlencoded`) as its first value per name; null if too large. */
export async function formBody(event: H3Event): Promise<Record<string, string | undefined> | null> {
  const text = await bodyText(event)
  if (text === null) return null
  const form: Record<string, string | undefined> = {}
  for (const [k, v] of new URLSearchParams(text)) form[k] ??= v
  return form
}

/** A JSON body; undefined if it is not JSON, null if too large. */
export async function jsonBody(event: H3Event): Promise<unknown> {
  const text = await bodyText(event)
  if (text === null) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** The client's id and secret: `Authorization: Basic` if sent, else the form's `client_id` and `client_secret`. */
export function clientAuth(event: H3Event, form: Record<string, string | undefined>): ClientAuth {
  const header = getRequestHeader(event, 'authorization')
  const m = typeof header === 'string' ? /^basic\s+([A-Za-z0-9+/=_-]+)$/i.exec(header.trim()) : null
  if (m) {
    const text = Buffer.from(m[1]!, 'base64').toString('utf8')
    const at = text.indexOf(':')
    if (at > 0) {
      try {
        return { id: decodeURIComponent(text.slice(0, at)), secret: decodeURIComponent(text.slice(at + 1)) }
      } catch {
        // Not form-encoded as RFC 6749 asks: taken as written.
        return { id: text.slice(0, at), secret: text.slice(at + 1) }
      }
    }
  }
  return { id: form.client_id, secret: form.client_secret }
}

export const TOO_LARGE: OAuthResult = { status: 413, body: { error: 'invalid_request', error_description: 'body too large' } }

/** Send an OAuthResult. */
export function sendOAuth(event: H3Event, r: OAuthResult): Record<string, unknown> {
  setResponseStatus(event, r.status)
  return r.body
}
