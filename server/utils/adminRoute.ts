import type { H3Event } from 'h3'
import { checkMode } from './mode'
import { refuseToken } from './sendResult'
import { whoIs } from './who'

/**
 * The step an admin route takes first: a request with a token is 403, and anyone but a
 * signed-in admin (and everyone in local mode, which has no accounts) gets the plain 404 of
 * an unknown route. `body` is the answer to send when it is not the admin.
 */
export async function adminOnly(event: H3Event): Promise<{ ok: true, adminId: string } | { ok: false, body: { error: string } }> {
  const refused = refuseToken(event)
  if (refused) return { ok: false, body: refused }
  setResponseHeader(event, 'cache-control', 'no-store')
  const mode = checkMode()
  const who = mode === 'public' ? await whoIs(event, { mode }) : null
  if (who?.kind !== 'user' || !who.isAdmin) {
    setResponseStatus(event, 404)
    return { ok: false, body: { error: 'not found' } }
  }
  return { ok: true, adminId: who.userId }
}
