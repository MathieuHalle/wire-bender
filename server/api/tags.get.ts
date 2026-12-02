import { useDb } from '../db'
import { whoOf } from '../utils/sendResult'
import { suggestTags } from '../utils/tags'

/**
 * `GET /api/tags?prefix=`: tags to offer in the tag editor (server/utils/tags.ts). For the
 * asker, so anonymous never gets here (the access middleware).
 */
export default defineEventHandler((event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  const who = whoOf(event)
  if (who.kind === 'anonymous') throw createError({ statusCode: 401, statusMessage: 'not trusted' })
  return suggestTags(useDb(), who.userId, getQuery(event).prefix)
})
