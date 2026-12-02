import { useDb } from '../db'
import { explore, exploreAsk } from '../utils/explore'
import { exploreOn, reportEmail } from '../utils/exploreSettings'
import { publicBase } from '../utils/mode'

/**
 * `GET /api/explore?type=&tag=&page=`: what the browse page shows (server/utils/explore.ts),
 * for the page when it is reached inside the app. Anyone may ask. With the browse page off
 * (the default, and always in local mode), and for anything that is no page (a tag not in its
 * clean form included), the plain 404.
 */
export default defineEventHandler((event) => {
  const base = publicBase()
  const q = getQuery(event)
  const tag = typeof q.tag === 'string' && q.tag !== '' ? q.tag : null
  const asked = exploreOn() && base !== null ? exploreAsk(tag, { type: q.type, page: q.page }) : null
  const data = asked?.ok ? explore(useDb(), asked.ask, base!, reportEmail()) : null
  if (!data || data.kind === 'missing') {
    setResponseHeader(event, 'cache-control', 'no-store')
    setResponseStatus(event, 404)
    return { error: 'not found' }
  }
  setResponseHeader(event, 'cache-control', 'public, max-age=60')
  return data
})
