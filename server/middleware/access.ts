import type { H3Event } from 'h3'
import { SIGN_IN_FIRST, dashboardTarget, isDashboardPath } from '#shared/dashboard'
import { TOKEN_REFUSED, gate, legacyRedirect, notFoundIsPage, ownErrorRender, publicGate, refusal, tokenRefusal, wantsHtml } from '../utils/access'
import { cookieSecure, enforceCookieSecure, type CookieRes } from '../utils/cookieSecure'
import { mcpChallengeFor } from '../utils/mcpHttp'
import { checkMode, type Mode } from '../utils/mode'
import { INVALID_TOKEN, resolveSession, sessionCookieName, type SessionState } from '../utils/who'

// Every request. First a request naming another site (DNS rebinding, a cross-site write)
// is refused with 403, whoever sends it. WebSocket upgrades do not pass here; the board
// socket checks them itself, the same way.
//
// Local mode: the machine itself and paired devices pass (their author is kept for the
// API's revisions); others get 401 from the API and the pairing page for pages. No session
// is ever read: /api/_auth/* is 404.
//
// Public mode: who is asking comes from the session alone (never loopback or a device
// cookie). Anonymous visitors may read; writes need a signed-in user (server/utils/access.ts
// `publicGate`); the pairing routes do not exist (the API's are 404 JSON, the `/pair` page is
// the app's not-found page). A dashboard page (the board lists, the
// settings) is never rendered for a browser with no session: it is sent to /login here,
// before any page is drawn (shared/dashboard.ts), and the admin's tab only for the admin.
// A session that ended because its account was suspended says so: the page goes to
// /login?error=suspended and the API's 401 carries `reason: 'suspended'`. Only the browser
// that held that account's session is ever told.
//
// Both modes: a request with `Authorization: Bearer` is decided by its token alone
// (resolveSession): a bad one is 401 `Invalid token.`, and a good one acts as its user except
// on the routes `tokenRefusal` lists (403).

/** The answer for a request made with a token, before any route: 401, 403, or null to go on. */
function tokenAnswer(event: H3Event, s: SessionState) {
  if (s.invalidToken) {
    setResponseStatus(event, 401)
    // On /mcp an expired access token must say where to sign in again (server/utils/mcpHttp.ts).
    const challenge = mcpChallengeFor(event.path, true)
    if (challenge) setResponseHeader(event, 'www-authenticate', challenge)
    return { error: INVALID_TOKEN }
  }
  if (s.who.kind !== 'anonymous' && s.who.token && tokenRefusal(event.path, event.method)) {
    setResponseStatus(event, 403)
    return { error: TOKEN_REFUSED }
  }
  return null
}

async function local(event: H3Event) {
  // nuxt-auth-utils' own session routes: local mode has no sessions, and reading one would
  // reseal (or, in a build without a secret, throw on) another server's cookie.
  if (/^\/api\/_auth(\/|$)/.test(event.path.split('?')[0]!)) {
    setResponseStatus(event, 404)
    return { error: 'not found' }
  }
  const s = await resolveSession(event, { mode: 'local' })
  const refused = tokenAnswer(event, s)
  if (refused) return refused
  const trusted = s.who.kind === 'local'
  if (s.who.kind === 'local') {
    event.context.author = s.who.author
    event.context.device = s.who.device
    event.context.who = s.who
  }
  const g = gate(event.method, event.path, trusted)
  if (g === 'pass') return
  if (g === 'redirect') return sendRedirect(event, '/pair', 302)
  setResponseStatus(event, 401)
  return { error: 'This device is not paired. Open /pair on it and enter a pairing code.' }
}

async function signedIn(event: H3Event) {
  const s = await resolveSession(event, { mode: 'public' })
  const refused = tokenAnswer(event, s)
  if (refused) return refused
  event.context.who = s.who
  if (s.who.kind === 'user') event.context.author = s.who.author
  const g = publicGate(event.method, event.path, s.who.kind === 'user', s.pendingDeletion)
  if (g === 'pass') {
    if (event.method !== 'GET' && event.method !== 'HEAD') return
    const page = event.path.split('?')[0]!
    const to = dashboardTarget(page, { mode: 'public', user: s.who.kind === 'user' ? { isAdmin: s.who.isAdmin } : null, ended: s.ended })
    if (!to) {
      // A dashboard page shown to its account: the page is that person's (the sidebar the
      // server draws, and who it says it drew it for), so nothing keeps it for anyone else.
      if (isDashboardPath(page)) {
        setResponseHeader(event, 'cache-control', 'private, no-store')
        setResponseHeader(event, 'vary', 'Cookie')
      }
      // Every other page drawn in the app's frame says the same for itself as it is rendered
      // (app/layouts/dashboard.vue): the layout's rule, not a list of addresses kept here.
      return
    }
    // Who is signed in decides this answer: no cache may hand it to another browser.
    setResponseHeader(event, 'cache-control', 'no-store')
    setResponseHeader(event, 'vary', 'Cookie')
    return sendRedirect(event, to, 302)
  }
  if (g === 'account') return sendRedirect(event, '/account/deleted', 302)
  if (g === 'not-found') {
    // A page that does not exist in this mode (`/pair`) is an unknown page like any other: the
    // app's not-found page for a browser (app/error.vue), never the API's JSON shown as text.
    // Only for a caller that asks for a page (`Accept: text/html`, as the framework decides for
    // any unknown address): a script that fetches `/pair` keeps the API's JSON, as before.
    if (notFoundIsPage(event.method, event.path) && wantsHtml(getRequestHeader(event, 'accept'))) throw createError({ statusCode: 404, statusMessage: 'Page not found' })
    setResponseStatus(event, 404)
    return { error: 'not found' }
  }
  setResponseStatus(event, 401)
  return s.ended ? { error: SIGN_IN_FIRST, reason: s.ended } : { error: SIGN_IN_FIRST }
}

/** The session and OAuth cookies of this response are Secure exactly over https (server/utils/cookieSecure.ts). */
function cookieRule(event: H3Event, mode: Mode) {
  const res = (event.node as { res?: CookieRes }).res
  if (!res) return
  const encrypted = (event.node.req.socket as { encrypted?: boolean } | null | undefined)?.encrypted === true
  enforceCookieSecure(res, cookieSecure(mode, process.env, encrypted), sessionCookieName())
}

/**
 * Who the error page is drawn for. It is drawn in the app's frame (app/error.vue), whose
 * sidebar is a person's or a guest's, so this inner request reads who sent the failed one: it
 * carries that request's headers. Public mode, a browser's session cookie only. Read and no
 * more: the failed request was already decided, so nothing here ends or clears a session, and
 * a request made with a token is a guest (a token is not a browser's session). Local mode
 * cannot tell (this inner request has no socket of its own to trust): its error page is first
 * drawn with a guest's sidebar, and the app puts the local one in once it has read `/api/me`.
 * Anything that goes wrong leaves a guest: an error page never fails for this.
 */
async function errorPageWho(event: H3Event, mode: Mode): Promise<void> {
  if (mode !== 'public' || getRequestHeader(event, 'authorization') !== undefined) return
  try {
    const s = await resolveSession(event, { mode, clearSession: async () => {}, endSession: async () => {} })
    if (s.who.kind === 'user') event.context.who = s.who
  } catch {
    // A guest.
  }
}

export default defineEventHandler((event) => {
  const mode = checkMode()
  // Stated with every page rendered (app/plugins/serverMode.ts): the app knows it before `/api/me` loads.
  event.context.mode = mode
  // The error page being rendered for a request already checked (server/utils/access.ts).
  if (ownErrorRender(event.path, event.context, event.node.req)) return errorPageWho(event, mode)
  cookieRule(event, mode)
  if (refusal(event)) {
    setResponseStatus(event, 403)
    return { error: 'This request names another site.' }
  }
  const to = legacyRedirect(event.method, event.path)
  if (to) return sendRedirect(event, to, 302)
  return mode === 'local' ? local(event) : signedIn(event)
})
