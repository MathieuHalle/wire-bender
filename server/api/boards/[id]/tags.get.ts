import { getBoardTags } from '../../../utils/api'
import { useDb } from '../../../db'
import { boardRequest, sendResult } from '../../../utils/sendResult'

/** `GET /api/boards/:id/tags`: `{ tags }`, for anyone who may read the board. Never kept: the editor reads it to know what it is changing. */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store')
  return sendResult(event, getBoardTags(useDb(), await boardRequest(event)))
})
