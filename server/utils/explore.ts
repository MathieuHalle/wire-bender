// The public browse page (spec 2026-12-02 tags and explore): `/explore` shows the boards an
// admin featured, then the most recent ones; `/explore/tag/<tag>` the boards with one tag.
// Anyone may read it, signed in or not, so it is kept cheap: a page is one or two queries that
// read rows in order from an index and never a board body, and its answer is reused for a
// minute. Which boards may show is `listable()` (utils/listable.ts), the sitemap's rule.
//
// A card is made from five columns of the board's row and its tags. The owner, the board id
// and anything of the board's body never leave the database here; the link is the board's
// link id, and only rows whose link gives View are read, so a card cannot hold a link that edits.
import { and, desc, eq, sql } from 'drizzle-orm'
import { BOARD_KINDS, type BoardKind } from '~core/boardSummary'
import { FEATURED_TAG, cleanTag, isReservedTag } from '~core/tags'
import { explorePath, type ExploreAsk, type ExploreCard, type ExploreData } from '#shared/explore'
import type { Db } from '../db'
import { boardTags, boards, users } from '../db/schema'
import { TAGS_TEXT, tagsFromText } from './boards'
import { listable, onListingsReset } from './listable'
import { tagUses } from './tags'

/** Boards a page (the "Recent" section, or a tag's page). */
export const PAGE_SIZE = 24
/** Featured boards shown, on the first page of `/explore`. With PAGE_SIZE: at most 30 pictures a page. */
export const FEATURED_MAX = 6
/** The last page number answered: paging never skips more than (MAX_PAGE - 1) × PAGE_SIZE rows. */
export const MAX_PAGE = 50
/** Tags offered in the filter. */
export const POPULAR_TAGS = 16
/** How long one page's answer is reused. */
export const EXPLORE_TTL_MS = 60_000
/** Answers kept; past it they are all dropped (addresses are cheap to invent). */
export const MAX_KEPT = 500

/** A page to show, an address to go to instead (`redirect`), or neither: no such page. */
export type Asked = { ok: true, ask: ExploreAsk } | { ok: false, redirect?: string }

const MISSING: Asked = { ok: false }

/** A query value as text; the first one when it was given several times. */
function one(v: unknown): string | undefined {
  const x: unknown = Array.isArray(v) ? v[0] : v
  return x === undefined || x === null ? undefined : String(x)
}

/**
 * What an address asks for. `tag` is the tag in the path (null on `/explore`), `query` its
 * query. Anything that is not a page (a type that is none, a page number out of range, a tag
 * that cannot be one) is missing; a tag not in its clean form, and `/explore?tag=x`, name
 * the address to go to instead.
 */
export function exploreAsk(tag: string | null, query: Record<string, unknown>): Asked {
  const rawType = one(query.type)
  const rawPage = one(query.page)
  const type = rawType === undefined || rawType === '' ? null : (BOARD_KINDS as readonly string[]).includes(rawType) ? rawType as BoardKind : undefined
  const page = rawPage === undefined || rawPage === '' ? 1 : /^[1-9]\d{0,3}$/.test(rawPage) ? Number(rawPage) : 0
  if (type === undefined || page < 1 || page > MAX_PAGE) return MISSING
  const asked = tag ?? one(query.tag) ?? null
  if (asked === null || asked === '') return { ok: true, ask: { tag: null, type, page } }
  const clean = cleanTag(asked)
  // A reserved tag has no page: the featured boards are the first section of `/explore`.
  if (clean === null || isReservedTag(clean)) return MISSING
  if (tag === null || clean !== tag) return { ok: false, redirect: explorePath({ tag: clean, type, page }) }
  return { ok: true, ask: { tag: clean, type, page } }
}

/** The tag in the path of a tag's page, the empty string for `/explore` itself, or null for any other path. */
export function explorePageTag(method: string, path: string): string | null {
  if (method !== 'GET' && method !== 'HEAD') return null
  const pathname = path.split(/[?#]/)[0]!
  if (/^\/explore\/?$/.test(pathname)) return ''
  const m = /^\/explore\/tag\/([^/]+)\/?$/.exec(pathname)
  if (!m) return null
  try {
    return decodeURIComponent(m[1]!)
  } catch {
    return null
  }
}

const FIELDS = {
  linkId: boards.linkId, name: boards.name, head: boards.head, kind: boards.kind, boardLine: boards.boardLine, partCount: boards.partCount, tags: TAGS_TEXT
}

interface Pick { tag?: string, type: BoardKind | null, without?: string, limit: number, offset: number }

/**
 * Listable boards, newest change first, then by board id (never shown) so the order is
 * stable. With `tag`: the boards with that tag, found from the tag's rows. Without: read in
 * order from `boards_listing_idx`. `without` leaves out the boards that carry that tag.
 */
export function listedBoards(db: Db, now: number, p: Pick) {
  const where = and(
    listable(now),
    p.tag === undefined ? undefined : eq(boardTags.tag, p.tag),
    p.type === null ? undefined : eq(boards.kind, p.type),
    p.without === undefined ? undefined : sql`not exists (select 1 from board_tags x where x.tag = ${p.without} and x.board_id = ${boards.id})`
  )
  const from = p.tag === undefined
    ? db.select(FIELDS).from(boards).$dynamic()
    : db.select(FIELDS).from(boardTags).innerJoin(boards, eq(boards.id, boardTags.boardId)).$dynamic()
  return from.innerJoin(users, eq(users.id, boards.ownerId)).where(where).orderBy(desc(boards.changedAt), desc(boards.id)).limit(p.limit).offset(p.offset)
}

type Row = ReturnType<ReturnType<typeof listedBoards>['all']>[number]

function card(r: Row): ExploreCard {
  const key = encodeURIComponent(r.linkId)
  const all = tagsFromText(r.tags)
  // A reserved tag is said by `featured`, never shown as a tag: it has no page to link to.
  const tags = all.filter(t => !isReservedTag(t))
  return {
    path: `/b/${key}`,
    name: r.name,
    boardLine: r.boardLine ?? '',
    kind: r.kind ?? 'perfboard',
    partCount: r.partCount ?? 0,
    tags,
    // `v` only makes a changed board a new address for whoever cached the old picture.
    image: `/api/boards/${key}/preview.png?v=${r.head}`,
    featured: all.includes(FEATURED_TAG)
  }
}

/** The page `ask` names, read from the database. */
export function explorePage(db: Db, ask: ExploreAsk, base: string, report: string | null, now = Date.now()): ExploreData {
  // A reserved tag has no page (exploreAsk says so first; held here too).
  if (ask.tag !== null && isReservedTag(ask.tag)) return { kind: 'missing' }
  const offset = (ask.page - 1) * PAGE_SIZE
  // One more than a page shows: whether there is a next page, without counting.
  const rows = listedBoards(db, now, ask.tag === null
    ? { type: ask.type, without: FEATURED_TAG, limit: PAGE_SIZE + 1, offset }
    : { tag: ask.tag, type: ask.type, limit: PAGE_SIZE + 1, offset }).all()
  // A page past the last one is no page.
  if (rows.length === 0 && ask.page > 1) return { kind: 'missing' }
  const uses = tagUses(db, now)
  // A tag no listable board carries still has a page: an empty one, `noindex` (shared/explore.ts
  // `exploreHead`) and never in the sitemap. Every new board's tags link here for its first
  // day. Only listable boards are read, so the page is the same whether no board has the tag
  // or only boards that are not listable do: it reveals nothing.
  const featured = ask.tag === null && ask.page === 1
    ? listedBoards(db, now, { tag: FEATURED_TAG, type: ask.type, limit: FEATURED_MAX, offset: 0 }).all()
    : []
  return {
    kind: 'page',
    ...ask,
    featured: featured.map(card),
    boards: rows.slice(0, PAGE_SIZE).map(card),
    next: rows.length > PAGE_SIZE,
    tags: uses.slice(0, POPULAR_TAGS).map(u => ({ tag: u.tag, count: u.count })),
    base,
    report
  }
}

const kept = new Map<string, { at: number, data: ExploreData }>()
onListingsReset(() => kept.clear())

/** `explorePage`, made at most once per EXPLORE_TTL_MS for each (tag, type, page). */
export function explore(db: Db, ask: ExploreAsk, base: string, report: string | null, now = Date.now()): ExploreData {
  const key = `${ask.tag ?? ''}\n${ask.type ?? ''}\n${ask.page}\n${base}\n${report ?? ''}`
  const hit = kept.get(key)
  if (hit && now >= hit.at && now - hit.at < EXPLORE_TTL_MS) return hit.data
  if (kept.size >= MAX_KEPT) kept.clear()
  const data = explorePage(db, ask, base, report, now)
  kept.set(key, { at: now, data })
  return data
}

/** Tests only: how many answers are kept. */
export const keptPages = (): number => kept.size
