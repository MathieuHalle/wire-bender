// `/sitemap.xml` (owner, 2026-12-01: every public board is indexed; public board pages spec,
// "Indexing and the sitemap"). It lists the page of every board a search engine may index:
// a link anyone may view without a password. A board has one link id and one visibility, so
// the same address edits once the owner picks Edit: only `visibility = 'view'` rows are read,
// and only their link id and last change leave the database, never a board id. A board waits
// a quiet day after its last change before it is listed (SITEMAP_QUIET_MS).
//
// "Last change" is the time its head revision was made (`revisions.created_at` at `boards.head`),
// never `boards.updated_at`: that column is "last saved", and a room saves when it empties, so
// a visitor who only looks, or an API call that opens the room, moves it. Every real change
// (an edit, an undo, a redo, a restore, a rename, an import) makes a revision with the server's
// clock; opening, viewing, checking and sharing make none.
import { and, asc, desc, eq, isNull, lte, sql } from 'drizzle-orm'
import type { Db } from '../db'
import { boards, revisions, users } from '../db/schema'

/** The sitemap protocol's limit for one file. Past it the boards changed longest ago are left out. */
export const MAX_SITEMAP_URLS = 50_000
/** How long one answer is reused: a board made private or trashed leaves the sitemap within this. */
export const SITEMAP_TTL_MS = 5 * 60_000
/**
 * A board is listed only once its last change (`changedAt`, the `<lastmod>`) is this old: a
 * draft still being worked on, or an attempt given up after a few minutes, is not handed to
 * search engines while it is one. Every change starts the wait again. Only the listing waits:
 * the board's page is as indexable as before (owner, 2026-12-02).
 */
export const SITEMAP_QUIET_MS = 24 * 60 * 60_000

/** `changedAt`: when the board's head revision was made. */
export interface SitemapEntry { linkId: string, changedAt: number }

/**
 * A board with no parts is not worth a search result. Boards are stored as compact JSON
 * (JSON.stringify) with one `parts` key, so an empty one holds exactly this text; inside a
 * string value the quotes would be escaped. SQLite searches the stored text; no board is
 * parsed or handed to JavaScript.
 */
const NO_PARTS = '"parts":[]'

/**
 * The boards in the sitemap, newest change first: the link gives View, has no password, the
 * board is not in the trash, its owner is neither suspended nor deleted (pending deletion
 * included), it has at least one part, and its last change is at least SITEMAP_QUIET_MS before
 * `now`. One query: each board row finds its head revision by the revisions table's primary key
 * (`board_id`, `n`), and its owner by the users table's.
 */
export function sitemapEntries(db: Db, limit = MAX_SITEMAP_URLS, now = Date.now()): SitemapEntry[] {
  return db.select({ linkId: boards.linkId, changedAt: revisions.createdAt })
    .from(boards)
    .innerJoin(users, eq(users.id, boards.ownerId))
    .innerJoin(revisions, and(eq(revisions.boardId, boards.id), eq(revisions.n, boards.head)))
    .where(and(
      eq(boards.visibility, 'view'),
      isNull(boards.passwordHash),
      isNull(boards.trashedAt),
      isNull(users.deletedAt),
      isNull(users.suspendedAt),
      sql`instr(${boards.current}, ${NO_PARTS}) = 0`,
      lte(revisions.createdAt, now - SITEMAP_QUIET_MS)
    ))
    .orderBy(desc(revisions.createdAt), asc(boards.linkId))
    .limit(limit)
    .all()
}

const xmlText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** `base` is `WIREBENDER_URL` without a trailing slash; each address is `<base>/b/<link id>`. */
export function sitemapXml(base: string, entries: readonly SitemapEntry[]): string {
  const urls = entries.map(e =>
    `<url><loc>${xmlText(`${base}/b/${encodeURIComponent(e.linkId)}`)}</loc><lastmod>${new Date(e.changedAt).toISOString()}</lastmod></url>`)
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n')
}

let kept: { base: string, at: number, xml: string } | null = null

/** The sitemap, made at most once per SITEMAP_TTL_MS (kept in memory; a restart makes it again). */
export function sitemap(db: Db, base: string, now = Date.now()): string {
  if (kept && kept.base === base && now >= kept.at && now - kept.at < SITEMAP_TTL_MS) return kept.xml
  kept = { base, at: now, xml: sitemapXml(base, sitemapEntries(db, MAX_SITEMAP_URLS, now)) }
  return kept.xml
}

/** Tests only: forget the kept sitemap. */
export function resetSitemap(): void {
  kept = null
}
