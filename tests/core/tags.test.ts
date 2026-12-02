// The tag rule (spec 2026-12-02 tags and explore): what a tag is, how typed text becomes one,
// and what a whole list may hold.
import { describe, expect, it } from 'vitest'
import { COMMON_TAGS, MAX_TAGS, RESERVED_TAGS, cleanTag, cleanTags, isReservedTag, isTag } from '../../core/tags'

describe('cleanTag', () => {
  it('keeps a tag already in its clean form', () => {
    for (const t of ['fuzz', 'power-supply', 'ne555', '555', 'a1', 'esp32-c3-mini', 'x'.repeat(24)]) expect(cleanTag(t), t).toBe(t)
  })

  it('tidies what someone typed: trim, lower case, spaces and underscores to hyphens, repeated hyphens to one, none at the ends', () => {
    expect(cleanTag('  Fuzz ')).toBe('fuzz')
    expect(cleanTag('Power Supply')).toBe('power-supply')
    expect(cleanTag('power_supply')).toBe('power-supply')
    expect(cleanTag('power  __ supply')).toBe('power-supply')
    expect(cleanTag('power---supply')).toBe('power-supply')
    expect(cleanTag('-guitar-pedal-')).toBe('guitar-pedal')
    expect(cleanTag('\tLED\n')).toBe('led')
  })

  it('refuses what cannot be made a tag: too short, too long, other characters, other scripts, not text', () => {
    for (const bad of ['', ' ', 'a', '-', '--', 'x'.repeat(25), 'c++', 'r&d', 'a.b', 'a/b', '#fuzz', 'café', 'ファズ', 'fuzz!', '<b>', 'a\u0000b']) expect(cleanTag(bad), JSON.stringify(bad)).toBeNull()
    for (const bad of [null, undefined, 5, {}, ['fuzz'], true]) expect(cleanTag(bad)).toBeNull()
    // Too long is refused, never cut: a tag is what its owner typed or nothing.
    expect(cleanTag(`${'x'.repeat(24)} y`)).toBeNull()
  })

  it('isTag is the clean form only', () => {
    expect(isTag('power-supply')).toBe(true)
    for (const t of ['Power-Supply', 'power supply', 'power--supply', '-fuzz', 'fuzz-', 'a']) expect(isTag(t), t).toBe(false)
  })
})

describe('cleanTags', () => {
  it('cleans each tag, counts a duplicate once, and sorts', () => {
    expect(cleanTags(['Synth', 'audio', ' AUDIO ', 'Power Supply'])).toEqual({ ok: true, tags: ['audio', 'power-supply', 'synth'] })
    expect(cleanTags([])).toEqual({ ok: true, tags: [] })
  })

  it('refuses a list that is not one, and names every tag that is not one', () => {
    expect(cleanTags('fuzz')).toEqual({ ok: false, errors: ['tags: must be a list of tags'] })
    expect(cleanTags(undefined).ok).toBe(false)
    const r = cleanTags(['fuzz', 'c++', 7])
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.errors).toHaveLength(2)
    expect(r.errors[0]).toContain('"c++" is not a tag')
    expect(r.errors[0]).toContain('2 to 24 characters')
  })

  it(`holds at most ${MAX_TAGS} tags; a reserved tag does not count`, () => {
    expect(MAX_TAGS).toBe(5)
    expect(cleanTags(['a1', 'b2', 'c3', 'd4', 'e5']).ok).toBe(true)
    expect(cleanTags(['a1', 'b2', 'c3', 'd4', 'e5', 'f6'])).toEqual({ ok: false, errors: ['tags: at most 5 tags; this list has 6'] })
    expect(cleanTags(['a1', 'b2', 'c3', 'd4', 'e5', 'featured'])).toEqual({ ok: true, tags: ['a1', 'b2', 'c3', 'd4', 'e5', 'featured'] })
    // The same tag typed six ways is one tag.
    expect(cleanTags(['fuzz', 'Fuzz', 'FUZZ', ' fuzz', 'fuzz ', '-fuzz-'])).toEqual({ ok: true, tags: ['fuzz'] })
  })
})

describe('the lists', () => {
  it('`featured` is reserved; every built-in suggestion is a tag and none is reserved', () => {
    expect(RESERVED_TAGS).toEqual(['featured'])
    expect(isReservedTag('featured')).toBe(true)
    expect(isReservedTag('fuzz')).toBe(false)
    for (const t of RESERVED_TAGS) expect(isTag(t), t).toBe(true)
    for (const t of COMMON_TAGS) {
      expect(isTag(t), t).toBe(true)
      expect(isReservedTag(t), t).toBe(false)
    }
    expect([...COMMON_TAGS]).toEqual([...COMMON_TAGS].sort())
  })
})
