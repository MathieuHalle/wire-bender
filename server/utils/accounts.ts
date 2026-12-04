// Accounts (spec §4): a user signs in with GitHub or Google. An identity (provider and
// the provider's id for that person) belongs to one user. A new identity makes a new user,
// unless it is linked from a signed-in session: it is never joined to an account by email
// or name (Review Focus 4).
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { and, count, desc, eq, isNull, ne } from 'drizzle-orm'
import type { SessionEnded } from '#shared/dashboard'
import { judgeDisplayName } from '#shared/displayName'
import type { Db } from '../db'
import { IDENTITY_PROVIDERS, boards, identities, oauthGrants, setup, tokens, users } from '../db/schema'
import { contactEmailSetting, exploreSetting, reportEmailSetting } from './exploreSettings'
import { accountLimits, type AccountLimits } from './limits'
import { resetListings } from './listable'
import type { Mode } from './mode'
import { accountPresenceChanged, kickAccount, kickLinkPeers } from './rooms'
import { tokensRevoked } from './tokenEvents'
import type { SessionState } from './who'

export type Provider = typeof IDENTITY_PROVIDERS[number]

/** The ids of a user's personal API tokens and of their connections (approved assistants): all stop with the account. */
export const userTokenIds = (db: Db, userId: string): string[] => [
  ...db.select({ id: tokens.id }).from(tokens).where(eq(tokens.userId, userId)).all().map(t => t.id),
  ...db.select({ id: oauthGrants.id }).from(oauthGrants).where(eq(oauthGrants.userId, userId)).all().map(g => g.id)
]

export const PROVIDERS: readonly Provider[] = IDENTITY_PROVIDERS

/** What a provider tells us about the person: its own id for them, a name, maybe an avatar. */
export interface Profile { id: string, name: string, avatar?: string }

/**
 * `deleted`: the account is deleted but not yet purged; the session may only reach
 * /account to restore it or sign out (ruling R1).
 */
export type SignInResult = { ok: true, userId: string, deleted?: true } | { ok: false, reason: 'suspended' | 'taken' | 'gone' }

export const MAX_NAME = 60
const PLACEHOLDER_NAME = 'New user'

/**
 * A name's code points with what can't be shown dropped: control and format characters
 * (zero-width, bidi overrides), line and paragraph separators, lone surrogates. Trimmed.
 * Lengths are counted in these code points, so an emoji counts once.
 */
function nameCodePoints(name: string): string[] {
  return [...name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, '').trim()]
}

/** A display name, cleaned; null unless 1 to 60 code points. */
export function cleanName(name: unknown): string | null {
  if (typeof name !== 'string') return null
  const points = nameCodePoints(name)
  return points.length >= 1 && points.length <= MAX_NAME ? points.join('') : null
}

/** A provider's name as a display name: cleaned, cut to 60 code points, or a placeholder. Always one `cleanName` accepts. */
function nameFromProvider(name: string): string {
  return cleanName(nameCodePoints(name).slice(0, MAX_NAME).join('')) ?? PLACEHOLDER_NAME
}

/** Only an https avatar URL is kept. */
function avatarUrl(avatar: string | undefined): string | null {
  if (!avatar) return null
  try {
    return new URL(avatar).protocol === 'https:' ? avatar : null
  } catch {
    return null
  }
}

function userRow(db: Pick<Db, 'select'>, id: string) {
  return db.select().from(users).where(eq(users.id, id)).get()
}

/**
 * Sign in with a provider's profile; `current` is the signed-in user, if any (linking).
 * A known identity gives its user; an unknown one is linked to `current`, or makes a new
 * user when signed out. An identity of another user can't be linked (`taken`).
 */
export function signIn(db: Db, provider: Provider, profile: Profile, current?: string, now = Date.now()): SignInResult {
  return db.transaction((tx) => {
    const known = tx.select().from(identities)
      .where(and(eq(identities.provider, provider), eq(identities.providerId, profile.id))).get()
    if (known) {
      if (current !== undefined && current !== known.userId) return { ok: false, reason: 'taken' }
      const user = userRow(tx, known.userId)
      // An identity whose user is gone (never expected: purge removes both) signs in as no one.
      if (!user) return { ok: false, reason: 'gone' }
      if (user.suspendedAt !== null) return { ok: false, reason: 'suspended' }
      if (user.deletedAt !== null) return { ok: true, userId: user.id, deleted: true }
      return { ok: true, userId: user.id }
    }
    if (current !== undefined) {
      const user = userRow(tx, current)
      if (!user) return { ok: false, reason: 'gone' }
      if (user.suspendedAt !== null) return { ok: false, reason: 'suspended' }
      if (user.deletedAt !== null) return { ok: true, userId: user.id, deleted: true }
      tx.insert(identities).values({ provider, providerId: profile.id, userId: current }).run()
      return { ok: true, userId: current }
    }
    const id = randomUUID()
    tx.insert(users).values({ id, name: nameFromProvider(profile.name), avatar: avatarUrl(profile.avatar), createdAt: now }).run()
    tx.insert(identities).values({ provider, providerId: profile.id, userId: id }).run()
    return { ok: true, userId: id }
  })
}

/** The providers a user has linked, in a fixed order. */
export function providersOf(db: Db, userId: string): Provider[] {
  const linked = new Set(db.select({ provider: identities.provider }).from(identities).where(eq(identities.userId, userId)).all().map(r => r.provider))
  return PROVIDERS.filter(p => linked.has(p))
}

export interface Me {
  id: string
  /** The account name (from the sign-in provider unless renamed): shown to collaborators only. */
  name: string
  /** The public display name the person chose, or null: what a view-only visitor is shown. */
  displayName: string | null
  avatar: string | null
  isAdmin: boolean
  isPremium: boolean
  providers: Provider[]
  deletedAt: number | null
  /** The only active admin (R13): they may not delete their account. */
  isOnlyAdmin: boolean
}

/** A user as `GET /api/me` shows them; null if there is no such user. */
export function me(db: Db, userId: string): Me | null {
  const row = userRow(db, userId)
  if (!row) return null
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName,
    avatar: row.avatar,
    isAdmin: row.isAdmin === 1,
    isPremium: row.isPremium === 1,
    providers: providersOf(db, row.id),
    deletedAt: row.deletedAt,
    isOnlyAdmin: isOnlyAdmin(db, row.id)
  }
}

/** Sets a user's display name; false (nothing changed) if the name is not 1 to 60 usable chars. */
export function rename(db: Db, userId: string, name: unknown): boolean {
  const clean = cleanName(name)
  if (clean === null) return false
  return db.update(users).set({ name: clean }).where(eq(users.id, userId)).run().changes === 1
}

/**
 * `PATCH /api/me` `{ name?, displayName? }`: the account name (1 to 60 characters) and the
 * public display name (shared/displayName.ts `judgeDisplayName`; null or empty for none).
 * All or nothing: the errors of every field sent, or both written. A body with neither is
 * an error. (Never with a token: the route and the middleware's deny-list refuse one.)
 */
export function patchMe(db: Db, userId: string, body: unknown): { ok: true } | { ok: false, errors: string[] } {
  const json = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {}
  const errors: string[] = []
  const set: Partial<typeof users.$inferInsert> = {}
  if ('name' in json) {
    const name = cleanName(json.name)
    if (name === null) errors.push(`name: must be 1 to ${MAX_NAME} characters`)
    else set.name = name
  }
  if ('displayName' in json) {
    const judged = judgeDisplayName(json.displayName)
    if (!judged.ok) errors.push(judged.error)
    else set.displayName = judged.name
  }
  if (errors.length === 0 && Object.keys(set).length === 0) errors.push(`name: must be 1 to ${MAX_NAME} characters`)
  if (errors.length > 0) return { ok: false, errors }
  const before = 'displayName' in set ? userRow(db, userId)?.displayName : undefined
  if (db.update(users).set(set).where(eq(users.id, userId)).run().changes !== 1) return { ok: false, errors: ['no such account'] }
  // A display name set, changed or cleared: the account's live peers join again, so no one who may only view keeps the old one.
  if ('displayName' in set && before !== set.displayName) accountPresenceChanged(userId)
  return { ok: true }
}

export interface MeBody {
  mode: Mode
  user: Me | null
  /** Where the account stands against the server's limits (boards, storage); null when no one is signed in. */
  limits: AccountLimits | null
  /** The providers one can sign in with here (none in local mode: there is nothing to sign in to). */
  providers: Provider[]
  /** This server has the public browse page (`/explore`): the app shows its links. */
  explore: boolean
  /** Where "Report this board" writes to; null for no link. */
  reportEmail: string | null
  /** Where to write to whoever runs this server; null for none. */
  contactEmail: string | null
  /**
   * This public server has no admin yet: `/setup` takes the setup code from its log. False once
   * an admin exists (the page then says setup is done and offers no form) and in local mode.
   * It says that there is an admin, as `POST /api/setup`'s 410 does, never who.
   */
  setupOpen: boolean
  /** Present when this browser's session ended because its account was suspended. */
  ended?: SessionEnded
}

/** `GET /api/me`: the mode, who is signed in (a pendingDeletion session too, with deletedAt), their limits, and the sign-in providers. */
export function meBody(db: Db, mode: Mode, state: SessionState, configured: Provider[], env: Record<string, string | undefined> = process.env): MeBody {
  const id = state.who.kind !== 'anonymous' ? state.who.userId : state.pendingDeletion ? state.account?.id : undefined
  const user = id === undefined ? null : me(db, id)
  return { mode, user, limits: user ? accountLimits(db, state, env) : null, providers: mode === 'public' ? configured : [], explore: mode === 'public' && exploreSetting(env), reportEmail: mode === 'public' ? reportEmailSetting(env) : null, contactEmail: mode === 'public' ? contactEmailSetting(env) : null, setupOpen: mode === 'public' && !setupDone(db), ...(mode === 'public' && state.ended ? { ended: state.ended } : {}) }
}

// The first admin (spec §3). A public server with no admin makes a new setup code at every
// start and logs it; only its sha256 is stored. Whoever enters it and then signs in (or is
// signed in already: ruling R9) becomes admin and premium, and takes over the local user's
// boards with their history. The local user is admin too, but never counts here: it can't
// sign in in public mode.
//
// Wrong-code counters live in memory; a restart drops them.

export const SETUP_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
const SETUP_LENGTH = 12

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/** A code as typed, compared without its dashes (and spaces), in capitals. */
const normalCode = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase()

/** True once an admin exists (anyone but the local user) or the setup was finished. */
export function setupDone(db: Pick<Db, 'select'>): boolean {
  if (db.select({ doneAt: setup.doneAt }).from(setup).all().some(r => r.doneAt !== null)) return true
  return db.select({ id: users.id }).from(users).where(and(eq(users.isAdmin, 1), ne(users.id, 'local'))).get() !== undefined
}

/** A new setup code, `XXXX-XXXX-XXXX`; its sha256 replaces the last one's, which stops working. */
export function newSetupCode(db: Db): string {
  let raw = ''
  for (let i = 0; i < SETUP_LENGTH; i++) raw += SETUP_ALPHABET[randomInt(SETUP_ALPHABET.length)]
  const codeHash = sha256(raw)
  db.transaction((tx) => {
    if (tx.update(setup).set({ codeHash }).run().changes === 0) tx.insert(setup).values({ codeHash, doneAt: null }).run()
  })
  return raw.match(/.{4}/g)!.join('-')
}

/**
 * At start: in public mode with no admin, a new code and the line to log it with
 * (`base` is WIREBENDER_URL). Null otherwise, and then no code is made.
 */
export function setupNotice(db: Db, mode: Mode, base: string | null): string | null {
  if (mode !== 'public' || base === null || setupDone(db)) return null
  return `[wirebender] setup code: ${newSetupCode(db)} — enter it at ${base.replace(/\/+$/, '')}/setup`
}

/** Wrong setup codes per address in SETUP_WINDOW_MS before 429 (Global Constraints). */
export const MAX_WRONG_SETUP = 5
export const SETUP_WINDOW_MS = 10 * 60_000
/** Past this many counters, expired ones are swept. */
const SWEEP_AT = 10_000
const wrongSetup = new Map<string, { count: number, since: number }>()

/** Tests only: forget the wrong-code counters. */
export function resetSetupTries(): void {
  wrongSetup.clear()
}

export const SETUP_DONE = { error: 'Setup is done.' } as const

/**
 * What the session keeps once a code is accepted (ruling R11): a digest of the code's stored
 * hash, never the code or the hash. A new code (a restart) has another tag, so an earlier
 * acceptance claims nothing.
 */
const setupTag = (codeHash: string): string => createHash('sha256').update(`setup-ok:${codeHash}`).digest('base64url').slice(0, 22)

function sameTag(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** `tag`: what the session stores as `setupOk`. */
export type SetupCheck = { status: 200, tag: string } | { status: 403 | 410 | 429, body: { error: string } }

/** `POST /api/setup`: is `code` this start's setup code? 410 once an admin exists; wrong tries are limited per address. */
export function checkSetupCode(db: Db, code: unknown, address: string | undefined, now = Date.now()): SetupCheck {
  if (setupDone(db)) return { status: 410, body: SETUP_DONE }
  if (wrongSetup.size > SWEEP_AT) {
    for (const [k, w] of wrongSetup) if (now - w.since > SETUP_WINDOW_MS) wrongSetup.delete(k)
  }
  const key = address ?? 'unknown'
  const seen = wrongSetup.get(key)
  if (seen && now - seen.since > SETUP_WINDOW_MS) wrongSetup.delete(key)
  if ((wrongSetup.get(key)?.count ?? 0) >= MAX_WRONG_SETUP) return { status: 429, body: { error: 'Too many wrong codes. Wait 10 minutes and try again.' } }
  // Counted as wrong before the check (as the link unlock does), so parallel tries all count.
  const w = wrongSetup.get(key) ?? { count: 0, since: now }
  w.count++
  wrongSetup.set(key, w)

  const stored = db.select({ codeHash: setup.codeHash }).from(setup).all().find(r => r.codeHash !== null)?.codeHash ?? null
  const right = typeof code === 'string' && stored !== null
    && timingSafeEqual(Buffer.from(sha256(normalCode(code)), 'hex'), Buffer.from(stored, 'hex'))
  if (!right) return { status: 403, body: { error: 'Wrong setup code.' } }
  wrongSetup.delete(key)
  return { status: 200, tag: setupTag(stored) }
}

/**
 * The setup is finished by `userId`, in one transaction: they become admin and premium,
 * every board of the local user becomes theirs (`owner_id` only: the history stays as
 * written, authors and author ids included), and the setup is marked done with no code
 * left. Refused once an admin exists, when `tag` (checkSetupCode's) is not the current
 * code's (R11), and for the local user or an unknown, suspended or deleted account.
 *
 * The moved boards become private (owner, 2026-12-03: a premium account's new boards start
 * private, and these are new to this account, which the same transaction makes premium): a
 * board drawn at home is not public because the server went public. Their links stop opening:
 * whoever is on one by its link is closed, and the boards leave every public listing.
 */
export function claimSetup(db: Db, userId: string, tag: string, now = Date.now()): { ok: true, moved: number } | { ok: false } {
  let movedIds: string[] = []
  const result = db.transaction((tx): { ok: true, moved: number } | { ok: false } => {
    if (userId === 'local' || setupDone(tx)) return { ok: false }
    const current = tx.select({ codeHash: setup.codeHash }).from(setup).all().find(r => r.codeHash !== null)?.codeHash ?? null
    if (current === null || !sameTag(tag, setupTag(current))) return { ok: false }
    const user = userRow(tx, userId)
    if (!user || user.suspendedAt !== null || user.deletedAt !== null) return { ok: false }
    tx.update(users).set({ isAdmin: 1, isPremium: 1 }).where(eq(users.id, userId)).run()
    movedIds = tx.select({ id: boards.id }).from(boards).where(eq(boards.ownerId, 'local')).all().map(b => b.id)
    const moved = tx.update(boards).set({ ownerId: userId, visibility: 'private' }).where(eq(boards.ownerId, 'local')).run().changes
    if (tx.update(setup).set({ codeHash: null, doneAt: now }).run().changes === 0) tx.insert(setup).values({ codeHash: null, doneAt: now }).run()
    return { ok: true, moved }
  })
  if (result.ok && movedIds.length > 0) {
    for (const id of movedIds) kickLinkPeers(id)
    resetListings()
  }
  return result
}

// Admin (spec §3): the accounts, their premium flag and suspension. Nothing else: the admin
// never sees anyone's boards, only how many each account has.

export interface AccountRow {
  id: string
  name: string
  /** The name the account shows the public, if it chose one: an admin sees what visitors see. */
  displayName: string | null
  avatar: string | null
  providers: Provider[]
  /** Boards not in the trash. */
  boards: number
  createdAt: number
  isPremium: boolean
  isAdmin: boolean
  suspendedAt: number | null
  deletedAt: number | null
}

function boardCounts(db: Db): Map<string, number> {
  const rows = db.select({ ownerId: boards.ownerId, n: count() }).from(boards).where(isNull(boards.trashedAt)).groupBy(boards.ownerId).all()
  return new Map(rows.map(r => [r.ownerId, r.n]))
}

function accountRow(db: Db, u: typeof users.$inferSelect, counts: Map<string, number>): AccountRow {
  return {
    id: u.id,
    name: u.name,
    displayName: u.displayName,
    avatar: u.avatar,
    providers: providersOf(db, u.id),
    boards: counts.get(u.id) ?? 0,
    createdAt: u.createdAt,
    isPremium: u.isPremium === 1,
    isAdmin: u.isAdmin === 1,
    suspendedAt: u.suspendedAt,
    deletedAt: u.deletedAt
  }
}

/** `GET /api/admin/users`: every account but the local user, newest first. */
export function listAccounts(db: Db): AccountRow[] {
  const counts = boardCounts(db)
  return db.select().from(users).where(ne(users.id, 'local')).orderBy(desc(users.createdAt), desc(users.id)).all()
    .map(u => accountRow(db, u, counts))
}

/** The switches `PATCH /api/admin/users/:id` takes. */
const PATCHABLE = ['premium', 'suspended', 'admin'] as const
/** And `displayName`, which an admin may only clear (`null`): what the public is shown is the person's to choose, an admin's to remove. */
const CLEARABLE = 'displayName'
const ADMIN_KEYS: readonly string[] = [...PATCHABLE, CLEARABLE]

export type PatchAccountResult
  = | { status: 200, body: AccountRow }
    | { status: 400 | 404 | 409, body: { error: string } }
    | { status: 422, body: { errors: string[] } }

/** R13: why the last admin may not delete their account or drop their admin flag. */
export const ONLY_ADMIN = 'You are the only admin. Make another account admin first.'

/**
 * True when `userId` is an active admin and no other account is (R13). Active: not deleted
 * and not suspended, so one who can still sign in and run the server.
 */
export function isOnlyAdmin(db: Pick<Db, 'select'>, userId: string): boolean {
  const active = activeAdmins(db)
  return active.length === 1 && active[0] === userId
}

/** The ids of the active (not deleted, not suspended) admins, the local user aside. */
function activeAdmins(db: Pick<Db, 'select'>): string[] {
  return db.select({ id: users.id }).from(users)
    .where(and(eq(users.isAdmin, 1), ne(users.id, 'local'), isNull(users.deletedAt), isNull(users.suspendedAt))).all()
    .map(u => u.id)
}

/** Thrown inside the admin PATCH transaction to roll it back with this answer. */
class Refused {
  constructor(readonly result: PatchAccountResult) {}
}

/**
 * `PATCH /api/admin/users/:id` `{ premium?, suspended?, admin?, displayName?: null }` by the admin
 * `adminId`, and no other key (422). `displayName: null` clears the account's public display
 * name (moderation: a name shown on public pages); an admin cannot set one. Suspending keeps the first date; the account's sessions count as signed
 * out from their next request (whoIs reads the row every time), and its boards behave like
 * a deleted owner's (ruling R10). An admin can't suspend their own account, nor drop their
 * own admin flag while no other active account is admin (409, R13).
 */
export function patchAccount(db: Db, adminId: string, id: string, body: unknown, now = Date.now()): PatchAccountResult {
  const target = id === 'local' ? undefined : userRow(db, id)
  if (!target) return { status: 404, body: { error: 'not found' } }
  const json = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : null
  if (!json) return { status: 422, body: { errors: ['the body must be a JSON object'] } }
  // Anything else (isAdmin, name…) is refused, not ignored: a caller must not think it took.
  const unknownKeys = Object.keys(json).filter(k => !ADMIN_KEYS.includes(k))
  if (unknownKeys.length > 0) return { status: 422, body: { errors: unknownKeys.map(k => `${k}: not something an admin can change (premium, suspended, admin, displayName)`) } }
  const errors: string[] = []
  for (const k of PATCHABLE) if (k in json && typeof json[k] !== 'boolean') errors.push(`${k}: must be true or false`)
  const clearName = CLEARABLE in json
  if (clearName && json[CLEARABLE] !== null) errors.push('displayName: an admin can only clear it (send null)')
  if (!ADMIN_KEYS.some(k => k in json)) errors.push('give premium, suspended, admin or displayName')
  if (errors.length > 0) return { status: 422, body: { errors } }
  const premium = json.premium as boolean | undefined
  const suspended = json.suspended as boolean | undefined
  const admin = json.admin as boolean | undefined
  if (suspended === true && id === adminId) return { status: 400, body: { error: 'You can\'t suspend your own account.' } }

  // Checked again in the transaction: the route found an admin before it read the body, and
  // another admin's PATCH may have demoted or suspended this one since. Two admins demoting
  // or suspending each other at once leave one (R13): the change that would leave none is
  // rolled back with 409; one by an admin who is no longer active, with the plain 404.
  try {
    db.transaction((tx) => {
      const callerActive = activeAdmins(tx).includes(adminId)
      if (admin !== undefined) tx.update(users).set({ isAdmin: admin ? 1 : 0 }).where(eq(users.id, id)).run()
      if (premium !== undefined) tx.update(users).set({ isPremium: premium ? 1 : 0 }).where(eq(users.id, id)).run()
      if (suspended === true) tx.update(users).set({ suspendedAt: now }).where(and(eq(users.id, id), isNull(users.suspendedAt))).run()
      if (suspended === false) tx.update(users).set({ suspendedAt: null }).where(eq(users.id, id)).run()
      if (clearName) tx.update(users).set({ displayName: null }).where(eq(users.id, id)).run()
      if (activeAdmins(tx).length === 0) throw new Refused({ status: 409, body: { error: ONLY_ADMIN } })
      if (!callerActive) throw new Refused({ status: 404, body: { error: 'not found' } })
    })
  } catch (e) {
    if (e instanceof Refused) return e.result
    throw e
  }
  // R10: its own sockets in every room, and every socket on its boards (their links are 404
  // now). Unsuspending only clears the column: the links answer again from the next request.
  if (suspended === true) {
    // The account's boards leave every public listing at once.
    resetListings()
    // R7 first: the account's token sockets close as a dead token's (4401), not 4403.
    tokensRevoked(userTokenIds(db, id))
    const owned = db.select({ id: boards.id }).from(boards).where(eq(boards.ownerId, id)).all()
    kickAccount(id, new Set(owned.map(b => b.id)))
  }
  // A cleared display name stops showing to live view-only peers at once.
  if (clearName && target.displayName !== null) accountPresenceChanged(id)
  return { status: 200, body: accountRow(db, userRow(db, id)!, boardCounts(db)) }
}
