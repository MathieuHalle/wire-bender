import { setBoardTags, tagsRefusal } from '../../../utils/api'
import { useDb } from '../../../db'
import { boardRequest, sendWrite } from '../../../utils/sendResult'
import { MAX_TAGS_BODY } from '../../../utils/tags'

/** `PUT /api/boards/:id/tags` `{ tags, base? }`: the board's whole tag list; owner only, decided before the body is read. A browser's write must carry `base` (utils/api.ts `setBoardTags`). */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  const db = useDb()
  const req = await boardRequest(event)
  // A browser sends `Origin` with every PUT; a script, the CLI and the MCP server send none.
  const fromPage = getRequestHeader(event, 'origin') !== undefined
  return sendWrite(event, tagsRefusal(db, req), text => setBoardTags(db, req, text, fromPage), MAX_TAGS_BODY)
})
