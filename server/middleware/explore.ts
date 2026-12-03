import { normalPath, statedViewer } from '#shared/dashboard'
import { useDb } from '../db'
import { explore, exploreAsk, explorePageTag } from '../utils/explore'
import { exploreOn, reportEmail } from '../utils/exploreSettings'
import { checkMode, publicBase } from '../utils/mode'
import type { Who } from '../utils/who'

// `GET /explore` and `GET /explore/tag/<tag>`: what the page may show (server/utils/explore.ts),
// left on the request for the page (app/pages/explore), as boardPage.ts does for a board's
// page. Runs after access.ts (middleware run in file name order). With the browse page off
// (the default, and always in local mode), and for an address that is no page, the page
// answers 404.
//
// The listing is the same for everyone and is kept by the server alone (utils/explore.ts
// keeps data, never a rendered page). The page around it is not the same: its sidebar is a
// signed-in person's or a guest's (app/layouts/dashboard.vue, from who access.ts found is
// asking). So this server can never hand one person's page to another, and for anything in
// front of it:
// - `Vary: Cookie` on both answers: the page differs by the session cookie;
// - signed in: `private, no-store`: nothing keeps a page with a person's sidebar, so no
//   guest or crawler can be given it, and it is not shown from a copy after signing out;
// - a guest: `private, no-cache`, as before: no shared cache keeps the page, and a browser
//   asks again before showing its copy (a board that left the listings is not shown from one).
export default defineEventHandler((event) => {
  const on = exploreOn()
  // Stated with every page rendered (app/plugins/serverMode.ts): the sidebar's entry is in the first HTML.
  event.context.exploreOn = on
  const tag = explorePageTag(event.method, event.path)
  if (tag === null) {
    // Another spelling of a browse page (`/Explore`, `//explore/tag/fuzz`): the app's router
    // would draw the page for it, in a frame that differs by viewer, with nothing decided
    // here. It is sent to the page's one address instead, the same answer for everyone.
    const [written, ...query] = event.path.split('?')
    const normal = normalPath(written!)
    const to = `${encodeURI(normal)}${query.length ? `?${query.join('?')}` : ''}`
    if (normal !== written && explorePageTag(event.method, to) !== null) return sendRedirect(event, to, 301)
    return
  }
  const base = publicBase()
  const asked = on && base !== null ? exploreAsk(tag === '' ? null : tag, getQuery(event)) : null
  if (asked && !asked.ok && asked.redirect) return sendRedirect(event, asked.redirect, 301)
  const data = asked?.ok ? explore(useDb(), asked.ask, base!, reportEmail()) : { kind: 'missing' as const }
  event.context.explore = data
  const viewer = statedViewer(checkMode(), event.context.who as Who | undefined)
  setResponseHeader(event, 'cache-control', viewer === 'account' ? 'private, no-store' : 'private, no-cache')
  appendResponseHeader(event, 'vary', 'Cookie')
  if (data.kind === 'missing') setResponseStatus(event, 404)
})
