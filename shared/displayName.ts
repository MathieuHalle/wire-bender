// An account's public display name, and the one rule for which of an account's names a
// viewer is shown (spec 2026-12-03 display name). The account name comes from the sign-in
// provider and is often a real name: only collaborators on a board see it. Everyone else sees
// the display name the person chose, or nothing.
//
// A display name is free text. Escape it wherever it is shown; never put it in a URL, a file
// name or a header, and never use it to find an account: it is not unique.
//
// Look-alike protection is limited to the reserved words (the app's name, role words, the
// app's own labels): two accounts may still choose names that look the same.

export const MIN_DISPLAY_NAME = 2
export const MAX_DISPLAY_NAME = 40
/** Combining marks (accents, vowel signs, variation selectors) in a row on one character, and in a whole name. */
export const MAX_MARKS_IN_A_ROW = 4
export const MAX_MARKS = 20

/** What a view-only visitor reads where an account has no display name to show. */
export const NEUTRAL_OWNER = 'The owner'
export const NEUTRAL_AUTHOR = 'A collaborator'
export const NEUTRAL_PEER = 'Guest'
export const NEUTRAL_TOKEN = 'A script or assistant'
/** Every neutral label the app shows in place of a name: none of them can be a display name. */
export const NEUTRAL_LABELS = [NEUTRAL_OWNER, NEUTRAL_AUTHOR, NEUTRAL_PEER, NEUTRAL_TOKEN] as const

/** The app's name: a display name may not contain it, anywhere (`Official WireBender`, `WireBender Team`). */
export const RESERVED_APP_NAME = 'wirebender'
/** Words that claim a role: refused as a word anywhere in a name (`Admin`, `Site Admin`, `Support (official)`). */
export const RESERVED_ROLE_WORDS = ['admin', 'administrator', 'moderator', 'support', 'staff'] as const
/**
 * Names the app itself uses for someone, refused as a whole name: these words, and every
 * neutral label above (compared by skeleton, so the list cannot fall behind the labels).
 */
export const RESERVED_WHOLE_NAMES = ['system', 'local', 'guest', 'visitor', 'anonymous', 'owner', 'collaborator', 'recovered'] as const

export const DISPLAY_NAME_LENGTH = `displayName: must be ${MIN_DISPLAY_NAME} to ${MAX_DISPLAY_NAME} characters, or empty for none`
export const DISPLAY_NAME_CHARACTERS = 'displayName: must not contain line breaks, control characters or invisible characters'
export const DISPLAY_NAME_MARKS = 'displayName: has too many accents or combining marks'
export const DISPLAY_NAME_RESERVED = 'displayName: this name is reserved; choose another'

export type DisplayNameJudged = { ok: true, name: string | null } | { ok: false, error: string }

// Characters that render as a blank: the space separators, the Hangul fillers and the braille
// blank. Each counts as a space: trimmed at the ends, a run of them made one space.
const BLANK = /[\p{Zs}\u115f\u1160\u3164\uffa0\u2800]+/gu
// Control characters, line and paragraph separators, lone surrogates, unassigned code points,
// and format characters (zero-width space, bidirectional overrides, tags) other than the two joiners.
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Cn}]|(?![\u200c\u200d])\p{Cf}/u
// What may not begin or end a name: spaces, line breaks, joiners, and (at the start) marks with nothing to sit on.
const EDGE = /^[\u200c\u200d\s\p{M}]+|[\u200c\u200d\s]+$/gu
const MARK_RUN = new RegExp(`\\p{M}{${MAX_MARKS_IN_A_ROW + 1},}`, 'u')

// Letters of the Cyrillic and Greek alphabets that look like a Latin letter, with that letter.
// Used ONLY to compare a name with the reserved words: a name is stored as typed, and a real
// Cyrillic or Greek name is a name. This is a short table of the common look-alikes, not a
// general answer to confusable characters.
const LOOKALIKES: Record<string, string> = {
  // Cyrillic capitals, then small letters that differ from their capital's look.
  А: 'A', В: 'B', Е: 'E', Ё: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y', Ѕ: 'S', І: 'I', Ї: 'I', Ј: 'J', Һ: 'H', Ԁ: 'D', Ԛ: 'Q', Ԝ: 'W', Ӏ: 'I',
  а: 'a', е: 'e', ё: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', ѕ: 's', і: 'i', ї: 'i', ј: 'j', һ: 'h', ԁ: 'd', ԛ: 'q', ԝ: 'w', ӏ: 'l', к: 'k', м: 'm', т: 't', в: 'b', н: 'h',
  // Greek capitals, then small letters.
  Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
  α: 'a', β: 'b', ε: 'e', ζ: 'z', η: 'n', ι: 'i', κ: 'k', μ: 'm', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x'
}

/**
 * A name as it is compared with the reserved words: its words, each NFKC, with accents
 * dropped, the look-alike letters folded to Latin, lower case, letters and digits only.
 * `Аdmin` (a Cyrillic А), `ADMIN`, `a-d-m-i-n` and `Ádmin` all give `admin`.
 */
export function displayNameWords(name: string): string[] {
  const folded = [...name.normalize('NFKD').replace(/\p{M}/gu, '')].map(c => LOOKALIKES[c] ?? c).join('').toLowerCase()
  return folded.split(/[^\p{L}\p{N}]+/u).filter(w => w !== '')
}

/** A name's skeleton: its words (`displayNameWords`) run together. */
export const displayNameKey = (name: string): string => displayNameWords(name).join('')

const WHOLE = new Set<string>([...RESERVED_WHOLE_NAMES, ...RESERVED_ROLE_WORDS, ...NEUTRAL_LABELS.map(displayNameKey)])
const ROLE_WORDS = new Set<string>(RESERVED_ROLE_WORDS)

/** True for a name a reader would take for the app, a role in it, or one of its own labels. */
export function isReservedDisplayName(name: string): boolean {
  const words = displayNameWords(name)
  const key = words.join('')
  return key.includes(RESERVED_APP_NAME) || WHOLE.has(key) || words.some(w => ROLE_WORDS.has(w))
}

/**
 * A display name as sent, judged: `name` is what to store (null for none: null, an empty
 * text, or only blanks). In order:
 * - NFKC (one form for what is checked and what is stored: full-width letters become plain);
 * - every character that renders blank is a space; trimmed; a run of spaces is one;
 * - no control, unassigned or invisible format characters (the zero-width joiner and
 *   non-joiner are allowed inside a name: Persian, Indic scripts and emoji need them);
 * - at most MAX_MARKS_IN_A_ROW combining marks in a row and MAX_MARKS in all;
 * - 2 to 40 code points, at least 2 of them visible characters (not marks or joiners);
 * - not reserved (`isReservedDisplayName`).
 */
export function judgeDisplayName(input: unknown): DisplayNameJudged {
  if (input === null) return { ok: true, name: null }
  if (typeof input !== 'string') return { ok: false, error: DISPLAY_NAME_LENGTH }
  // Blanks first, then the ends: a line break pasted after the name is not a line break in it.
  const name = input.normalize('NFKC').replace(BLANK, ' ').replace(EDGE, '').replace(BLANK, ' ')
  if (name === '') return { ok: true, name: null }
  if (FORBIDDEN.test(name)) return { ok: false, error: DISPLAY_NAME_CHARACTERS }
  const points = [...name]
  const marks = points.filter(c => /\p{M}/u.test(c)).length
  if (MARK_RUN.test(name) || marks > MAX_MARKS) return { ok: false, error: DISPLAY_NAME_MARKS }
  const visible = points.filter(c => !/\p{M}/u.test(c) && c !== '\u200c' && c !== '\u200d' && c !== ' ').length
  if (visible < MIN_DISPLAY_NAME || points.length > MAX_DISPLAY_NAME) return { ok: false, error: DISPLAY_NAME_LENGTH }
  if (isReservedDisplayName(name)) return { ok: false, error: DISPLAY_NAME_RESERVED }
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
