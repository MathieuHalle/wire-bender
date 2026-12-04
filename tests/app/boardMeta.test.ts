// The tag editor's data loss of 3 and 4 December 2026, as a mechanism, and what holds against
// it now. A board had tags; after a reload the Board tab's tag field was empty, and one click
// on "+ breakout" left the board with `breakout` alone.
//
// How it happened on main (v0.4.2), in three steps:
// 1. the app kept the board read (GET /api/boards/:key) as the board's meta without its `tags`;
// 2. so the page handed the editor `meta?.tags ?? []`: an empty list, and a NEW one on every
//    render, which the editor took each time as "the tags changed" and copied over its own;
// 3. an add sent that copy plus one tag as the board's whole list, and the server replaced.
//
// This file cannot run unchanged against main: `boardMetaOf` was only cut out of `fetchRole`
// by the fix, and the editor of main was a component with no state to test apart. So the old
// editor's state is written out here (`editorOfMain`, from origin/main's TagEditor.vue), and:
// - "the mechanism" drives it the way the page did and shows the loss, so the model is the bug;
// - "the board read keeps the tags" is step 1 on today's code. To see it fail, take
//   `tags` out of `boardMetaOf` (app/composables/useLiveBoard.ts): the list shown is empty again;
// - "the editor of today" goes through the same reload and click with the real state
//   (app/utils/tagEditor.ts). To see it fail, make `createTagEditor` start as
//   `{ kind: 'known', tags: [] }`, or drop `base` from what it writes;
// - "a tab left open" is the old editor against a server that asks a browser for `base`
//   (the real rule is tested in tests/server/tags.test.ts): it is refused, and says so.
import { describe, expect, it } from 'vitest'
import { boardMetaOf, type BoardMeta } from '../../app/composables/useLiveBoard'
import { createTagEditor, type TagWrite } from '../../app/utils/tagEditor'

const FOUR = ['audio', 'led', 'sensor', 'timer']

/** What GET /api/boards/:key answers for the owner. */
const read = (tags: string[]) => ({
  id: 'b1', head: 3, board: {}, role: 'owner', name: 'TEST tags 2', owner: { name: 'Ada' }, visibility: 'view',
  signInToEdit: false, forkedFrom: null, tags
}) as unknown as BoardMeta

/** The meta main kept of that read: everything but the tags (step 1). */
function metaOfMain(r: BoardMeta): BoardMeta {
  const { tags: _, ...rest } = boardMetaOf(r)
  return rest
}

type Answer = { ok: true, tags: string[] } | { ok: false, error: string }

/**
 * The state of main's editor. `render` is what Vue did on each render of the Board tab: the
 * prop is compared by identity (a watch on `props.tags`), and a new array resets the local
 * copy. `add` is its write: the local copy plus one, as the whole list, with no `base`.
 */
function editorOfMain(send: (tags: string[]) => Answer) {
  let prop: string[] | undefined
  let local: string[] = []
  let error: string | null = null
  return {
    render(tags: string[]) {
      if (tags !== prop) local = [...tags]
      prop = tags
    },
    add(tag: string) {
      const r = send([...local, tag])
      if (r.ok) local = r.tags
      else error = r.error
    },
    shown: () => local,
    error: () => error
  }
}

/** The page's expression for the editor's prop, as main wrote it: a new `[]` each time there is no list. */
const propOf = (meta: BoardMeta | null): string[] => meta?.tags ?? []

describe('the mechanism, with the pieces of main', () => {
  it('the editor shows no tags for a board that has four, and one add replaces them all', () => {
    const server = { tags: [...FOUR] }
    const replace = (tags: string[]): Answer => {
      server.tags = [...tags].sort()
      return { ok: true, tags: server.tags }
    }
    const meta = metaOfMain(read(server.tags))
    const editor = editorOfMain(replace)
    editor.render(propOf(meta))
    expect(editor.shown()).toEqual([])
    editor.add('breakout')
    expect(server.tags).toEqual(['breakout'])
  })

  it('without a reload too: tags added in the session vanish from the editor at the next render', () => {
    const server = { tags: [] as string[] }
    const replace = (tags: string[]): Answer => {
      server.tags = [...tags].sort()
      return { ok: true, tags: server.tags }
    }
    const meta = metaOfMain(read([]))
    const editor = editorOfMain(replace)
    editor.render(propOf(meta))
    for (const t of FOUR) editor.add(t)
    expect(editor.shown()).toEqual(FOUR)
    // Anything re-renders the Board tab (a revision, the clock of "last change"): a new empty array.
    editor.render(propOf(meta))
    expect(editor.shown()).toEqual([])
    editor.add('breakout')
    expect(server.tags).toEqual(['breakout'])
  })
})

describe('the board read keeps the tags', () => {
  it('boardMetaOf carries the tags the read answered, so what is made from the meta shows them', () => {
    const meta = boardMetaOf(read(FOUR))
    expect(meta.tags).toEqual(FOUR)
    // Even main's editor, fed this meta, shows the board's tags and adds to them.
    const server = { tags: [...FOUR] }
    const editor = editorOfMain((tags) => {
      server.tags = [...tags].sort()
      return { ok: true, tags: server.tags }
    })
    editor.render(propOf(meta))
    editor.render(propOf(meta))
    expect(editor.shown()).toEqual(FOUR)
    editor.add('breakout')
    expect(server.tags).toEqual(['audio', 'breakout', 'led', 'sensor', 'timer'])
  })

  it('a read that gives no tags leaves them unknown, never empty; nothing else of the read is kept', () => {
    const { tags: _, ...without } = read(FOUR)
    expect(boardMetaOf(without as BoardMeta).tags).toBeUndefined()
    expect(Object.keys(boardMetaOf(read(FOUR))).sort()).toEqual(['forkedFrom', 'name', 'owner', 'role', 'signInToEdit', 'tags', 'visibility'])
  })
})

describe('the editor of today, through the same reload and the same click', () => {
  it('shows the board\'s tags whatever the page renders, and writes the list with the tag added', async () => {
    const server = { tags: [...FOUR] }
    const writes: { tags: string[], base: string[] }[] = []
    const editor = createTagEditor({
      read: async () => [...server.tags],
      write: async (_board, tags, base): Promise<TagWrite> => {
        writes.push({ tags, base })
        if (base.join(' ') !== server.tags.join(' ')) return { ok: false, conflict: [...server.tags] }
        server.tags = [...tags].sort()
        return { ok: true, tags: [...server.tags] }
      }
    })
    // The reload. Until the read answers there is no list on show, and nothing to click.
    const opening = editor.open('b1')
    expect(editor.state.value).toEqual({ kind: 'loading' })
    await opening
    // The page renders as often as it likes: the editor is handed no list, so none can reset it.
    expect(editor.state.value).toEqual({ kind: 'known', tags: FOUR })
    expect(await editor.change({ add: 'breakout' })).toBe(true)
    expect(writes).toEqual([{ tags: ['audio', 'breakout', 'led', 'sensor', 'timer'], base: FOUR }])
    expect(server.tags).toEqual(['audio', 'breakout', 'led', 'sensor', 'timer'])
    expect(editor.state.value).toEqual({ kind: 'known', tags: server.tags })
  })
})

describe('a tab left open from before, against a server that asks a browser for `base`', () => {
  it('main\'s editor is refused, shows the server\'s message, and the board keeps its tags', () => {
    const server = { tags: [...FOUR] }
    const RELOAD = 'Reload the page: this tab\'s editor is out of date. Nothing was changed, and the board still has its tags.'
    // No `base` from a browser: 428 `{ error }` (server/utils/api.ts `setBoardTags`); main's editor shows `error` under its field.
    const editor = editorOfMain(() => ({ ok: false, error: RELOAD }))
    editor.render(propOf(metaOfMain(read(server.tags))))
    editor.add('breakout')
    expect(server.tags).toEqual(FOUR)
    expect(editor.error()).toBe(RELOAD)
  })
})
