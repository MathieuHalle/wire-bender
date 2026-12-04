// The tag editor's state (app/utils/tagEditor.ts), against a fake server that keeps one tag
// list and holds the PUT rule: a `base` that is not the stored list is a conflict.
// Browser tests of 3 and 4 December 2026: the editor showed no tags for a board that had
// five, and one click on "+ breakout" left `breakout` alone.
import { describe, expect, it } from 'vitest'
import { MAX_TAGS } from '~core/tags'
import { createTagEditor, tagFieldEnabled, TAGS_CHANGED_ELSEWHERE, TOO_MANY_TAGS, withTagChange, type TagWrite } from '../../app/utils/tagEditor'

/** A promise settled by hand. */
function held<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** The server: one stored list; every write it was sent. */
function server(stored: string[]) {
  const s = {
    stored,
    writes: [] as { tags: string[], base: string[] }[],
    /** Set to make reads fail. */
    down: false,
    /** Runs before each write is judged: another tab getting in first. */
    before: undefined as (() => void) | undefined,
    read: async () => {
      if (s.down) throw new Error('offline')
      return [...s.stored]
    },
    write: async (tags: string[], base: string[]): Promise<TagWrite> => {
      s.writes.push({ tags, base })
      s.before?.()
      if (base.join(' ') !== s.stored.join(' ')) return { ok: false, conflict: [...s.stored] }
      s.stored = [...tags].sort()
      return { ok: true, tags: [...s.stored] }
    }
  }
  return s
}

const FIVE = ['audio', 'fuzz-pedal', 'led', 'sensor', 'timer']

describe('withTagChange', () => {
  it('adds one tag, sorted, once; removes one tag', () => {
    expect(withTagChange(['timer'], { add: 'led' })).toEqual(['led', 'timer'])
    expect(withTagChange(['led', 'timer'], { add: 'led' })).toEqual(['led', 'timer'])
    expect(withTagChange(['led', 'timer'], { remove: 'led' })).toEqual(['timer'])
    expect(withTagChange(['timer'], { remove: 'led' })).toEqual(['timer'])
  })
})

describe('what the editor knows', () => {
  it('starts as loading, not as "no tags", and writes nothing until the tags are read', async () => {
    const s = server([...FIVE])
    const e = createTagEditor(s)
    expect(e.state.value).toEqual({ kind: 'loading' })
    expect(tagFieldEnabled(e.state.value)).toBe(false)
    // The click of 3 December: "+ breakout" on an editor that had not been told the tags.
    expect(await e.change({ add: 'breakout' })).toBe(false)
    expect(s.writes).toEqual([])
    expect(s.stored).toEqual(FIVE)
  })

  it('a failed read is "failed", never an empty list; nothing is written; a retry recovers', async () => {
    const s = server(['led', 'timer'])
    s.down = true
    const e = createTagEditor(s)
    await e.load()
    expect(e.state.value).toEqual({ kind: 'failed' })
    expect(tagFieldEnabled(e.state.value)).toBe(false)
    expect(await e.change({ add: 'breakout' })).toBe(false)
    expect(await e.change({ remove: 'led' })).toBe(false)
    expect(s.writes).toEqual([])
    s.down = false
    await e.load()
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
  })

  it('a board with no tags is known to have none once the server says so', async () => {
    const s = server([])
    const e = createTagEditor(s)
    await e.load()
    expect(e.state.value).toEqual({ kind: 'known', tags: [] })
    expect(await e.change({ add: 'timer' })).toBe(true)
    expect(s.writes).toEqual([{ tags: ['timer'], base: [] }])
  })

  it('a list already known stays on show while it is read again, and when that read fails', async () => {
    const s = server(['led', 'timer'])
    const e = createTagEditor(s)
    await e.load()
    s.down = true
    const again = e.load()
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
    await again
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
  })

  it('another board: loading again, and the old board\'s late answers are dropped', async () => {
    const first = held<string[]>()
    let reads = 0
    const s = server(['other'])
    const e = createTagEditor({ ...s, read: () => (reads++ === 0 ? first.promise : s.read()) })
    const old = e.load()
    e.reset()
    expect(e.state.value).toEqual({ kind: 'loading' })
    await e.load()
    expect(e.state.value).toEqual({ kind: 'known', tags: ['other'] })
    first.resolve(['led', 'timer'])
    await old
    expect(e.state.value).toEqual({ kind: 'known', tags: ['other'] })
  })

  it('a read that began before a write ended does not bring the older list back', async () => {
    const slow = held<string[]>()
    let reads = 0
    const s = server(['timer'])
    const e = createTagEditor({ ...s, read: () => (reads++ === 1 ? slow.promise : s.read()) })
    await e.load()
    const reading = e.load()
    expect(await e.change({ add: 'led' })).toBe(true)
    slow.resolve(['timer'])
    await reading
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
  })
})

describe('adding and removing from a known list', () => {
  it('sends the whole list and the list it was made from', async () => {
    const s = server(['timer'])
    const e = createTagEditor(s)
    await e.load()
    expect(await e.change({ add: 'led' })).toBe(true)
    expect(await e.change({ remove: 'timer' })).toBe(true)
    expect(s.writes).toEqual([{ tags: ['led', 'timer'], base: ['timer'] }, { tags: ['led'], base: ['led', 'timer'] }])
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led'] })
    expect(e.error.value).toBeNull()
  })

  it('shows the list the server answers (a reserved tag it kept)', async () => {
    const s = server(['timer'])
    const e = createTagEditor({ ...s, write: async () => ({ ok: true, tags: ['featured', 'led', 'timer'] }) })
    await e.load()
    await e.change({ add: 'led' })
    expect(e.state.value).toEqual({ kind: 'known', tags: ['featured', 'led', 'timer'] })
  })

  it('a tag already there writes nothing; a sixth tag is refused here, reserved ones aside', async () => {
    const s = server(['featured', ...FIVE])
    const e = createTagEditor(s)
    await e.load()
    expect(await e.change({ add: 'led' })).toBe(true)
    expect(await e.change({ add: 'breakout' })).toBe(false)
    expect(e.error.value).toBe(TOO_MANY_TAGS)
    expect(FIVE).toHaveLength(MAX_TAGS)
    expect(s.writes).toEqual([])
  })

  it('a refusal is shown and the list stays as it was', async () => {
    const s = server(['timer'])
    const e = createTagEditor({ ...s, write: async () => ({ ok: false, message: 'Only an admin can set the tag "featured".' }) })
    await e.load()
    expect(await e.change({ add: 'featured' })).toBe(false)
    expect(e.error.value).toBe('Only an admin can set the tag "featured".')
    expect(e.state.value).toEqual({ kind: 'known', tags: ['timer'] })
  })

  it('the field stays enabled all through a save, and a second change waits its turn', async () => {
    const gate = held<TagWrite>()
    const s = server(['timer'])
    const e = createTagEditor({ ...s, write: () => gate.promise })
    await e.load()
    const saving = e.change({ add: 'led' })
    expect(e.saving.value).toBe(true)
    expect(tagFieldEnabled(e.state.value)).toBe(true)
    expect(await e.change({ add: 'audio' })).toBe(false)
    gate.resolve({ ok: true, tags: ['led', 'timer'] })
    expect(await saving).toBe(true)
    expect(e.saving.value).toBe(false)
  })
})

describe('the server\'s list changed underneath', () => {
  it('the reproduction: an editor that believes the board has no tags adds one, and the five stay', async () => {
    const s = server([...FIVE.slice(0, 4)])
    const e = createTagEditor(s)
    await e.load()
    // Everything it knew is taken away and replaced by what the old editor was handed: nothing.
    e.state.value = { kind: 'known', tags: [] }
    expect(await e.change({ add: 'breakout' })).toBe(true)
    expect(s.writes[0]).toEqual({ tags: ['breakout'], base: [] })
    expect(s.stored).toEqual(['audio', 'breakout', 'fuzz-pedal', 'led', 'sensor'])
    expect(e.state.value).toEqual({ kind: 'known', tags: s.stored })
  })

  it('an add after another tab added: both tags are kept', async () => {
    const s = server(['timer'])
    const e = createTagEditor(s)
    await e.load()
    s.stored = ['led', 'timer']
    expect(await e.change({ add: 'audio' })).toBe(true)
    expect(s.stored).toEqual(['audio', 'led', 'timer'])
    expect(s.writes).toEqual([{ tags: ['audio', 'timer'], base: ['timer'] }, { tags: ['audio', 'led', 'timer'], base: ['led', 'timer'] }])
  })

  it('a remove after an assistant replaced the list: only that tag goes, if it is still there', async () => {
    const s = server(['led', 'timer'])
    const e = createTagEditor(s)
    await e.load()
    s.stored = ['led', 'synth']
    expect(await e.change({ remove: 'led' })).toBe(true)
    expect(s.stored).toEqual(['synth'])
    s.stored = ['audio']
    // `synth` is already gone: nothing to write, and the list on show is the server's.
    expect(await e.change({ remove: 'synth' })).toBe(true)
    expect(s.stored).toEqual(['audio'])
    expect(e.state.value).toEqual({ kind: 'known', tags: ['audio'] })
  })

  it('an add that no longer fits: refused, the server\'s list shown, nothing dropped to make room', async () => {
    const s = server(['timer'])
    const e = createTagEditor(s)
    await e.load()
    s.stored = [...FIVE]
    expect(await e.change({ add: 'breakout' })).toBe(false)
    expect(e.error.value).toBe(TOO_MANY_TAGS)
    expect(s.stored).toEqual(FIVE)
    expect(e.state.value).toEqual({ kind: 'known', tags: FIVE })
  })

  it('changed again during the second try: it stops, says so, and shows the list as it is', async () => {
    const s = server(['timer'])
    const e = createTagEditor(s)
    await e.load()
    let n = 0
    s.before = () => {
      s.stored = [`other-${++n}`]
    }
    expect(await e.change({ add: 'led' })).toBe(false)
    expect(s.writes).toHaveLength(2)
    expect(e.error.value).toBe(TAGS_CHANGED_ELSEWHERE)
    expect(e.state.value).toEqual({ kind: 'known', tags: ['other-2'] })
    expect(s.stored).toEqual(['other-2'])
  })
})
