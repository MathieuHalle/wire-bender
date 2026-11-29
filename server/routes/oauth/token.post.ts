import { useDb } from '../../db'
import { NOT_FOUND, TOO_LARGE, clientAuth, formBody, oauthBase, sendOAuth } from '../../utils/oauthRoutes'
import { tokenRequest } from '../../utils/oauthServer'

/** `POST /oauth/token`: a code (with its PKCE verifier) or a refresh token, for tokens. Never cached. */
export default defineEventHandler(async (event) => {
  const base = oauthBase(event)
  if (base === null) return NOT_FOUND
  setResponseHeader(event, 'pragma', 'no-cache')
  const form = await formBody(event)
  if (form === null) return sendOAuth(event, TOO_LARGE)
  return sendOAuth(event, tokenRequest(useDb(), base, form, clientAuth(event, form)))
})
