import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { blankBoard } from '~core/boardPresets'
import { boardFileSchema, type BoardFile } from '~core/schema'
import { boardToDoc, docToBoard, RECORDS, sameItems, SECTION_NAMES, SINGLES, writeBoard } from '#shared/yboard'

/** A small stripboard: one copper strip along each of rows A to H. */
const strip = (): BoardFile => {
  const b = blankBoard('S', { cols: 20, rows: 8, pitchMm: 2.54, type: 'one-sided' })
  return { ...b, board: { ...b.board, strips: [...'ABCDEFGH'].map(r => ({ from: `${r}1`, to: `${r}20` })) } }
}

describe('a stripboard\'s cuts in the live document', () => {
  it('survive boardToDoc and docToBoard', () => {
    const board = { ...strip(), cuts: ['C12', 'D12'] }
    const doc = new Y.Doc()
    boardToDoc(doc, board)
    const back = docToBoard(doc, 1)
    expect(back.ok ? [] : back.errors).toEqual([])
    if (back.ok) expect(back.board.cuts).toEqual(['C12', 'D12'])
  })

  it('a change of cuts alone is a change, and writeBoard carries it', () => {
    const before = strip()
    const after = { ...before, cuts: ['C12'] }
    expect(sameItems(before, after)).toBe(false)
    const doc = new Y.Doc()
    boardToDoc(doc, before)
    writeBoard(doc, before, after)
    const back = docToBoard(doc, 2)
    expect(back.ok).toBe(true)
    if (back.ok) expect(back.board.cuts).toEqual(['C12'])
  })
})

describe('the live document and the board file', () => {
  it('every part of a board file is carried by the live document', () => {
    // A field added to the format and not listed in shared/yboard.ts would be dropped by live
    // editing without a word, as `cuts` was until 0.3.1. `format` and `revision` are set by
    // docToBoard itself.
    const carried = new Set<string>([...SECTION_NAMES, ...RECORDS, ...SINGLES, 'format', 'revision'])
    expect(Object.keys(boardFileSchema.shape).filter(k => !carried.has(k))).toEqual([])
  })
})
