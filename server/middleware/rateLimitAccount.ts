import { rateRefusal } from '../utils/rateLimit'
import type { Who } from '../utils/who'

// The request rate limit per account (server/utils/rateLimit.ts): a signed-in request, or one
// made with a token, is counted for its account as well as for its address (0.rateLimit.ts),
// so one account spread over many addresses is held too. Public mode only. It must run after
// access.ts, which finds who is asking: its file name sorts after `access`.
export default defineEventHandler((event) => {
  const who = event.context.who as Who | undefined
  if (who?.kind !== 'user') return
  const refused = rateRefusal('account', who.userId, event.method, event.path)
  if (!refused) return
  setResponseStatus(event, refused.status)
  setResponseHeader(event, 'retry-after', refused.retryAfter)
  setResponseHeader(event, 'cache-control', 'no-store')
  return refused.body
})
