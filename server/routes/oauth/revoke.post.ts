import { useDb } from '../../db'
import { NOT_FOUND, TOO_LARGE, formBody, oauthBase, sendOAuth } from '../../utils/oauthRoutes'
import { revokeRequest } from '../../utils/oauthServer'

/** `POST /oauth/revoke` (RFC 7009): the assistant gives a token back, and its connection ends. */
export default defineEventHandler(async (event) => {
  if (oauthBase(event) === null) return NOT_FOUND
  const form = await formBody(event)
  if (form === null) return sendOAuth(event, TOO_LARGE)
  return sendOAuth(event, revokeRequest(useDb(), form))
})
