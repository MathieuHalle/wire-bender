import { randomUUID } from 'node:crypto'
import { and, desc, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { BoardFile } from '~core/schema'
import { summarize } from '#shared/summary'
import { sameItems, stable } from '#shared/yboard'
import type { Db } from '../db'
import { boardTags, boards, linkVisits, revisions, users, type BoardVisibility, type RevisionHow } from '../db/schema'
import { LIST_QUIET_MS, listingFacts, resetListings } from './listable'
import type { Who } from './who'

/** The largest board, as stored (compact JSON, defaults filled in), in bytes (spec §13); the live socket keeps to it too. */
export const MAX_BOARD_BYTES = 2_000_000
/**
 * The largest board write body (POST/PUT/PATCH) as sent. Larger than the board cap, so a
 * board's own download (pretty-printed, with defaults) imports again; the board inside is
 * then held to MAX_BOARD_BYTES.
 */
export const MAX_BODY_BYTES = 2 * MAX_BOARD_BYTES

/** A board's size as stored: its compact JSON. */
export const boardBytes = (board: BoardFile): number => Buffer.byteLength(JSON.stringify(board))

/** A board in the owner's list; `author` made its head revision. */
export interface BoardInfo {
  id: string
  name: string
  head: number
  createdAt: number
  updatedAt: number
  author: string
  visibility: BoardVisibility
  hasPassword: boolean
  trashedAt: number | null
  /** The board's tags (core/tags.ts), sorted. */
  tags: string[]
}

/**
 * A board in "Shared with me", as its visitor may see it now (utils/api.ts `listShared`):
 * reached by its link only, so it carries the link id, never the board id. `role` is what the
 * link gives this asker today, by the same decision as the board read; `locked` is a link
 * whose password this session has not entered: then `name` and `owner` are null, as the board
 * read would say nothing of the board either. `owner` is the owner's name as this visitor may
 * see it (utils/whoSees.ts), or null.
 */
export interface SharedInfo { key: string, name: string | null, owner: string | null, role: 'view' | 'edit' | 'locked', lastOpened: number }
export interface RevisionInfo { n: number, createdAt: number, author: string, how: RevisionHow, target: number | null, summary: string, imported: boolean }

/** A row's tags as one text, for a list query: `group_concat` of its `board_tags` rows (by `board_tags_board_idx`). */
export const TAGS_TEXT = sql<string | null>`(select group_concat(${boardTags.tag}, ' ') from ${boardTags} where ${boardTags.boardId} = ${boards.id})`

/** `TAGS_TEXT` as a sorted list. */
export const tagsFromText = (text: string | null): string[] => (text ? text.split(' ').sort() : [])

function withRevision(board: BoardFile, revision: number): BoardFile {
  return { ...board, revision }
}

export function getBoardRow(db: Db, id: string) {
  return db.select().from(boards).where(eq(boards.id, id)).get()
}

function revisionBoard(db: Db, id: string, n: number): BoardFile | null {
  const row = db.select({ board: revisions.board }).from(revisions).where(and(eq(revisions.boardId, id), eq(revisions.n, n))).get()
  return row ? withRevision(JSON.parse(row.board) as BoardFile, n) : null
}

/** A fork's revision 1: its summary, the board it was forked from and the link it came by (null by board id). */
export interface ForkOf { summary: string, forkedFrom: string, forkedFromLink: string | null }

/**
 * What a new board of `who`'s starts as (owner, 2026-12-03): private in a premium account,
 * "anyone with the link can view" in any other, which cannot have private boards. The flag is
 * the account's at this request (utils/who.ts reads the row every time), also for a token or
 * a connection. The local user's boards keep `view`: local mode has no sharing. Every path
 * that makes a board asks this, and nothing else decides: new, import, bundle import, fork
 * and duplicate (whatever the source's setting), an assistant's `create_board`.
 */
export const newBoardVisibility = (who: Who): BoardVisibility => who.kind === 'user' && who.isPremium ? 'private' : 'view'

/**
 * Insert a new board with revision 1, and its `tags` (already judged: utils/tags.ts) in the same transaction.
 * `visibility` is `newBoardVisibility(<who makes it>)`.
 */
export function createBoard(db: Db, board: BoardFile, how: 'create' | 'import' | 'fork', author: string, ownerId = 'local', authorId?: string | null, fork?: ForkOf, tokenId?: string | null, tags: readonly string[] = [], visibility: BoardVisibility = 'view'): { id: string, head: 1 } {
  const id = randomUUID()
  const now = Date.now()
  const stored = JSON.stringify(withRevision(board, 1))
  db.transaction((tx) => {
    tx.insert(boards).values({ id, name: board.name, createdAt: now, updatedAt: now, current: stored, head: 1, ownerId, linkId: randomUUID(), visibility, forkedFrom: fork?.forkedFrom ?? null, forkedFromLink: fork?.forkedFromLink ?? null, changedAt: now, ...listingFacts(board) }).run()
    tx.insert(revisions).values({ boardId: id, n: 1, createdAt: now, author, how, target: null, summary: fork?.summary ?? summarize(null, board), board: stored, authorId: authorId ?? null, tokenId: tokenId ?? null }).run()
    if (tags.length > 0) tx.insert(boardTags).values(tags.map(tag => ({ tag, boardId: id }))).run()
  })
  return { id, head: 1 }
}

export function getBoard(db: Db, id: string): { id: string, name: string, head: number, board: BoardFile } | null {
  const row = getBoardRow(db, id)
  if (!row) return null
  return { id: row.id, name: row.name, head: row.head, board: withRevision(JSON.parse(row.current) as BoardFile, row.head) }
}

/**
 * Store the current state only; makes no revision. A board left without a part is no longer
 * listable: the kept listings are forgotten, so it is out of them at once.
 *
 * A save of the board as it is already stored writes nothing: `updated_at` is the last time the
 * stored board changed, and the board list sorts by it. (A room saves as it empties, so a viewer
 * who only looked, or an API call that opened the room, used to move the board to the top.)
 */
export function saveCurrent(db: Db, id: string, board: BoardFile): void {
  const row = db.select({ current: boards.current, n: boards.partCount }).from(boards).where(eq(boards.id, id)).get()
  if (!row) return
  const text = JSON.stringify(board)
  if (row.current === text || sameStored(row.current, board)) return
  const facts = listingFacts(board)
  const emptied = facts.partCount === 0 && (row.n ?? 0) > 0
  db.update(boards).set({ current: text, updatedAt: Date.now(), ...facts }).where(eq(boards.id, id)).run()
  if (emptied) resetListings()
}

/** True when the stored text is `board`, whatever the order of its keys. */
function sameStored(stored: string, board: BoardFile): boolean {
  try {
    return stable(JSON.parse(stored)) === stable(board)
  } catch {
    return false
  }
}

/**
 * Append revision `head + 1` and make it the board's current state, in one transaction. A
 * change starts the board's quiet day again (utils/listable.ts): if it had passed, the board
 * may be in a kept listing, and those are forgotten so that it is out at once.
 */
export function commitRevision(db: Db, id: string, r: { board: BoardFile, author: string, how: string, target?: number, authorId?: string | null, tokenId?: string | null }): number {
  let wasQuiet = false
  const head = db.transaction((tx) => {
    const row = tx.select().from(boards).where(eq(boards.id, id)).get()
    if (!row) throw new Error(`no board ${id}`)
    const n = row.head + 1
    const now = Date.now()
    wasQuiet = row.changedAt !== null && row.changedAt <= now - LIST_QUIET_MS
    const stored = JSON.stringify(withRevision(r.board, n))
    const previous = revisionBoard(tx as unknown as Db, id, row.head)
    tx.insert(revisions).values({
      boardId: id, n, createdAt: now, author: r.author, how: r.how as RevisionHow, target: r.target ?? null,
      summary: summarize(previous, r.board), board: stored, authorId: r.authorId ?? null, tokenId: r.tokenId ?? null
    }).run()
    tx.update(boards).set({ current: stored, head: n, name: r.board.name, updatedAt: now, changedAt: now, ...listingFacts(r.board) }).where(eq(boards.id, id)).run()
    return n
  })
  if (wasQuiet) resetListings()
  return head
}

/** The board as it was before revision `n`, i.e. revision `n - 1`. */
export function boardBefore(db: Db, id: string, n: number): BoardFile {
  const board = revisionBoard(db, id, n - 1)
  if (!board) throw new Error(`no revision ${n - 1} on board ${id}`)
  return board
}

export function getBoardByLink(db: Db, linkId: string) {
  return db.select().from(boards).where(eq(boards.linkId, linkId)).get() ?? null
}

/** `ownerId`'s boards, newest change first: `mine` leaves out the trashed ones, `trash` lists only those. */
export function listBoards(db: Db, ownerId: string, which: 'mine' | 'trash'): BoardInfo[] {
  return db.select({
    id: boards.id, name: boards.name, head: boards.head, createdAt: boards.createdAt, updatedAt: boards.updatedAt, author: revisions.author,
    visibility: boards.visibility, hasPassword: sql<number>`${boards.passwordHash} is not null`, trashedAt: boards.trashedAt, tags: TAGS_TEXT
  })
    .from(boards)
    .innerJoin(revisions, and(eq(revisions.boardId, boards.id), eq(revisions.n, boards.head)))
    .where(and(eq(boards.ownerId, ownerId), which === 'mine' ? isNull(boards.trashedAt) : isNotNull(boards.trashedAt)))
    .orderBy(desc(boards.updatedAt)).all()
    .map(b => ({ ...b, hasPassword: b.hasPassword === 1, tags: tagsFromText(b.tags) }))
}

/** A visit behind "Shared with me": the link the board was opened by, and when. */
export interface SharedVisit { key: string, boardId: string, lastOpened: number }

/**
 * The boards `userId` opened by a link that is still the board's link, most recently opened
 * first: the candidates for "Shared with me". A visit keeps the link id it was made with, so a
 * regenerated link drops out; private and trashed boards and those of a deleted or suspended
 * account are left out here already. What each row may say, and whether it shows at all, is
 * decided per asker by the board access step (utils/api.ts `listShared`), never from the
 * board's setting alone.
 */
export function sharedVisits(db: Db, userId: string): SharedVisit[] {
  return db.select({ key: boards.linkId, boardId: boards.id, lastOpened: linkVisits.lastOpened })
    .from(linkVisits)
    .innerJoin(boards, and(eq(boards.id, linkVisits.boardId), eq(boards.linkId, linkVisits.linkId)))
    .innerJoin(users, eq(users.id, boards.ownerId))
    .where(and(eq(linkVisits.userId, userId), ne(boards.ownerId, userId), ne(boards.visibility, 'private'), isNull(boards.trashedAt), isNull(users.deletedAt), isNull(users.suspendedAt)))
    .orderBy(desc(linkVisits.lastOpened)).all()
}

/** A revision's author as the asker may see it (utils/whoSees.ts `authorsShown`); the stored text when no one says otherwise. */
export type AuthorShown = (r: { author: string, authorId: string | null }) => string

/**
 * Newest first, without the board JSON. `shown` maps each author for the asker, the one in an
 * undo's summary too. An undo or redo is summarised `undo of #N by <author
 * of #N>` (ruling R1), from that revision's stored author: the token or account that made it
 * may be gone since.
 */
export function listRevisions(db: Db, id: string, shown: AuthorShown = r => r.author): RevisionInfo[] {
  const list = db.select({
    n: revisions.n, createdAt: revisions.createdAt, author: revisions.author, authorId: revisions.authorId, how: revisions.how, target: revisions.target, summary: revisions.summary, imported: revisions.imported
  }).from(revisions).where(eq(revisions.boardId, id)).orderBy(desc(revisions.n)).all()
    .map(({ authorId, ...r }) => ({ ...r, author: shown({ author: r.author, authorId }), imported: r.imported === 1 }))
  const authorOf = new Map(list.map(r => [r.n, r.author]))
  return list.map(r => withUndoSummary(r, r.target === null ? undefined : authorOf.get(r.target)))
}

/** R1: an undo or redo of #N reads `undo of #N by <author of #N>`; anything else keeps its summary. */
function withUndoSummary<T extends Pick<RevisionInfo, 'how' | 'target' | 'summary'>>(r: T, targetAuthor: string | undefined): T {
  if ((r.how !== 'undo' && r.how !== 'redo') || r.target === null) return r
  return { ...r, summary: targetAuthor === undefined ? `${r.how} of #${r.target}` : `${r.how} of #${r.target} by ${targetAuthor}` }
}

/** The stored author of revision `n`, if it exists. */
function authorOfRevision(db: Db, id: string, n: number | null): string | undefined {
  if (n === null) return undefined
  return db.select({ author: revisions.author }).from(revisions).where(and(eq(revisions.boardId, id), eq(revisions.n, n))).get()?.author
}

export function getRevision(db: Db, id: string, n: number): (RevisionInfo & { board: BoardFile }) | null {
  const row = db.select().from(revisions).where(and(eq(revisions.boardId, id), eq(revisions.n, n))).get()
  if (!row) return null
  const info = withUndoSummary({ n: row.n, createdAt: row.createdAt, author: row.author, how: row.how, target: row.target, summary: row.summary, imported: row.imported === 1 }, authorOfRevision(db, id, row.target))
  return { ...info, board: withRevision(JSON.parse(row.board) as BoardFile, row.n) }
}

/** If `current` differs from the head revision's board, commit it as a `recovered` revision. */
export function recover(db: Db, id: string): number | null {
  const row = getBoardRow(db, id)
  if (!row) return null
  const head = revisionBoard(db, id, row.head)
  const current = withRevision(JSON.parse(row.current) as BoardFile, row.head)
  if (head && sameItems(head, current)) return null
  return commitRevision(db, id, { board: current, author: 'Recovered', how: 'recovered' })
}
