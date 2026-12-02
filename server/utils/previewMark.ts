// The mark in the caption of a preview picture (spec 2026-12-01 preview picture, note of
// 2026-12-02): a short text a server may sign the pictures of non-premium accounts' boards with,
// such as its address. Unset (the default), nothing is drawn: a self-hosted copy has no mark.
import { eq } from 'drizzle-orm'
import { MARK_MAX, printable } from '../../export/previewSvg'
import type { Db } from '../db'
import { users } from '../db/schema'

type Env = Record<string, string | undefined>

export const PREVIEW_MARK_ENV = 'WIREBENDER_PREVIEW_MARK'

let cached: { raw: string, value: string | null } | null = null

/**
 * The mark the setting gives, null when unset or blank; throws (the server stops at start)
 * naming what is wrong. It is the server's own text, and still held to what any text in the
 * picture is: at most `MARK_MAX` characters, only characters the picture's font can draw.
 */
export function previewMarkSetting(env: Env = process.env): string | null {
  const raw = env[PREVIEW_MARK_ENV] ?? ''
  if (cached?.raw === raw) return cached.value
  const text = raw.trim()
  const length = [...text].length
  if (length > MARK_MAX) throw new Error(`${PREVIEW_MARK_ENV} must be at most ${MARK_MAX} characters; this has ${length}`)
  // `printable` drops what the font does not hold (control characters, other scripts) and tidies spaces.
  if (printable(text) !== text) {
    throw new Error(`${PREVIEW_MARK_ENV} may only hold characters the preview picture's font can draw (Latin letters, digits, punctuation, single spaces); this does not: ${JSON.stringify(text)}`)
  }
  const value = text === '' ? null : text
  cached = { raw, value }
  return value
}

/**
 * The mark to draw on the picture of a board `ownerId` owns, or null for none: only in public
 * mode, only with the setting, and only when the owner is not premium (read fresh, so a change
 * of the flag shows at the next request). The built-in Local user is premium by the app's own
 * rule (`canUsePremium`), so local mode, and a board not yet handed to an account, never has one.
 */
export function previewMarkFor(db: Db, ownerId: string, env: Env = process.env): string | null {
  if (env.WIREBENDER_MODE !== 'public' || ownerId === 'local') return null
  const mark = previewMarkSetting(env)
  if (mark === null) return null
  const owner = db.select({ isPremium: users.isPremium }).from(users).where(eq(users.id, ownerId)).get()
  return owner?.isPremium === 1 ? null : mark
}
