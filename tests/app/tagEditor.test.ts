// The tag editor's state (app/utils/tagEditor.ts), against a fake server that keeps a tag
// list per board and holds the PUT rule: a `base` that is not the stored list is a conflict.
// Browser tests of 3 and 4 December 2026: the editor showed no tags for a board that had
// five, and one click on "+ breakout" left `breakout` alone. The mechanism of that loss is
// modelled, and held against, in tests/app/boardMeta.test.ts.
import { describe, expect, it } from 'vitest'
import { MAX_TAGS } from '~core/tags'
import { createTagEditor, fieldAfterAdd, tagFieldEnabled, TAGS_CHANGED_ELSEWHERE, TOO_MANY_TAGS, withTagChange, type TagWrite } from '../../app/utils/tagEditor'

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
/** Lets everything already settled run its course. */
const tick = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

/** The server: a stored list per board (board `b1` unless said); every write it was sent. */
function server(stored: string[]) {
  const s = {
    boards: { b1: stored } as Record<string, string[]>,
    get stored() {
      return s.boards.b1!
    },
    set stored(tags: string[]) {
      s.boards.b1 = tags
    },
    writes: [] as { tags: string[], base: string[] }[],
    reads: 0,
    /** Set to make reads fail. */
    down: false,
    /** Runs before each write is judged: another tab getting in first. */
    before: undefined as (() => void) | undefined,
    read: async (board: string) => {
      s.reads++
      if (s.down) throw new Error('offline')
      return [...(s.boards[board] ?? [])]
    },
    write: async (board: string, tags: string[], base: string[]): Promise<TagWrite> => {
      s.writes.push({ tags, base })
      s.before?.()
      const now = s.boards[board] ?? []
      if (base.join(' ') !== now.join(' ')) return { ok: false, conflict: [...now] }
      s.boards[board] = [...tags].sort()
      return { ok: true, tags: [...s.boards[board]] }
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
    const reading = e.open('b1')
    expect(e.state.value).toEqual({ kind: 'loading' })
    expect(await e.change({ add: 'breakout' })).toBe(false)
    expect(s.writes).toEqual([])
    expect(s.stored).toEqual(FIVE)
    await reading
    expect(e.state.value).toEqual({ kind: 'known', tags: FIVE })
  })

  it('a failed read is "failed", never an empty list; nothing is written; a retry recovers', async () => {
    const s = server(['led', 'timer'])
    s.down = true
    const e = createTagEditor(s)
    await e.open('b1')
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
    await e.open('b1')
    expect(e.state.value).toEqual({ kind: 'known', tags: [] })
    expect(await e.change({ add: 'timer' })).toBe(true)
    expect(s.writes).toEqual([{ tags: ['timer'], base: [] }])
  })

  it('a list already known stays on show while it is read again, and when that read fails', async () => {
    const s = server(['led', 'timer'])
    const e = createTagEditor(s)
    await e.open('b1')
    s.down = true
    const again = e.load()
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
    await again
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
    // The same board opened again (the tab shown again) does not start over.
    s.down = false
    s.stored = ['led']
    const reopened = e.open('b1')
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
    await reopened
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led'] })
  })

  it('a read that began before a write ended does not bring the older list back, and the tags are read again after', async () => {
    const slow = held<string[]>()
    let reads = 0
    const s = server(['timer'])
    const e = createTagEditor({ ...s, read: b => (reads++ === 1 ? slow.promise : s.read(b)) })
    await e.open('b1')
    const reading = e.load()
    expect(await e.change({ add: 'led' })).toBe(true)
    slow.resolve(['timer'])
    await reading
    await tick()
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led', 'timer'] })
    // The read set aside was made again: three reads in all, the last one after the write.
    expect(reads).toBe(3)
  })
})

describe('another board', () => {
  it('starts over as loading, and the board before\'s late read is ignored', async () => {
    const first = held<string[]>()
    const s = server(['led', 'timer'])
    s.boards.b2 = ['other']
    const e = createTagEditor({ ...s, read: b => (b === 'b1' ? first.promise : s.read(b)) })
    const old = e.open('b1')
    const now = e.open('b2')
    expect(e.state.value).toEqual({ kind: 'loading' })
    await now
    expect(e.state.value).toEqual({ kind: 'known', tags: ['other'] })
    first.resolve(['led', 'timer'])
    await old
    expect(e.state.value).toEqual({ kind: 'known', tags: ['other'] })
  })

  // Review of pull request 15, the exact order found: board A's write is out, the person
  // opens board B, B's read answers, then A's write returns. B's read was thrown away and
  // never made again: "Loading" for good, with nothing to press.
  it('opened while the board before is saving: its own read is used, whenever the old write returns', async () => {
    const writeA = held<TagWrite>()
    const s = server(['timer'])
    s.boards.b2 = ['synth']
    const e = createTagEditor({ ...s, write: (b, tags, base) => (b === 'b1' ? writeA.promise : s.write(b, tags, base)) })
    await e.open('b1')
    const saving = e.change({ add: 'led' })
    expect(e.saving.value).toBe(true)
    // Board B is opened and its read answers before A's write does.
    await e.open('b2')
    expect(e.state.value).toEqual({ kind: 'known', tags: ['synth'] })
    expect(e.saving.value).toBe(false)
    expect(tagFieldEnabled(e.state.value)).toBe(true)
    // A's write returns: nothing of it shows on B, and B can be changed.
    writeA.resolve({ ok: true, tags: ['led', 'timer'] })
    expect(await saving).toBe(false)
    await tick()
    expect(e.state.value).toEqual({ kind: 'known', tags: ['synth'] })
    expect(e.saving.value).toBe(false)
    expect(e.error.value).toBeNull()
    expect(await e.change({ add: 'audio' })).toBe(true)
    expect(s.boards.b2).toEqual(['audio', 'synth'])
  })

  it('the other order: the old write returns first, then the new board\'s read', async () => {
    const writeA = held<TagWrite>()
    const readB = held<string[]>()
    const s = server(['timer'])
    const e = createTagEditor({
      read: b => (b === 'b2' ? readB.promise : s.read(b)),
      write: () => writeA.promise
    })
    await e.open('b1')
    const saving = e.change({ add: 'led' })
    const opening = e.open('b2')
    writeA.resolve({ ok: true, tags: ['led', 'timer'] })
    expect(await saving).toBe(false)
    await tick()
    expect(e.state.value).toEqual({ kind: 'loading' })
    readB.resolve(['synth'])
    await opening
    expect(e.state.value).toEqual({ kind: 'known', tags: ['synth'] })
  })

  it('a failed read of the new board is "failed", with a retry; never loading for good', async () => {
    const writeA = held<TagWrite>()
    const s = server(['timer'])
    s.boards.b2 = ['synth']
    let down = true
    const e = createTagEditor({
      read: async (b) => {
        if (b === 'b2' && down) throw new Error('offline')
        return s.read(b)
      },
      write: () => writeA.promise
    })
    await e.open('b1')
    void e.change({ add: 'led' })
    await e.open('b2')
    expect(e.state.value).toEqual({ kind: 'failed' })
    writeA.resolve({ ok: true, tags: ['led', 'timer'] })
    await tick()
    expect(e.state.value).toEqual({ kind: 'failed' })
    down = false
    await e.load()
    expect(e.state.value).toEqual({ kind: 'known', tags: ['synth'] })
  })

  it('changes waiting for the board before are let go, and their callers told', async () => {
    const writeA = held<TagWrite>()
    const s = server(['timer'])
    s.boards.b2 = []
    const sent: string[] = []
    const e = createTagEditor({
      read: s.read,
      write: (b, tags, base) => {
        sent.push(`${b}:${tags.join(',')}`)
        return b === 'b1' ? writeA.promise : s.write(b, tags, base)
      }
    })
    await e.open('b1')
    const first = e.change({ add: 'led' })
    const second = e.change({ add: 'audio' })
    await e.open('b2')
    expect(await second).toBe(false)
    writeA.resolve({ ok: true, tags: ['led', 'timer'] })
    expect(await first).toBe(false)
    await tick()
    // `audio` was meant for the board before: it is never written to this one.
    expect(sent).toEqual(['b1:led,timer'])
    expect(e.state.value).toEqual({ kind: 'known', tags: [] })
  })
})

describe('adding and removing from a known list', () => {
  it('sends the whole list and the list it was made from', async () => {
    const s = server(['timer'])
    const e = createTagEditor(s)
    await e.open('b1')
    expect(await e.change({ add: 'led' })).toBe(true)
    expect(await e.change({ remove: 'timer' })).toBe(true)
    expect(s.writes).toEqual([{ tags: ['led', 'timer'], base: ['timer'] }, { tags: ['led'], base: ['led', 'timer'] }])
    expect(e.state.value).toEqual({ kind: 'known', tags: ['led'] })
    expect(e.error.value).toBeNull()
  })

  it('shows the list the server answers (a reserved tag it kept)', async () => {
    const s = server(['timer'])
    const e = createTagEditor({ ...s, write: async () => ({ ok: true, tags: ['featured', 'led', 'timer'] }) })
    await e.open('b1')
    await e.change({ add: 'led' })
    expect(e.state.value).toEqual({ kind: 'known', tags: ['featured', 'led', 'timer'] })
  })

  it('a tag already there writes nothing; a sixth tag is refused here, reserved ones aside', async () => {
    const s = server(['featured', ...FIVE])
    const e = createTagEditor(s)
    await e.open('b1')
    expect(await e.change({ add: 'led' })).toBe(true)
    expect(await e.change({ add: 'breakout' })).toBe(false)
    expect(e.error.value).toBe(`"breakout" was not added. ${TOO_MANY_TAGS}`)
    expect(FIVE).toHaveLength(MAX_TAGS)
    expect(s.writes).toEqual([])
  })

  it('a refusal is shown with the tag it was about, and the list stays as it was', async () => {
    const s = server(['timer'])
    const e = createTagEditor({ ...s, write: async () => ({ ok: false, message: 'Only an admin can set the tag "featured".' }) })
    await e.open('b1')
    expect(await e.change({ add: 'featured' })).toBe(false)
    expect(e.error.value).toBe('"featured" was not added. Only an admin can set the tag "featured".')
    expect(e.state.value).toEqual({ kind: 'known', tags: ['timer'] })
    // The next go starts clean.
    const ok = createTagEditor(s)
    await ok.open('b1')
    await ok.change({ add: 'led' })
    expect(ok.error.value).toBeNull()
  })
})

// Review of pull request 15: a second add or remove during a save was dropped without a word.
describe('what is done during a save waits its turn', () => {
  it('the field stays enabled all through a save; a second and a third change are applied after it, in order', async () => {
    const gate = held<null>()
    const s = server(['timer'])
    let first = true
    let calls = 0
    const e = createTagEditor({
      read: s.read,
      write: async (b, tags, base) => {
        calls++
        if (first) {
          first = false
          await gate.promise
        }
        return s.write(b, tags, base)
      }
    })
    await e.open('b1')
    const one = e.change({ add: 'led' })
    expect(e.saving.value).toBe(true)
    expect(tagFieldEnabled(e.state.value)).toBe(true)
    // Typed and entered while the first is still out.
    const two = e.change({ add: 'audio' })
    const three = e.change({ remove: 'timer' })
    await tick()
    // One write at a time: the two wait for the first to come back.
    expect(calls).toBe(1)
    gate.resolve(null)
    expect(await Promise.all([one, two, three])).toEqual([true, true, true])
    // Each was made from the list the one before left.
    expect(s.writes).toEqual([
      { tags: ['led', 'timer'], base: ['timer'] },
      { tags: ['audio', 'led', 'timer'], base: ['led', 'timer'] },
      { tags: ['audio', 'led'], base: ['audio', 'led', 'timer'] }
    ])
    expect(s.stored).toEqual(['audio', 'led'])
    expect(e.state.value).toEqual({ kind: 'known', tags: ['audio', 'led'] })
    expect(e.saving.value).toBe(false)
  })

  it('one that fails does not stop the ones after it, and its reason stays on show', async () => {
    const s = server(FIVE.slice(0, 4))
    const e = createTagEditor(s)
    await e.open('b1')
    const results = await Promise.all([e.change({ add: 'timer' }), e.change({ add: 'breakout' }), e.change({ remove: 'audio' }), e.change({ add: 'relay' })])
    expect(results).toEqual([true, false, true, true])
    expect(e.error.value).toBe(`"breakout" was not added. ${TOO_MANY_TAGS}`)
    expect(s.stored).toEqual(['fuzz-pedal', 'led', 'relay', 'sensor', 'timer'])
  })

  it('fieldAfterAdd: the field was emptied when the tag was sent; a failed add comes back unless something else was typed', () => {
    expect(fieldAfterAdd('', 'led', true)).toBe('')
    expect(fieldAfterAdd('aud', 'led', true)).toBe('aud')
    expect(fieldAfterAdd('', 'Fuzz Pedal', false)).toBe('Fuzz Pedal')
    expect(fieldAfterAdd('aud', 'led', false)).toBe('aud')
  })
})

describe('the server\'s list changed underneath', () => {
  it('an editor that believes the board has no tags adds one, and the others stay', async () => {
    const s = server([...FIVE.slice(0, 4)])
    const e = createTagEditor(s)
    await e.open('b1')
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
    await e.open('b1')
    s.stored = ['led', 'timer']
    expect(await e.change({ add: 'audio' })).toBe(true)
    expect(s.stored).toEqual(['audio', 'led', 'timer'])
    expect(s.writes).toEqual([{ tags: ['audio', 'timer'], base: ['timer'] }, { tags: ['audio', 'led', 'timer'], base: ['led', 'timer'] }])
  })

  it('a remove after an assistant replaced the list: only that tag goes, if it is still there', async () => {
    const s = server(['led', 'timer'])
    const e = createTagEditor(s)
    await e.open('b1')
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
    await e.open('b1')
    s.stored = [...FIVE]
    expect(await e.change({ add: 'breakout' })).toBe(false)
    expect(e.error.value).toBe(`"breakout" was not added. ${TOO_MANY_TAGS}`)
    expect(s.stored).toEqual(FIVE)
    expect(e.state.value).toEqual({ kind: 'known', tags: FIVE })
  })

  it('changed again during the second try: it stops, says so, and shows the list as it is', async () => {
    const s = server(['timer'])
    const e = createTagEditor(s)
    await e.open('b1')
    let n = 0
    s.before = () => {
      s.stored = [`other-${++n}`]
    }
    expect(await e.change({ add: 'led' })).toBe(false)
    expect(s.writes).toHaveLength(2)
    expect(e.error.value).toBe(`"led" was not added. ${TAGS_CHANGED_ELSEWHERE}`)
    expect(e.state.value).toEqual({ kind: 'known', tags: ['other-2'] })
    expect(s.stored).toEqual(['other-2'])
  })
})
