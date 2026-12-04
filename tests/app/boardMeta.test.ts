// What the app keeps of a board read (GET /api/boards/:key). The reproduction of the tag
// editor's data loss (browser tests of 3 and 4 December 2026): the read answered the board's
// tags and the app dropped them here, so the Board tab was handed "no tags" for a board that
// had some, and the next add was sent as the whole list.
import { describe, expect, it } from 'vitest'
import { boardMetaOf, type BoardMeta } from '../../app/composables/useLiveBoard'

const read = {
  id: 'b1', head: 3, board: {}, role: 'owner', name: 'TEST tags 2', owner: { name: 'Ada' }, visibility: 'view',
  signInToEdit: false, forkedFrom: null, tags: ['led', 'timer']
} as unknown as BoardMeta

describe('boardMetaOf', () => {
  it('keeps the tags the board read answered', () => {
    expect(boardMetaOf(read).tags).toEqual(['led', 'timer'])
  })

  it('leaves the tags unknown, never empty, when a read gives none', () => {
    const { tags: _, ...without } = read
    expect(boardMetaOf(without as BoardMeta).tags).toBeUndefined()
  })

  it('keeps the meta and nothing else of the read', () => {
    expect(Object.keys(boardMetaOf(read)).sort()).toEqual(['forkedFrom', 'name', 'owner', 'role', 'signInToEdit', 'tags', 'visibility'])
  })
})
