import { NOT_FOUND, oauthBase } from '../../utils/oauthRoutes'
import { protectedResourceMetadata } from '../../utils/oauthServer'

/** RFC 9728: what /mcp is, and which server signs people in for it (this one). Public mode only. */
export default defineEventHandler((event) => {
  const base = oauthBase(event)
  return base === null ? NOT_FOUND : protectedResourceMetadata(base)
})
