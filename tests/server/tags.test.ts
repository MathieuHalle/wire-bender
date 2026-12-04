// Board tags and the admin's hidden switch (spec 2026-12-02 tags and explore): who may set
// what, reserved tags, and that tags are listing metadata (no revision, not in a fork).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { openDb, type Db } from '../../server/db'
import { boardTags, boards, users } from '../../server/db/schema'
import { publicGate, tokenRefusal } from '../../server/utils/access'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { getBoardRow, listBoards, listRevisions } from '../../server/utils/boards'
import { fork, purge, trashBoard } from '../../server/utils/lifecycle'
import { LIST_QUIET_MS, resetListings } from '../../server/utils/listable'
import { TAGS_RELOAD, getAdminBoard, judgeTags, mayReserve, patchAdminBoard, suggestTags, tagUses, tagsNeedBase, tagsOf, writeTags } from '../../server/utils/tags'
import type { Who } from '../../server/utils/who'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const ANON: Who = { kind: 'anonymous' }
const LOCAL: Who = { kind: 'local', userId: 'local', author: 'Local · This computer' }
type User = Who & { kind: 'user' }

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-tags-'))
  db = openDb(dir)
  resetListings()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function user(name: string, isAdmin = false): User {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  if (isAdmin) db.update(users).set({ isAdmin: 1 }).where(eq(users.id, r.userId)).run()
  return { kind: 'user', userId: r.userId, author: name, isAdmin, isPremium: false }
}
/** The same account acting through a personal token or an assistant connection: both are `who.token`. */
const withToken = (who: User, name = 'Claude'): User => ({ ...who, author: `${name} · ${who.author}`, token: { id: `t-${name}`, name } })

function boardOf(owner: { userId: string, author: string }, set: Partial<typeof boards.$inferInsert> = {}) {
  const r = api.createOrImport(db, JSON.stringify({ board: fixture }), owner.author, owner.userId)
  const id = (r.body as { id: string }).id
  if (Object.keys(set).length > 0) db.update(boards).set(set).where(eq(boards.id, id)).run()
  return { id, linkId: getBoardRow(db, id)!.linkId }
}

/** The owner's write as the app's editor sends it: the list, and the list it was made from (the board's tags now). */
const put = (who: Who, key: string, tags: unknown) => api.setBoardTags(db, { key, who }, JSON.stringify({ tags, base: tagsOf(db, key) }))
/** A clock past the quiet day of every board made in a test. */
const later = () => Date.now() + 2 * LIST_QUIET_MS

describe('PUT /api/boards/:id/tags', () => {
  it('the owner replaces the whole list; it is cleaned, sorted, and read back with the board and in the list', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(ada, b.id, ['Fuzz', 'guitar pedal'])).toEqual({ status: 200, body: { tags: ['fuzz', 'guitar-pedal'] } })
    expect(put(ada, b.id, ['audio'])).toEqual({ status: 200, body: { tags: ['audio'] } })
    expect(tagsOf(db, b.id)).toEqual(['audio'])
    expect((api.getBoardResponse(db, { key: b.id, who: ada }).body as { tags: string[] }).tags).toEqual(['audio'])
    // Anyone who may view the board reads its tags: they are on its public page.
    expect((api.getBoardResponse(db, { key: b.linkId, who: ANON }).body as { tags: string[] }).tags).toEqual(['audio'])
    expect(listBoards(db, ada.userId, 'mine').map(r => r.tags)).toEqual([['audio']])
    expect(put(ada, b.id, [])).toEqual({ status: 200, body: { tags: [] } })
    expect(listBoards(db, ada.userId, 'mine').map(r => r.tags)).toEqual([[]])
  })

  it('a token and an assistant connection set the owner\'s tags, like renaming', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(withToken(ada), b.id, ['synth'])).toEqual({ status: 200, body: { tags: ['synth'] } })
    expect(put(withToken(ada, 'Assistant'), b.id, ['synth', 'audio'])).toEqual({ status: 200, body: { tags: ['audio', 'synth'] } })
    // The middleware lets a token through to this route, and never to the admin's.
    expect(tokenRefusal(`/api/boards/${b.id}/tags`, 'PUT')).toBe(false)
    expect(tokenRefusal(`/api/admin/boards/${b.linkId}`, 'PATCH')).toBe(true)
    expect(tokenRefusal(`/api/admin/boards/${b.linkId}`, 'GET')).toBe(true)
  })

  it('never through a share link, even an edit link; never a stranger; never signed out', () => {
    const ada = user('Ada')
    const bob = user('Bob')
    const b = boardOf(ada, { visibility: 'edit' })
    const notFound = { status: 404, body: { error: 'not found' } }
    // Bob may edit the board through its link, and still not tag it.
    expect(api.putBoard(db, { key: b.linkId, who: bob }, JSON.stringify({ board: fixture, baseRevision: 1 })).status).toBe(200)
    expect(put(bob, b.linkId, ['fuzz'])).toEqual(notFound)
    expect(put(bob, b.id, ['fuzz'])).toEqual(notFound)
    expect(put(ANON, b.linkId, ['fuzz'])).toEqual(notFound)
    expect(put(ANON, b.id, ['fuzz'])).toEqual(notFound)
    expect(put(user('Admin', true), b.id, ['fuzz'])).toEqual(notFound)
    expect(api.tagsRefusal(db, { key: b.linkId, who: bob })).toEqual(notFound)
    expect(tagsOf(db, b.id)).toEqual([])
    // Signed out, the middleware answers before the route: "Sign in first.".
    expect(publicGate('PUT', `/api/boards/${b.linkId}/tags`, false)).toBe('deny')
  })

  it('refuses what is not a tag list with a 422 that says why, and changes nothing', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(ada, b.id, ['fuzz']).status).toBe(200)
    const bad = put(ada, b.id, ['ok-tag', 'c++'])
    expect(bad.status).toBe(422)
    expect((bad.body as { errors: string[] }).errors[0]).toContain('"c++" is not a tag')
    expect(put(ada, b.id, ['a1', 'b2', 'c3', 'd4', 'e5', 'f6'])).toEqual({ status: 422, body: { errors: ['tags: at most 5 tags; this list has 6'] } })
    expect(put(ada, b.id, 'fuzz').status).toBe(422)
    expect(api.setBoardTags(db, { key: b.id, who: ada }, '{}').status).toBe(422)
    expect(api.setBoardTags(db, { key: b.id, who: ada }, 'not json').status).toBe(422)
    expect(tagsOf(db, b.id)).toEqual(['fuzz'])
  })

  it('makes no revision and is not a change of the board', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    const before = getBoardRow(db, b.id)!
    expect(put(ada, b.id, ['fuzz', 'audio']).status).toBe(200)
    const after = getBoardRow(db, b.id)!
    expect(listRevisions(db, b.id)).toHaveLength(1)
    expect({ head: after.head, changedAt: after.changedAt, updatedAt: after.updatedAt, current: after.current })
      .toEqual({ head: before.head, changedAt: before.changedAt, updatedAt: before.updatedAt, current: before.current })
    expect(after.current).not.toContain('fuzz')
  })
})

// A write that says what it was made from (the data loss of 3 and 4 December 2026: an editor
// that believed the board had no tags replaced five with one).
describe('PUT /api/boards/:id/tags with `base`', () => {
  const putBase = (who: Who, key: string, tags: unknown, base: unknown) => api.setBoardTags(db, { key, who }, JSON.stringify({ tags, base }))

  it('writes when `base` is the stored list, in any order and as typed', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(putBase(ada, b.id, ['timer'], [])).toEqual({ status: 200, body: { tags: ['timer'] } })
    expect(put(ada, b.id, ['timer', 'led']).status).toBe(200)
    expect(putBase(ada, b.id, ['audio', 'led', 'timer'], ['Timer', 'led'])).toEqual({ status: 200, body: { tags: ['audio', 'led', 'timer'] } })
  })

  it('409 with the list as it is when `base` is another list; nothing is written', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    const five = ['audio', 'fuzz-pedal', 'led', 'sensor', 'timer']
    expect(put(ada, b.id, five).status).toBe(200)
    // The click of 3 December: an empty editor plus one tag.
    const r = putBase(ada, b.id, ['breakout'], [])
    expect(r.status).toBe(409)
    expect((r.body as { tags: string[] }).tags).toEqual(five)
    expect((r.body as { error: string }).error).toContain('base')
    expect(tagsOf(db, b.id)).toEqual(five)
    // A stale base is refused before the list is judged: the sender first learns what is there.
    expect(putBase(ada, b.id, ['a1', 'b2', 'c3', 'd4', 'e5', 'f6'], ['led']).status).toBe(409)
    // Redone on the list it was given, the change goes through.
    expect(putBase(ada, b.id, five.filter(t => t !== 'led'), five).status).toBe(200)
    expect(tagsOf(db, b.id)).toEqual(['audio', 'fuzz-pedal', 'sensor', 'timer'])
  })

  it('a reserved tag is part of the list to compare, and still survives the owner\'s write', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(ada, b.id, ['fuzz']).status).toBe(200)
    expect(patchAdminBoard(db, b.id, { tags: ['featured'] }).status).toBe(200)
    // The admin featured the board since the owner read its tags: the owner's write is stopped once.
    expect(putBase(ada, b.id, ['audio', 'fuzz'], ['fuzz'])).toMatchObject({ status: 409, body: { tags: ['featured', 'fuzz'] } })
    // With the list as read, and whether or not the new list names `featured`, it stays.
    expect(putBase(ada, b.id, ['audio', 'fuzz'], ['featured', 'fuzz'])).toEqual({ status: 200, body: { tags: ['audio', 'featured', 'fuzz'] } })
    expect(putBase(ada, b.id, [], ['audio', 'featured', 'fuzz'])).toEqual({ status: 200, body: { tags: ['featured'] } })
  })

  it('422 for a `base` that is not a list of tags; without `base` the list replaces, as before', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(ada, b.id, ['fuzz']).status).toBe(200)
    for (const bad of ['fuzz', null, 3, ['c++'], [7]]) {
      const r = putBase(ada, b.id, ['audio'], bad)
      expect(r.status).toBe(422)
      expect((r.body as { errors: string[] }).errors[0]).toContain('base:')
    }
    expect(tagsOf(db, b.id)).toEqual(['fuzz'])
    expect(put(withToken(ada), b.id, ['synth'])).toEqual({ status: 200, body: { tags: ['synth'] } })
  })

  it('never tells a stranger the tags: a share link and a stale base is the plain 404', () => {
    const ada = user('Ada')
    const b = boardOf(ada, { visibility: 'edit' })
    expect(put(ada, b.id, ['fuzz']).status).toBe(200)
    expect(putBase(user('Bob'), b.linkId, ['audio'], [])).toEqual({ status: 404, body: { error: 'not found' } })
  })
})

// Review of pull request 15: a tab opened before the editor sent `base` keeps sending "the
// tags I was shown, plus one", and it was shown none. A browser's write must carry `base`.
describe('PUT /api/boards/:id/tags from a browser', () => {
  const send = (who: Who, key: string, body: object, fromPage: boolean) => api.setBoardTags(db, { key, who }, JSON.stringify(body), fromPage)
  const RELOAD = { status: 428, body: { error: TAGS_RELOAD } }

  it('tagsNeedBase: a signed-in session, and a page of a local server; never a token, a connection or a local script', () => {
    const ada = user('Ada')
    expect(tagsNeedBase(ada, true)).toBe(true)
    // The session is what makes it a browser in public mode, whatever headers a proxy drops.
    expect(tagsNeedBase(ada, false)).toBe(true)
    expect(tagsNeedBase(LOCAL, true)).toBe(true)
    // curl, the CLI and the stdio MCP server on this computer: no token, and no Origin.
    expect(tagsNeedBase(LOCAL, false)).toBe(false)
    for (const fromPage of [true, false]) {
      expect(tagsNeedBase(withToken(ada), fromPage)).toBe(false)
      expect(tagsNeedBase(withToken(ada, 'Assistant'), fromPage)).toBe(false)
      expect(tagsNeedBase({ ...LOCAL, token: { id: 't', name: 'Claude' } }, fromPage)).toBe(false)
      expect(tagsNeedBase(ANON, fromPage)).toBe(false)
    }
  })

  it('the old editor\'s write (a session, no `base`) is refused with a message to reload, and nothing is written', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    const five = ['audio', 'fuzz-pedal', 'led', 'sensor', 'timer']
    writeTags(db, b.id, five)
    // The click of 3 December, from a tab that was open before the deploy.
    expect(send(ada, b.id, { tags: ['breakout'] }, true)).toEqual(RELOAD)
    expect(send(ada, b.id, { tags: [] }, true)).toEqual(RELOAD)
    expect(send(ada, b.id, { tags: five }, false)).toEqual(RELOAD)
    expect(tagsOf(db, b.id)).toEqual(five)
    // The message is one text under `error`: what the old editor shows in red under its field.
    expect(TAGS_RELOAD).toMatch(/^Reload the page/)
    // The same on a local server, from a page (this computer's browser or a paired tablet's).
    const own = boardOf(LOCAL)
    writeTags(db, own.id, ['led', 'timer'])
    expect(send(LOCAL, own.id, { tags: ['breakout'] }, true)).toEqual(RELOAD)
    expect(tagsOf(db, own.id)).toEqual(['led', 'timer'])
  })

  it('a session with `base` writes as before; a stale one is the 409', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    writeTags(db, b.id, ['led', 'timer'])
    expect(send(ada, b.id, { tags: ['breakout', 'led', 'timer'], base: ['led', 'timer'] }, true)).toEqual({ status: 200, body: { tags: ['breakout', 'led', 'timer'] } })
    expect(send(ada, b.id, { tags: ['x1'], base: [] }, true).status).toBe(409)
    expect(send(LOCAL, boardOf(LOCAL).id, { tags: ['timer'], base: [] }, true)).toEqual({ status: 200, body: { tags: ['timer'] } })
  })

  it('a token, an assistant connection and a local script replace the whole list without `base`, as before', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    writeTags(db, b.id, ['led', 'timer'])
    expect(send(withToken(ada), b.id, { tags: ['synth'] }, false)).toEqual({ status: 200, body: { tags: ['synth'] } })
    expect(send(withToken(ada, 'Assistant'), b.id, { tags: ['audio'] }, false)).toEqual({ status: 200, body: { tags: ['audio'] } })
    // A token is a token even from a page that sends an Origin.
    expect(send(withToken(ada), b.id, { tags: ['fuzz'] }, true)).toEqual({ status: 200, body: { tags: ['fuzz'] } })
    const own = boardOf(LOCAL)
    writeTags(db, own.id, ['led'])
    expect(send(LOCAL, own.id, { tags: ['relay'] }, false)).toEqual({ status: 200, body: { tags: ['relay'] } })
    expect(send({ ...LOCAL, token: { id: 't', name: 'Claude' } }, own.id, { tags: ['sensor'] }, true)).toEqual({ status: 200, body: { tags: ['sensor'] } })
  })

  it('a refusal that comes first stays first: a stranger learns nothing, a body that is no list is 422', () => {
    const ada = user('Ada')
    const b = boardOf(ada, { visibility: 'edit' })
    expect(send(user('Bob'), b.linkId, { tags: ['fuzz'] }, true)).toEqual({ status: 404, body: { error: 'not found' } })
    expect(send(ada, b.id, {}, true).status).toBe(422)
  })

  it('a new board\'s tags need no `base`: there is nothing to lose', () => {
    const ada = user('Ada')
    const r = api.createOrImport(db, JSON.stringify({ board: fixture, tags: ['led', 'timer'] }), ada.author, ada.userId)
    expect(r.status).toBe(200)
    expect(tagsOf(db, (r.body as { id: string }).id)).toEqual(['led', 'timer'])
  })
})

describe('GET /api/boards/:id/tags', () => {
  it('the tags alone, for anyone who may read the board; 404 otherwise', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(ada, b.id, ['led', 'timer']).status).toBe(200)
    expect(api.getBoardTags(db, { key: b.id, who: ada })).toEqual({ status: 200, body: { tags: ['led', 'timer'] } })
    expect(api.getBoardTags(db, { key: b.linkId, who: ANON })).toEqual({ status: 200, body: { tags: ['led', 'timer'] } })
    expect(api.getBoardTags(db, { key: b.id, who: ANON }).status).toBe(404)
    db.update(boards).set({ visibility: 'private' }).where(eq(boards.id, b.id)).run()
    expect(api.getBoardTags(db, { key: b.linkId, who: ANON }).status).toBe(404)
    expect(api.getBoardTags(db, { key: 'nothing', who: ada }).status).toBe(404)
    // Like the board read, the access rule sends it on to the route, which decides per board.
    expect(publicGate('GET', `/api/boards/${b.linkId}/tags`, false)).toBe('pass')
    expect(tokenRefusal(`/api/boards/${b.id}/tags`, 'GET')).toBe(false)
  })
})

describe('reserved tags', () => {
  it('mayReserve: an admin signed in and the local user; never a token, a connection, or anyone else', () => {
    const admin = user('Admin', true)
    expect(mayReserve(admin)).toBe(true)
    expect(mayReserve(LOCAL)).toBe(true)
    expect(mayReserve(withToken(admin))).toBe(false)
    expect(mayReserve({ ...LOCAL, token: { id: 't', name: 'Claude' } })).toBe(false)
    expect(mayReserve(user('Ada'))).toBe(false)
    expect(mayReserve(ANON)).toBe(false)
  })

  it('an owner who is not an admin cannot add one: 403 with a message that says so, nothing changed', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(ada, b.id, ['fuzz']).status).toBe(200)
    expect(put(ada, b.id, ['audio', 'Featured'])).toEqual({ status: 403, body: { error: 'Only an admin can set the tag "featured". Send the list without it.' } })
    expect(tagsOf(db, b.id)).toEqual(['fuzz'])
  })

  it('a token never sets one, not even an admin\'s token or connection, and is told why', () => {
    const admin = user('Admin', true)
    const b = boardOf(admin)
    for (const who of [withToken(admin), withToken(admin, 'Assistant')]) {
      const r = put(who, b.id, ['featured'])
      expect(r.status).toBe(403)
      expect((r.body as { error: string }).error).toContain('never with a token or an assistant connection')
    }
    expect(tagsOf(db, b.id)).toEqual([])
    // In local mode too: the local user's token is still a token.
    const mine = boardOf({ userId: 'local', author: 'Local' })
    expect(put({ ...LOCAL, token: { id: 't', name: 'Claude' } }, mine.id, ['featured']).status).toBe(403)
    expect(tagsOf(db, mine.id)).toEqual([])
  })

  it('an admin signed in, and the local user, set and remove one on their own board', () => {
    const admin = user('Admin', true)
    const b = boardOf(admin)
    expect(put(admin, b.id, ['featured', 'fuzz'])).toEqual({ status: 200, body: { tags: ['featured', 'fuzz'] } })
    expect(put(admin, b.id, ['fuzz'])).toEqual({ status: 200, body: { tags: ['fuzz'] } })
    const mine = boardOf({ userId: 'local', author: 'Local' })
    expect(put(LOCAL, mine.id, ['featured'])).toEqual({ status: 200, body: { tags: ['featured'] } })
    expect(put(LOCAL, mine.id, [])).toEqual({ status: 200, body: { tags: [] } })
  })

  it('an owner\'s write never drops the tag an admin put on the board: it replaces only the others', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(put(ada, b.id, ['fuzz']).status).toBe(200)
    expect(patchAdminBoard(db, b.linkId, { tags: ['featured'] }).status).toBe(200)
    expect(tagsOf(db, b.id)).toEqual(['featured', 'fuzz'])
    // Left out of the list: it stays.
    expect(put(ada, b.id, ['audio'])).toEqual({ status: 200, body: { tags: ['audio', 'featured'] } })
    // Sent back as read: not refused, and still there.
    expect(put(ada, b.id, ['audio', 'featured', 'synth'])).toEqual({ status: 200, body: { tags: ['audio', 'featured', 'synth'] } })
    // With a token: the same.
    expect(put(withToken(ada), b.id, [])).toEqual({ status: 200, body: { tags: ['featured'] } })
    // Five tags of the owner's own still fit beside it.
    expect(put(ada, b.id, ['a1', 'b2', 'c3', 'd4', 'e5'])).toEqual({ status: 200, body: { tags: ['a1', 'b2', 'c3', 'd4', 'e5', 'featured'] } })
    // The admin takes it off again; the owner cannot put it back.
    expect(patchAdminBoard(db, b.linkId, { tags: [] }).body).toMatchObject({ tags: ['a1', 'b2', 'c3', 'd4', 'e5'] })
    expect(put(ada, b.id, ['a1', 'featured']).status).toBe(403)
  })

  it('judgeTags on a new board: no reserved tag without the right to set it', () => {
    expect(judgeTags(user('Ada'), ['fuzz', 'featured'], [])).toMatchObject({ ok: false, status: 403 })
    expect(judgeTags(LOCAL, ['fuzz', 'featured'], [])).toEqual({ ok: true, tags: ['featured', 'fuzz'] })
  })
})

describe('tags on a new board, a fork and a deleted board', () => {
  it('POST /api/boards takes tags, by the same rules; a refused list makes no board', () => {
    const ada = user('Ada')
    const make = (who: Who & { userId: string, author: string }, tags: unknown) =>
      api.createOrImport(db, JSON.stringify({ name: 'Blinker', cols: 20, rows: 8, type: 'one-sided', copper: 'strips', tags }), who.author, who.userId, null, () => null, who)
    const made = make(ada, ['Timer', 'led'])
    expect(made.status).toBe(200)
    expect(tagsOf(db, (made.body as { id: string }).id)).toEqual(['led', 'timer'])
    expect(make(ada, ['c++']).status).toBe(422)
    expect(make(ada, ['featured']).status).toBe(403)
    expect(make(withToken(user('Admin', true)), ['featured']).status).toBe(403)
    expect(listBoards(db, ada.userId, 'mine')).toHaveLength(1)
    expect(tagsOf(db, (make(LOCAL as Who & { userId: string, author: string }, ['featured']).body as { id: string }).id)).toEqual(['featured'])
  })

  it('a fork and a duplicate copy no tags and no hidden switch', () => {
    const ada = user('Ada')
    const bob = user('Bob')
    const b = boardOf(ada)
    writeTags(db, b.id, ['featured', 'fuzz'])
    expect(patchAdminBoard(db, b.linkId, { hidden: true }).status).toBe(200)
    const forked = (fork(db, { key: b.linkId, who: bob }).body as { id: string }).id
    const copy = (fork(db, { key: b.id, who: ada }).body as { id: string }).id
    for (const id of [forked, copy]) {
      expect(tagsOf(db, id)).toEqual([])
      expect(getBoardRow(db, id)!.hiddenAt).toBeNull()
    }
    expect(tagsOf(db, b.id)).toEqual(['featured', 'fuzz'])
  })

  it('a board deleted for good takes its tags with it', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    const kept = boardOf(ada)
    writeTags(db, b.id, ['fuzz'])
    writeTags(db, kept.id, ['fuzz'])
    expect(trashBoard(db, { key: b.id, who: ada }, 1).status).toBe(200)
    expect(purge(db).boards).toBe(1)
    expect(db.select().from(boardTags).all()).toEqual([{ tag: 'fuzz', boardId: kept.id }])
  })
})

describe('the admin: reserved tags and the hidden switch on any board', () => {
  it('by link id or by board id; the answer echoes the key it was given, never the other one', () => {
    const b = boardOf(user('Ada'))
    writeTags(db, b.id, ['fuzz'])
    expect(getAdminBoard(db, b.linkId)).toEqual({ status: 200, body: { key: b.linkId, name: fixture.name, hidden: false, tags: ['fuzz'] } })
    expect(JSON.stringify(getAdminBoard(db, b.linkId))).not.toContain(b.id)
    expect(getAdminBoard(db, b.id)).toEqual({ status: 200, body: { key: b.id, name: fixture.name, hidden: false, tags: ['fuzz'] } })
    expect(JSON.stringify(getAdminBoard(db, b.id))).not.toContain(b.linkId)
    expect(getAdminBoard(db, 'no-such-board')).toEqual({ status: 404, body: { error: 'not found' } })
    expect(patchAdminBoard(db, 'no-such-board', { hidden: true }).status).toBe(404)
  })

  it('hides and shows; hiding again keeps the first date; the board itself is untouched', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    const before = getBoardRow(db, b.id)!
    expect(patchAdminBoard(db, b.linkId, { hidden: true }, 1000).body).toMatchObject({ hidden: true })
    expect(patchAdminBoard(db, b.linkId, { hidden: true }, 2000).body).toMatchObject({ hidden: true })
    const hidden = getBoardRow(db, b.id)!
    expect(hidden.hiddenAt).toBe(1000)
    expect({ ...hidden, hiddenAt: null }).toEqual(before)
    // The owner reads the board as before, and nothing they read says it is hidden.
    const read = api.getBoardResponse(db, { key: b.id, who: ada })
    expect(read.status).toBe(200)
    expect(JSON.stringify(read.body)).not.toMatch(/hidden/i)
    expect(JSON.stringify(listBoards(db, ada.userId, 'mine'))).not.toMatch(/hidden/i)
    expect(api.getBoardResponse(db, { key: b.linkId, who: ANON }).status).toBe(200)
    expect(patchAdminBoard(db, b.linkId, { hidden: false }).body).toMatchObject({ hidden: false })
    expect(getBoardRow(db, b.id)!.hiddenAt).toBeNull()
  })

  it('sets only reserved tags, and leaves the owner\'s alone', () => {
    const b = boardOf(user('Ada'))
    writeTags(db, b.id, ['fuzz'])
    expect(patchAdminBoard(db, b.linkId, { tags: ['Featured'] }).body).toMatchObject({ tags: ['featured', 'fuzz'] })
    expect(patchAdminBoard(db, b.linkId, { tags: ['featured'] }).body).toMatchObject({ tags: ['featured', 'fuzz'] })
    const refused = patchAdminBoard(db, b.linkId, { tags: ['featured', 'audio'] })
    expect(refused.status).toBe(422)
    expect((refused.body as { errors: string[] }).errors[0]).toContain('only the reserved tags')
    expect(patchAdminBoard(db, b.linkId, { tags: [] }).body).toMatchObject({ tags: ['fuzz'] })
  })

  it('a bad body is 422 and changes nothing', () => {
    const b = boardOf(user('Ada'))
    for (const body of [undefined, [], 'x', {}, { hidden: 'yes' }, { hidden: true, name: 'x' }, { tags: 'featured' }, { tags: ['c++'] }]) {
      expect(patchAdminBoard(db, b.linkId, body).status, JSON.stringify(body)).toBe(422)
    }
    expect(getBoardRow(db, b.id)!.hiddenAt).toBeNull()
    expect(tagsOf(db, b.id)).toEqual([])
  })
})

describe('tag counts and suggestions', () => {
  it('counts only listable boards: not a private, password, edit-link, trashed, hidden, empty or still-fresh board, nor a suspended owner\'s', () => {
    const ada = user('Ada')
    const sue = user('Sue')
    const tagged = (owner: User, set: Partial<typeof boards.$inferInsert> = {}) => {
      const b = boardOf(owner, set)
      writeTags(db, b.id, ['fuzz'])
      return b
    }
    tagged(ada)
    tagged(ada)
    tagged(ada, { visibility: 'private' })
    tagged(ada, { visibility: 'edit' })
    tagged(ada, { passwordHash: 'h:pw' })
    tagged(ada, { trashedAt: 5 })
    tagged(ada, { hiddenAt: 5 })
    tagged(ada, { partCount: 0 })
    tagged(sue)
    db.update(users).set({ suspendedAt: 1 }).where(eq(users.id, sue.userId)).run()
    expect(tagUses(db, later()).map(u => [u.tag, u.count])).toEqual([['fuzz', 2]])
    // Still inside their quiet day by the real clock: none is counted yet.
    resetListings()
    expect(tagUses(db)).toEqual([])
  })

  it('suggests the most used public tags, then the asker\'s own, then the built-in ones; by prefix; never a reserved tag', () => {
    const ada = user('Ada')
    const bob = user('Bob')
    const one = boardOf(ada)
    const two = boardOf(ada)
    const three = boardOf(ada)
    writeTags(db, one.id, ['fuzz', 'audio', 'featured'])
    writeTags(db, two.id, ['fuzz', 'filter'])
    writeTags(db, three.id, ['fuzz'])
    // Bob's own tag on a private board: offered to Bob, never counted for anyone.
    writeTags(db, boardOf(bob, { visibility: 'private' }).id, ['fx-loop'])
    const now = later()
    const forAda = suggestTags(db, ada.userId, 'f', now).tags
    expect(forAda).toEqual([{ tag: 'fuzz', count: 3 }, { tag: 'filter', count: 1 }])
    expect(suggestTags(db, bob.userId, 'f', now).tags).toEqual([{ tag: 'fuzz', count: 3 }, { tag: 'filter', count: 1 }, { tag: 'fx-loop', count: 0 }])
    expect(suggestTags(db, ada.userId, 'fe', now).tags).toEqual([])
    expect(suggestTags(db, ada.userId, 'Power S', now).tags).toEqual([{ tag: 'power-supply', count: 0 }])
    const all = suggestTags(db, ada.userId, undefined, now).tags
    expect(all).toHaveLength(12)
    expect(all.slice(0, 3)).toEqual([{ tag: 'fuzz', count: 3 }, { tag: 'audio', count: 1 }, { tag: 'filter', count: 1 }])
    expect(all.map(t => t.tag)).not.toContain('featured')
    expect(all.map(t => t.tag)).toContain('arduino')
  })
})
