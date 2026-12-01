import { formatResponse } from '../utils/api'
import { sendResult } from '../utils/sendResult'

/** `GET /api/format`: the `wirebender/1` format in short, with an example board; `?schema=1` adds the JSON Schema. */
export default defineEventHandler((event) => {
  const q = getQuery(event).schema
  return sendResult(event, formatResponse(q === '1' || q === 'true'))
})
