// A board's tags and the admin's hidden switch (spec 2026-12-02 tags and explore). Tags are
// listing metadata, like visibility: rows of `board_tags`, never part of the board file, and
// a change makes no revision. The rule for what a tag is lives in core/tags.ts.
//
// Reserved tags (`featured`) are the admin's: only a signed-in admin (or the local user, who
// is the admin of a local server) adds or removes one, never a token or an assistant
// connection, in the spirit of what a token may never do (service spec §9).
import { and, count, eq, inArray, isNull, max } from 'drizzle-orm'
import { COMMON_TAGS, cleanTag, cleanTags, isReservedTag, MAX_TAG_LENGTH, RESERVED_TAGS } from '~core/tags'
import type { Db } from '../db'
import { boardTags, boards, users } from '../db/schema'
import { getBoardByLink, getBoardRow } from './boards'
import { listable, onListingsReset, resetListings } from './listable'
import type { Who } from './who'

/** A tags write is a short list: never read more than this. */
export const MAX_TAGS_BODY = 4096

type Reader = Pick<Db, 'select'>

/** A board's tags, sorted. */
export function tagsOf(db: Reader, boardId: string): string[] {
  return db.select({ tag: boardTags.tag }).from(boardTags).where(eq(boardTags.boardId, boardId)).all().map(r => r.tag).sort()
}

/** Replace a board's tags. */
export function writeTags(db: Db, boardId: string, tags: readonly string[]): void {
  db.transaction((tx) => {
    tx.delete(boardTags).where(eq(boardTags.boardId, boardId)).run()
    if (tags.length > 0) tx.insert(boardTags).values(tags.map(tag => ({ tag, boardId }))).run()
  })
}

/**
 * The `base` of a tags write (`PUT .../tags`): the list its sender last read, cleaned and
 * sorted as `tagsOf` gives it, so the two compare. Null when it is not a list of tags. No
 * count limit: it is a list the server gave out, reserved tags included.
 */
export function baseTags(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null
  const tags = input.map(cleanTag)
  return tags.every(t => t !== null) ? [...new Set(tags)].sort() : null
}

/** What a browser's tags write without `base` is told (428): the person sees it under the tag field of a tab opened before 0.4.3. */
export const TAGS_RELOAD = 'Reload the page: this tab\'s editor is out of date. Nothing was changed, and the board still has its tags.'

/**
 * Whether a tags write must say what it was made from (`base`): every write a browser sends.
 * A tab opened before the editor sent `base` keeps sending "the tags I was shown, plus one",
 * and it was shown none; the server cannot tell that from a list meant as a whole unless
 * the app's own writes always carry `base`. So a write by a browser without it is refused.
 *
 * A browser is: in public mode, a signed-in session (no token and no assistant connection,
 * both of which are `who.token`); in local mode, where a script on this computer has no
 * token either, a request that carries an `Origin` header (`fromPage`), which every browser
 * sends with a `PUT` and curl, the CLI and the stdio MCP server do not. A token, a
 * connection and a local script send a whole list on purpose and need no `base`.
 */
export function tagsNeedBase(who: Who, fromPage: boolean): boolean {
  if (who.kind === 'anonymous' || who.token) return false
  return who.kind === 'user' || fromPage
}

/**
 * Whether `who` may add or remove a reserved tag: an admin signed in (public mode) or the
 * local user (local mode), and never through a token or an assistant connection.
 */
export function mayReserve(who: Who): boolean {
  if (who.kind === 'anonymous' || who.token) return false
  return who.kind === 'local' || who.isAdmin
}

const quoted = (tags: readonly string[]): string => tags.map(t => `"${t}"`).join(', ')

export type JudgedTags = { ok: true, tags: string[] } | { ok: false, status: 403 | 422, body: { error: string } | { errors: string[] } }

/**
 * The tags a board has after its owner `who` sends the list `input`, given the tags it has
 * now (`current`; none for a new board). The list replaces the board's tags, except that
 * someone who may not set reserved tags neither adds nor removes one: a reserved tag already
 * on the board stays whether the list names it or not, and naming one the board does not
 * carry is refused (403) rather than dropped.
 */
export function judgeTags(who: Who, input: unknown, current: readonly string[]): JudgedTags {
  const c = cleanTags(input)
  if (!c.ok) return { ok: false, status: 422, body: { errors: c.errors } }
  if (mayReserve(who)) return c
  const added = c.tags.filter(t => isReservedTag(t) && !current.includes(t))
  if (added.length > 0) {
    const withToken = who.kind !== 'anonymous' && who.token !== undefined
    const error = withToken
      ? `The tag ${quoted(added)} is set by an admin in the app, never with a token or an assistant connection. Send the list without it.`
      : `Only an admin can set the tag ${quoted(added)}. Send the list without it.`
    return { ok: false, status: 403, body: { error } }
  }
  const kept = current.filter(isReservedTag)
  return { ok: true, tags: [...new Set([...c.tags.filter(t => !isReservedTag(t)), ...kept])].sort() }
}

// The admin: any board's reserved tags, and the hidden switch.

/** What the admin is shown of a board: `key` is the key they gave, never turned into the other kind. */
export interface AdminBoard { key: string, name: string, hidden: boolean, tags: string[] }

export type AdminBoardResult
  = | { status: 200, body: AdminBoard }
    | { status: 404, body: { error: string } }
    | { status: 422, body: { errors: string[] } }

const NOT_FOUND = { status: 404, body: { error: 'not found' } } as const

/** The board an admin names by its share link id or its board id. */
function boardByKey(db: Db, key: string) {
  return getBoardByLink(db, key) ?? getBoardRow(db, key) ?? null
}

function adminBoard(db: Db, key: string): AdminBoardResult {
  const row = boardByKey(db, key)
  if (!row) return NOT_FOUND
  return { status: 200, body: { key, name: row.name, hidden: row.hiddenAt !== null, tags: tagsOf(db, row.id) } }
}

/** `GET /api/admin/boards/:key`. */
export const getAdminBoard = adminBoard

/** The only keys `PATCH /api/admin/boards/:key` takes. */
const ADMIN_KEYS = ['hidden', 'tags']

/**
 * `PATCH /api/admin/boards/:key` `{ hidden?, tags? }`. `hidden` takes the board out of every
 * public listing, or puts it back; hiding again keeps the first date. `tags` is the reserved
 * tags the board should carry: it replaces those and leaves the owner's tags alone, and a tag
 * that is not reserved is refused (the owner's tags are the owner's). A change forgets every
 * kept listing, so it shows at once.
 */
export function patchAdminBoard(db: Db, key: string, body: unknown, now = Date.now()): AdminBoardResult {
  const row = boardByKey(db, key)
  if (!row) return NOT_FOUND
  const json = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : null
  if (!json) return { status: 422, body: { errors: ['the body must be a JSON object'] } }
  const errors = Object.keys(json).filter(k => !ADMIN_KEYS.includes(k)).map(k => `${k}: not something an admin can change on a board (hidden, tags)`)
  if (!ADMIN_KEYS.some(k => k in json)) errors.push('give hidden or tags')
  if ('hidden' in json && typeof json.hidden !== 'boolean') errors.push('hidden: must be true or false')
  let reserved: string[] | undefined
  if ('tags' in json) {
    const c = cleanTags(json.tags)
    if (!c.ok) errors.push(...c.errors)
    else if (c.tags.some(t => !isReservedTag(t))) errors.push(`tags: only the reserved tags are set here (${RESERVED_TAGS.join(', ')}); a board's other tags are its owner's`)
    else reserved = c.tags
  }
  if (errors.length > 0) return { status: 422, body: { errors } }
  db.transaction((tx) => {
    if (json.hidden === true) tx.update(boards).set({ hiddenAt: now }).where(and(eq(boards.id, row.id), isNull(boards.hiddenAt))).run()
    if (json.hidden === false) tx.update(boards).set({ hiddenAt: null }).where(eq(boards.id, row.id)).run()
    if (reserved) {
      tx.delete(boardTags).where(and(eq(boardTags.boardId, row.id), inArray(boardTags.tag, [...RESERVED_TAGS]))).run()
      if (reserved.length > 0) tx.insert(boardTags).values(reserved.map(tag => ({ tag, boardId: row.id }))).run()
    }
  })
  resetListings()
  return adminBoard(db, key)
}

// How much each tag is used, among listable boards only: a private, hidden or trashed board's
// tags are never counted.

export interface TagUse { tag: string, count: number, changedAt: number }

/** How long the counts are reused. */
export const TAG_COUNTS_TTL_MS = 60_000

let kept: { at: number, uses: TagUse[] } | null = null
onListingsReset(() => {
  kept = null
})

/**
 * Every tag (reserved ones aside) with at least one listable board: how many, and the newest last change among
 * them. Most used first. One grouped query, kept for TAG_COUNTS_TTL_MS.
 */
export function tagUses(db: Db, now = Date.now()): TagUse[] {
  if (kept && now >= kept.at && now - kept.at < TAG_COUNTS_TTL_MS) return kept.uses
  const uses = db.select({ tag: boardTags.tag, count: count(), changedAt: max(boards.changedAt) })
    .from(boardTags)
    .innerJoin(boards, eq(boards.id, boardTags.boardId))
    .innerJoin(users, eq(users.id, boards.ownerId))
    .where(listable(now))
    .groupBy(boardTags.tag)
    .all()
    // A reserved tag is not one to browse by: it has no page, no count and no sitemap entry.
    .filter(u => !isReservedTag(u.tag))
    .map(u => ({ tag: u.tag, count: u.count, changedAt: u.changedAt ?? 0 }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  kept = { at: now, uses }
  return uses
}

/** The most suggestions one answer holds. */
export const MAX_SUGGESTIONS = 12

export interface TagSuggestion { tag: string, count: number }

/**
 * `GET /api/tags?prefix=`: tags to offer `userId` in the editor, at most MAX_SUGGESTIONS.
 * First the tags most used among listable boards (`count`), then the asker's own tags (their
 * boards not in the trash, listable or not), then the built-in common ones; all matching
 * `prefix` as cleaned (none: everything). Reserved tags are never suggested.
 */
export function suggestTags(db: Db, userId: string, prefix: unknown, now = Date.now()): { tags: TagSuggestion[] } {
  const typed = typeof prefix === 'string' ? prefix.trim().toLowerCase().replace(/[\s_]+/g, '-').slice(0, MAX_TAG_LENGTH) : ''
  const matches = (tag: string) => tag.startsWith(typed) && !isReservedTag(tag)
  const mine = db.select({ tag: boardTags.tag, n: count() })
    .from(boardTags)
    .innerJoin(boards, eq(boards.id, boardTags.boardId))
    .where(and(eq(boards.ownerId, userId), isNull(boards.trashedAt)))
    .groupBy(boardTags.tag)
    .all()
  const rank = new Map<string, { count: number, mine: number }>()
  for (const u of tagUses(db, now)) if (matches(u.tag)) rank.set(u.tag, { count: u.count, mine: 0 })
  for (const m of mine) if (matches(m.tag)) rank.set(m.tag, { count: rank.get(m.tag)?.count ?? 0, mine: m.n })
  for (const tag of COMMON_TAGS) if (matches(tag) && !rank.has(tag)) rank.set(tag, { count: 0, mine: 0 })
  const tags = [...rank.entries()]
    .sort(([a, x], [b, y]) => y.count - x.count || y.mine - x.mine || a.localeCompare(b))
    .slice(0, MAX_SUGGESTIONS)
    .map(([tag, r]) => ({ tag, count: r.count }))
  return { tags }
}
