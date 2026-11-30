// The consent page (/oauth/authorize): pure helpers, no Vue.

/** The authorization request's parameters the server reads; anything else in the URL is dropped. */
export const REQUEST_KEYS = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'] as const

/** The request in a route's query: each known parameter's (first) string value. */
export function requestQuery(query: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of REQUEST_KEYS) {
    const v = query[key]
    const first = Array.isArray(v) ? v[0] : v
    if (typeof first === 'string') out[key] = first
  }
  return out
}

/** The consent page's own address for a request, to come back to after signing in. */
export function consentPath(request: Record<string, string>): string {
  return `/oauth/authorize?${new URLSearchParams(request)}`
}

/** What a connection can do, and cannot: the consent page and the Connections tab say the same. */
export const CONNECTION_CAN = [
  'see your boards, and the boards shared with you',
  'create boards, change them and move them to the trash',
  'run the checks, undo, redo and restore from a board\'s history'
]
export const CONNECTION_CANNOT = [
  'delete a board for good, or your account',
  'change who can see a board',
  'make tokens or connect other assistants'
]
