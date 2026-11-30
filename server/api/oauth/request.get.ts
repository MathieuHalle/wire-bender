import { useDb } from '../../db'
import { fetchClientDocument } from '../../utils/clientDocument'
import { consentRequest } from '../../utils/consent'
import { NOT_FOUND, oauthBase } from '../../utils/oauthRoutes'
import { sendResult, tokenManager } from '../../utils/sendResult'

/**
 * `GET /api/oauth/request`: what the consent page shows for an authorization request (its
 * query, passed on as is). Signed in only, so a stranger cannot make the server fetch a
 * client's metadata document.
 */
export default defineEventHandler(async (event) => {
  const base = oauthBase(event)
  if (base === null) return NOT_FOUND
  const who = tokenManager(event)
  if (!who.ok) return who.body
  return sendResult(event, await consentRequest(useDb(), base, getQuery(event), { fetchDocument: fetchClientDocument }))
})
