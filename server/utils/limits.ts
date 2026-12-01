// The limits a server's settings choose (guard rails spec, 2026-11-29): how many boards a
// non-premium account may own, how much one account may store (one ceiling for non-premium
// accounts, one for premium accounts), and the request rates. All of them hold for signed-in
// accounts in public mode only; the local user has none.
//
// Storage is measured, never kept in a counter: the bytes of every board the account owns
// (`boards.current`) and of every revision of those boards (`revisions.board`, a full copy
// each), trash included. `octet_length` reads a row's header, not its text, so the sum is cheap.
import { and, count, eq, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db'
import { boards, revisions } from '../db/schema'
import type { SessionState, Who } from './who'

type Env = Record<string, string | undefined>

/** The board limits with no setting: what the code held before there was one. */
export const FREE_BOARD_LIMIT = 200
export const PREMIUM_BOARD_LIMIT = 2000
/** Requests a minute, per client address and per account, with no setting. */
export const DEFAULT_RATE = { all: 600, writes: 120, signIn: 20 } as const
/** A megabyte, as the README counts sizes. */
export const MB = 1_000_000

export const LIMIT_ENV = {
  boards: 'WIREBENDER_MAX_BOARDS',
  storage: 'WIREBENDER_MAX_STORAGE_MB',
  premiumStorage: 'WIREBENDER_MAX_STORAGE_MB_PREMIUM',
  rate: 'WIREBENDER_RATE_LIMIT',
  writes: 'WIREBENDER_RATE_LIMIT_WRITES',
  signIn: 'WIREBENDER_RATE_LIMIT_SIGN_IN'
} as const

export interface LimitSettings {
  /** The most boards (not in the trash) a non-premium account may own. */
  maxBoards: number
  /** The same for a premium account: the built-in number, or `maxBoards` if that is larger. */
  premiumMaxBoards: number
  /** The most a non-premium account may store, in bytes; null for no ceiling. */
  maxStorageBytes: number | null
  /**
   * The same for a premium account: its own setting, or `maxStorageBytes` if that is larger or
   * the premium setting is unset. Null only when `maxStorageBytes` is.
   */
  premiumMaxStorageBytes: number | null
  /** Requests a minute per key; 0 is off, and `all: 0` turns the other two off too. */
  rate: { all: number, writes: number, signIn: number }
}

/** A setting's whole number of `min` or more, undefined when unset; throws (the server stops) on anything else. */
function wholeNumber(env: Env, name: string, min: 0 | 1): number | undefined {
  const raw = env[name]?.trim()
  if (raw === undefined || raw === '') return undefined
  const n = /^\d{1,15}$/.test(raw) ? Number(raw) : NaN
  if (!(n >= min)) throw new Error(`${name} must be a whole number, ${min} or more; this is not: ${raw}`)
  return n
}

let cached: { key: string, value: LimitSettings } | null = null

/** The limits the settings give; throws (the server stops at start) naming a wrong one. */
export function limitSettings(env: Env = process.env): LimitSettings {
  const key = Object.values(LIMIT_ENV).map(name => env[name] ?? '').join('\n')
  if (cached?.key === key) return cached.value
  const maxBoards = wholeNumber(env, LIMIT_ENV.boards, 0) ?? FREE_BOARD_LIMIT
  const storageMb = wholeNumber(env, LIMIT_ENV.storage, 1)
  const premiumStorageMb = wholeNumber(env, LIMIT_ENV.premiumStorage, 1)
  // A ceiling for premium accounts alone would give them less than everyone else: a mistake.
  if (premiumStorageMb !== undefined && storageMb === undefined) {
    throw new Error(`${LIMIT_ENV.premiumStorage} needs ${LIMIT_ENV.storage} too: the ceiling of non-premium accounts`)
  }
  const all = wholeNumber(env, LIMIT_ENV.rate, 0) ?? DEFAULT_RATE.all
  const value: LimitSettings = {
    maxBoards,
    premiumMaxBoards: Math.max(PREMIUM_BOARD_LIMIT, maxBoards),
    maxStorageBytes: storageMb === undefined ? null : storageMb * MB,
    premiumMaxStorageBytes: storageMb === undefined ? null : Math.max(storageMb, premiumStorageMb ?? 0) * MB,
    rate: {
      all,
      writes: all === 0 ? 0 : wholeNumber(env, LIMIT_ENV.writes, 0) ?? DEFAULT_RATE.writes,
      signIn: all === 0 ? 0 : wholeNumber(env, LIMIT_ENV.signIn, 0) ?? DEFAULT_RATE.signIn
    }
  }
  cached = { key, value }
  return value
}

/** The board limit of an account. */
export const boardLimitOf = (isPremium: boolean, env: Env = process.env): number =>
  isPremium ? limitSettings(env).premiumMaxBoards : limitSettings(env).maxBoards

/** The storage ceiling of an account, in bytes; null for none. */
export const storageLimitOf = (isPremium: boolean, env: Env = process.env): number | null =>
  isPremium ? limitSettings(env).premiumMaxStorageBytes : limitSettings(env).maxStorageBytes

/** The boards `userId` owns that are not in the trash. */
export function boardCount(db: Db, userId: string): number {
  return db.select({ n: count() }).from(boards).where(and(eq(boards.ownerId, userId), isNull(boards.trashedAt))).get()?.n ?? 0
}

/** What `userId` stores, in bytes: every board they own and all its revisions, trash included. */
export function accountBytes(db: Db, userId: string): number {
  const current = db.select({ n: sql<number>`coalesce(sum(octet_length(${boards.current})), 0)` })
    .from(boards).where(eq(boards.ownerId, userId)).get()?.n ?? 0
  const history = db.select({ n: sql<number>`coalesce(sum(octet_length(${revisions.board})), 0)` })
    .from(revisions).innerJoin(boards, eq(boards.id, revisions.boardId)).where(eq(boards.ownerId, userId)).get()?.n ?? 0
  return current + history
}

/** Megabytes with one decimal, for a message. */
export const mbText = (bytes: number): string => (bytes / MB).toFixed(1)

export const storageFull = (used: number, limit: number): string =>
  `Storage limit reached (${mbText(used)} of ${mbText(limit)} MB). Your boards still work. To make room, download a board you no longer need, then delete it for good from the trash.`

/**
 * The 403 for a new board of `incoming` bytes that would take `who`'s account past the
 * storage ceiling of its kind (non-premium or premium, as it is now), or null. With `incoming` 0 (before a body is read): only an account
 * already at the ceiling. Never for the local user, or with no ceiling set.
 */
export function storageRefusal(db: Db, who: Who, incoming = 0, env: Env = process.env): { status: 403, body: { error: string } } | null {
  if (who.kind !== 'user') return null
  const limit = storageLimitOf(who.isPremium, env)
  if (limit === null) return null
  const used = accountBytes(db, who.userId)
  const over = incoming === 0 ? used >= limit : used + incoming > limit
  return over ? { status: 403, body: { error: storageFull(used, limit) } } : null
}

/** Where an account stands, as `GET /api/me` shows it. */
export interface AccountLimits {
  /** `count` leaves out the trash; `limit` is null for the local user. */
  boards: { count: number, limit: number | null }
  /** `limitBytes` is the ceiling of the account's kind. Null with no ceiling set, and for the local user. */
  storage: { usedBytes: number, limitBytes: number } | null
}

/** The limits of the session's account (a deleted one waiting for its restore too); null for no one. */
export function accountLimits(db: Db, state: SessionState, env: Env = process.env): AccountLimits | null {
  if (state.who.kind === 'local') return { boards: { count: boardCount(db, 'local'), limit: null }, storage: null }
  let account: { id: string, isPremium: boolean } | null = null
  if (state.who.kind === 'user') account = { id: state.who.userId, isPremium: state.who.isPremium }
  else if (state.pendingDeletion && state.account) account = { id: state.account.id, isPremium: state.account.isPremium === 1 }
  if (!account) return null
  const limitBytes = storageLimitOf(account.isPremium, env)
  return {
    boards: { count: boardCount(db, account.id), limit: boardLimitOf(account.isPremium, env) },
    storage: limitBytes === null ? null : { usedBytes: accountBytes(db, account.id), limitBytes }
  }
}
