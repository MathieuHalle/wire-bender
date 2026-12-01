import { useDb } from '../../../db'
import { notFound } from '../../../utils/api'
import { previewBoard } from '../../../utils/preview'
import { boardRequest, sendResult } from '../../../utils/sendResult'

/**
 * `GET /api/boards/:key/preview.png`: the board as a layout drawing, a 1200 × 630 PNG, for link previews;
 * needs view. `HEAD` too (some link-preview fetchers ask that first); any other method is the
 * 404 of an unknown route.
 */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') return sendResult(event, notFound())
  return sendResult(event, await previewBoard(useDb(), await boardRequest(event), getRequestHeader(event, 'if-none-match')))
})
