// "Listable": the one rule for which boards a public listing may show (spec 2026-12-02 tags
// and explore). The sitemap, the browse page, the tag pages and the tag counts all filter with
// `listable()`, so they cannot drift apart.
//
// A listing never reads a board body. What it needs of a board is kept in columns of its row,
// written by everything that writes a board (`listingFacts`), and `boards.changed_at` is a copy
// of the head revision's time made in that revision's own transaction.
import { and, eq, isNull, lte, sql, type SQL } from 'drizzle-orm'
import { boardKind, boardLine, type BoardKind } from '../../core/boardSummary'
import type { BoardFile } from '../../core/schema'
import type { Db } from '../db'
import { boards, revisions, users } from '../db/schema'

/**
 * A board is listed only once its last change is this old: a draft still being worked on, or
 * an attempt given up after a few minutes, is not handed to search engines or shown in the
 * browse page while it is one. Every change starts the wait again. Only listings wait: the
 * board's own page is as indexable as before (owner, 2026-12-02).
 */
export const LIST_QUIET_MS = 24 * 60 * 60_000

/**
 * The terms a board's own row decides: the link gives View and has no password, the board is
 * not in the trash, the admin has not hidden it, and it has at least one part. Written with
 * its values in the text (no bound parameter) and in the words of `boards_listing_idx`
 * (server/db/schema.ts): SQLite reads a listing from that index only when the query repeats
 * the index's own terms.
 */
export const LISTABLE_ROW: SQL = sql`${boards.visibility} = 'view' and ${boards.passwordHash} is null and ${boards.trashedAt} is null and ${boards.hiddenAt} is null and ${boards.partCount} > 0`

/**
 * The whole rule, for a query that joins `users` on the board's owner: the row's terms, a last
 * change (the head revision's time) at least LIST_QUIET_MS before `now`, and an owner who is
 * neither suspended nor deleted (pending deletion included).
 */
export function listable(now: number): SQL {
  return and(LISTABLE_ROW, lte(boards.changedAt, now - LIST_QUIET_MS), isNull(users.deletedAt), isNull(users.suspendedAt))!
}

export interface ListingFacts { partCount: number, kind: BoardKind, boardLine: string }

/** What a listing shows of a board besides its name: written to its row with every save. */
export function listingFacts(board: BoardFile): ListingFacts {
  return { partCount: board.parts.length, kind: boardKind(board.board), boardLine: boardLine(board.board) }
}

/** The facts of a board as stored; a text that is no board (never expected) counts as having no parts, so it is not listed. */
function storedFacts(current: string): ListingFacts | { partCount: 0 } {
  try {
    return listingFacts(JSON.parse(current) as BoardFile)
  } catch {
    return { partCount: 0 }
  }
}

/**
 * Fill the listing columns of every board that has none (rows from before migration 0007),
 * from the stored board and its head revision, with the functions a save uses. Run at every
 * start, after the migrations; with nothing to fill it is one read. Returns how many it filled.
 */
export function backfillListing(db: Db): number {
  // A database opened with an older set of migrations (the tests do) has no such columns yet.
  if (!db.$client.prepare('select 1 from pragma_table_info(\'boards\') where name = \'part_count\'').get()) return 0
  const todo = db.select({ id: boards.id }).from(boards).where(isNull(boards.partCount)).all()
  if (todo.length === 0) return 0
  db.transaction((tx) => {
    for (const { id } of todo) {
      const row = tx.select({ current: boards.current, head: boards.head, createdAt: boards.createdAt }).from(boards).where(eq(boards.id, id)).get()
      if (!row) continue
      const head = tx.select({ createdAt: revisions.createdAt }).from(revisions).where(and(eq(revisions.boardId, id), eq(revisions.n, row.head))).get()
      tx.update(boards).set({ changedAt: head?.createdAt ?? row.createdAt, ...storedFacts(row.current) }).where(eq(boards.id, id)).run()
    }
  })
  return todo.length
}

const resets: (() => void)[] = []

/** A kept listing (the sitemap, the browse pages, the tag counts) says how to forget itself. */
export function onListingsReset(forget: () => void): void {
  resets.push(forget)
}

/** Forget every kept listing: after an admin's change, which must show at once; and in tests. */
export function resetListings(): void {
  for (const forget of resets) forget()
}
