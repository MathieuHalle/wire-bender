// A stripboard's cuts through live editing. Until 0.3.1 the live document did not carry
// `cuts`: a board written through the API (an assistant's stripboard) opened in the browser
// with no cuts, so the page showed shorts the stored board did not have, and the next edit
// from the browser saved the board without its cuts.
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { runCheck } from '../../core/check'
import { blankBoard } from '../../core/boardPresets'
import type { BoardFile } from '../../core/schema'
import { openDb, type Db } from '../../server/db'
import { createBoard, getBoard } from '../../server/utils/boards'
import { GROUP_IDLE_MS, openRoom } from '../../server/utils/rooms'
import { docToBoard, writeBoard } from '../../shared/yboard'

let dir: string
let db: Db
let id: string

/** An 8-pin chip across four strips: without the cuts under it, each strip joins two of its pins. */
function stripboard(): BoardFile {
  const b = blankBoard('Cuts', { cols: 20, rows: 8, pitchMm: 2.54, type: 'one-sided' })
  return {
    ...b,
    board: { ...b.board, strips: [...'ABCDEFGH'].map(r => ({ from: `${r}1`, to: `${r}20` })) },
    nets: Object.fromEntries(['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8'].map(n => [n, { class: 'signal' }])),
    netClasses: { signal: { color: '#888888' } },
    parts: [{ ref: 'U1', footprint: 'dip8', at: 'C11', rotation: 0, pins: { 1: 'N1', 2: 'N2', 3: 'N3', 4: 'N4', 5: 'N5', 6: 'N6', 7: 'N7', 8: 'N8' } }],
    cuts: ['C12', 'D12', 'E12', 'F12']
  } as BoardFile
}

/** A browser tab: a doc that follows the room and sends it its own changes. */
function tab(peerId: string) {
  const r = openRoom(db, id)!
  const doc = new Y.Doc()
  r.join(peerId, 'Ada', { update: u => Y.applyUpdate(doc, u, 'remote'), awareness: () => {} }, { role: 'owner', viaLink: false, authorId: null, tokenId: null })
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(r.doc), 'remote')
  const last: { value: { ok: boolean, reason?: string } | null } = { value: null }
  doc.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') last.value = r.receive(peerId, 'Ada', u)
  })
  const board = (): BoardFile => {
    const p = docToBoard(doc, 0)
    if (!p.ok) throw new Error(p.errors.join())
    return p.board
  }
  const edit = (change: (b: BoardFile) => BoardFile) => {
    const before = board()
    writeBoard(doc, before, change(structuredClone(before)))
  }
  return { doc, board, edit, last, leave: () => r.leave(peerId) }
}

const shorts = (b: BoardFile) => runCheck(b).findings.filter(f => f.level === 'error').length

beforeEach(() => {
  vi.useFakeTimers()
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-rooms-cuts-'))
  db = openDb(dir)
  id = createBoard(db, stripboard(), 'create', 'Ada', 'local').id
})
afterEach(() => {
  vi.useRealTimers()
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('a stripboard\'s cuts in a room', () => {
  it('the browser gets the stored board\'s cuts, so it shows the same findings as the server', () => {
    const a = tab('a')
    expect(a.board().cuts).toEqual(['C12', 'D12', 'E12', 'F12'])
    expect(shorts(a.board())).toBe(shorts(getBoard(db, id)!.board))
    expect(shorts(a.board())).toBe(0)
    a.leave()
  })

  it('an edit of something else from the browser keeps the cuts in the saved board', () => {
    const a = tab('a')
    a.edit(b => ({ ...b, name: 'Cuts, renamed' }))
    expect(a.last.value).toEqual({ ok: true })
    vi.advanceTimersByTime(GROUP_IDLE_MS + 100)
    a.leave()
    const saved = getBoard(db, id)!.board
    expect(saved.name).toBe('Cuts, renamed')
    expect(saved.cuts).toEqual(['C12', 'D12', 'E12', 'F12'])
  })

  it('a cut made or removed in the browser is saved and reaches the other tab', () => {
    const a = tab('a')
    const b = tab('b')
    a.edit(x => ({ ...x, cuts: [...(x.cuts ?? []), 'G5'] }))
    expect(a.last.value).toEqual({ ok: true })
    expect(b.board().cuts).toContain('G5')
    a.edit((x) => {
      const { cuts: _, ...rest } = x
      return rest as BoardFile
    })
    expect(b.board().cuts).toBeUndefined()
    vi.advanceTimersByTime(GROUP_IDLE_MS + 100)
    a.leave()
    b.leave()
    expect(getBoard(db, id)!.board.cuts).toBeUndefined()
  })
})
