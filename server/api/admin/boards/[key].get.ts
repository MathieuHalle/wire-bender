import { useDb } from '../../../db'
import { adminOnly } from '../../../utils/adminRoute'
import { sendResult } from '../../../utils/sendResult'
import { getAdminBoard } from '../../../utils/tags'

/**
 * `GET /api/admin/boards/:key`: a board's name, tags and hidden switch, by its share link id
 * or board id (public mode, the admin only; 404 for anyone else, 403 with a token).
 */
export default defineEventHandler(async (event) => {
  const admin = await adminOnly(event)
  if (!admin.ok) return admin.body
  return sendResult(event, getAdminBoard(useDb(), getRouterParam(event, 'key') ?? ''))
})
