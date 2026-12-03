import { useDb } from '../db'
import { meBody, patchMe } from '../utils/accounts'
import { readCapped } from '../utils/readCapped'
import { checkMode, configuredProviders } from '../utils/mode'
import { refuseToken } from '../utils/sendResult'
import { resolveSession } from '../utils/who'

const MAX_BODY = 4096

/**
 * `PATCH /api/me` `{ name?, displayName? }`: a signed-in user's account name (1 to 60 chars)
 * and public display name (2 to 40, or null or empty for none; shared/displayName.ts). Not with
 * a token or a connection: who the account appears as is the person's to say.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  const refused = refuseToken(event)
  if (refused) return refused
  const mode = checkMode()
  const state = await resolveSession(event, { mode })
  if (state.who.kind !== 'user') {
    setResponseStatus(event, mode === 'local' ? 400 : 401)
    return { error: mode === 'local' ? 'Local mode has no account to rename.' : 'Sign in first.' }
  }
  const text = Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_BODY ? null : await readCapped(event.node.req, MAX_BODY)
  if (text === null) {
    setResponseStatus(event, 413)
    return { error: 'body too large' }
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  const done = patchMe(useDb(), state.who.userId, body)
  if (!done.ok) {
    setResponseStatus(event, 422)
    return { errors: done.errors }
  }
  return meBody(useDb(), mode, await resolveSession(event, { mode }), configuredProviders())
})
