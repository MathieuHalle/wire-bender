import { useDb } from '../../db'
import { listConnections } from '../../utils/oauthServer'
import { tokenManager } from '../../utils/sendResult'

/** `GET /api/connections`: the assistants the signed-in user connected, newest first. Never a token or its hash. */
export default defineEventHandler((event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  const who = tokenManager(event)
  if (!who.ok) return who.body
  return listConnections(useDb(), who.userId)
})
