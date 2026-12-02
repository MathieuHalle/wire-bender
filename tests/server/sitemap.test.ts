// `/sitemap.xml` (owner, 2026-12-01: every public board is indexed): only the pages a search
// engine may index, by link id. An edit link, a private board, a password link, a trashed
// board and a suspended or deleted owner's board are never in it, and neither is a board id.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { boardHead } from '../../shared/boardPage'
import { openDb, type Db } from '../../server/db'
import { boards, users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { boardPageInfo } from '../../server/utils/boardPage'
import { getBoardRow } from '../../server/utils/boards'
import { deleteAccount, restoreAccount, trashBoard, untrashBoard } from '../../server/utils/lifecycle'
import { patchSharing, regenerateLink } from '../../server/utils/sharing'
import { MAX_SITEMAP_URLS, resetSitemap, sitemap, sitemapEntries, sitemapXml, SITEMAP_QUIET_MS, SITEMAP_TTL_MS } from '../../server/utils/sitemap'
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

/** A clock past the quiet day of every board made in a test: these tests are about the other rules. */
const later = (): number => Date.now() + 2 * SITEMAP_QUIET_MS
const links = (): string[] => sitemapEntries(db, MAX_SITEMAP_URLS, later()).map(e => e.linkId)
/** The addresses in a sitemap, as written. */
const locs = (xml: string): string[] => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1]!)

describe('sitemapEntries', () => {
  it('lists a view link without a password, by link id, with its last change', () => {
    const b = boardOf(user('Ada'), { updatedAt: 1_700_000_000_000 })
    expect(sitemapEntries(db)).toEqual([{ linkId: b.linkId, updatedAt: 1_700_000_000_000 }])
  })

  it('waits a quiet day: a board changed 23 hours ago is absent, one changed 25 hours ago is listed', () => {
    const ada = user('Ada')
    const HOUR = 60 * 60_000
    const now = 1_800_000_000_000
    const fresh = boardOf(ada, { updatedAt: now - 23 * HOUR })
    const settled = boardOf(ada, { updatedAt: now - 25 * HOUR })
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
    const old = boardOf(ada, { updatedAt: 1000 })
    const mid = boardOf(ada, { updatedAt: 2000 })
    const recent = boardOf(ada, { updatedAt: 3000 })
    expect(links()).toEqual([recent.linkId, mid.linkId, old.linkId])
    expect(sitemapEntries(db, 2).map(e => e.linkId)).toEqual([recent.linkId, mid.linkId])
    expect(MAX_SITEMAP_URLS).toBe(50_000)
  })
})

describe('sitemapXml', () => {
  it('one <url> per board: its page address and its last change', () => {
    expect(sitemapXml(BASE, [{ linkId: 'link-1', updatedAt: Date.UTC(2026, 11, 1, 9, 30) }, { linkId: 'link-2', updatedAt: 0 }])).toBe([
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
    expect(locs(sitemapXml('https://wb.example/a&b', [{ linkId: 'x<y> z', updatedAt: 0 }]))).toEqual(['https://wb.example/a&amp;b/b/x%3Cy%3E%20z'])
  })
})

describe('sitemap', () => {
  it('is kept for SITEMAP_TTL_MS, then made again: a board made private leaves at the next refresh', () => {
    const ada = user('Ada')
    const b = boardOf(ada, { updatedAt: 0 })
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
