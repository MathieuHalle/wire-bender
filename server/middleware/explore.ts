import { useDb } from '../db'
import { explore, exploreAsk, explorePageTag } from '../utils/explore'
import { exploreOn, reportEmail } from '../utils/exploreSettings'
import { publicBase } from '../utils/mode'

// `GET /explore` and `GET /explore/tag/<tag>`: what the page may show (server/utils/explore.ts),
// left on the request for the page (app/pages/explore), as boardPage.ts does for a board's
// page. Runs after access.ts (middleware run in file name order). With the browse page off
// (the default, and always in local mode), and for an address that is no page, the page
// answers 404.
export default defineEventHandler((event) => {
  const tag = explorePageTag(event.method, event.path)
  if (tag === null) return
  const base = publicBase()
  const asked = exploreOn() && base !== null ? exploreAsk(tag === '' ? null : tag, getQuery(event)) : null
  if (asked && !asked.ok && asked.redirect) return sendRedirect(event, asked.redirect, 301)
  const data = asked?.ok ? explore(useDb(), asked.ask, base!, reportEmail()) : { kind: 'missing' as const }
  event.context.explore = data
  // No shared cache keeps the page, and a browser asks again before showing its copy: a board
  // that left the listings is not shown from a copy.
  setResponseHeader(event, 'cache-control', 'private, no-cache')
  if (data.kind === 'missing') setResponseStatus(event, 404)
})
