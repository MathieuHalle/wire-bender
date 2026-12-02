// What a request for the page `/b/<key>` may be told about the board, decided by the same
// access step as every board route (spec 2026-11-29 public board pages). Only a link anyone
// may view without a password gets the board's description, parts and picture; a board id
// never appears in any of it.
import { boardSummary } from '~core/boardSummary'
import { isReservedTag } from '~core/tags'
import type { BoardPageInfo } from '#shared/boardPage'
import { reportHref } from '#shared/explore'
import type { Db } from '../db'
import type { BoardRequest } from './api'
import { access } from './boardAccess'
import { getBoard, getBoardRow } from './boards'
import { exploreOn, reportEmail } from './exploreSettings'
import { tagsOf } from './tags'

/** Parts listed in the page's HTML; the rest are counted. */
export const MAX_PAGE_PARTS = 200

const pageUrl = (base: string, linkId: string): string => `${base}/b/${encodeURIComponent(linkId)}`
/** The preview's address; `v` only makes a changed board a new address for whoever cached the old picture. */
const imageUrl = (base: string, linkId: string, v?: number): string =>
  `${base}/api/boards/${encodeURIComponent(linkId)}/preview.png${v === undefined ? '' : `?v=${v}`}`

/**
 * `base` is `WIREBENDER_URL` without a trailing slash, or null in local mode (no sharing, so
 * no link metadata).
 */
export function boardPageInfo(db: Db, req: BoardRequest, base: string | null, env: Record<string, string | undefined> = process.env): BoardPageInfo {
  const a = access(db, req.who, req.key, req.unlocked ?? [])
  if (!a.ok) {
    if (a.status !== 401) return { kind: 'missing' }
    return { kind: 'locked', url: base && pageUrl(base, req.key), image: base && imageUrl(base, req.key) }
  }
  const stored = getBoard(db, a.boardId)
  const row = getBoardRow(db, a.boardId)
  if (!stored || !row) return { kind: 'missing' }
  if (!a.viaLink || base === null || row.passwordHash !== null) return { kind: 'named', name: stored.name }
  const s = boardSummary(stored.board)
  const address = reportEmail(env)
  return {
    kind: 'shared',
    name: stored.name,
    description: s.description,
    url: pageUrl(base, req.key),
    image: imageUrl(base, req.key, stored.head),
    // Owner, 2026-12-01: every public board is indexed. A view link without a password (a
    // password was ruled out above) is indexable; an edit link never is, since a search result
    // would hand out a link that edits. server/utils/sitemap.ts lists the same boards.
    index: row.visibility === 'view',
    boardLine: s.boardLine,
    parts: s.parts.slice(0, MAX_PAGE_PARTS),
    moreParts: Math.max(0, s.parts.length - MAX_PAGE_PARTS),
    bench: `/api/boards/${encodeURIComponent(req.key)}/bench`,
    // Reserved tags are the admin's marks, not something to browse by: they have no page.
    tags: tagsOf(db, a.boardId).filter(t => !isReservedTag(t)),
    explore: exploreOn(env),
    report: address === null ? null : reportHref(address, pageUrl(base, req.key))
  }
}

/** The key of a board page request (`GET /b/<key>`), or null for any other request. */
export function boardPageKey(method: string, path: string): string | null {
  if (method !== 'GET' && method !== 'HEAD') return null
  const m = /^\/b\/([^/?#]+)\/?(?:[?#].*)?$/.exec(path)
  if (!m) return null
  try {
    return decodeURIComponent(m[1]!)
  } catch {
    return null
  }
}
