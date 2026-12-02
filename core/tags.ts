// Board tags (spec 2026-12-02 tags and explore): a flat list of short words an owner
// classifies a board with. The rule lives here, once: the server refuses with it, and the
// editor previews with it. Tags are listing metadata; they are never in a board file.

/** The most tags an owner puts on one board. Reserved tags do not count. */
export const MAX_TAGS = 5
export const MIN_TAG_LENGTH = 2
export const MAX_TAG_LENGTH = 24

/** Tags only an admin sets. `featured` puts a board in the browse page's first section. */
export const RESERVED_TAGS: readonly string[] = ['featured']
export const FEATURED_TAG = 'featured'

/** Generic electronics words, suggested before anyone has used a tag. */
export const COMMON_TAGS: readonly string[] = [
  'amplifier', 'arduino', 'audio', 'breakout', 'effect', 'esp32', 'fuzz', 'guitar-pedal', 'led',
  'power-supply', 'raspberry-pi', 'relay', 'sensor', 'synth', 'timer'
]

export const TAG_RULE = `a tag is ${MIN_TAG_LENGTH} to ${MAX_TAG_LENGTH} characters: lowercase letters a-z, digits and single hyphens`

const TAG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const isReservedTag = (tag: string): boolean => RESERVED_TAGS.includes(tag)

/** True for a tag already in its clean form. */
export const isTag = (tag: string): boolean => tag.length >= MIN_TAG_LENGTH && tag.length <= MAX_TAG_LENGTH && TAG.test(tag)

/**
 * A tag from what someone typed: trimmed, lower case, spaces and underscores as hyphens,
 * repeated hyphens as one, none at either end. Null when that is still not a tag (another
 * script, punctuation, too short, too long): the caller refuses, nothing is guessed.
 */
export function cleanTag(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const tag = input.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '')
  return isTag(tag) ? tag : null
}

export type TagList = { ok: true, tags: string[] } | { ok: false, errors: string[] }

/**
 * A whole tag list as sent: each tag cleaned, duplicates counted once, sorted. Refused, with
 * every reason, when it is not a list, holds something that cannot be a tag, or holds more
 * than MAX_TAGS tags that are not reserved.
 */
export function cleanTags(input: unknown): TagList {
  if (!Array.isArray(input)) return { ok: false, errors: ['tags: must be a list of tags'] }
  const errors: string[] = []
  const tags = new Set<string>()
  for (const raw of input) {
    const tag = cleanTag(raw)
    if (tag === null) errors.push(`tags: ${typeof raw === 'string' ? JSON.stringify(raw.slice(0, 60)) : 'that'} is not a tag (${TAG_RULE})`)
    else tags.add(tag)
  }
  const own = [...tags].filter(t => !isReservedTag(t))
  if (own.length > MAX_TAGS) errors.push(`tags: at most ${MAX_TAGS} tags; this list has ${own.length}`)
  return errors.length ? { ok: false, errors } : { ok: true, tags: [...tags].sort() }
}
