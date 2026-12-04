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
// The server's start page (`/`) is always listed, first: the file is never an empty list.
// With the browse page on (WIREBENDER_EXPLORE), `/explore` and the page of every tag that has
// a listable board follow. Then the public pages an app that extends this one names in its
// app config (`wirebender.sitemap`: its landing, terms, guides), then the boards.
import { desc, eq } from 'drizzle-orm'
import { normalPath } from '#shared/dashboard'
import { explorePath } from '#shared/explore'
import { isSitePath } from '#shared/sitePath'
import type { Db } from '../db'
import { boards, users } from '../db/schema'
import { exploreOn } from './exploreSettings'
import { LIST_QUIET_MS, listable, onListingsReset } from './listable'
import { ROBOTS_DISALLOW } from './robots'
import { tagUses } from './tags'

/** The sitemap protocol's limit for one file. Past it the boards changed longest ago are left out. */
export const MAX_SITEMAP_URLS = 50_000
/** How long one answer is reused: a board made private or trashed leaves the sitemap within this. */
export const SITEMAP_TTL_MS = 5 * 60_000
/** The quiet day of every listing (utils/listable.ts), under the name the sitemap has always used. */
export const SITEMAP_QUIET_MS = LIST_QUIET_MS

/** `changedAt`: when the board's head revision was made. */
export interface SitemapEntry { linkId: string, changedAt: number }
/** A page that is not a board's: its path, and the newest last change among the boards it shows (none: no `lastmod`). */
export interface SitemapPage { path: string, changedAt?: number }
/** At most this many configured pages (`wirebender.sitemap`) are listed. */
export const MAX_SITEMAP_EXTRA = 1000

/** What a listed path is made of, once normal: letters, digits, `-`, `_`, `.`, `~` and `/`. */
const PLAIN_PATH = /^\/[a-z0-9\-_.~/]*$/
/**
 * Prefixes that are this app's own and never an extending app's page to list: what
 * robots.txt keeps crawlers out of (the API, sign-in, the dashboard), the boards' pages
 * (`/b/`: the listable ones are listed by the server, by its rule alone), the browse pages
 * (`/explore`: listed by the server when it has them, a 404 when it has not), and the
 * framework's own paths.
 */
const OWN_PREFIXES = [...ROBOTS_DISALLOW.map(p => p.replace(/\/$/, '')), '/b', '/explore']
const isOwn = (path: string): boolean => path.startsWith('/_') || OWN_PREFIXES.some(p => path === p || path.startsWith(`${p}/`))

/**
 * The paths in a configured list (`appConfig.wirebender.sitemap`) that can be listed, in
 * order, each once. The list comes from configuration, so nothing about it is trusted
 * (as the sidebar's entries, app/utils/nav.ts `navLinks`): anything that is not a list is
 * no paths. A path is read as the app's router reads it (shared/dashboard.ts `normalPath`:
 * percent-escapes decoded, lower case, one slash at a time, none at the end) and listed in
 * that form, so two spellings of a page are one entry. Left out, without an error:
 * - what is not a same-site path (`//host`, an `https:` address, a backslash, a space);
 * - a path with a query or a fragment, a `.` or `..` segment, or any character outside
 *   letters, digits, `-`, `_`, `.`, `~` and `/` once decoded (`<`, `&`, a space, another script);
 * - a path under one of this app's own prefixes (`OWN_PREFIXES`): `/api`, `/boards`,
 *   `/settings`, `/b/…`, `/explore…` and the like.
 * Never throws.
 */
export function sitemapExtra(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const item of raw as unknown[]) {
    if (out.size >= MAX_SITEMAP_EXTRA) break
    if (!isSitePath(item) || /[?#]/.test(item)) continue
    const path = normalPath(item)
    if (!PLAIN_PATH.test(path) || path.split('/').some(seg => seg === '.' || seg === '..') || isOwn(path)) continue
    out.add(path)
  }
  return [...out]
}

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
 * The pages that are not a board's: the start page, always; when this server has the browse
 * page, `/explore` (with no board to show too: the page says so) and each tag with at least
 * one listable board, most used first; then the configured pages (`extra`, already checked
 * by `sitemapExtra`) that are not listed already.
 */
export function sitemapPages(db: Db, now = Date.now(), env: Record<string, string | undefined> = process.env, extra: readonly string[] = []): SitemapPage[] {
  const pages: SitemapPage[] = [{ path: '/' }]
  if (exploreOn(env)) {
    const newest = sitemapEntries(db, 1, now)[0]
    pages.push({ path: explorePath({}), ...(newest ? { changedAt: newest.changedAt } : {}) })
    pages.push(...tagUses(db, now).map(u => ({ path: explorePath({ tag: u.tag }), changedAt: u.changedAt })))
  }
  const listed = new Set(pages.map(p => p.path))
  for (const path of extra) if (!listed.has(path)) pages.push({ path })
  return pages
}

const xmlText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

const urlXml = (loc: string, changedAt?: number): string =>
  `<url><loc>${xmlText(loc)}</loc>${changedAt === undefined ? '' : `<lastmod>${new Date(changedAt).toISOString()}</lastmod>`}</url>`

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

/**
 * The sitemap, made at most once per SITEMAP_TTL_MS (kept in memory; a restart makes it again).
 * `extra` is the configured list as given (`appConfig.wirebender.sitemap`), unchecked.
 */
export function sitemap(db: Db, base: string, now = Date.now(), env: Record<string, string | undefined> = process.env, extra?: unknown): string {
  const paths = sitemapExtra(extra)
  const key = `${base}\n${exploreOn(env)}\n${paths.join('\n')}`
  if (kept && kept.key === key && now >= kept.at && now - kept.at < SITEMAP_TTL_MS) return kept.xml
  const pages = sitemapPages(db, now, env, paths).slice(0, MAX_SITEMAP_URLS)
  kept = { key, at: now, xml: sitemapXml(base, sitemapEntries(db, MAX_SITEMAP_URLS - pages.length, now), pages) }
  return kept.xml
}

/** Tests only: forget the kept sitemap. */
export function resetSitemap(): void {
  kept = null
}
