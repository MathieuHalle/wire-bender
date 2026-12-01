// Where an account stands against the server's limits (GET /api/me `limits`), in words for
// My boards and Settings › Account. Pure: no Vue.

export interface MeLimits {
  /** `count` leaves out the trash; `limit` is null when there is none (local mode). */
  boards: { count: number, limit: number | null }
  /** `limitBytes` is the ceiling for this account's kind (non-premium or premium). Null when the server sets no storage ceiling. */
  storage: { usedBytes: number, limitBytes: number } | null
}

const mb = (bytes: number): string => (bytes / 1_000_000).toFixed(1)

/** `3 of 5 boards`, or null when there is no board limit. */
export function boardsLabel(limits: MeLimits | null | undefined): string | null {
  const b = limits?.boards
  return b && b.limit !== null ? `${b.count} of ${b.limit} boards` : null
}

/** `1.2 of 100.0 MB used`, or null when there is no storage ceiling. */
export function storageLabel(limits: MeLimits | null | undefined): string | null {
  const s = limits?.storage
  return s ? `${mb(s.usedBytes)} of ${mb(s.limitBytes)} MB used` : null
}

export interface LimitNotice { title: string, description: string }

const STILL_WORKS = 'You can still open, edit, download and delete every board you have.'

/**
 * What to tell an account that cannot make another board, or null when it can: at (or over)
 * the board limit, or at the storage ceiling. Everything it has still works.
 */
export function limitNotice(limits: MeLimits | null | undefined, isPremium: boolean): LimitNotice | null {
  if (!limits) return null
  const { boards, storage } = limits
  if (boards.limit !== null && boards.count >= boards.limit) {
    return {
      title: `Board limit reached (${boards.count} of ${boards.limit})`,
      description: `${STILL_WORKS} To make, import, duplicate or fork another, move one to the trash${isPremium ? '' : ' or ask for premium'}.`
    }
  }
  if (storage && storage.usedBytes >= storage.limitBytes) {
    return {
      title: `Storage limit reached (${mb(storage.usedBytes)} of ${mb(storage.limitBytes)} MB)`,
      description: `${STILL_WORKS} To make, import, duplicate or fork another, download a board you no longer need, then delete it for good from the trash.`
    }
  }
  return null
}
