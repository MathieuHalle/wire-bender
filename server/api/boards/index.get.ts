import { listBoardsResponse } from '../../utils/api'
import { useDb } from '../../db'
import { sendResult, whoOf } from '../../utils/sendResult'
import { unlockedOf } from '../../utils/who'

/** `?list=mine|shared|trash` (mine by default), for the asker; anonymous never gets here (the access middleware). */
export default defineEventHandler(async (event) => {
  const who = whoOf(event)
  if (who.kind === 'anonymous') throw createError({ statusCode: 401, statusMessage: 'not trusted' })
  return sendResult(event, listBoardsResponse(useDb(), who, getQuery(event).list ?? 'mine', await unlockedOf(event)))
})
