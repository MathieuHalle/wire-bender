import { partsResponse } from '../utils/api'
import { sendResult } from '../utils/sendResult'

/** `GET /api/parts?search=&category=&footprint=`: the parts that can be placed, with pins and geometry. */
export default defineEventHandler(event => sendResult(event, partsResponse(getQuery(event))))
