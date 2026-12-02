import { setBoardTags, tagsRefusal } from '../../../utils/api'
import { useDb } from '../../../db'
import { boardRequest, sendWrite } from '../../../utils/sendResult'
import { MAX_TAGS_BODY } from '../../../utils/tags'

/** `PUT /api/boards/:id/tags` `{ tags }`: the board's whole tag list; owner only, decided before the body is read. */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  const db = useDb()
  const req = await boardRequest(event)
  return sendWrite(event, tagsRefusal(db, req), text => setBoardTags(db, req, text), MAX_TAGS_BODY)
})
