// What the preview picture of a board is (the board, a padlock, a blank board), said by the
// route in a header so that `get_board_picture` never captions a padlock as the board.
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { blankBoard } from '../../core/boardPresets'
import { openDb, type Db } from '../../server/db'
import { boards } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import { unlockEntry } from '../../server/utils/boardAccess'
import { createBoard, getBoardRow } from '../../server/utils/boards'
import { LOCKED_SVG, MAX_PREVIEW_HOLES, PLAIN_SVG, previewBoard, renderPng, resetPreviews } from '../../server/utils/preview'
import { MAX_PREVIEW_PARTS } from '../../export/previewSvg'
import { PREVIEW_KIND_HEADER, previewKind } from '../../server/utils/previewKind'
import type { Who } from '../../server/utils/who'

let dir: string
let db: Db

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-preview-kind-'))
  db = openDb(dir)
  resetPreviews()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function user(name: string): Who & { kind: 'user' } {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  return { kind: 'user', userId: r.userId, author: name }
}

describe('previewKind', () => {
  it('says what previewBoard draws: the board, the padlock of a locked link, the blank board of one too large, nothing for an unknown key', async () => {
    const ada = user('Ada')
    const bob = user('Bob')
    const small = createBoard(db, blankBoard('Small', { cols: 10, rows: 8, pitchMm: 2.54, type: 'one-sided' }), 'create', 'Ada', ada.userId)
    const side = Math.ceil(Math.sqrt(MAX_PREVIEW_HOLES)) + 1
    const large = createBoard(db, blankBoard('Large', { cols: side, rows: side, pitchMm: 2.54, type: 'one-sided' }), 'create', 'Ada', ada.userId)
    // Small, but with more parts than the drawing takes on: plain too, by the drawing's own test.
    const crowdedFile = blankBoard('Crowded', { cols: 30, rows: 8, pitchMm: 2.54, type: 'one-sided' })
    const crowded = createBoard(db, {
      ...crowdedFile,
      parts: Array.from({ length: MAX_PREVIEW_PARTS + 1 }, (_, i) => ({ ref: `R${i}`, footprint: 'axial', at: 'B2', to: 'B6', rotation: 0 as const, pins: {} })) as typeof crowdedFile.parts
    }, 'create', 'Ada', ada.userId)
    db.update(boards).set({ visibility: 'view', passwordHash: 'h:secret' }).where(eq(boards.id, small.id)).run()
    const link = getBoardRow(db, small.id)!.linkId
    const locked = await renderPng(LOCKED_SVG)
    const plain = await renderPng(PLAIN_SVG)

    const cases: [string, { key: string, who: Who, unlocked?: string[] }, ReturnType<typeof previewKind>][] = [
      ['the owner by board id', { key: small.id, who: ada }, 'board'],
      ['a link whose password is not entered', { key: link, who: bob }, 'locked'],
      ['the same link, unlocked', { key: link, who: bob, unlocked: [unlockEntry(link, 'h:secret')] }, 'board'],
      ['a board too large to draw', { key: large.id, who: ada }, 'plain'],
      ['a small board with too many parts to draw', { key: crowded.id, who: ada }, 'plain'],
      ['someone else\'s board id', { key: small.id, who: bob }, null],
      ['an unknown key', { key: 'nope', who: ada }, null]
    ]
    for (const [name, req, kind] of cases) {
      expect(previewKind(db, req), name).toBe(kind)
      // In step with the picture itself.
      const r = await previewBoard(db, req)
      expect(r.status, name).toBe(kind === null ? 404 : 200)
      if (kind === 'locked') expect(Buffer.compare(r.body as Buffer, locked), name).toBe(0)
      if (kind === 'plain') expect(Buffer.compare(r.body as Buffer, plain), name).toBe(0)
      if (kind === 'board') for (const other of [locked, plain]) expect(Buffer.compare(r.body as Buffer, other), name).not.toBe(0)
    }
    expect(PREVIEW_KIND_HEADER).toBe('x-wirebender-preview')
  })
})
