import { clientAddress } from '../utils/clientAddress'
import { addressKey, rateRefusal } from '../utils/rateLimit'

// The request rate limit per client address (server/utils/rateLimit.ts). Public mode only.
// Named `0.` to run before access.ts (Nitro runs middleware in file-name order): a request
// is counted before a session or token is read, so refused requests count too. The
// per-account count runs after access.ts (rateLimitAccount.ts).
export default defineEventHandler((event) => {
  const refused = rateRefusal('address', addressKey(clientAddress(event.node.req)), event.method, event.path)
  if (!refused) return
  setResponseStatus(event, refused.status)
  setResponseHeader(event, 'retry-after', refused.retryAfter)
  setResponseHeader(event, 'cache-control', 'no-store')
  return refused.body
})
