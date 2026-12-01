import { useDb } from '../../../db'
import { notFound } from '../../../utils/api'
import { previewBoard } from '../../../utils/preview'
import { PREVIEW_KIND_HEADER, previewKind } from '../../../utils/previewKind'
import { boardRequest, sendResult } from '../../../utils/sendResult'

/**
 * `GET /api/boards/:key/preview.png`: the board as a layout drawing, a 1200 × 630 PNG, for link previews;
 * needs view. `HEAD` too (some link-preview fetchers ask that first); any other method is the
 * 404 of an unknown route. The `x-wirebender-preview` header says what the picture is: `board`,
 * `locked` (the padlock of a link whose password is not entered) or `plain` (too large to draw).
 */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') return sendResult(event, notFound())
  const db = useDb()
  const req = await boardRequest(event)
  const kind = previewKind(db, req)
  if (kind) setResponseHeader(event, PREVIEW_KIND_HEADER, kind)
  return sendResult(event, await previewBoard(db, req, getRequestHeader(event, 'if-none-match')))
})
