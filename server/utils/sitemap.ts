// `/sitemap.xml` (owner, 2026-12-01: every public board is indexed; public board pages spec,
// "Indexing and the sitemap"). It lists the page of every board a search engine may index:
// a link anyone may view without a password. A board has one link id and one visibility, so
// the same address edits once the owner picks Edit: only `visibility = 'view'` rows are read,
// and only their link id and last change leave the database, never a board id. A board waits
// a quiet day after its last change before it is listed.
//
// Which boards those are is `listable()` (server/utils/listable.ts), the rule the browse page
// shares (spec 2026-12-02 tags and explore), so the two cannot drift.
//
// "Last change" is the time its head revision was made, never `boards.updated_at`: that column
// is "last saved", and a room saves when it empties, so a visitor who only looks, or an API
// call that opens the room, moves it. `boards.changed_at` is the head revision's time, written
// in the transaction that makes the revision. Every real change (an edit, an undo, a redo, a
// restore, a rename, an import) makes a revision with the server's clock; opening, viewing,
// checking, sharing and tagging make none.
//
// With the browse page on (WIREBENDER_EXPLORE), `/explore` and the page of every tag that has
// a listable board are listed too, first.
import { desc, eq } from 'drizzle-orm'
import { explorePath } from '#shared/explore'
import type { Db } from '../db'
import { boards, users } from '../db/schema'
import { exploreOn } from './exploreSettings'
import { LIST_QUIET_MS, listable, onListingsReset } from './listable'
import { tagUses } from './tags'

/** The sitemap protocol's limit for one file. Past it the boards changed longest ago are left out. */
export const MAX_SITEMAP_URLS = 50_000
/** How long one answer is reused: a board made private or trashed leaves the sitemap within this. */
export const SITEMAP_TTL_MS = 5 * 60_000
/** The quiet day of every listing (utils/listable.ts), under the name the sitemap has always used. */
export const SITEMAP_QUIET_MS = LIST_QUIET_MS

/** `changedAt`: when the board's head revision was made. */
export interface SitemapEntry { linkId: string, changedAt: number }
/** A page that is not a board's: its path, and the newest last change among the boards it shows. */
export interface SitemapPage { path: string, changedAt: number }

/**
 * The boards in the sitemap, newest change first: the listable ones (utils/listable.ts). One
 * query, read in order from `boards_listing_idx`; each board finds its owner by the users
 * table's primary key.
 */
export function sitemapEntries(db: Db, limit = MAX_SITEMAP_URLS, now = Date.now()): SitemapEntry[] {
  return db.select({ linkId: boards.linkId, changedAt: boards.changedAt })
    .from(boards)
    .innerJoin(users, eq(users.id, boards.ownerId))
    .where(listable(now))
    .orderBy(desc(boards.changedAt), desc(boards.id))
    .limit(limit)
    .all()
    // A listable row always has its last change (`changed_at <= ?` is part of the rule).
    .map(e => ({ linkId: e.linkId, changedAt: e.changedAt ?? 0 }))
}

/**
 * The browse pages worth a search result, when this server has them: `/explore` once any
 * board is listable, and each tag with at least one listable board. Most used tags first.
 */
export function sitemapPages(db: Db, now = Date.now(), env: Record<string, string | undefined> = process.env): SitemapPage[] {
  if (!exploreOn(env)) return []
  const newest = sitemapEntries(db, 1, now)[0]
  if (!newest) return []
  return [
    { path: explorePath({}), changedAt: newest.changedAt },
    ...tagUses(db, now).map(u => ({ path: explorePath({ tag: u.tag }), changedAt: u.changedAt }))
  ]
}

const xmlText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const urlXml = (loc: string, changedAt: number): string => `<url><loc>${xmlText(loc)}</loc><lastmod>${new Date(changedAt).toISOString()}</lastmod></url>`

/** `base` is `WIREBENDER_URL` without a trailing slash; a board's address is `<base>/b/<link id>`. Pages come first. */
export function sitemapXml(base: string, entries: readonly SitemapEntry[], pages: readonly SitemapPage[] = []): string {
  const urls = [
    ...pages.map(p => urlXml(`${base}${p.path}`, p.changedAt)),
    ...entries.map(e => urlXml(`${base}/b/${encodeURIComponent(e.linkId)}`, e.changedAt))
  ]
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n')
}

let kept: { key: string, at: number, xml: string } | null = null
onListingsReset(() => {
  kept = null
})

/** The sitemap, made at most once per SITEMAP_TTL_MS (kept in memory; a restart makes it again). */
export function sitemap(db: Db, base: string, now = Date.now(), env: Record<string, string | undefined> = process.env): string {
  const key = `${base}\n${exploreOn(env)}`
  if (kept && kept.key === key && now >= kept.at && now - kept.at < SITEMAP_TTL_MS) return kept.xml
  const pages = sitemapPages(db, now, env).slice(0, MAX_SITEMAP_URLS)
  kept = { key, at: now, xml: sitemapXml(base, sitemapEntries(db, MAX_SITEMAP_URLS - pages.length, now), pages) }
  return kept.xml
}

/** Tests only: forget the kept sitemap. */
export function resetSitemap(): void {
  kept = null
}
