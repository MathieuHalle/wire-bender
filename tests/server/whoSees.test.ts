// Who sees which of an account's names (spec 2026-12-03 display name): the rule's database
// side (server/utils/whoSees.ts), then every surface a visitor who may only view can fetch,
// for an account with no display name and for one with a display name, as the owner, an
// edit-link visitor, a signed-in stranger on a view link and a signed-out visitor. The last
// test searches every public answer for the names the sign-in provider gave.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { strFromU8, unzipSync } from 'fflate'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { decodeBundle } from '../../core/bundle'
import type { BoardFile } from '../../core/schema'
import { boardHead } from '../../shared/boardPage'
import { openDb, type Db } from '../../server/db'
import { boards, revisions, users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { recordVisit, unlockEntry, type Access, type Role } from '../../server/utils/boardAccess'
import { boardPageInfo } from '../../server/utils/boardPage'
import { MAX_BOARD_BYTES, commitRevision, getBoardRow, type SharedInfo } from '../../server/utils/boards'
import { exportBundle, resetExportRate } from '../../server/utils/bundles'
import { explore } from '../../server/utils/explore'
import { LIST_QUIET_MS, resetListings } from '../../server/utils/listable'
import { MAX_PRESENCE_NAME, TOKEN_PRESENCE_MS, accountPresenceChanged, openRoom, type Room } from '../../server/utils/rooms'
import { sitemap } from '../../server/utils/sitemap'
import { authorIdOf, presenceOf, type Who } from '../../server/utils/who'
import { PUBLIC_VIEWER, accountNameShown, authorsShown, ownerShown, publicPresenceOf, viewerOf } from '../../server/utils/whoSees'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const BASE = 'https://wb.example'
const ANON: Who = { kind: 'anonymous' }

// What the sign-in provider gave, and what the owner named privately: none of it may reach
// someone who may only view.
const ANN_NAME = 'Annelise Provider-Realname'
const BERT_NAME = 'Bertrand Fullname-Google'
const CY_NAME = 'Cyrille Stranger-Account'
const ANN_AVATAR = 'https://avatars.githubusercontent.com/u/424242?v=4'
const BERT_AVATAR = 'https://lh3.googleusercontent.com/a/bertrand-picture'
const TOKEN_NAME = 'Laptop-Token-Privately-Named'
const DEVICE = 'Kitchen-iPad'
const IMPORTED_NAME = 'Old Importname'
// What the people chose to show.
const ANN_SHOWN = 'Ann K'
const BERT_SHOWN = 'Bert 🛠'

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-whosees-'))
  db = openDb(dir)
  resetExportRate()
  resetListings()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function user(name: string, avatar?: string): Who & { kind: 'user' } {
  const r = signIn(db, 'github', { id: `gh-${name}`, name, avatar })
  if (!r.ok) throw new Error('sign-in failed')
  return { kind: 'user', userId: r.userId, author: name, isAdmin: false, isPremium: false }
}

const show = (who: Who & { kind: 'user' }, displayName: string | null) =>
  db.update(users).set({ displayName }).where(eq(users.id, who.userId)).run()

interface Scene { ann: Who & { kind: 'user' }, bert: Who & { kind: 'user' }, cy: Who & { kind: 'user' }, id: string, linkId: string, tokenId: string }

/**
 * Ann's board with a history by everyone a revision can be by: #1 Ann, #2 Ann's token, #3
 * Bert (through an edit link, earlier), #4 Ann undoing #3, #5 two accounts at once, #6 a name
 * from an imported bundle, #7 the local user's device.
 */
function scene(visibility: 'view' | 'edit' = 'view'): Scene {
  const ann = user(ANN_NAME, ANN_AVATAR)
  const bert = user(BERT_NAME, BERT_AVATAR)
  const cy = user(CY_NAME)
  const id = (api.createOrImport(db, JSON.stringify({ board: fixture }), ann.author, ann.userId, null, () => null, ann).body as { id: string }).id
  const tokenId = 'tok-1'
  const named = (name: string): BoardFile => ({ ...fixture, name })
  commitRevision(db, id, { board: named('two'), author: `${TOKEN_NAME} · ${ANN_NAME}`, how: 'api', authorId: ann.userId, tokenId })
  commitRevision(db, id, { board: named('three'), author: BERT_NAME, how: 'edit', authorId: bert.userId })
  commitRevision(db, id, { board: named('two'), author: ANN_NAME, how: 'undo', target: 3, authorId: ann.userId })
  commitRevision(db, id, { board: named('five'), author: `${ANN_NAME}, ${BERT_NAME}`, how: 'edit', authorId: null })
  commitRevision(db, id, { board: named('six'), author: IMPORTED_NAME, how: 'edit', authorId: null })
  db.update(revisions).set({ imported: 1 }).where(eq(revisions.n, 6)).run()
  commitRevision(db, id, { board: named(fixture.name), author: `Local · ${DEVICE}`, how: 'edit', authorId: 'local' })
  // Listable: changed more than a quiet day ago.
  db.update(boards).set({ visibility, changedAt: Date.now() - 2 * LIST_QUIET_MS }).where(eq(boards.id, id)).run()
  return { ann, bert, cy, id, linkId: getBoardRow(db, id)!.linkId, tokenId }
}

const body = <T>(r: api.ApiResult): T => {
  expect(r.status).toBe(200)
  return r.body as T
}
type Rev = { n: number, author: string, summary: string, imported: boolean }
const revs = (who: Who, key: string) => body<Rev[]>(api.listRevisionsResponse(db, { key, who }))
const authors = (who: Who, key: string) => Object.fromEntries(revs(who, key).map(r => [r.n, r.author]))
const owner = (who: Who, key: string) => body<{ owner: { name: string } | null }>(api.getBoardResponse(db, { key, who })).owner
const bundleAuthors = (who: Who, key: string) => {
  const d = decodeBundle(body<Uint8Array>(exportBundle(db, { key, who }, '203.0.113.9')), { maxBoardBytes: MAX_BOARD_BYTES })
  if (!d.ok) throw new Error(d.error)
  return Object.fromEntries(d.bundle.revisions.map(r => [r.n, r.author]))
}

const STORED = {
  1: ANN_NAME, 2: `${TOKEN_NAME} · ${ANN_NAME}`, 3: BERT_NAME, 4: ANN_NAME, 5: `${ANN_NAME}, ${BERT_NAME}`, 6: IMPORTED_NAME, 7: `Local · ${DEVICE}`
}
const NEUTRAL = { 1: 'The owner', 2: 'The owner', 3: 'A collaborator', 4: 'The owner', 5: 'A collaborator', 6: 'A collaborator', 7: 'A collaborator' }
const SHOWN = { ...NEUTRAL, 1: ANN_SHOWN, 2: ANN_SHOWN, 3: BERT_SHOWN, 4: ANN_SHOWN }

describe('the rule, from the database', () => {
  it('viewerOf: the owner and an edit role may edit; a view role, signed in or not, may not', () => {
    const { ann, cy } = scene()
    expect(viewerOf(ann, 'owner')).toEqual({ userId: ann.userId, canEdit: true })
    expect(viewerOf(cy, 'edit')).toEqual({ userId: cy.userId, canEdit: true })
    expect(viewerOf(cy, 'view')).toEqual({ userId: cy.userId, canEdit: false })
    expect(viewerOf(ANON, 'view')).toEqual(PUBLIC_VIEWER)
  })

  it('accountNameShown: account name for collaborators and the account itself, display name or nothing for the rest', () => {
    const { ann, cy } = scene()
    expect(accountNameShown(db, viewerOf(cy, 'edit'), ann.userId)).toBe(ANN_NAME)
    expect(accountNameShown(db, viewerOf(ann, 'view'), ann.userId)).toBe(ANN_NAME)
    expect(accountNameShown(db, viewerOf(cy, 'view'), ann.userId)).toBeNull()
    expect(accountNameShown(db, PUBLIC_VIEWER, ann.userId)).toBeNull()
    show(ann, ANN_SHOWN)
    expect(accountNameShown(db, viewerOf(cy, 'view'), ann.userId)).toBe(ANN_SHOWN)
    expect(accountNameShown(db, PUBLIC_VIEWER, ann.userId)).toBe(ANN_SHOWN)
    expect(accountNameShown(db, viewerOf(cy, 'edit'), ann.userId)).toBe(ANN_NAME)
    expect(accountNameShown(db, PUBLIC_VIEWER, 'no-such-account')).toBeNull()
  })

  it('a deleted or suspended account has no display name to show', () => {
    const { ann, bert, id } = scene()
    show(bert, BERT_SHOWN)
    expect(authorsShown(db, PUBLIC_VIEWER, id)({ author: BERT_NAME, authorId: bert.userId })).toBe(BERT_SHOWN)
    db.update(users).set({ deletedAt: 1 }).where(eq(users.id, bert.userId)).run()
    expect(accountNameShown(db, PUBLIC_VIEWER, bert.userId)).toBeNull()
    expect(authorsShown(db, PUBLIC_VIEWER, id)({ author: BERT_NAME, authorId: bert.userId })).toBe('A collaborator')
    db.update(users).set({ deletedAt: null, suspendedAt: 1 }).where(eq(users.id, bert.userId)).run()
    expect(accountNameShown(db, PUBLIC_VIEWER, bert.userId)).toBeNull()
    // The owner still reads the name it was written under.
    expect(authorsShown(db, viewerOf(ann, 'owner'), id)({ author: BERT_NAME, authorId: bert.userId })).toBe(BERT_NAME)
  })

  it('an author sees their own revisions as they were written, also on a board they may only view now', () => {
    const { bert, id } = scene()
    const shown = authorsShown(db, viewerOf(bert, 'view'), id)
    expect(shown({ author: BERT_NAME, authorId: bert.userId })).toBe(BERT_NAME)
    expect(shown({ author: ANN_NAME, authorId: getBoardRow(db, id)!.ownerId })).toBe('The owner')
  })

  it('ownerShown is null for nothing, never an empty name', () => {
    const { ann, id } = scene()
    expect(ownerShown(db, PUBLIC_VIEWER, id)).toBeNull()
    expect(ownerShown(db, viewerOf(ann, 'owner'), id)).toEqual({ name: ANN_NAME })
    expect(ownerShown(db, PUBLIC_VIEWER, 'no-such-board')).toBeNull()
  })
})

describe('the board read, the revisions list and the bundle', () => {
  it('the owner and an edit-link visitor see account names and the stored authors, display name or not', () => {
    for (const named of [false, true]) {
      const { ann, bert, cy, id, linkId } = scene('edit')
      if (named) {
        show(ann, ANN_SHOWN)
        show(bert, BERT_SHOWN)
      }
      expect(owner(ann, id)).toEqual({ name: ANN_NAME })
      expect(authors(ann, id)).toEqual(STORED)
      expect(bundleAuthors(ann, id)).toEqual(STORED)
      // Cy, signed in on the edit link: a collaborator the owner chose to let in.
      expect(owner(cy, linkId)).toEqual({ name: ANN_NAME })
      expect(authors(cy, linkId)).toEqual(STORED)
      expect(bundleAuthors(cy, linkId)).toEqual(STORED)
      expect(revs(cy, linkId).find(r => r.n === 4)!.summary).toBe(`undo of #3 by ${BERT_NAME}`)
      db.$client.exec('delete from boards; delete from revisions; delete from users where id <> \'local\'; delete from identities')
    }
  })

  it('no display name: a view-only visitor gets no owner and neutral authors', () => {
    const { cy, linkId } = scene('view')
    for (const who of [cy, ANON]) {
      expect(owner(who, linkId)).toBeNull()
      expect(authors(who, linkId)).toEqual(NEUTRAL)
      expect(revs(who, linkId).find(r => r.n === 4)!.summary).toBe('undo of #3 by A collaborator')
      expect(bundleAuthors(who, linkId)).toEqual(NEUTRAL)
    }
  })

  it('with display names: a view-only visitor gets those, and neutral words where there is none', () => {
    const { ann, bert, cy, linkId } = scene('view')
    show(ann, ANN_SHOWN)
    show(bert, BERT_SHOWN)
    for (const who of [cy, ANON]) {
      expect(owner(who, linkId)).toEqual({ name: ANN_SHOWN })
      expect(authors(who, linkId)).toEqual(SHOWN)
      expect(revs(who, linkId).find(r => r.n === 4)!.summary).toBe(`undo of #3 by ${BERT_SHOWN}`)
      expect(bundleAuthors(who, linkId)).toEqual(SHOWN)
    }
  })

  it('a signed-out visitor on an edit link cannot edit: they are shown what the public is', () => {
    const { ann, linkId } = scene('edit')
    expect(body<{ role: Role, signInToEdit: boolean }>(api.getBoardResponse(db, { key: linkId, who: ANON }))).toMatchObject({ role: 'view', signInToEdit: true })
    expect(owner(ANON, linkId)).toBeNull()
    expect(authors(ANON, linkId)).toEqual(NEUTRAL)
    show(ann, ANN_SHOWN)
    expect(owner(ANON, linkId)).toEqual({ name: ANN_SHOWN })
  })

  it('a mapped bundle still imports, and keeps the neutral authors as names', () => {
    const { linkId } = scene('view')
    const zip = body<Uint8Array>(exportBundle(db, { key: linkId, who: ANON }, '203.0.113.9'))
    expect(decodeBundle(zip, { maxBoardBytes: MAX_BOARD_BYTES }).ok).toBe(true)
    expect(Object.values(unzipSync(zip)).map(f => strFromU8(f)).join('\n')).not.toContain(ANN_NAME)
  })

  it('the visibility of the board is told to its owner only', () => {
    const { ann, cy, id, linkId } = scene('view')
    expect(body<{ visibility?: string }>(api.getBoardResponse(db, { key: id, who: ann })).visibility).toBe('view')
    expect(body<object>(api.getBoardResponse(db, { key: linkId, who: cy }))).not.toHaveProperty('visibility')
    expect(body<object>(api.getBoardResponse(db, { key: linkId, who: ANON }))).not.toHaveProperty('visibility')
  })
})

describe('"Shared with me"', () => {
  const visit = (who: Who, s: Scene, role: 'view' | 'edit') =>
    recordVisit(db, who, { ok: true, boardId: s.id, role, signInToEdit: false, viaLink: true } as Access & { ok: true }, s.linkId)
  const set = (s: Scene, values: Partial<typeof boards.$inferInsert>) => db.update(boards).set(values).where(eq(boards.id, s.id)).run()
  const shared = (who: Who, unlocked: readonly string[] = []) => body<SharedInfo[]>(api.listBoardsResponse(db, who, 'shared', unlocked))
  const LOCKED = (s: Scene) => [{ key: s.linkId, name: null, owner: null, role: 'locked', lastOpened: expect.any(Number) }]
  /** The same asker through a token (a script, an assistant): it has no session, so no unlocked links. */
  const tokenOf = (who: Who & { kind: 'user' }): Who => ({ ...who, author: `Claude · ${who.author}`, token: { id: 'tok-cy', name: 'Claude' } })

  it('names the owner by account name on an edit link, by display name or not at all on a view link', () => {
    const s = scene('view')
    visit(s.cy, s, 'view')
    expect(shared(s.cy)).toMatchObject([{ key: s.linkId, name: fixture.name, owner: null, role: 'view' }])
    show(s.ann, ANN_SHOWN)
    expect(shared(s.cy).map(b => b.owner)).toEqual([ANN_SHOWN])
    // An edit link without a password: Cy may edit, a collaborator, and sees the account name. As intended.
    set(s, { visibility: 'edit' })
    expect(shared(s.cy).map(b => [b.owner, b.role])).toEqual([[ANN_NAME, 'edit']])
    expect(shared(tokenOf(s.cy)).map(b => [b.owner, b.role])).toEqual([[ANN_NAME, 'edit']])
  })

  it('a view link switched to Edit with a password the visitor never entered: locked, no account name, no edit role', () => {
    const s = scene('view')
    visit(s.cy, s, 'view')
    set(s, { visibility: 'edit', passwordHash: 'h:secret' })
    // The board read gives nothing away...
    expect(api.getBoardResponse(db, { key: s.linkId, who: s.cy })).toEqual({ status: 401, body: { password: true } })
    // ...and neither does the list: not the role the link would give, not the owner, not the board's name.
    for (const who of [s.cy, tokenOf(s.cy)]) {
      const list = shared(who)
      expect(list).toEqual(LOCKED(s))
      for (const secret of [ANN_NAME, 'Annelise', fixture.name, '"edit"', s.id, s.ann.userId]) expect(JSON.stringify(list)).not.toContain(secret)
    }
    // With a display name set, a locked row still names no one: the board read would not.
    show(s.ann, ANN_SHOWN)
    expect(shared(s.cy)).toEqual(LOCKED(s))

    // Once this session has entered the password, it is the edit link it is: a collaborator.
    const unlocked = [unlockEntry(s.linkId, 'h:secret')]
    expect(shared(s.cy, unlocked)).toMatchObject([{ key: s.linkId, name: fixture.name, owner: ANN_NAME, role: 'edit' }])
    // A token has no session to unlock with; and an unlock of an older password is void.
    expect(shared(tokenOf(s.cy))).toEqual(LOCKED(s))
    expect(shared(s.cy, [unlockEntry(s.linkId, 'h:older')])).toEqual(LOCKED(s))
  })

  it('a view link that gains a password: locked until it is entered, then the display name rule again', () => {
    const s = scene('view')
    show(s.ann, ANN_SHOWN)
    visit(s.cy, s, 'view')
    set(s, { passwordHash: 'h:pw' })
    expect(shared(s.cy)).toEqual(LOCKED(s))
    expect(shared(tokenOf(s.cy))).toEqual(LOCKED(s))
    expect(shared(s.cy, [unlockEntry(s.linkId, 'h:pw')])).toMatchObject([{ name: fixture.name, owner: ANN_SHOWN, role: 'view' }])
    // The password removed: open as before.
    set(s, { passwordHash: null })
    expect(shared(s.cy)).toMatchObject([{ owner: ANN_SHOWN, role: 'view' }])
  })

  it('a link that no longer opens is not listed: private, trashed, its owner suspended or deleted, in person or through a token', () => {
    const s = scene('edit')
    visit(s.cy, s, 'edit')
    const gone = () => {
      for (const who of [s.cy, tokenOf(s.cy)]) {
        expect(shared(who)).toEqual([])
        expect(api.getBoardResponse(db, { key: s.linkId, who }).status).toBe(404)
      }
    }
    expect(shared(s.cy)).toHaveLength(1)
    set(s, { visibility: 'private' })
    gone()
    set(s, { visibility: 'edit', trashedAt: 1 })
    gone()
    set(s, { trashedAt: null })
    db.update(users).set({ suspendedAt: 1 }).where(eq(users.id, s.ann.userId)).run()
    gone()
    db.update(users).set({ suspendedAt: null, deletedAt: 1 }).where(eq(users.id, s.ann.userId)).run()
    gone()
    db.update(users).set({ deletedAt: null }).where(eq(users.id, s.ann.userId)).run()
    expect(shared(s.cy)).toMatchObject([{ owner: ANN_NAME, role: 'edit' }])
  })

  it('the list says of each board what the board read says: the same role, the same owner', () => {
    const s = scene('view')
    visit(s.cy, s, 'view')
    for (const values of [{ visibility: 'view' as const }, { visibility: 'edit' as const }, { visibility: 'edit' as const, passwordHash: 'h:x' }, { visibility: 'view' as const, passwordHash: 'h:x' }]) {
      set(s, { passwordHash: null, ...values })
      for (const unlocked of [[], [unlockEntry(s.linkId, 'h:x')]]) {
        const read = api.getBoardResponse(db, { key: s.linkId, who: s.cy, unlocked })
        const [row] = shared(s.cy, unlocked)
        if (read.status === 401) expect(row).toMatchObject({ role: 'locked', name: null, owner: null })
        else expect(row).toMatchObject({ role: (read.body as { role: string }).role, owner: (read.body as { owner: { name: string } | null }).owner?.name ?? null })
      }
    }
  })
})

// The live presence: each peer keeps its own awareness, as a browser does, and the room is
// joined with what the socket route gives it (server/routes/_ws/board/[id].ts).

interface Peer { id: string, awareness: Awareness, got: string[], states: () => Record<string, unknown>[] }

function joinAs(room: Room, id: string, who: Who, role: Role, claimed: { name: string, avatar?: string }, token?: { id: string, name: string }): Peer {
  const w: Who = token && who.kind === 'user' ? { ...who, author: `${token.name} · ${who.author}`, token } : who
  const awareness = new Awareness(new Y.Doc())
  const got: string[] = []
  room.join(id, w.kind === 'anonymous' ? 'Visitor' : w.author, {
    update: () => {},
    awareness: (u) => {
      // Everything this peer is sent about presence, as text: a name anywhere in it is a leak.
      got.push(Buffer.from(u).toString('utf8'))
      applyAwarenessUpdate(awareness, u, 'remote')
    }
  }, { role, viaLink: role !== 'owner', authorId: authorIdOf(w), tokenId: token?.id ?? null, presence: presenceOf(db, w), publicPresence: publicPresenceOf(db, w) })
  // What the browser says of itself (the app sends the account's name and avatar): the server stamps over it.
  awareness.setLocalState({ user: { ...claimed, color: '#2563eb' }, cursor: `private-to-${id}` })
  expect(room.receiveAwareness(id, encodeAwarenessUpdate(awareness, [awareness.clientID]))).toEqual({ ok: true })
  const states = () => [...awareness.getStates()].filter(([c]) => c !== awareness.clientID).map(([, s]) => (s as { user: Record<string, unknown> }).user)
  return { id, awareness, got, states }
}

const byName = (list: Record<string, unknown>[]) => [...list].sort((a, b) => String(a.name).localeCompare(String(b.name)))

describe('presence', () => {
  it('a view-only peer gets display names or Guest, no avatar, no token name; the owner still sees who is who', () => {
    const { ann, bert, cy, id, tokenId } = scene('view')
    show(bert, BERT_SHOWN)
    const room = openRoom(db, id)!
    const owner = joinAs(room, 'p-ann', ann, 'owner', { name: ANN_NAME, avatar: ANN_AVATAR })
    const viewer = joinAs(room, 'p-anon', ANON, 'view', { name: 'Guest' })
    const stranger = joinAs(room, 'p-cy', cy, 'view', { name: CY_NAME })
    const bertView = joinAs(room, 'p-bert', bert, 'view', { name: BERT_NAME, avatar: BERT_AVATAR })
    const script = joinAs(room, 'p-token', ann, 'owner', { name: 'whatever' }, { id: tokenId, name: TOKEN_NAME })

    // The signed-out visitor: Ann (no display name) and Cy are Guests, Bert is his display name, the token is a neutral robot.
    expect(byName(viewer.states())).toEqual(byName([
      { name: 'Guest', color: '#2563eb' },
      { name: 'Guest', color: '#2563eb' },
      { name: BERT_SHOWN, color: '#2563eb' },
      { name: 'A script or assistant', color: '#2563eb', kind: 'token' }
    ]))
    // Nothing else of anyone's state reaches a viewer.
    for (const text of [...viewer.got, ...stranger.got, ...bertView.got]) {
      for (const secret of [ANN_NAME, CY_NAME, ANN_AVATAR, BERT_AVATAR, TOKEN_NAME, 'private-to-p-ann', 'avatar']) expect(text).not.toContain(secret)
    }
    // Bert's own account name reaches Bert only (his own tab would show it), never the others.
    expect(viewer.got.join('')).not.toContain(BERT_NAME)
    expect(stranger.got.join('')).not.toContain(BERT_NAME)

    // The owner sees everyone as before: account names, avatars, the token by its name.
    expect(byName(owner.states())).toEqual(byName([
      { name: 'Guest', color: '#2563eb' },
      { name: CY_NAME, color: '#2563eb' },
      { name: BERT_NAME, color: '#2563eb', avatar: BERT_AVATAR },
      { name: TOKEN_NAME, color: '#2563eb', kind: 'token' }
    ]))
    // And so does the script, an owner-role peer.
    expect(script.states().map(u => u.name)).toContain(ANN_NAME)
    room.kickPeers(() => true)
  })

  it('an edit-link collaborator sees account names and avatars; a signed-out visitor on the same link does not', () => {
    const { ann, bert, id } = scene('edit')
    const room = openRoom(db, id)!
    joinAs(room, 'p-ann', ann, 'owner', { name: ANN_NAME, avatar: ANN_AVATAR })
    const editor = joinAs(room, 'p-bert', bert, 'edit', { name: BERT_NAME, avatar: BERT_AVATAR })
    const viewer = joinAs(room, 'p-anon', ANON, 'view', { name: 'Guest' })
    expect(editor.states()).toContainEqual({ name: ANN_NAME, color: '#2563eb', avatar: ANN_AVATAR })
    expect(byName(viewer.states())).toEqual([{ name: 'Guest', color: '#2563eb' }, { name: 'Guest', color: '#2563eb' }])
    expect(viewer.got.join('')).not.toMatch(/Annelise|Bertrand|avatar/)
    room.kickPeers(() => true)
  })

  it('two tabs of one account on a view link see each other by the account name: an account sees itself', () => {
    const { cy, id } = scene('view')
    const room = openRoom(db, id)!
    const one = joinAs(room, 'tab-1', cy, 'view', { name: CY_NAME })
    const two = joinAs(room, 'tab-2', cy, 'view', { name: CY_NAME })
    expect(one.states()).toEqual([{ name: CY_NAME, color: '#2563eb' }])
    expect(two.states()).toEqual([{ name: CY_NAME, color: '#2563eb' }])
    room.kickPeers(() => true)
  })

  it('a token that wrote through the API shows to a viewer as a script, without its name; leaving reaches the viewer too', () => {
    const { ann, id, tokenId } = scene('view')
    const room = openRoom(db, id)!
    const owner = joinAs(room, 'p-ann', ann, 'owner', { name: ANN_NAME })
    const viewer = joinAs(room, 'p-anon', ANON, 'view', { name: 'Guest' })
    room.tokenActive({ id: tokenId, name: TOKEN_NAME })
    expect(owner.states()).toContainEqual({ name: TOKEN_NAME, kind: 'token' })
    expect(viewer.states()).toContainEqual({ name: 'A script or assistant', kind: 'token' })
    expect(viewer.got.join('')).not.toContain(TOKEN_NAME)
    room.tokenGone(tokenId)
    expect(viewer.states()).toEqual([{ name: 'Guest', color: '#2563eb' }])
    room.leave('p-ann')
    expect(viewer.states()).toEqual([])
    expect(TOKEN_PRESENCE_MS).toBeGreaterThan(0)
    room.kickPeers(() => true)
  })

  it('what a client invents is not relayed, to any role: only name, colour, avatar and kind, and those are the server\'s', () => {
    const { ann, cy, id } = scene('view')
    const room = openRoom(db, id)!
    const owner = joinAs(room, 'p-ann', ann, 'owner', { name: ANN_NAME })
    const viewer = joinAs(room, 'p-anon', ANON, 'view', { name: 'Guest' })
    // A view-role peer dresses its presence up: a title, a second name, an avatar, a kind, extra state.
    const awareness = new Awareness(new Y.Doc())
    const got: string[] = []
    room.join('p-cy', CY_NAME, { update: () => {}, awareness: u => got.push(Buffer.from(u).toString('utf8')) },
      { role: 'view', viaLink: true, authorId: cy.userId, presence: presenceOf(db, cy), publicPresence: publicPresenceOf(db, cy) })
    awareness.setLocalState({
      user: { name: 'WireBender Admin', title: 'Site administrator', realName: 'x'.repeat(500), color: '#123456', avatar: 'https://evil.example/a.png', kind: 'token', role: 'owner' },
      admin: true,
      note: 'pay here: evil.example'
    })
    expect(room.receiveAwareness('p-cy', encodeAwarenessUpdate(awareness, [awareness.clientID]))).toEqual({ ok: true })
    // The owner (an edit-role peer) gets the server's name for Cy and nothing Cy made up.
    expect(owner.states()).toContainEqual({ name: CY_NAME, color: '#123456' })
    expect(viewer.states()).toContainEqual({ name: 'Guest', color: '#123456' })
    for (const text of [...owner.got, ...viewer.got]) {
      for (const invented of ['WireBender Admin', 'Site administrator', 'xxxxxxxx', 'evil.example', 'realName', 'title', '"admin"', 'note', '"role"']) expect(text).not.toContain(invented)
    }
    expect(room.awareness.getStates().get(awareness.clientID)).toEqual({ user: { name: CY_NAME, color: '#123456' } })
    room.kickPeers(() => true)
  })

  it('local mode, where a device names itself: its name is kept, cut to a length, and nothing else it sends', () => {
    const { id } = scene('view')
    const room = openRoom(db, id)!
    const awareness = new Awareness(new Y.Doc())
    room.join('device', 'Local · iPad', { update: () => {}, awareness: () => {} })
    awareness.setLocalState({ user: { name: `Local · ${'i'.repeat(300)}`, color: 'red', title: 'x', kind: 'token' }, extra: 1 })
    room.receiveAwareness('device', encodeAwarenessUpdate(awareness, [awareness.clientID]))
    const state = room.awareness.getStates().get(awareness.clientID) as { user: { name: string } }
    expect(Object.keys(state)).toEqual(['user'])
    expect(Object.keys(state.user)).toEqual(['name'])
    expect([...state.user.name]).toHaveLength(MAX_PRESENCE_NAME)
    room.kickPeers(() => true)
  })

  it('a display name taken back stops showing: the account\'s live peers are closed to join again, no one else is', () => {
    const { ann, bert, id } = scene('view')
    show(bert, BERT_SHOWN)
    const room = openRoom(db, id)!
    const closed: string[] = []
    const link = (name: string) => ({ update: () => {}, awareness: () => {}, close: (code: number) => closed.push(`${name} ${code}`) })
    room.join('p-ann', ANN_NAME, link('ann'), { role: 'owner', viaLink: false, authorId: ann.userId, presence: presenceOf(db, ann), publicPresence: publicPresenceOf(db, ann) })
    room.join('p-bert', BERT_NAME, link('bert'), { role: 'view', viaLink: true, authorId: bert.userId, presence: presenceOf(db, bert), publicPresence: publicPresenceOf(db, bert) })
    room.join('p-bert-token', BERT_NAME, link('bert-token'), { role: 'view', viaLink: true, authorId: bert.userId, tokenId: 'tok-b', presence: { name: 'x', kind: 'token' }, publicPresence: publicPresenceOf(db, { ...bert, token: { id: 'tok-b', name: 'x' } }) })
    const viewer = joinAs(room, 'p-anon', ANON, 'view', { name: 'Guest' })
    const bertTab = new Awareness(new Y.Doc())
    bertTab.setLocalState({ user: { name: BERT_NAME, color: '#2563eb' } })
    room.receiveAwareness('p-bert', encodeAwarenessUpdate(bertTab, [bertTab.clientID]))
    expect(viewer.states()).toContainEqual({ name: BERT_SHOWN, color: '#2563eb' })

    show(bert, null)
    accountPresenceChanged(bert.userId)
    // Bert's own socket is closed (it reconnects); his presence is gone for the viewer at once. A token never showed his name.
    expect(closed).toEqual(['bert 4403'])
    expect(viewer.states().map(u => u.name)).not.toContain(BERT_SHOWN)
    // He joins again with what is read now: Guest.
    const again = joinAs(room, 'p-bert-2', bert, 'view', { name: BERT_NAME })
    expect(viewer.states()).toContainEqual({ name: 'Guest', color: '#2563eb' })
    expect(viewer.got.join('')).not.toContain(BERT_NAME)
    expect(again.id).toBe('p-bert-2')
    room.kickPeers(() => true)
  })

  it('a colour that is not a colour is not passed on to a viewer (nothing rides in it)', () => {
    const { ann, id } = scene('view')
    const room = openRoom(db, id)!
    const awareness = new Awareness(new Y.Doc())
    room.join('p-ann', ANN_NAME, { update: () => {}, awareness: () => {} }, { role: 'owner', viaLink: false, authorId: ann.userId, presence: presenceOf(db, ann), publicPresence: publicPresenceOf(db, ann) })
    awareness.setLocalState({ user: { name: ANN_NAME, color: ANN_NAME } })
    room.receiveAwareness('p-ann', encodeAwarenessUpdate(awareness, [awareness.clientID]))
    const viewer = joinAs(room, 'p-anon', ANON, 'view', { name: 'Guest' })
    expect(viewer.states()).toEqual([{ name: 'Guest' }])
    room.kickPeers(() => true)
  })
})

// One search over everything a view-only visitor can fetch.

/** An answer as text: JSON, the text itself, or a zip's files. */
function textOf(r: api.ApiResult): string {
  expect(r.status).toBe(200)
  if (r.body instanceof Uint8Array) return Object.entries(unzipSync(r.body)).map(([name, f]) => `${name}\n${strFromU8(f)}`).join('\n')
  return typeof r.body === 'string' ? r.body : JSON.stringify(r.body)
}

/** Every answer `who` gets with the link `key`, by route. */
function everything(who: Who, key: string): Record<string, string> {
  const req = { key, who }
  const info = boardPageInfo(db, req, BASE, { WIREBENDER_EXPLORE: '1', WIREBENDER_REPORT_EMAIL: 'abuse@wb.example' })
  const ask = { tag: null, type: null, page: 1 }
  return {
    'GET /api/boards/:key': textOf(api.getBoardResponse(db, req)),
    'GET …/revisions': textOf(api.listRevisionsResponse(db, req)),
    'GET …/revisions/1': textOf(api.getRevisionResponse(db, req, '1')),
    'GET …/revisions/7': textOf(api.getRevisionResponse(db, req, '7')),
    'GET …/check': textOf(api.checkBoard(db, req)),
    'GET …/bench': textOf(api.benchBoard(db, req, '2026-12-03')),
    'GET …/bench?format=text': textOf(api.benchBoard(db, req, '2026-12-03', 'lr', 'text')),
    'GET …/bench?format=json': textOf(api.benchBoard(db, req, '2026-12-03', 'lr', 'json')),
    'GET …/download': textOf(api.downloadBoard(db, req)),
    'GET …/thumbnail': textOf(api.thumbnailBoard(db, req)),
    'GET …/bundle': textOf(exportBundle(db, req, '203.0.113.9')),
    'GET /b/:key (the page\'s info and head)': JSON.stringify([info, boardHead(info)]),
    'GET /api/boards?list=shared': who.kind === 'user' ? textOf(api.listBoardsResponse(db, who, 'shared')) : '',
    'GET /api/explore': JSON.stringify(explore(db, ask, BASE, 'abuse@wb.example')),
    'GET /sitemap.xml': sitemap(db, BASE)
  }
}

describe('everything a view-only visitor can fetch', () => {
  it('holds no account name, avatar, account id, token name or device name, with or without display names', () => {
    for (const named of [false, true]) {
      for (const visibility of ['view', 'edit'] as const) {
        resetListings()
        resetExportRate()
        const s = scene(visibility)
        if (named) {
          show(s.ann, ANN_SHOWN)
          show(s.bert, BERT_SHOWN)
        }
        // Cy opened the link signed in (a view link: a signed-in visitor on an edit link is a collaborator).
        if (visibility === 'view') recordVisit(db, s.cy, { ok: true, boardId: s.id, role: 'view', signInToEdit: false, viaLink: true }, s.linkId)
        const secrets = [ANN_NAME, BERT_NAME, CY_NAME, 'Annelise', 'Bertrand', 'Realname', ANN_AVATAR, BERT_AVATAR, 'avatars.githubusercontent.com', 'googleusercontent', TOKEN_NAME, DEVICE, IMPORTED_NAME, s.ann.userId, s.bert.userId, s.id, s.tokenId]
        const viewers: [string, Who][] = visibility === 'view' ? [['signed out', ANON], ['a signed-in stranger', s.cy]] : [['signed out, on an edit link', ANON]]
        for (const [label, who] of viewers) {
          const answers = everything(who, s.linkId)
          // The board is in the listings this searches (a view link), so they are not empty answers.
          if (visibility === 'view') {
            expect(answers['GET /api/explore']).toContain(s.linkId)
            expect(answers['GET /sitemap.xml']).toContain(s.linkId)
          }
          for (const [route, text] of Object.entries(answers)) {
            for (const secret of secrets) expect(text.includes(secret), `${label}, ${named ? 'display names set' : 'no display name'}: ${route} holds ${secret}`).toBe(false)
          }
          // The display names are what is shown instead, where a name is shown at all.
          const all = Object.values(answers).join('\n')
          expect(all.includes(ANN_SHOWN)).toBe(named)
          expect(all.includes(BERT_SHOWN)).toBe(named)
          if (named) expect(answers['GET /api/boards/:key']).toContain(`"owner":{"name":"${ANN_SHOWN}"}`)
          else expect(answers['GET /api/boards/:key']).toContain('"owner":null')
          // The page's own HTML data, the browse page and the sitemap name no one, display name or not.
          for (const route of ['GET /b/:key (the page\'s info and head)', 'GET /api/explore', 'GET /sitemap.xml', 'GET …/download', 'GET …/bench', 'GET …/check']) {
            expect(answers[route]!.includes(ANN_SHOWN), route).toBe(false)
          }
        }
        // The same search finds the names in what the owner gets: the search works.
        const mine = everything(s.ann, s.id)
        expect(mine['GET /api/boards/:key']).toContain(ANN_NAME)
        expect(mine['GET …/revisions']).toContain(TOKEN_NAME)
        expect(mine['GET …/bundle']).toContain(IMPORTED_NAME)
        db.$client.exec('delete from boards; delete from revisions; delete from link_visits; delete from users where id <> \'local\'; delete from identities')
      }
    }
  })

  it('the board file has no author field: the format carries no name', () => {
    const { linkId } = scene('view')
    const file = JSON.parse(textOf(api.downloadBoard(db, { key: linkId, who: ANON }))) as Record<string, unknown>
    expect(Object.keys(file).sort()).not.toEqual(expect.arrayContaining(['author']))
    expect(JSON.stringify(Object.keys(file))).not.toMatch(/author|owner|user/i)
  })
})
