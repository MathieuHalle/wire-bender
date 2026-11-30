import { NOT_FOUND, oauthBase } from '../../utils/oauthRoutes'
import { authorizationServerMetadata } from '../../utils/oauthServer'

/** RFC 8414: where to register, ask for approval and get tokens. Public mode only. */
export default defineEventHandler((event) => {
  const base = oauthBase(event)
  return base === null ? NOT_FOUND : authorizationServerMetadata(base)
})
