import { useDb } from '../db'
import { boardPageInfo, boardPageKey } from '../utils/boardPage'
import { publicBase } from '../utils/mode'
import { whoOf } from '../utils/sendResult'
import { unlockedOf } from '../utils/who'

// `GET /b/<key>`: what the page may say about the board (its head and server-rendered
// summary), left on the request for the page (app/pages/b/[id].vue). Runs after access.ts
// (middleware run in file name order), which says who is asking; with no one found, the asker
// is anonymous. A board this asker cannot open is a 404 page.
export default defineEventHandler(async (event) => {
  const key = boardPageKey(event.method, event.path)
  if (key === null) return
  const info = boardPageInfo(useDb(), { key, who: whoOf(event), unlocked: await unlockedOf(event) }, publicBase())
  event.context.boardPage = info
  if (info.kind === 'missing') setResponseStatus(event, 404)
})
