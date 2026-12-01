// The limits a server's settings choose (guard rails spec): the board cap of non-premium
// accounts, the storage ceiling per account (by account kind), and what `GET /api/me` says about both.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { openDb, type Db } from '../../server/db'
import { boards, revisions, users } from '../../server/db/schema'
import { meBody, signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { commitRevision, createBoard, getBoardRow } from '../../server/utils/boards'
import { exportAll, exportBundle, importBundle, resetExportRate } from '../../server/utils/bundles'
import { createRefusal, deleteBoardForGood, fork, resetCreateRate, restoreAccount, trashBoard, untrashBoard, withCreateLimit } from '../../server/utils/lifecycle'
import { DEFAULT_RATE, MB, accountBytes, accountLimits, boardCount, boardLimitOf, limitSettings, storageFull, storageLimitOf, storageRefusal } from '../../server/utils/limits'
import type { Who } from '../../server/utils/who'

let dir: string
let db: Db
const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const LOCAL: Who & { userId: string } = { kind: 'local', userId: 'local', author: 'Local · This computer' }

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-limits-'))
  db = openDb(dir)
  resetCreateRate()
  resetExportRate()
})
afterEach(() => {
  vi.unstubAllEnvs()
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

type User = Who & { kind: 'user' }

function user(name: string, isPremium = false): User {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  db.update(users).set({ isPremium: isPremium ? 1 : 0 }).where(eq(users.id, r.userId)).run()
  return { kind: 'user', userId: r.userId, author: name, isAdmin: false, isPremium }
}

/** `n` boards of `who`, made past the limits (as boards made before a limit was lowered). */
function boardsOf(who: Who & { userId: string }, n: number): string[] {
  return Array.from({ length: n }, () => createBoard(db, fixture, 'import', 'x', who.userId, who.userId).id)
}

const create = (who: Who & { userId: string }) =>
  withCreateLimit(db, who, fits => api.createOrImport(db, JSON.stringify({ board: fixture }), 'x', who.userId, null, fits))
const createEmpty = (who: Who & { userId: string }) =>
  withCreateLimit(db, who, fits => api.createOrImport(db, JSON.stringify({ name: 'New', cols: 10, rows: 8, type: 'one-sided' }), 'x', who.userId, null, fits))
const bundleOf = (id: string, who: Who) => exportBundle(db, { key: id, who }).body as Uint8Array
const importAs = (who: User, zip: Uint8Array) => withCreateLimit(db, who, fits => importBundle(db, zip, who, fits))
const owned = (who: Who & { userId: string }) => db.select().from(boards).where(eq(boards.ownerId, who.userId)).all().length

const boardLimit = (n: number, premium = false) =>
  ({ status: 403, body: { error: `Board limit reached (${n}). Move some to the trash${premium ? '' : ' or ask for premium'}.` } })

describe('the limit settings', () => {
  it('unset: the built-in board limits, no storage ceiling, the default rates', () => {
    expect(limitSettings({})).toEqual({ maxBoards: 200, premiumMaxBoards: 2000, maxStorageBytes: null, premiumMaxStorageBytes: null, rate: { all: 600, writes: 120, signIn: 20 } })
    expect(DEFAULT_RATE).toEqual({ all: 600, writes: 120, signIn: 20 })
    // An empty value (a line left blank in .env) is unset.
    expect(limitSettings({ WIREBENDER_MAX_BOARDS: '', WIREBENDER_MAX_STORAGE_MB: ' ', WIREBENDER_MAX_STORAGE_MB_PREMIUM: '' })).toEqual(limitSettings({}))
  })

  it('each setting is read', () => {
    expect(limitSettings({
      WIREBENDER_MAX_BOARDS: '3', WIREBENDER_MAX_STORAGE_MB: '50', WIREBENDER_RATE_LIMIT: '1000', WIREBENDER_RATE_LIMIT_WRITES: '60', WIREBENDER_RATE_LIMIT_SIGN_IN: '5'
    })).toEqual({ maxBoards: 3, premiumMaxBoards: 2000, maxStorageBytes: 50 * MB, premiumMaxStorageBytes: 50 * MB, rate: { all: 1000, writes: 60, signIn: 5 } })
    expect(limitSettings({ WIREBENDER_MAX_STORAGE_MB: '50', WIREBENDER_MAX_STORAGE_MB_PREMIUM: '1000' })).toMatchObject({ maxStorageBytes: 50 * MB, premiumMaxStorageBytes: 1000 * MB })
  })

  it('the storage ceiling by account kind: one setting for everyone, a second for premium accounts', () => {
    // Nothing set: no ceiling for anyone.
    expect(storageLimitOf(false, {})).toBeNull()
    expect(storageLimitOf(true, {})).toBeNull()
    // Only WIREBENDER_MAX_STORAGE_MB, as before there was a second setting: everyone's ceiling.
    expect(storageLimitOf(false, { WIREBENDER_MAX_STORAGE_MB: '50' })).toBe(50 * MB)
    expect(storageLimitOf(true, { WIREBENDER_MAX_STORAGE_MB: '50' })).toBe(50 * MB)
    expect(storageLimitOf(true, { WIREBENDER_MAX_STORAGE_MB: '50', WIREBENDER_MAX_STORAGE_MB_PREMIUM: ' ' })).toBe(50 * MB)
    // Both: each kind has its own.
    const both = { WIREBENDER_MAX_STORAGE_MB: '50', WIREBENDER_MAX_STORAGE_MB_PREMIUM: '1000' }
    expect(storageLimitOf(false, both)).toBe(50 * MB)
    expect(storageLimitOf(true, both)).toBe(1000 * MB)
    // A premium account never has less than a non-premium one.
    const smaller = { WIREBENDER_MAX_STORAGE_MB: '50', WIREBENDER_MAX_STORAGE_MB_PREMIUM: '10' }
    expect(storageLimitOf(false, smaller)).toBe(50 * MB)
    expect(storageLimitOf(true, smaller)).toBe(50 * MB)
  })

  it('a premium account may own 2000 boards, or the setting if it is larger', () => {
    expect(boardLimitOf(true, { WIREBENDER_MAX_BOARDS: '5' })).toBe(2000)
    expect(boardLimitOf(false, { WIREBENDER_MAX_BOARDS: '5' })).toBe(5)
    expect(boardLimitOf(true, { WIREBENDER_MAX_BOARDS: '5000' })).toBe(5000)
    expect(boardLimitOf(false, { WIREBENDER_MAX_BOARDS: '0' })).toBe(0)
  })

  it('WIREBENDER_RATE_LIMIT=0 turns the write and sign-in limits off too', () => {
    expect(limitSettings({ WIREBENDER_RATE_LIMIT: '0', WIREBENDER_RATE_LIMIT_WRITES: '60' }).rate).toEqual({ all: 0, writes: 0, signIn: 0 })
    expect(limitSettings({ WIREBENDER_RATE_LIMIT_WRITES: '0' }).rate).toEqual({ all: 600, writes: 0, signIn: 20 })
  })

  it('a wrong value stops the server, naming the variable', () => {
    for (const bad of ['-1', '1.5', 'ten', '1e3', '0x10', '5 boards']) {
      expect(() => limitSettings({ WIREBENDER_MAX_BOARDS: bad })).toThrow(`WIREBENDER_MAX_BOARDS must be a whole number, 0 or more; this is not: ${bad}`)
    }
    expect(() => limitSettings({ WIREBENDER_MAX_STORAGE_MB: '0' })).toThrow('WIREBENDER_MAX_STORAGE_MB must be a whole number, 1 or more; this is not: 0')
    for (const bad of ['0', '-1', '1.5', 'lots', '1000MB']) {
      expect(() => limitSettings({ WIREBENDER_MAX_STORAGE_MB: '50', WIREBENDER_MAX_STORAGE_MB_PREMIUM: bad }))
        .toThrow(`WIREBENDER_MAX_STORAGE_MB_PREMIUM must be a whole number, 1 or more; this is not: ${bad}`)
    }
    // The premium ceiling alone would hold premium accounts and nobody else.
    expect(() => limitSettings({ WIREBENDER_MAX_STORAGE_MB_PREMIUM: '1000' }))
      .toThrow('WIREBENDER_MAX_STORAGE_MB_PREMIUM needs WIREBENDER_MAX_STORAGE_MB too: the ceiling of non-premium accounts')
    expect(() => limitSettings({ WIREBENDER_MAX_STORAGE_MB: '', WIREBENDER_MAX_STORAGE_MB_PREMIUM: '1000' })).toThrow('needs WIREBENDER_MAX_STORAGE_MB too')
    expect(() => limitSettings({ WIREBENDER_RATE_LIMIT: 'off' })).toThrow('WIREBENDER_RATE_LIMIT must be a whole number, 0 or more; this is not: off')
    expect(() => limitSettings({ WIREBENDER_RATE_LIMIT_WRITES: '-5' })).toThrow('WIREBENDER_RATE_LIMIT_WRITES')
    expect(() => limitSettings({ WIREBENDER_RATE_LIMIT_SIGN_IN: 'x' })).toThrow('WIREBENDER_RATE_LIMIT_SIGN_IN')
  })
})

describe('the board cap of non-premium accounts (WIREBENDER_MAX_BOARDS)', () => {
  beforeEach(() => {
    vi.stubEnv('WIREBENDER_MAX_BOARDS', '3')
  })

  it('every route that makes a board is refused at the cap: new, import, duplicate, fork, bundle import', () => {
    const ada = user('Ada')
    const bob = user('Bob')
    const [first] = boardsOf(ada, 2)
    const bobs = boardsOf(bob, 1)[0]!
    const zip = bundleOf(first!, ada)
    expect(create(ada).status).toBe(200)
    expect(owned(ada)).toBe(3)

    const refused = boardLimit(3)
    expect(createRefusal(db, ada)).toEqual(refused)
    expect(create(ada)).toEqual(refused)
    expect(createEmpty(ada)).toEqual(refused)
    expect(fork(db, { key: first!, who: ada })).toEqual(refused)
    expect(fork(db, { key: getBoardRow(db, bobs)!.linkId, who: ada })).toEqual(refused)
    expect(importAs(ada, zip)).toEqual(refused)
    expect(owned(ada)).toBe(3)
    // Bob has room.
    expect(importAs(bob, zip).status).toBe(201)
  })

  it('the trash does not count; restoring from it is refused at the cap', () => {
    const ada = user('Ada')
    const [a] = boardsOf(ada, 3)
    expect(create(ada)).toEqual(boardLimit(3))
    expect(trashBoard(db, { key: a!, who: ada }).status).toBe(200)
    expect(create(ada).status).toBe(200)
    expect(untrashBoard(db, { key: a!, who: ada })).toEqual(boardLimit(3))
    expect(boardCount(db, ada.userId)).toBe(3)
  })

  it('an account over the cap keeps everything: it opens, edits, undoes, exports, trashes and deletes, but makes no more', () => {
    const ada = user('Ada')
    const ids = boardsOf(ada, 5)
    const key = { key: ids[0]!, who: ada }
    expect(create(ada)).toEqual(boardLimit(3))
    expect(owned(ada)).toBe(5)

    expect(api.getBoardResponse(db, key).status).toBe(200)
    expect(api.putBoard(db, key, JSON.stringify({ board: { ...fixture, name: 'Edited' }, baseRevision: 1 }))).toEqual({ status: 200, body: { revision: 2 } })
    expect(api.undoBoard(db, key).status).toBe(200)
    expect(api.restoreRevision(db, key, '2').status).toBe(200)
    expect(api.renameBoard(db, key, JSON.stringify({ name: 'Renamed' })).status).toBe(200)
    expect(api.downloadBoard(db, key).status).toBe(200)
    expect(exportBundle(db, key).status).toBe(200)
    expect(Object.keys(exportAll(db, ada.userId)).length).toBeGreaterThan(0)
    expect(trashBoard(db, key).status).toBe(200)
    expect(deleteBoardForGood(db, key, JSON.stringify({ confirm: 'Renamed' }))).toEqual({ status: 200, body: { ok: true } })
    // Still over: four boards, a cap of three.
    expect(create(ada)).toEqual(boardLimit(3))
    expect(trashBoard(db, { key: ids[1]!, who: ada }).status).toBe(200)
    expect(trashBoard(db, { key: ids[2]!, who: ada }).status).toBe(200)
    expect(create(ada).status).toBe(200)
  })

  it('an account that loses premium keeps its boards and makes no more past the cap', () => {
    const pam = user('Pam', true)
    boardsOf(pam, 4)
    expect(create(pam).status).toBe(200)
    const now: User = { ...pam, isPremium: false }
    expect(create(now)).toEqual(boardLimit(3))
    expect(owned(pam)).toBe(5)
    expect(api.putBoard(db, { key: db.select().from(boards).get()!.id, who: now }, JSON.stringify({ board: fixture })).status).toBe(200)
  })

  it('premium accounts and the local user are not held to it', () => {
    const pam = user('Pam', true)
    boardsOf(pam, 3)
    boardsOf(LOCAL, 3)
    expect(create(pam).status).toBe(200)
    expect(create(LOCAL).status).toBe(200)
  })

  it('0 lets no non-premium account make a board', () => {
    vi.stubEnv('WIREBENDER_MAX_BOARDS', '0')
    expect(create(user('Ada'))).toEqual(boardLimit(0))
    expect(create(user('Pam', true)).status).toBe(200)
  })

  it('restoring a deleted account is never refused: it makes no board', () => {
    const ada = user('Ada')
    boardsOf(ada, 5)
    db.update(users).set({ deletedAt: 1 }).where(eq(users.id, ada.userId)).run()
    expect(restoreAccount(db, ada.userId)).toBe(true)
    expect(owned(ada)).toBe(5)
  })
})

describe('what an account stores', () => {
  it('is the bytes of every board it owns and of every revision, trash included', () => {
    const ada = user('Ada')
    const bob = user('Bob')
    expect(accountBytes(db, ada.userId)).toBe(0)
    const [a, b] = boardsOf(ada, 2)
    boardsOf(bob, 1)
    commitRevision(db, a!, { board: { ...fixture, name: 'Café ☕' }, author: 'Ada', how: 'edit' })
    // Counted by hand: Ada's two boards and their three revisions, in UTF-8 bytes.
    const adaBoards = new Set([a, b])
    const texts = [
      ...db.select().from(boards).all().filter(r => adaBoards.has(r.id)).map(r => r.current),
      ...db.select().from(revisions).all().filter(r => adaBoards.has(r.boardId)).map(r => r.board)
    ]
    expect(texts).toHaveLength(5)
    const byHand = texts.reduce((n, t) => n + Buffer.byteLength(t), 0)
    expect(accountBytes(db, ada.userId)).toBe(byHand)
    // Bytes, not characters: the renamed board has both.
    expect(byHand).toBeGreaterThan(texts.reduce((n, t) => n + t.length, 0))

    trashBoard(db, { key: b!, who: ada })
    expect(accountBytes(db, ada.userId)).toBe(byHand)
    deleteBoardForGood(db, { key: b!, who: ada }, JSON.stringify({ confirm: fixture.name }))
    expect(accountBytes(db, ada.userId)).toBeLessThan(byHand)
  })
})

describe('the storage ceiling per account (WIREBENDER_MAX_STORAGE_MB)', () => {
  /** A board of about `bytes` bytes as stored: the fixture with a long name. */
  const big = (bytes: number): BoardFile => ({ ...fixture, name: 'x'.repeat(bytes) })
  /** Fill `who`'s account to about `mb` MB with one board's history. */
  function fill(who: Who & { userId: string }, mb: number): string {
    const { id } = createBoard(db, fixture, 'import', 'x', who.userId, who.userId)
    for (let i = 0; i < mb * 2 - 1; i++) commitRevision(db, id, { board: big(500_000), author: 'x', how: 'edit' })
    return id
  }
  const full = (who: User, mb = 1) => ({ status: 403, body: { error: storageFull(accountBytes(db, who.userId), mb * MB) } })

  beforeEach(() => {
    vi.stubEnv('WIREBENDER_MAX_STORAGE_MB', '1')
  })

  it('unset: nothing is refused, however much is stored', () => {
    vi.stubEnv('WIREBENDER_MAX_STORAGE_MB', '')
    const ada = user('Ada')
    fill(ada, 2)
    expect(storageRefusal(db, ada)).toBeNull()
    expect(create(ada).status).toBe(200)
  })

  it('an account at the ceiling makes no new board by any route, and is told how to make room', () => {
    const ada = user('Ada')
    const bob = user('Bob')
    const id = fill(ada, 1)
    const bobs = boardsOf(bob, 1)[0]!
    const zip = bundleOf(bobs, bob)
    expect(accountBytes(db, ada.userId)).toBeGreaterThan(MB)
    const refused = full(ada)
    expect(refused.body.error).toMatch(/^Storage limit reached \(1\.\d of 1\.0 MB\)\. Your boards still work\. To make room, download a board you no longer need, then delete it for good from the trash\.$/)
    expect(createRefusal(db, ada)).toEqual(refused)
    expect(create(ada)).toEqual(refused)
    expect(createEmpty(ada)).toEqual(refused)
    expect(fork(db, { key: id, who: ada })).toEqual(refused)
    expect(fork(db, { key: getBoardRow(db, bobs)!.linkId, who: ada })).toEqual(refused)
    expect(importAs(ada, zip)).toEqual(refused)
    expect(owned(ada)).toBe(1)
    // Per account: Bob is not held by what Ada stores.
    expect(create(bob).status).toBe(200)
  })

  it('a new board must fit: one that would pass the ceiling is refused whole', () => {
    const ada = user('Ada')
    const bob = user('Bob', true)
    // Under the ceiling, with room for a small board but not for a large one or a long history.
    const { id } = createBoard(db, big(300_000), 'import', 'x', ada.userId, ada.userId)
    expect(accountBytes(db, ada.userId)).toBeLessThan(MB)
    expect(createRefusal(db, ada)).toBeNull()
    expect(fork(db, { key: id, who: ada })).toEqual(full(ada))
    const history = fill(bob, 1)
    const before = db.select().from(revisions).all().length
    expect(importAs(ada, exportBundle(db, { key: history, who: bob }).body as Uint8Array)).toEqual(full(ada))
    expect(db.select().from(revisions).all()).toHaveLength(before)
    expect(owned(ada)).toBe(1)
    expect(create(ada).status).toBe(200)
    expect(createEmpty(ada).status).toBe(200)
  })

  it('existing boards are never locked: editing, undo, restore, rename, exports, the trash and deleting all work over the ceiling', () => {
    const ada = user('Ada')
    const id = fill(ada, 1)
    const key = { key: id, who: ada }
    const head = getBoardRow(db, id)!.head
    expect(api.putBoard(db, key, JSON.stringify({ board: big(400_000), baseRevision: head }))).toEqual({ status: 200, body: { revision: head + 1 } })
    expect(api.undoBoard(db, key).status).toBe(200)
    expect(api.redoBoard(db, key).status).toBe(200)
    expect(api.restoreRevision(db, key, '1').status).toBe(200)
    expect(api.renameBoard(db, key, JSON.stringify({ name: 'Kept' })).status).toBe(200)
    expect(api.downloadBoard(db, key).status).toBe(200)
    expect(exportBundle(db, key).status).toBe(200)
    expect(trashBoard(db, key).status).toBe(200)
    // The trash still counts as storage, and restoring from it adds nothing: allowed.
    expect(create(ada).status).toBe(403)
    expect(untrashBoard(db, key)).toEqual({ status: 200, body: { trashedAt: null } })
    expect(trashBoard(db, key).status).toBe(200)
    expect(deleteBoardForGood(db, key, JSON.stringify({ confirm: 'Kept' })).status).toBe(200)
    // Deleting for good made room.
    expect(accountBytes(db, ada.userId)).toBe(0)
    expect(create(ada).status).toBe(200)
  })

  it('holds for premium accounts too with no premium setting, never for the local user', () => {
    const pam = user('Pam', true)
    fill(pam, 1)
    fill(LOCAL, 1)
    expect(create(pam)).toEqual(full(pam))
    expect(create(LOCAL).status).toBe(200)
  })

  describe('with a larger ceiling for premium accounts (WIREBENDER_MAX_STORAGE_MB_PREMIUM)', () => {
    beforeEach(() => {
      vi.stubEnv('WIREBENDER_MAX_STORAGE_MB_PREMIUM', '3')
    })

    it('each kind is held to its own ceiling, by every route that makes a board', () => {
      const ada = user('Ada')
      const pam = user('Pam', true)
      fill(ada, 1)
      const pams = fill(pam, 1)
      // Both store just over 1 MB: past the non-premium ceiling, well under the premium one.
      expect(create(ada)).toEqual(full(ada))
      expect(storageRefusal(db, pam)).toBeNull()
      expect(createRefusal(db, pam)).toBeNull()
      expect(create(pam).status).toBe(200)
      expect(createEmpty(pam).status).toBe(200)
      // A copy of Pam's 1 MB history fits once (about 2 MB of 3), not twice.
      const zip = bundleOf(pams, pam)
      expect(importAs(pam, zip).status).toBe(201)
      expect(accountBytes(db, pam.userId)).toBeLessThan(3 * MB)
      const refused = full(pam, 3)
      expect(refused.body.error).toMatch(/^Storage limit reached \(2\.\d of 3\.0 MB\)\./)
      expect(importAs(pam, zip)).toEqual(refused)
      // At the premium ceiling, nothing new is made.
      fill(pam, 1)
      expect(accountBytes(db, pam.userId)).toBeGreaterThan(3 * MB)
      const atCeiling = full(pam, 3)
      expect(createRefusal(db, pam)).toEqual(atCeiling)
      expect(create(pam)).toEqual(atCeiling)
      expect(createEmpty(pam)).toEqual(atCeiling)
      expect(fork(db, { key: pams, who: pam })).toEqual(atCeiling)
    })

    it('an account that loses premium over the smaller ceiling keeps everything and makes no new board', () => {
      const pam = user('Pam', true)
      const id = fill(pam, 2)
      expect(create(pam).status).toBe(200)
      const before = owned(pam)
      db.update(users).set({ isPremium: 0 }).where(eq(users.id, pam.userId)).run()
      const now: User = { ...pam, isPremium: false }
      const key = { key: id, who: now }
      // Told the non-premium ceiling, by every route.
      const refused = full(now)
      expect(refused.body.error).toMatch(/^Storage limit reached \(2\.\d of 1\.0 MB\)\. Your boards still work\./)
      expect(createRefusal(db, now)).toEqual(refused)
      expect(create(now)).toEqual(refused)
      expect(createEmpty(now)).toEqual(refused)
      expect(fork(db, key)).toEqual(refused)
      const bob = user('Bob')
      expect(importAs(now, bundleOf(boardsOf(bob, 1)[0]!, bob))).toEqual(refused)
      expect(owned(pam)).toBe(before)
      // Everything it has still opens, edits, exports, and can be trashed, restored and deleted.
      const head = getBoardRow(db, id)!.head
      expect(api.getBoardResponse(db, key).status).toBe(200)
      expect(api.putBoard(db, key, JSON.stringify({ board: big(400_000), baseRevision: head }))).toEqual({ status: 200, body: { revision: head + 1 } })
      expect(api.undoBoard(db, key).status).toBe(200)
      expect(api.restoreRevision(db, key, '1').status).toBe(200)
      expect(api.renameBoard(db, key, JSON.stringify({ name: 'Kept' })).status).toBe(200)
      expect(api.downloadBoard(db, key).status).toBe(200)
      expect(exportBundle(db, key).status).toBe(200)
      expect(Object.keys(exportAll(db, pam.userId)).length).toBeGreaterThan(0)
      expect(trashBoard(db, key).status).toBe(200)
      expect(untrashBoard(db, key)).toEqual({ status: 200, body: { trashedAt: null } })
      expect(trashBoard(db, key).status).toBe(200)
      expect(deleteBoardForGood(db, key, JSON.stringify({ confirm: 'Kept' })).status).toBe(200)
      // Under the smaller ceiling again: it makes boards as any non-premium account.
      expect(accountBytes(db, pam.userId)).toBeLessThan(MB)
      expect(create(now).status).toBe(200)
    })

    it('an account that gains premium has the larger ceiling at once', () => {
      const ada = user('Ada')
      fill(ada, 1)
      expect(create(ada)).toEqual(full(ada))
      expect(create({ ...ada, isPremium: true }).status).toBe(200)
    })

    it('the local user is still held to neither', () => {
      fill(LOCAL, 4)
      expect(create(LOCAL).status).toBe(200)
    })
  })

  it('a board\'s storage is its owner\'s, whoever edits it through an edit link', () => {
    const ada = user('Ada')
    const bob = user('Bob')
    const { id } = createBoard(db, fixture, 'import', 'x', ada.userId, ada.userId)
    db.update(boards).set({ visibility: 'edit' }).where(eq(boards.id, id)).run()
    const link = getBoardRow(db, id)!.linkId
    const before = accountBytes(db, ada.userId)
    const parts = fixture.parts.map(p => ({ ...p, value: 'edited by Bob' }))
    expect(api.putBoard(db, { key: link, who: bob }, JSON.stringify({ board: { ...fixture, parts } })).status).toBe(200)
    expect(accountBytes(db, ada.userId)).toBeGreaterThan(before + 10_000)
    expect(accountBytes(db, bob.userId)).toBe(0)
  })
})

describe('GET /api/me limits', () => {
  const state = (who: Who) => ({ who, account: null, pendingDeletion: false })

  it('a signed-in account: its board count without the trash, its limit, and no storage with no ceiling', () => {
    const ada = user('Ada')
    const [a] = boardsOf(ada, 3)
    trashBoard(db, { key: a!, who: ada })
    expect(accountLimits(db, state(ada), {})).toEqual({ boards: { count: 2, limit: 200 }, storage: null })
    expect(accountLimits(db, state({ ...ada, isPremium: true }), {})).toEqual({ boards: { count: 2, limit: 2000 }, storage: null })
    expect(accountLimits(db, state(ada), { WIREBENDER_MAX_BOARDS: '2' })?.boards).toEqual({ count: 2, limit: 2 })
  })

  it('with a ceiling: the bytes stored (trash included) and the ceiling', () => {
    const ada = user('Ada')
    const [a] = boardsOf(ada, 2)
    trashBoard(db, { key: a!, who: ada })
    const env = { WIREBENDER_MAX_STORAGE_MB: '25' }
    expect(accountLimits(db, state(ada), env)).toEqual({ boards: { count: 1, limit: 200 }, storage: { usedBytes: accountBytes(db, ada.userId), limitBytes: 25 * MB } })
    expect(accountBytes(db, ada.userId)).toBeGreaterThan(40_000)
  })

  it('the ceiling shown is the one for the account\'s kind, for a deleted account waiting for its restore too', () => {
    const pam = user('Pam', true)
    boardsOf(pam, 1)
    const usedBytes = accountBytes(db, pam.userId)
    const env = { WIREBENDER_MAX_STORAGE_MB: '50', WIREBENDER_MAX_STORAGE_MB_PREMIUM: '1000' }
    expect(accountLimits(db, state(pam), env)?.storage).toEqual({ usedBytes, limitBytes: 1000 * MB })
    // Premium lost: the smaller ceiling, the same bytes.
    expect(accountLimits(db, state({ ...pam, isPremium: false }), env)?.storage).toEqual({ usedBytes, limitBytes: 50 * MB })
    expect(meBody(db, 'public', state(pam), ['github'], env).limits?.storage).toEqual({ usedBytes, limitBytes: 1000 * MB })
    // Only the first setting: one ceiling for both kinds, as before.
    const one = { WIREBENDER_MAX_STORAGE_MB: '50' }
    expect(accountLimits(db, state(pam), one)?.storage?.limitBytes).toBe(50 * MB)
    expect(accountLimits(db, state({ ...pam, isPremium: false }), one)?.storage?.limitBytes).toBe(50 * MB)
    db.update(users).set({ deletedAt: 5 }).where(eq(users.id, pam.userId)).run()
    const row = db.select().from(users).where(eq(users.id, pam.userId)).get()!
    const waiting = { who: { kind: 'anonymous' as const }, account: row, pendingDeletion: true }
    expect(accountLimits(db, waiting, env)?.storage?.limitBytes).toBe(1000 * MB)
  })

  it('the local user has no limits; nobody signed in has none to show', () => {
    boardsOf(LOCAL, 2)
    const env = { WIREBENDER_MAX_BOARDS: '1', WIREBENDER_MAX_STORAGE_MB: '1', WIREBENDER_MAX_STORAGE_MB_PREMIUM: '2' }
    expect(accountLimits(db, state(LOCAL), env)).toEqual({ boards: { count: 2, limit: null }, storage: null })
    expect(accountLimits(db, state({ kind: 'anonymous' }), env)).toBeNull()
  })

  it('is in the body beside the user, for a deleted account waiting for its restore too', () => {
    const ada = user('Ada')
    boardsOf(ada, 1)
    const env = { WIREBENDER_MAX_BOARDS: '3' }
    expect(meBody(db, 'public', state(ada), ['github'], env).limits).toEqual({ boards: { count: 1, limit: 3 }, storage: null })
    expect(meBody(db, 'public', state({ kind: 'anonymous' }), ['github'], env).limits).toBeNull()
    db.update(users).set({ deletedAt: 5 }).where(eq(users.id, ada.userId)).run()
    const row = db.select().from(users).where(eq(users.id, ada.userId)).get()!
    expect(meBody(db, 'public', { who: { kind: 'anonymous' }, account: row, pendingDeletion: true }, ['github'], env).limits).toEqual({ boards: { count: 1, limit: 3 }, storage: null })
  })
})
