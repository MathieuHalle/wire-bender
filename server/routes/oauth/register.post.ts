import { useDb } from '../../db'
import { clientAddress } from '../../utils/clientAddress'
import { NOT_FOUND, TOO_LARGE, jsonBody, oauthBase, sendOAuth } from '../../utils/oauthRoutes'
import { registerAllowed, registerClient } from '../../utils/oauthServer'

/**
 * `POST /oauth/register` (RFC 7591): an assistant registers itself before asking for
 * approval. Open to anyone, as the protocol needs; limited per address.
 */
export default defineEventHandler(async (event) => {
  if (oauthBase(event) === null) return NOT_FOUND
  if (!registerAllowed(clientAddress(event.node.req))) {
    return sendOAuth(event, { status: 429, body: { error: 'too_many_requests', error_description: 'Too many registrations from this address. Try again in ten minutes.' } })
  }
  const body = await jsonBody(event)
  if (body === null) return sendOAuth(event, TOO_LARGE)
  return sendOAuth(event, registerClient(useDb(), body))
})
