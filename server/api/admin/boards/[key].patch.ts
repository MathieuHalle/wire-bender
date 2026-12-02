import { useDb } from '../../../db'
import { adminOnly } from '../../../utils/adminRoute'
import { readCapped } from '../../../utils/readCapped'
import { sendResult } from '../../../utils/sendResult'
import { MAX_TAGS_BODY, patchAdminBoard } from '../../../utils/tags'

/**
 * `PATCH /api/admin/boards/:key` `{ hidden?, tags? }`: hide a board from every public listing
 * or show it again, and set its reserved tags (`featured`). Public mode, the admin only: 404
 * for anyone else before the body is read, 403 with a token.
 */
export default defineEventHandler(async (event) => {
  const admin = await adminOnly(event)
  if (!admin.ok) return admin.body
  const text = Number(getRequestHeader(event, 'content-length') ?? 0) > MAX_TAGS_BODY ? null : await readCapped(event.node.req, MAX_TAGS_BODY)
  if (text === null) {
    setResponseStatus(event, 413)
    return { error: 'body too large' }
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  return sendResult(event, patchAdminBoard(useDb(), getRouterParam(event, 'key') ?? '', body))
})
