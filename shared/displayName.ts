// An account's public display name, and the one rule for which of an account's names a
// viewer is shown (spec 2026-12-03 display name). The account name comes from the sign-in
// provider and is often a real name: only collaborators on a board see it. Everyone else sees
// the display name the person chose, or nothing.
//
// A display name is free text. Escape it wherever it is shown; never put it in a URL, a file
// name or a header, and never use it to find an account: it is not unique.

export const MIN_DISPLAY_NAME = 2
export const MAX_DISPLAY_NAME = 40

/**
 * Names that imitate the app or a role in it, compared with case, spaces and punctuation
 * ignored (`displayNameKey`). A name may not be one of these, nor start with the first.
 */
export const RESERVED_DISPLAY_NAMES = [
  'wirebender', 'admin', 'administrator', 'moderator', 'support', 'staff', 'system',
  'local', 'guest', 'visitor', 'anonymous', 'owner', 'theowner', 'collaborator', 'acollaborator', 'recovered'
] as const
const APP_NAME_KEY = RESERVED_DISPLAY_NAMES[0]

/** What a view-only visitor reads where an account has no display name to show. */
export const NEUTRAL_OWNER = 'The owner'
export const NEUTRAL_AUTHOR = 'A collaborator'
export const NEUTRAL_PEER = 'Guest'
export const NEUTRAL_TOKEN = 'A script or assistant'

export const DISPLAY_NAME_LENGTH = `displayName: must be ${MIN_DISPLAY_NAME} to ${MAX_DISPLAY_NAME} characters, or empty for none`
export const DISPLAY_NAME_CHARACTERS = 'displayName: must not contain line breaks, control characters or invisible characters'
export const DISPLAY_NAME_RESERVED = 'displayName: this name is reserved; choose another'

export type DisplayNameJudged = { ok: true, name: string | null } | { ok: false, error: string }

// Control characters, line and paragraph separators, lone surrogates, and format characters
// (zero-width space, bidirectional overrides) other than the two joiners.
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]|(?![‌‍])\p{Cf}/u
const JOINERS_AT_EDGE = /^[‌‍\s]+|[‌‍\s]+$/gu

/** A name as it is compared with the reserved ones: lower case, letters and digits only. */
export function displayNameKey(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * A display name as sent, judged: `name` is what to store (null for none: null, an empty
 * text, or only spaces). NFC, trimmed, runs of spaces made one; 2 to 40 code points; no
 * control or invisible characters (the zero-width joiner and non-joiner are allowed inside a
 * name: Persian, Indic scripts and emoji need them); not a reserved name.
 */
export function judgeDisplayName(input: unknown): DisplayNameJudged {
  if (input === null) return { ok: true, name: null }
  if (typeof input !== 'string') return { ok: false, error: DISPLAY_NAME_LENGTH }
  // Trimmed first: a line break pasted after the name is not a line break in it.
  const trimmed = input.normalize('NFC').replace(JOINERS_AT_EDGE, '')
  if (trimmed === '') return { ok: true, name: null }
  if (FORBIDDEN.test(trimmed)) return { ok: false, error: DISPLAY_NAME_CHARACTERS }
  const name = trimmed.replace(/\p{Zs}+/gu, ' ')
  const length = [...name].length
  if (length < MIN_DISPLAY_NAME || length > MAX_DISPLAY_NAME) return { ok: false, error: DISPLAY_NAME_LENGTH }
  const key = displayNameKey(name)
  if ((RESERVED_DISPLAY_NAMES as readonly string[]).includes(key) || key.startsWith(APP_NAME_KEY)) return { ok: false, error: DISPLAY_NAME_RESERVED }
  return { ok: true, name }
}

/** Who looks: their account (null signed out, or unknown), and whether they may edit the board. */
export interface NameViewer { userId: string | null, canEdit: boolean }

/** The account looked at: its id and its two names. */
export interface NamedAccount { id: string, name: string, displayName: string | null }

/**
 * THE rule: what name `viewer` sees for `account` on a board. The account itself and whoever
 * may edit the board (its owner, a signed-in visitor on its edit link) see the account name;
 * everyone else the display name, or null: nothing. Every surface asks this
 * (server/utils/whoSees.ts); none decides alone.
 */
export function nameShown(viewer: NameViewer, account: NamedAccount): string | null {
  if (viewer.canEdit || (viewer.userId !== null && viewer.userId === account.id)) return account.name
  return account.displayName
}
