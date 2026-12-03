// Browser test, 2 December 2026: a board opened to look only moved to the top of the board
// list with a new time. `boards.updated_at` is the last time the stored board changed: a save
// that changes nothing (a room emptying after a viewer, an API call that opened the room)
// writes nothing. The board list is its only reader (server/utils/boards.ts listBoards).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { openDb, type Db } from '../../server/db'
import { boards } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { getBoard, getBoardRow, listBoards, saveCurrent } from '../../server/utils/boards'
import { openRoom } from '../../server/utils/rooms'
import type { Who } from '../../server/utils/who'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const DAY = 24 * 60 * 60_000

let dir: string
let db: Db
let ada: Who & { kind: 'user' }
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-lastsaved-'))
  db = openDb(dir)
  const r = signIn(db, 'github', { id: 'gh-ada', name: 'Ada' })
  if (!r.ok) throw new Error('sign-in failed')
  ada = { kind: 'user', userId: r.userId, author: 'Ada', isAdmin: false, isPremium: false }
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A board of Ada's, last saved `daysAgo` days ago. */
function board(name: string, daysAgo: number): { id: string, saved: number } {
  const r = api.createOrImport(db, JSON.stringify({ board: { ...fixture, name } }), ada.author, ada.userId)
  const id = (r.body as { id: string }).id
  const saved = Date.now() - daysAgo * DAY
  db.update(boards).set({ updatedAt: saved }).where(eq(boards.id, id)).run()
  return { id, saved }
}
const order = () => listBoards(db, ada.userId, 'mine').map(b => b.name)
const savedAt = (id: string) => getBoardRow(db, id)!.updatedAt

describe('looking at a board does not change its "last change"', () => {
  it('a viewer joins and leaves: the same time, the same place in the list', () => {
    const old = board('old', 30)
    board('recent', 1)
    expect(order()).toEqual(['recent', 'old'])
    const room = openRoom(db, old.id)!
    room.join('peer-1', 'Visitor', { update: () => {}, awareness: () => {} }, { role: 'view', viaLink: true, authorId: null })
    room.leave('peer-1')
    expect(savedAt(old.id)).toBe(old.saved)
    expect(order()).toEqual(['recent', 'old'])
  })
  it('the owner opens it in the editor and closes it without an edit: the same', () => {
    const old = board('old', 30)
    board('recent', 1)
    const room = openRoom(db, old.id)!
    room.join('peer-1', 'Ada', { update: () => {}, awareness: () => {} }, { role: 'owner', viaLink: false, authorId: ada.userId })
    room.leave('peer-1')
    expect(savedAt(old.id)).toBe(old.saved)
    expect(order()).toEqual(['recent', 'old'])
  })
  it('API calls that read, or open the room and change nothing: the same', () => {
    const old = board('old', 30)
    board('recent', 1)
    const req = { key: old.id, who: ada }
    expect(api.checkBoard(db, req).status).toBe(200)
    expect(api.benchBoard(db, req, undefined, 'lr', 'json').status).toBe(200)
    expect(api.putBoard(db, req, JSON.stringify({ board: fixture, baseRevision: 99 })).status).toBe(409)
    expect(savedAt(old.id)).toBe(old.saved)
    expect(order()).toEqual(['recent', 'old'])
  })
  it('a save of the same board with its keys in another order writes nothing', () => {
    const old = board('old', 30)
    const stored = getBoard(db, old.id)!.board
    saveCurrent(db, old.id, Object.fromEntries(Object.entries(stored).reverse()) as unknown as BoardFile)
    expect(savedAt(old.id)).toBe(old.saved)
  })
})

describe('a change still does', () => {
  it('an edit through the API moves the board to the top', () => {
    const old = board('old', 30)
    board('recent', 1)
    const current = getBoard(db, old.id)!
    const next = { ...current.board, parts: current.board.parts.slice(1), legFolds: [] }
    const r = api.putBoard(db, { key: old.id, who: ada }, JSON.stringify({ board: next, baseRevision: current.head }))
    expect(r.status).toBe(200)
    expect(savedAt(old.id)).toBeGreaterThan(old.saved)
    expect(order()).toEqual(['old', 'recent'])
  })
  it('a live edit saved before its revision is made does too', () => {
    const old = board('old', 30)
    board('recent', 1)
    const current = getBoard(db, old.id)!.board
    saveCurrent(db, old.id, { ...current, trails: current.trails.slice(1) })
    expect(savedAt(old.id)).toBeGreaterThan(old.saved)
    expect(order()).toEqual(['old', 'recent'])
  })
})
