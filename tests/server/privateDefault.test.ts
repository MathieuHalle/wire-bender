// A premium account's new boards start private; any other account's start as "anyone with the
// link can view" (owner, 2026-12-03), whatever makes the board: new, preset, import, bundle
// import, fork, duplicate, a token or a connection. Local mode keeps `view`.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PRESET_IDS } from '../../core/boardPresets'
import type { BoardFile } from '../../core/schema'
import { openDb, type Db } from '../../server/db'
import { boards, users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import { createOrImport, getBoardResponse, type ApiResult } from '../../server/utils/api'
import { access } from '../../server/utils/boardAccess'
import { getBoardRow, newBoardVisibility } from '../../server/utils/boards'
import { exportBundle, importBundle, resetExportRate } from '../../server/utils/bundles'
import { fork, resetCreateRate } from '../../server/utils/lifecycle'
import { PREMIUM_NEEDED, patchSharing } from '../../server/utils/sharing'
import type { Who } from '../../server/utils/who'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const LOCAL: Who & { kind: 'local' } = { kind: 'local', userId: 'local', author: 'Local · This computer' }
const ANON: Who = { kind: 'anonymous' }
/** A ready-made board. */
const PRESET = PRESET_IDS.find(id => id !== 'custom')!

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-private-default-'))
  db = openDb(dir)
  resetCreateRate()
  resetExportRate()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

type User = Who & { kind: 'user' }

function user(name: string, isPremium: boolean): User {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  db.update(users).set({ isPremium: isPremium ? 1 : 0 }).where(eq(users.id, r.userId)).run()
  return { kind: 'user', userId: r.userId, author: name, isAdmin: false, isPremium }
}

/** `who` acting through a token or a connection (an assistant): the same account, the same flag. */
const withToken = (who: User): User => ({ ...who, author: `Claude · ${who.author}`, token: { id: 'tok-1', name: 'Claude' } })

type Made = { id: string, visibility?: string }
const made = (r: ApiResult): Made => {
  expect([200, 201]).toContain(r.status)
  return r.body as Made
}
const stored = (id: string) => getBoardRow(db, id)!.visibility

/** `POST /api/boards` as the route calls it. */
const create = (who: Exclude<Who, { kind: 'anonymous' }>, body: unknown) =>
  made(createOrImport(db, JSON.stringify(body), who.author, who.userId, who.token?.id ?? null, () => null, who))

const bundleOf = (who: Who, id: string) => exportBundle(db, { key: id, who }).body as Uint8Array

/** Every way an account makes a board, by name. `source` is someone else's public board; `own` one of the account's. */
function paths(who: Exclude<Who, { kind: 'anonymous' }>, source: { linkId: string }, own: string): Record<string, () => Made> {
  return {
    'new, empty': () => create(who, { name: 'Empty', cols: 10, rows: 5, type: 'one-sided' }),
    'new, from a preset': () => create(who, { name: 'Preset', preset: PRESET }),
    'import a board file': () => create(who, { board: fixture }),
    'import a board file, lenient (the app\'s Import button, the CLI)': () => create(who, { board: fixture, lenient: true }),
    'import a bundle': () => made(importBundle(db, bundleOf(who, own), who)),
    'fork someone else\'s board': () => made(fork(db, { key: source.linkId, who })),
    'duplicate one\'s own board': () => made(fork(db, { key: own, who }))
  }
}

describe('newBoardVisibility', () => {
  it('private for a premium account, view for everyone else', () => {
    expect(newBoardVisibility(user('P', true))).toBe('private')
    expect(newBoardVisibility(withToken(user('PT', true)))).toBe('private')
    expect(newBoardVisibility(user('N', false))).toBe('view')
    expect(newBoardVisibility(withToken(user('NT', false)))).toBe('view')
    // The local user counts as premium for sharing, but local mode has no sharing: unchanged.
    expect(newBoardVisibility(LOCAL)).toBe('view')
    expect(newBoardVisibility(ANON)).toBe('view')
  })
})

describe('every creation path', () => {
  /** Someone else's board anyone may view, to fork. */
  function publicSource() {
    const other = user('Other', false)
    const id = create(other, { board: fixture }).id
    return { id, linkId: getBoardRow(db, id)!.linkId }
  }

  for (const viaToken of [false, true]) {
    const how = viaToken ? 'through a token or an assistant\'s connection' : 'in the app'

    it(`premium, ${how}: every new board is private, and the answer says so`, () => {
      const source = publicSource()
      const account = user('Prem', true)
      const who = viaToken ? withToken(account) : account
      const own = create(who, { board: fixture }).id
      for (const [name, make] of Object.entries(paths(who, source, own))) {
        const board = make()
        expect(stored(board.id), name).toBe('private')
        expect(board.visibility, name).toBe('private')
        // Private means what it says: its link opens for no one.
        expect(access(db, ANON, getBoardRow(db, board.id)!.linkId, []), name).toEqual({ ok: false, status: 404 })
      }
    })

    it(`non-premium, ${how}: every new board is view, and the answer says so`, () => {
      const source = publicSource()
      const account = user('Free', false)
      const who = viaToken ? withToken(account) : account
      const own = create(who, { board: fixture }).id
      for (const [name, make] of Object.entries(paths(who, source, own))) {
        const board = make()
        expect(stored(board.id), name).toBe('view')
        expect(board.visibility, name).toBe('view')
      }
      // No path gave this account a private board, and it cannot make one afterwards either.
      expect(db.select().from(boards).where(eq(boards.ownerId, account.userId)).all().every(b => b.visibility === 'view')).toBe(true)
    })
  }

  it('local mode: boards keep `view` as before, and the answers do not speak of sharing', () => {
    const own = create(LOCAL, { board: fixture })
    expect(own).not.toHaveProperty('visibility')
    for (const [name, make] of Object.entries(paths(LOCAL, { linkId: own.id }, own.id))) {
      const board = make()
      expect(stored(board.id), name).toBe('view')
      expect(board, name).not.toHaveProperty('visibility')
    }
  })
})

describe('a fork or a duplicate follows the forker\'s account, not the source', () => {
  it('a premium account\'s fork of a public board is private; its duplicate of its own public board too', () => {
    const free = user('Free', false)
    const prem = user('Prem', true)
    const source = create(free, { board: fixture }).id
    const forked = made(fork(db, { key: getBoardRow(db, source)!.linkId, who: prem }))
    expect(stored(forked.id)).toBe('private')
    expect(stored(source)).toBe('view')

    const mine = create(prem, { board: fixture }).id
    db.update(boards).set({ visibility: 'view' }).where(eq(boards.id, mine)).run()
    expect(stored(made(fork(db, { key: mine, who: prem })).id)).toBe('private')
    expect(stored(mine)).toBe('view')
  })

  it('a non-premium fork of a premium account\'s shared board is view, whatever the source is set to', () => {
    const prem = user('Prem', true)
    const free = user('Free', false)
    const source = create(prem, { board: fixture }).id
    for (const visibility of ['view', 'edit'] as const) {
      db.update(boards).set({ visibility }).where(eq(boards.id, source)).run()
      const forked = made(fork(db, { key: getBoardRow(db, source)!.linkId, who: free }))
      expect(stored(forked.id)).toBe('view')
    }
    // A password on the source is not copied either.
    db.update(boards).set({ visibility: 'view', passwordHash: 'h:pw' }).where(eq(boards.id, source)).run()
    const linkId = getBoardRow(db, source)!.linkId
    const unlocked = [`${linkId}:${'x'.repeat(12)}`]
    expect(fork(db, { key: linkId, who: free, unlocked }).status).toBe(401)
  })
})

describe('losing premium', () => {
  it('keeps the private boards private; the next new board is view, and cannot be made private', async () => {
    const before = user('Was', true)
    const kept = create(before, { board: fixture }).id
    expect(stored(kept)).toBe('private')

    db.update(users).set({ isPremium: 0 }).where(eq(users.id, before.userId)).run()
    // Who is asking is read from the account's row at each request (utils/who.ts).
    const after: User = { ...before, isPremium: false }
    const next = create(after, { board: fixture })
    expect(next.visibility).toBe('view')
    expect(stored(next.id)).toBe('view')
    expect(stored(kept)).toBe('private')
    // A duplicate of the private board is a new board: view.
    expect(stored(made(fork(db, { key: kept, who: after })).id)).toBe('view')

    const deps = { base: 'https://wb.example', hash: async (p: string) => `h:${p}`, seal: (p: string) => `s:${p}` }
    const refused = await patchSharing(db, { key: next.id, who: after }, JSON.stringify({ visibility: 'private' }), deps)
    expect(refused).toEqual({ status: 403, body: { error: PREMIUM_NEEDED } })
    expect(stored(next.id)).toBe('view')
  })
})

describe('the owner is told the state', () => {
  it('GET /api/boards/:id gives the owner the visibility: private right after a premium account creates a board', () => {
    const prem = user('Prem', true)
    const id = create(prem, { name: 'Draft', cols: 10, rows: 5, type: 'one-sided' }).id
    expect((getBoardResponse(db, { key: id, who: prem }).body as { visibility: string }).visibility).toBe('private')
  })

  it('existing boards are not touched: a board stored as view stays view when its owner becomes premium', () => {
    const account = user('Later', false)
    const id = create(account, { board: fixture }).id
    db.update(users).set({ isPremium: 1 }).where(eq(users.id, account.userId)).run()
    expect(stored(id)).toBe('view')
    expect(stored(create({ ...account, isPremium: true }, { board: fixture }).id)).toBe('private')
    expect(stored(id)).toBe('view')
  })
})
