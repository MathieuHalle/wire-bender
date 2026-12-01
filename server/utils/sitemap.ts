// `/sitemap.xml` (owner, 2026-12-01: every public board is indexed; public board pages spec,
// "Indexing and the sitemap"). It lists the page of every board a search engine may index:
// a link anyone may view without a password. A board has one link id and one visibility, so
// the same address edits once the owner picks Edit: only `visibility = 'view'` rows are read,
// and only their link id and last change leave the database, never a board id.
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db'
import { boards, users } from '../db/schema'

/** The sitemap protocol's limit for one file. Past it the boards changed longest ago are left out. */
export const MAX_SITEMAP_URLS = 50_000
/** How long one answer is reused: a board made private or trashed leaves the sitemap within this. */
export const SITEMAP_TTL_MS = 5 * 60_000

export interface SitemapEntry { linkId: string, updatedAt: number }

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
 * included), and it has at least one part. One query.
 */
export function sitemapEntries(db: Db, limit = MAX_SITEMAP_URLS): SitemapEntry[] {
  return db.select({ linkId: boards.linkId, updatedAt: boards.updatedAt })
    .from(boards)
    .innerJoin(users, eq(users.id, boards.ownerId))
    .where(and(
      eq(boards.visibility, 'view'),
      isNull(boards.passwordHash),
      isNull(boards.trashedAt),
      isNull(users.deletedAt),
      isNull(users.suspendedAt),
      sql`instr(${boards.current}, ${NO_PARTS}) = 0`
    ))
    .orderBy(desc(boards.updatedAt), asc(boards.linkId))
    .limit(limit)
    .all()
}

const xmlText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** `base` is `WIREBENDER_URL` without a trailing slash; each address is `<base>/b/<link id>`. */
export function sitemapXml(base: string, entries: readonly SitemapEntry[]): string {
  const urls = entries.map(e =>
    `<url><loc>${xmlText(`${base}/b/${encodeURIComponent(e.linkId)}`)}</loc><lastmod>${new Date(e.updatedAt).toISOString()}</lastmod></url>`)
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n')
}

let kept: { base: string, at: number, xml: string } | null = null

/** The sitemap, made at most once per SITEMAP_TTL_MS (kept in memory; a restart makes it again). */
export function sitemap(db: Db, base: string, now = Date.now()): string {
  if (kept && kept.base === base && now >= kept.at && now - kept.at < SITEMAP_TTL_MS) return kept.xml
  kept = { base, at: now, xml: sitemapXml(base, sitemapEntries(db)) }
  return kept.xml
}

/** Tests only: forget the kept sitemap. */
export function resetSitemap(): void {
  kept = null
}
