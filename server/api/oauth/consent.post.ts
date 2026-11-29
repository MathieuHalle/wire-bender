import { useDb } from '../../db'
import { fetchClientDocument } from '../../utils/clientDocument'
import { consentAnswer } from '../../utils/consent'
import { NOT_FOUND, jsonBody, oauthBase } from '../../utils/oauthRoutes'
import { sendResult, tokenManager } from '../../utils/sendResult'

/**
 * `POST /api/oauth/consent` `{ query, approve }`: the person's answer on the consent page.
 * The browser session's alone: a token cannot approve an assistant (the middleware's
 * deny-list, and `tokenManager` again here). A page elsewhere cannot send it either (the
 * "names another site" rule on every write).
 */
export default defineEventHandler(async (event) => {
  const base = oauthBase(event)
  if (base === null) return NOT_FOUND
  const who = tokenManager(event)
  if (!who.ok) return who.body
  const body = await jsonBody(event)
  if (body === null) {
    setResponseStatus(event, 413)
    return { error: 'body too large' }
  }
  return sendResult(event, await consentAnswer(useDb(), base, who.userId, body, { fetchDocument: fetchClientDocument }))
})
