// What the preview picture of a board shows, for a caller that cannot look at it (the MCP tool
// `get_board_picture`): the route says it in a header, so nobody has to guess from the bytes.
// The rules are those of `previewBoard` (server/utils/preview.ts), which draws the picture.
import type { Db } from '../db'
import type { BoardRequest } from './api'
import { access } from './boardAccess'
import { getBoard } from './boards'
import { drawable } from './preview'

/** The board itself; a padlock (a link whose password this caller has not entered); or a blank board (too large to draw). */
export type PreviewKind = 'board' | 'locked' | 'plain'

/** The response header of `GET /api/boards/:key/preview.png` that names the picture's kind. */
export const PREVIEW_KIND_HEADER = 'x-wirebender-preview'

/** The kind of picture `req` gets; null when it gets none (the 404 of an unknown board). */
export function previewKind(db: Db, req: BoardRequest): PreviewKind | null {
  const a = access(db, req.who, req.key, req.unlocked ?? [])
  if (!a.ok) return a.status === 401 ? 'locked' : null
  const stored = getBoard(db, a.boardId)
  if (!stored) return null
  // The same test as the drawing itself: too many holes, parts, copper points or openings.
  return drawable(stored.board) ? 'board' : 'plain'
}
