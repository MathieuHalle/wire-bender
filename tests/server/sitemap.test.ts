// `/sitemap.xml` (owner, 2026-12-01: every public board is indexed): only the pages a search
// engine may index, by link id. An edit link, a private board, a password link, a trashed
// board and a suspended or deleted owner's board are never in it, and neither is a board id.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { and, desc, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { boardHead } from '../../shared/boardPage'
import { openDb, type Db } from '../../server/db'
import { boards, revisions, users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { boardPageInfo } from '../../server/utils/boardPage'
import { getBoardRow, saveCurrent } from '../../server/utils/boards'
import { listable } from '../../server/utils/listable'
import { deleteAccount, restoreAccount, trashBoard, untrashBoard } from '../../server/utils/lifecycle'
import { openRoom } from '../../server/utils/rooms'
import { patchSharing, regenerateLink } from '../../server/utils/sharing'
import { MAX_SITEMAP_EXTRA, MAX_SITEMAP_URLS, resetSitemap, sitemap, sitemapEntries, sitemapExtra, sitemapPages, sitemapXml, SITEMAP_QUIET_MS, SITEMAP_TTL_MS } from '../../server/utils/sitemap'
import type { Who } from '../../server/utils/who'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const empty: BoardFile = { ...fixture, parts: [], legFolds: [] }
const BASE = 'https://wb.example'
const ANON: Who = { kind: 'anonymous' }
const deps = { base: BASE, hash: async (p: string) => `h:${p}`, seal: (p: string) => `s:${p}` }

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-sitemap-'))
  db = openDb(dir)
  resetSitemap()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function user(name: string, isPremium = false): Who & { kind: 'user' } {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  return { kind: 'user', userId: r.userId, author: name, isAdmin: false, isPremium }
}

/** A board of `owner`, with its sharing and last change set as given. */
function boardOf(owner: Who & { kind: 'user' }, set: Partial<typeof boards.$inferInsert> = {}, board: BoardFile = fixture) {
  const r = api.createOrImport(db, JSON.stringify({ board }), owner.author, owner.userId)
  if (r.status !== 201 && r.status !== 200) throw new Error(`create failed: ${JSON.stringify(r.body)}`)
  const id = (r.body as { id: string }).id
  if (Object.keys(set).length > 0) db.update(boards).set(set).where(eq(boards.id, id)).run()
  return { id, linkId: getBoardRow(db, id)!.linkId, owner }
}

/** Says the board's last change (its head revision) was made at `at`. */
function changedAt(id: string, at: number): void {
  const head = getBoardRow(db, id)!.head
  db.update(revisions).set({ createdAt: at }).where(and(eq(revisions.boardId, id), eq(revisions.n, head))).run()
  // The row's copy of that time, which a revision writes in its own transaction.
  db.update(boards).set({ changedAt: at }).where(eq(boards.id, id)).run()
}
/** A board of `owner` last changed at `at`. */
function boardChanged(owner: Who & { kind: 'user' }, at: number) {
  const b = boardOf(owner)
  changedAt(b.id, at)
  return b
}

/** A clock past the quiet day of every board made in a test: these tests are about the other rules. */
const later = (): number => Date.now() + 2 * SITEMAP_QUIET_MS
const links = (): string[] => sitemapEntries(db, MAX_SITEMAP_URLS, later()).map(e => e.linkId)
/** The addresses in a sitemap, as written. */
const allLocs = (xml: string): string[] => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1]!)
/** The addresses of a sitemap but the start page's (always first in a served one: see "the start page"). */
const locs = (xml: string): string[] => allLocs(xml).filter(l => !/^https:\/\/[^/]+\/$/.test(l))

describe('sitemapEntries', () => {
  it('lists a view link without a password, by link id, with its last change', () => {
    const b = boardChanged(user('Ada'), 1_700_000_000_000)
    expect(sitemapEntries(db)).toEqual([{ linkId: b.linkId, changedAt: 1_700_000_000_000 }])
  })

  it('waits a quiet day: a board changed 23 hours ago is absent, one changed 25 hours ago is listed', () => {
    const ada = user('Ada')
    const HOUR = 60 * 60_000
    const now = 1_800_000_000_000
    const fresh = boardChanged(ada, now - 23 * HOUR)
    const settled = boardChanged(ada, now - 25 * HOUR)
    expect(SITEMAP_QUIET_MS).toBe(24 * HOUR)
    expect(sitemapEntries(db, MAX_SITEMAP_URLS, now).map(e => e.linkId)).toEqual([settled.linkId])
    // The served file uses the same clock, and the fresh board joins once its day has passed.
    const xml = sitemap(db, BASE, now)
    expect(locs(xml)).toEqual([`${BASE}/b/${settled.linkId}`])
    expect(xml).not.toContain(fresh.linkId)
    resetSitemap()
    expect(locs(sitemap(db, BASE, now + HOUR))).toEqual([`${BASE}/b/${fresh.linkId}`, `${BASE}/b/${settled.linkId}`])
    // A board made just now is not listed by the real clock.
    const draft = boardOf(ada)
    expect(sitemapEntries(db).map(e => e.linkId)).not.toContain(draft.linkId)
  })

  it('never an edit link, a private board, a password link, a trashed board, a suspended or deleted owner\'s board, or an empty board', () => {
    const ada = user('Ada')
    const open = boardOf(ada)
    const out = {
      edit: boardOf(ada, { visibility: 'edit' }),
      private: boardOf(ada, { visibility: 'private' }),
      password: boardOf(ada, { passwordHash: 'h:pw' }),
      editPassword: boardOf(ada, { visibility: 'edit', passwordHash: 'h:pw' }),
      trashed: boardOf(ada, { trashedAt: 5 }),
      empty: boardOf(ada, {}, empty),
      suspended: boardOf(user('Sue')),
      deleted: boardOf(user('Del')),
      // A board whose owner has no account row (never the case in public mode) is left out too.
      orphan: boardOf(ada)
    }
    db.update(users).set({ suspendedAt: 1 }).where(eq(users.id, out.suspended.owner.userId)).run()
    expect(deleteAccount(db, out.deleted.owner.userId)).toBe(true)
    db.update(boards).set({ ownerId: 'no-such-user' }).where(eq(boards.id, out.orphan.id)).run()

    expect(links()).toEqual([open.linkId])
    const xml = sitemap(db, BASE, later())
    expect(locs(xml)).toEqual([`${BASE}/b/${open.linkId}`])
    for (const [what, b] of Object.entries(out)) expect(xml, what).not.toContain(b.linkId)
    // No board id, not even the listed board's.
    for (const b of [open, ...Object.values(out)]) expect(xml).not.toContain(b.id)
  })

  it('lists exactly the boards whose page is indexable (and have a part): the page and the sitemap agree', () => {
    const ada = user('Ada')
    const all = [
      boardOf(ada),
      boardOf(ada, { visibility: 'edit' }),
      boardOf(ada, { visibility: 'private' }),
      boardOf(ada, { passwordHash: 'h:pw' }),
      boardOf(ada, { trashedAt: 5 }),
      boardOf(user('Bob'))
    ]
    const indexable = all.filter((b) => {
      const info = boardPageInfo(db, { key: b.linkId, who: ANON }, BASE)
      return !boardHead(info).meta.some(m => 'name' in m && m.name === 'robots')
    }).map(b => b.linkId)
    expect(indexable).toHaveLength(2)
    expect(links().sort()).toEqual(indexable.sort())
  })

  it('a board made private, password-protected, set to Edit or trashed drops out, and comes back when undone', async () => {
    const pam = user('Pam', true)
    const b = boardOf(pam)
    const req = { key: b.id, who: pam }
    expect(links()).toEqual([b.linkId])

    expect((await patchSharing(db, req, JSON.stringify({ visibility: 'private' }), deps)).status).toBe(200)
    expect(links()).toEqual([])
    expect((await patchSharing(db, req, JSON.stringify({ visibility: 'edit' }), deps)).status).toBe(200)
    expect(links()).toEqual([])
    expect((await patchSharing(db, req, JSON.stringify({ visibility: 'view', password: 'hunter2' }), deps)).status).toBe(200)
    expect(links()).toEqual([])
    expect((await patchSharing(db, req, JSON.stringify({ password: null }), deps)).status).toBe(200)
    expect(links()).toEqual([b.linkId])

    expect(trashBoard(db, req).status).toBe(200)
    expect(links()).toEqual([])
    expect(untrashBoard(db, req).status).toBe(200)
    expect(links()).toEqual([b.linkId])

    expect(deleteAccount(db, pam.userId)).toBe(true)
    expect(links()).toEqual([])
    expect(restoreAccount(db, pam.userId)).toBe(true)
    expect(links()).toEqual([b.linkId])
  })

  it('a new link replaces the old one', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    expect(regenerateLink(db, { key: b.id, who: ada }, BASE).status).toBe(200)
    const now = getBoardRow(db, b.id)!.linkId
    expect(now).not.toBe(b.linkId)
    expect(links()).toEqual([now])
  })

  it('a board with no parts is left out until it has one; a part value that quotes an empty list does not hide a board', () => {
    const ada = user('Ada')
    const b = boardOf(ada, {}, empty)
    expect(links()).toEqual([])
    const tricky: BoardFile = { ...fixture, parts: fixture.parts.map((p, i) => i === 0 ? { ...p, value: '"parts":[]' } : p) }
    expect(api.putBoard(db, { key: b.id, who: ada }, JSON.stringify({ board: tricky, baseRevision: 1 })).status).toBe(200)
    expect(links()).toEqual([b.linkId])
  })

  it('newest change first, and no more than the limit: the boards changed longest ago are left out', () => {
    const ada = user('Ada')
    const old = boardChanged(ada, 1000)
    const mid = boardChanged(ada, 2000)
    const recent = boardChanged(ada, 3000)
    expect(links()).toEqual([recent.linkId, mid.linkId, old.linkId])
    expect(sitemapEntries(db, 2).map(e => e.linkId)).toEqual([recent.linkId, mid.linkId])
    expect(MAX_SITEMAP_URLS).toBe(50_000)
  })
})

describe('the last change is the head revision, not the last time the board was opened or saved', () => {
  const DAY = 24 * 60 * 60_000
  const lastmod = (xml: string) => /<lastmod>([^<]*)<\/lastmod>/.exec(xml)?.[1]

  it('a board last changed 30 days ago stays listed, with the same <lastmod>, after a viewer opens and leaves its room and after API calls that open one', () => {
    const ada = user('Ada')
    const changed = Date.now() - 30 * DAY
    const b = boardChanged(ada, changed)
    // As it would be after 30 quiet days: last saved then too.
    db.update(boards).set({ updatedAt: changed }).where(eq(boards.id, b.id)).run()
    const now = () => Date.now()
    const before = sitemapXml(BASE, sitemapEntries(db, MAX_SITEMAP_URLS, now()))
    expect(locs(before)).toEqual([`${BASE}/b/${b.linkId}`])
    expect(lastmod(before)).toBe(new Date(changed).toISOString())

    // A visitor with the view role joins the live room and leaves: the room saves as it empties.
    const room = openRoom(db, b.id)!
    room.join('peer-1', 'Visitor', { update: () => {}, awareness: () => {} }, { role: 'view', viaLink: true, authorId: null })
    room.leave('peer-1')
    // Nothing changed, so nothing was written (since 2026-12-03: tests/server/lastSaved.test.ts).
    expect(getBoardRow(db, b.id)!.updatedAt).toBe(changed)
    expect(sitemapXml(BASE, sitemapEntries(db, MAX_SITEMAP_URLS, now()))).toBe(before)

    // And were it written, the sitemap would not mind: `updated_at` moved forward by hand (as a
    // save used to move it) leaves the board listed, with the same <lastmod>.
    db.update(boards).set({ updatedAt: Date.now() }).where(eq(boards.id, b.id)).run()
    resetSitemap()
    expect(getBoardRow(db, b.id)!.updatedAt).toBeGreaterThan(changed)
    const moved = sitemapXml(BASE, sitemapEntries(db, MAX_SITEMAP_URLS, now()))
    expect(locs(moved)).toEqual([`${BASE}/b/${b.linkId}`])
    expect(lastmod(moved)).toBe(new Date(changed).toISOString())
    expect(moved).toBe(before)

    // API calls that read, or open the room and change nothing: the check, the bench sheet, a refused write.
    db.update(boards).set({ updatedAt: changed }).where(eq(boards.id, b.id)).run()
    const req = { key: b.id, who: ada }
    expect(api.checkBoard(db, req).status).toBe(200)
    expect(api.benchBoard(db, req, undefined, 'lr', 'json').status).toBe(200)
    expect(api.putBoard(db, req, JSON.stringify({ board: fixture, baseRevision: 99 })).status).toBe(409)
    expect(getBoardRow(db, b.id)!.head).toBe(1)
    expect(getBoardRow(db, b.id)!.updatedAt).toBe(changed)
    expect(sitemapXml(BASE, sitemapEntries(db, MAX_SITEMAP_URLS, now()))).toBe(before)
    // A sharing change is not a change of the board either.
    expect(regenerateLink(db, req, BASE).status).toBe(200)
    expect(lastmod(sitemapXml(BASE, sitemapEntries(db, MAX_SITEMAP_URLS, now())))).toBe(new Date(changed).toISOString())
  })

  it('an edit, an undo and a restore each count as a change: the board leaves, and comes back a day after the last of them', () => {
    const ada = user('Ada')
    const b = boardChanged(ada, Date.now() - 30 * DAY)
    const req = { key: b.id, who: ada }
    const listed = (now = Date.now()) => sitemapEntries(db, MAX_SITEMAP_URLS, now).map(e => e.linkId)
    /** Says the last change was 30 days ago again, to try the next kind. */
    const settle = () => {
      changedAt(b.id, Date.now() - 30 * DAY)
      expect(listed()).toEqual([b.linkId])
    }
    expect(listed()).toEqual([b.linkId])

    const edited: BoardFile = { ...fixture, parts: fixture.parts.map((p, i) => i === 0 ? { ...p, value: 'changed' } : p) }
    expect(api.putBoard(db, req, JSON.stringify({ board: edited, baseRevision: 1 })).status).toBe(200)
    expect(listed()).toEqual([])
    settle()
    expect(api.undoBoard(db, req).status).toBe(200)
    expect(listed()).toEqual([])
    settle()
    expect(api.restoreRevision(db, req, '2').status).toBe(200)
    expect(listed()).toEqual([])
    // 23 hours after that last change it is still out; 25 hours after, it is back, with that time as its <lastmod>.
    const at = db.select({ at: revisions.createdAt }).from(revisions).where(and(eq(revisions.boardId, b.id), eq(revisions.n, getBoardRow(db, b.id)!.head))).get()!.at
    expect(listed(at + 23 * 60 * 60_000)).toEqual([])
    expect(sitemapEntries(db, MAX_SITEMAP_URLS, at + 25 * 60 * 60_000)).toEqual([{ linkId: b.linkId, changedAt: at }])
  })

  it('`changed_at` is the head revision\'s time after every kind of change, and a save without a revision does not move it', () => {
    const ada = user('Ada')
    const b = boardOf(ada)
    const req = { key: b.id, who: ada }
    const agree = () => {
      const row = getBoardRow(db, b.id)!
      const head = db.select({ at: revisions.createdAt }).from(revisions).where(and(eq(revisions.boardId, b.id), eq(revisions.n, row.head))).get()!
      expect(row.changedAt).toBe(head.at)
      return row.changedAt!
    }
    agree()
    const edited: BoardFile = { ...fixture, parts: fixture.parts.map((p, i) => i === 0 ? { ...p, value: 'changed' } : p) }
    expect(api.putBoard(db, req, JSON.stringify({ board: edited, baseRevision: 1 })).status).toBe(200)
    agree()
    expect(api.undoBoard(db, req).status).toBe(200)
    agree()
    expect(api.redoBoard(db, req).status).toBe(200)
    agree()
    expect(api.restoreRevision(db, req, '1').status).toBe(200)
    agree()
    expect(api.renameBoard(db, req, JSON.stringify({ name: 'Another name' })).status).toBe(200)
    const at = agree()
    // A save that makes no revision (a room emptying) leaves it where it was.
    changedAt(b.id, 5)
    saveCurrent(db, b.id, fixture)
    expect(getBoardRow(db, b.id)!.changedAt).toBe(5)
    expect(at).toBeGreaterThan(5)
  })

  it('reads the boards in order from the listing index: no scan, no sort, no join to the revisions', () => {
    const q = db.select({ linkId: boards.linkId, changedAt: boards.changedAt }).from(boards)
      .innerJoin(users, eq(users.id, boards.ownerId)).where(listable(0)).orderBy(desc(boards.changedAt), desc(boards.id)).limit(50_000).toSQL()
    const plan = (db.$client.prepare(`explain query plan ${q.sql}`).all(...q.params) as { detail: string }[]).map(p => p.detail).join('\n')
    expect(plan).toMatch(/SEARCH boards USING INDEX boards_listing_idx \(changed_at<\?\)/)
    expect(plan).toMatch(/SEARCH users USING (INDEX sqlite_autoindex_users_1|PRIMARY KEY) \(id=\?\)/)
    expect(plan).not.toMatch(/SCAN|TEMP B-TREE/)
  })
})

describe('sitemapXml', () => {
  it('one <url> per board: its page address and its last change', () => {
    expect(sitemapXml(BASE, [{ linkId: 'link-1', changedAt: Date.UTC(2026, 11, 1, 9, 30) }, { linkId: 'link-2', changedAt: 0 }])).toBe([
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '<url><loc>https://wb.example/b/link-1</loc><lastmod>2026-12-01T09:30:00.000Z</lastmod></url>',
      '<url><loc>https://wb.example/b/link-2</loc><lastmod>1970-01-01T00:00:00.000Z</lastmod></url>',
      '</urlset>',
      ''
    ].join('\n'))
  })

  it('no boards: an empty, valid list; odd characters are escaped', () => {
    expect(sitemapXml(BASE, [])).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n')
    expect(locs(sitemapXml('https://wb.example/a&b', [{ linkId: 'x<y> z', changedAt: 0 }]))).toEqual(['https://wb.example/a&amp;b/b/x%3Cy%3E%20z'])
  })
})

describe('sitemap', () => {
  it('is kept for SITEMAP_TTL_MS, then made again: a board made private leaves at the next refresh', () => {
    const ada = user('Ada')
    const b = boardChanged(ada, 0)
    const first = sitemap(db, BASE, 1_000_000 + SITEMAP_QUIET_MS)
    expect(locs(first)).toEqual([`${BASE}/b/${b.linkId}`])
    db.update(boards).set({ visibility: 'private' }).where(eq(boards.id, b.id)).run()
    expect(sitemap(db, BASE, 1_000_000 + SITEMAP_QUIET_MS + SITEMAP_TTL_MS - 1)).toBe(first)
    expect(locs(sitemap(db, BASE, 1_000_000 + SITEMAP_QUIET_MS + SITEMAP_TTL_MS))).toEqual([])
    // Another address (WIREBENDER_URL changed) is never answered from the kept one.
    db.update(boards).set({ visibility: 'view' }).where(eq(boards.id, b.id)).run()
    expect(locs(sitemap(db, 'https://other.example', 1_000_000 + SITEMAP_QUIET_MS + SITEMAP_TTL_MS + 1))).toEqual([`https://other.example/b/${b.linkId}`])
  })
})

// Browser test of 4 December 2026: with no board listed the sitemap was a valid, empty list.
describe('the start page, the browse page and an extending app\'s own pages', () => {
  const ON = { WIREBENDER_MODE: 'public', WIREBENDER_EXPLORE: 'on' }
  const OFF = { WIREBENDER_MODE: 'public' }

  it('never an empty list: the start page is always there, first, with no date', () => {
    expect(sitemapPages(db, Date.now(), OFF)).toEqual([{ path: '/' }])
    const xml = sitemap(db, BASE, Date.now(), OFF)
    expect(xml).toContain(`<url><loc>${BASE}/</loc></url>`)
    expect(allLocs(xml)).toEqual([`${BASE}/`])
    const b = boardChanged(user('Ada'), 0)
    resetSitemap()
    expect(allLocs(sitemap(db, BASE, later(), OFF))).toEqual([`${BASE}/`, `${BASE}/b/${b.linkId}`])
  })

  it('with the browse page on, /explore is listed even while no board is: the page says so', () => {
    expect(sitemapPages(db, Date.now(), ON)).toEqual([{ path: '/' }, { path: '/explore' }])
    expect(allLocs(sitemap(db, BASE, Date.now(), ON))).toEqual([`${BASE}/`, `${BASE}/explore`])
    expect(sitemap(db, BASE, Date.now(), ON)).toContain(`<url><loc>${BASE}/explore</loc></url>`)
  })

  it('sitemapExtra: same-site paths only, each once, whatever the configuration holds', () => {
    expect(sitemapExtra(['/terms', '/privacy', '/guides/first-board', '/terms'])).toEqual(['/terms', '/privacy', '/guides/first-board'])
    for (const bad of ['//evil.example/x', 'https://evil.example/', 'javascript:alert(1)', 'terms', '', '/a b', '/a\\b', '/\\evil.example', '/terms#top', '/terms?x=1', '/a\nb', 7, null, {}, ['/x'], `/${'a'.repeat(2000)}`]) {
      expect(sitemapExtra([bad]), String(bad)).toEqual([])
    }
    for (const notAList of [undefined, null, '/terms', { 0: '/terms' }, 3]) expect(sitemapExtra(notAList)).toEqual([])
    expect(sitemapExtra(Array.from({ length: MAX_SITEMAP_EXTRA + 50 }, (_, i) => `/p/${i}`))).toHaveLength(MAX_SITEMAP_EXTRA)
  })

  // Review of pull request 15: `/explore` was listed with the browse page off, and `/a/../b`, `/a<b` and other scripts were taken.
  it('sitemapExtra: a path is listed as the router reads it, in plain characters only, and never one of the app\'s own', () => {
    // One spelling of a page: lower case, escapes decoded, one slash at a time, none at the end; then each once.
    expect(sitemapExtra(['/Terms/', '/terms', '/gu%69des', '/guides//first-board/', '/Guides/First-Board', '/a_b.c~d-e'])).toEqual(['/terms', '/guides', '/guides/first-board', '/a_b.c~d-e'])
    for (const bad of ['/a/../b', '/a/./b', '/..', '/a/%2e%2e/b', '/a<b', '/a&b', '/a"b', '/caf\u00e9', '/\u30ac\u30a4\u30c9', '/a%3Cb', '/a%20b', '/a%2Fb/../c', '/terms?x=1', '/a%', '/a;b', '/a:b', '/a@b', '/a+b']) {
      expect(sitemapExtra([bad]), bad).toEqual([])
    }
    // The app's own pages are the server's to list, or nobody's: the browse pages (on or off), a board, the dashboard, the API, sign-in.
    for (const own of ['/explore', '/Explore/', '/explore/tag/fuzz', '/b/abc', '/b', '/boards', '/boards/trash', '/settings', '/settings/account', '/api', '/api/me', '/auth/github', '/oauth/authorize', '/account/deleted', '/login', '/logout', '/pair', '/setup', '/mcp', '/_nuxt/x.js', '/_ws/board', '/%62oards', '/API/me']) {
      expect(sitemapExtra([own]), own).toEqual([])
    }
    // A page that only begins like one of them is the extending app's.
    expect(sitemapExtra(['/boards-guide', '/blog', '/explorers', '/apiary', '/settings-help'])).toEqual(['/boards-guide', '/blog', '/explorers', '/apiary', '/settings-help'])
  })

  it('a configured /explore is never listed with the browse page off, and once with it on', () => {
    expect(allLocs(sitemap(db, BASE, Date.now(), OFF, ['/explore', '/explore/tag/fuzz', '/terms']))).toEqual([`${BASE}/`, `${BASE}/terms`])
    expect(allLocs(sitemap(db, BASE, Date.now(), ON, ['/explore', '/explore/tag/fuzz', '/terms']))).toEqual([`${BASE}/`, `${BASE}/explore`, `${BASE}/terms`])
  })

  it('an extending app\'s pages come after the browse pages and before the boards, never twice', () => {
    const b = boardChanged(user('Ada'), 0)
    const xml = sitemap(db, BASE, later(), ON, ['/terms', '/', '/explore', '//evil.example', '/a&b', '/Terms/', '/guides/first-board'])
    expect(allLocs(xml)).toEqual([`${BASE}/`, `${BASE}/explore`, `${BASE}/terms`, `${BASE}/guides/first-board`, `${BASE}/b/${b.linkId}`])
    expect(xml).toContain(`<url><loc>${BASE}/terms</loc></url>`)
    // Another list is never answered from the kept file.
    expect(allLocs(sitemap(db, BASE, later(), ON, ['/privacy']))).toContain(`${BASE}/privacy`)
    expect(allLocs(sitemap(db, BASE, later(), ON))).not.toContain(`${BASE}/privacy`)
  })
})
