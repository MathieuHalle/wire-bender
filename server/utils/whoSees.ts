// Which of an account's names someone is shown (spec 2026-12-03 display name). The rule is
// `nameShown` in shared/displayName.ts; this file feeds it from the database, for every
// surface that says who owns a board, who changed it or who is on it. No route reads
// `users.name` for someone else's eyes on its own: it asks here.
//
// Collaborators (the account itself, the board's owner, a signed-in visitor on its edit
// link) see the account name, and a revision's author as it was stored. Everyone else sees
// the display name, or a neutral word; never an avatar, a token's or a connection's name.
import { eq } from 'drizzle-orm'
import { NEUTRAL_AUTHOR, NEUTRAL_OWNER, NEUTRAL_PEER, NEUTRAL_TOKEN, nameShown, type NameViewer } from '#shared/displayName'
import type { Db } from '../db'
import { users } from '../db/schema'
import { allows, type Role } from './boardAccess'
import { getBoardRow } from './boards'
import type { Presence } from './rooms'
import type { Who } from './who'

export type { NameViewer }

/** Someone who may only view: signed out, a crawler, the server-rendered page. */
export const PUBLIC_VIEWER: NameViewer = { userId: null, canEdit: false }

/** `who`, with `role` on a board, as a viewer of names there. */
export function viewerOf(who: Who, role: Role): NameViewer {
  return { userId: who.kind === 'anonymous' ? null : who.userId, canEdit: allows(role, 'edit') }
}

/**
 * The name `viewer` sees for the account `accountId`, or null: nothing to show (no such
 * account, or no display name). A deleted or suspended account has no display name to show.
 */
export function accountNameShown(db: Db, viewer: NameViewer, accountId: string): string | null {
  const row = db.select({ id: users.id, name: users.name, displayName: users.displayName, deletedAt: users.deletedAt, suspendedAt: users.suspendedAt })
    .from(users).where(eq(users.id, accountId)).get()
  if (!row) return null
  const active = row.deletedAt === null && row.suspendedAt === null
  return nameShown(viewer, { id: row.id, name: row.name, displayName: active ? row.displayName : null })
}

/** A board's owner as `viewer` may see them: `{ name }`, or null for nothing. */
export function ownerShown(db: Db, viewer: NameViewer, boardId: string): { name: string } | null {
  const ownerId = getBoardRow(db, boardId)?.ownerId
  const name = ownerId === undefined ? null : accountNameShown(db, viewer, ownerId)
  return name === null ? null : { name }
}

/** What a revision stores of its author: the text written then, and the account, if one. */
export interface StoredAuthor { author: string, authorId: string | null }

/**
 * The author of a revision of board `boardId`, as `viewer` may see it. A collaborator, and
 * the author themself, get the stored text. Anyone else gets the author account's display
 * name; without one, or with no account to tie the revision to (an imported revision,
 * several accounts at once, a deleted account, the local user), a neutral word. A token's or a
 * connection's name is in the stored text only.
 *
 * Answers a function to map a whole list with: an account is read once.
 */
export function authorsShown(db: Db, viewer: NameViewer, boardId: string): (r: StoredAuthor) => string {
  if (viewer.canEdit) return r => r.author
  const ownerId = getBoardRow(db, boardId)?.ownerId
  const names = new Map<string, string | null>()
  return (r) => {
    if (r.authorId === null) return NEUTRAL_AUTHOR
    if (r.authorId === viewer.userId) return r.author
    if (!names.has(r.authorId)) names.set(r.authorId, accountNameShown(db, viewer, r.authorId))
    return names.get(r.authorId) ?? (r.authorId === ownerId ? NEUTRAL_OWNER : NEUTRAL_AUTHOR)
  }
}

/**
 * Who `who` is in a board's presence for a peer that may only view: the display name or
 * `Guest`, never an avatar; a token or a connection is `A script or assistant`, never its name.
 */
export function publicPresenceOf(db: Db, who: Who): Presence {
  if (who.kind !== 'anonymous' && who.token) return { name: NEUTRAL_TOKEN, kind: 'token' }
  if (who.kind !== 'user') return { name: NEUTRAL_PEER }
  return { name: accountNameShown(db, PUBLIC_VIEWER, who.userId) ?? NEUTRAL_PEER }
}
