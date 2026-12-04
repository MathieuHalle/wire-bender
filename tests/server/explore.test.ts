// The public browse page (spec 2026-12-02 tags and explore): which boards it lists (the
// sitemap's rule), what a card holds and never holds, the filters, paging, the hidden switch,
// the setting that turns the whole thing on, and what the queries cost.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { exploreHead, explorePath, reportHref, type ExploreCard, type ExplorePage } from '../../shared/explore'
import { boardHead } from '../../shared/boardPage'
import { openDb, type Db } from '../../server/db'
import { boards, revisions, users, boardTags } from '../../server/db/schema'
import { gate, publicGate } from '../../server/utils/access'
import { signIn, patchAccount } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { boardPageInfo } from '../../server/utils/boardPage'
import { getBoardRow, createBoard, saveCurrent } from '../../server/utils/boards'
import { EXPLORE_TTL_MS, FEATURED_MAX, MAX_KEPT, MAX_PAGE, PAGE_SIZE, explore, exploreAsk, explorePage, explorePageTag, keptPages, listedBoards } from '../../server/utils/explore'
import { deleteAccount, deleteBoardForGood, purge, trashBoard } from '../../server/utils/lifecycle'
import { patchSharing, regenerateLink } from '../../server/utils/sharing'
import { suggestTags, tagsOf, patchAdminBoard, tagUses, writeTags } from '../../server/utils/tags'
import { contactEmailSetting, exploreOn, exploreSetting, reportEmail, reportEmailSetting } from '../../server/utils/exploreSettings'
import { STALE_LISTING, backfillListing, listingFacts, resetListings } from '../../server/utils/listable'
import { previewBoard, resetPreviews } from '../../server/utils/preview'
import { rateClass } from '../../server/utils/rateLimit'
import { ROBOTS_DISALLOW, robotsTxt } from '../../server/utils/robots'
import { MAX_SITEMAP_URLS, sitemap, sitemapEntries, sitemapPages } from '../../server/utils/sitemap'
import type { Who } from '../../server/utils/who'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const empty: BoardFile = { ...fixture, parts: [], legFolds: [] }
const BASE = 'https://wb.example'
const ANON: Who = { kind: 'anonymous' }
const ON = { WIREBENDER_MODE: 'public', WIREBENDER_EXPLORE: 'on' }
type User = Who & { kind: 'user' }
const DAY = 24 * 60 * 60_000

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-explore-'))
  db = openDb(dir)
  resetListings()
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A name found nowhere else: any trace of it in a listing is the owner's name leaking. */
const OWNER = 'Zebedee-Quux'

function user(name: string): User {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  return { kind: 'user', userId: r.userId, author: name, isAdmin: false, isPremium: false }
}

let clock = 1_000_000
/**
 * A board of `owner` named `name`, its last change long past its quiet day and later than
 * that of every board made before it (so "newest first" is "made last first"). `set`
 * overrides columns of its row; `tags` are written as given.
 */
function boardOf(owner: User, name: string, opts: { set?: Partial<typeof boards.$inferInsert>, tags?: string[], board?: BoardFile } = {}) {
  const r = api.createOrImport(db, JSON.stringify({ board: { ...(opts.board ?? fixture), name } }), owner.author, owner.userId)
  if (r.status !== 200) throw new Error(`create failed: ${JSON.stringify(r.body)}`)
  const id = (r.body as { id: string }).id
  clock += 1000
  db.update(revisions).set({ createdAt: clock }).where(and(eq(revisions.boardId, id), eq(revisions.n, 1))).run()
  db.update(boards).set({ changedAt: clock, ...opts.set }).where(eq(boards.id, id)).run()
  if (opts.tags) writeTags(db, id, opts.tags)
  return { id, linkId: getBoardRow(db, id)!.linkId, name }
}

const NOW = () => Date.now()
const page = (ask: Partial<{ tag: string | null, type: 'perfboard' | 'stripboard' | 'breadboard' | null, page: number }> = {}, report: string | null = null): ExplorePage => {
  const data = explorePage(db, { tag: null, type: null, page: 1, ...ask }, BASE, report, NOW())
  if (data.kind !== 'page') throw new Error('no such page')
  return data
}
const names = (cards: ExploreCard[]) => cards.map(c => c.name)

describe('what an address asks for', () => {
  it('the first page of everything by default; a type and a page number from the query', () => {
    expect(exploreAsk(null, {})).toEqual({ ok: true, ask: { tag: null, type: null, page: 1 } })
    expect(exploreAsk(null, { type: 'stripboard', page: '3' })).toEqual({ ok: true, ask: { tag: null, type: 'stripboard', page: 3 } })
    expect(exploreAsk('fuzz', { page: '2' })).toEqual({ ok: true, ask: { tag: 'fuzz', type: null, page: 2 } })
    expect(exploreAsk(null, { type: '', page: '' })).toEqual({ ok: true, ask: { tag: null, type: null, page: 1 } })
  })

  it('a type that is none, a page that is no number or past the cap, and a tag that cannot be one: no page', () => {
    for (const q of [{ type: 'pcb' }, { page: '0' }, { page: '-1' }, { page: '1.5' }, { page: 'x' }, { page: String(MAX_PAGE + 1) }, { page: '99999' }]) {
      expect(exploreAsk(null, q), JSON.stringify(q)).toEqual({ ok: false })
    }
    expect(exploreAsk(null, { page: String(MAX_PAGE) }).ok).toBe(true)
    for (const tag of ['c++', 'a', 'x'.repeat(25), 'café']) expect(exploreAsk(tag, {}), tag).toEqual({ ok: false })
  })

  it('a tag not in its clean form, and `?tag=`, go to the tag\'s own address', () => {
    expect(exploreAsk('Guitar Pedal', {})).toEqual({ ok: false, redirect: '/explore/tag/guitar-pedal' })
    expect(exploreAsk('FUZZ', { type: 'stripboard', page: '2' })).toEqual({ ok: false, redirect: '/explore/tag/fuzz?type=stripboard&page=2' })
    expect(exploreAsk(null, { tag: 'fuzz' })).toEqual({ ok: false, redirect: '/explore/tag/fuzz' })
    expect(exploreAsk(null, { tag: 'c++' })).toEqual({ ok: false })
  })

  it('explorePageTag: the two page addresses and nothing else', () => {
    expect(explorePageTag('GET', '/explore')).toBe('')
    expect(explorePageTag('HEAD', '/explore/?page=2')).toBe('')
    expect(explorePageTag('GET', '/explore/tag/fuzz?type=stripboard')).toBe('fuzz')
    expect(explorePageTag('GET', '/explore/tag/Guitar%20Pedal')).toBe('Guitar Pedal')
    for (const p of ['/explorer', '/explore/tag', '/explore/tag/a/b', '/explore/other', '/api/explore', '/boards', '/explore/tag/%E0%A4%A']) expect(explorePageTag('GET', p), p).toBeNull()
    expect(explorePageTag('POST', '/explore')).toBeNull()
  })

  it('explorePath leaves out the first page and "any type"', () => {
    expect(explorePath({})).toBe('/explore')
    expect(explorePath({ page: 1, type: null, tag: null })).toBe('/explore')
    expect(explorePath({ tag: 'fuzz', page: 3 })).toBe('/explore/tag/fuzz?page=3')
    expect(explorePath({ type: 'breadboard', page: 2 })).toBe('/explore?type=breadboard&page=2')
  })
})

describe('the browse page', () => {
  it('featured boards first, newest first, then the others, newest first; no board twice', () => {
    const ada = user('Ada')
    const a = boardOf(ada, 'A')
    const f1 = boardOf(ada, 'F1', { tags: ['featured', 'fuzz'] })
    const b = boardOf(ada, 'B', { tags: ['audio'] })
    const f2 = boardOf(ada, 'F2', { tags: ['featured'] })
    const p = page()
    expect(names(p.featured)).toEqual([f2.name, f1.name])
    expect(names(p.boards)).toEqual([b.name, a.name])
    expect(p.next).toBe(false)
    expect(p.featured.every(c => c.featured)).toBe(true)
    expect(p.boards.some(c => c.featured)).toBe(false)
    // The tags offered as filters: the public ones, never the reserved one.
    expect(p.tags).toEqual([{ tag: 'audio', count: 1 }, { tag: 'fuzz', count: 1 }])
  })

  it('a card holds what the board\'s public page shows, by link id, and nothing else', () => {
    const zed = user(OWNER)
    const b = boardOf(zed, 'Treble booster', { tags: ['guitar-pedal', 'audio'] })
    const p = page()
    expect(p.boards).toEqual([{
      path: `/b/${b.linkId}`,
      name: 'Treble booster',
      boardLine: 'One-sided perfboard, 18 × 24 holes (46 × 61 mm)',
      kind: 'perfboard',
      partCount: 30,
      tags: ['audio', 'guitar-pedal'],
      image: `/api/boards/${b.linkId}/preview.png?v=1`,
      featured: false
    }])
    // The same words as the board's own page.
    const info = boardPageInfo(db, { key: b.linkId, who: ANON }, BASE)
    expect(info).toMatchObject({ kind: 'shared', boardLine: p.boards[0]!.boardLine, tags: ['audio', 'guitar-pedal'] })
    // Never the owner, the owner's id, or the board id; in the page or its head.
    const text = JSON.stringify([p, exploreHead(p), tagUses(db, NOW())])
    for (const secret of [OWNER, zed.userId, b.id]) expect(text).not.toContain(secret)
    expect(Object.keys(p).sort()).toEqual(['base', 'boards', 'featured', 'kind', 'next', 'page', 'report', 'tags', 'tag', 'type'].sort())
  })

  it('never a private, password-protected, edit-link, trashed, hidden, empty or still-fresh board, nor a suspended or deleted owner\'s; on the page, a tag\'s page, the counts and the sitemap alike', () => {
    const ada = user('Ada')
    const open = boardOf(ada, 'Open', { tags: ['fuzz', 'featured'] })
    const out = {
      private: boardOf(ada, 'Private', { set: { visibility: 'private' }, tags: ['fuzz', 'featured'] }),
      edit: boardOf(ada, 'Edit', { set: { visibility: 'edit' }, tags: ['fuzz', 'featured'] }),
      password: boardOf(ada, 'Password', { set: { passwordHash: 'h:pw' }, tags: ['fuzz', 'featured'] }),
      trashed: boardOf(ada, 'Trashed', { set: { trashedAt: 5 }, tags: ['fuzz', 'featured'] }),
      hidden: boardOf(ada, 'Hidden', { set: { hiddenAt: 5 }, tags: ['fuzz', 'featured'] }),
      empty: boardOf(ada, 'Empty', { board: empty, tags: ['fuzz', 'featured'] }),
      fresh: boardOf(ada, 'Fresh', { set: { changedAt: NOW() - 23 * 60 * 60_000 }, tags: ['fuzz', 'featured'] }),
      suspended: boardOf(user('Sue'), 'Suspended', { tags: ['fuzz', 'featured'] }),
      deleted: boardOf(user('Del'), 'Deleted', { tags: ['fuzz', 'featured'] })
    }
    db.update(users).set({ suspendedAt: 1 }).where(eq(users.name, 'Sue')).run()
    expect(deleteAccount(db, db.select().from(users).where(eq(users.name, 'Del')).get()!.id)).toBe(true)

    const all = page()
    const tagged = page({ tag: 'fuzz' })
    expect(names(all.featured)).toEqual(['Open'])
    expect(names(all.boards)).toEqual([])
    expect(names(tagged.boards)).toEqual(['Open'])
    expect(tagUses(db, NOW())).toMatchObject([{ tag: 'fuzz', count: 1 }])
    const xml = sitemap(db, BASE, NOW(), ON)
    const text = JSON.stringify([all, tagged]) + xml
    for (const [what, b] of Object.entries(out)) {
      expect(text, what).not.toContain(b.linkId)
      expect(text, what).not.toContain(b.name)
    }
    expect(xml).toContain(`${BASE}/b/${open.linkId}`)
    // No link that edits can be emitted: an edit link is the same address with another visibility, and is not read.
    expect(JSON.stringify(all)).not.toContain(out.edit.linkId)
  })

  it('lists exactly the boards the sitemap lists: one rule', () => {
    const ada = user('Ada')
    boardOf(ada, 'One')
    boardOf(ada, 'Two', { tags: ['featured'] })
    boardOf(ada, 'Three', { set: { visibility: 'edit' } })
    boardOf(ada, 'Four', { set: { hiddenAt: 1 } })
    boardOf(ada, 'Five', { board: empty })
    boardOf(ada, 'Six', { set: { changedAt: NOW() } })
    const p = page()
    const listed = [...p.featured, ...p.boards].map(c => c.path.slice('/b/'.length)).sort()
    expect(listed).toHaveLength(2)
    expect(sitemapEntries(db, MAX_SITEMAP_URLS, NOW()).map(e => e.linkId).sort()).toEqual(listed)
  })

  it('filters by board type, which is derived from the board; featured boards follow the filter', () => {
    const ada = user('Ada')
    boardOf(ada, 'Perf')
    boardOf(ada, 'Strip', { set: { kind: 'stripboard' } })
    boardOf(ada, 'Bread', { set: { kind: 'breadboard' } })
    boardOf(ada, 'Strip featured', { set: { kind: 'stripboard' }, tags: ['featured'] })
    expect(names(page({ type: 'stripboard' }).boards)).toEqual(['Strip'])
    expect(names(page({ type: 'stripboard' }).featured)).toEqual(['Strip featured'])
    expect(names(page({ type: 'breadboard' }).boards)).toEqual(['Bread'])
    expect(names(page({ type: 'breadboard' }).featured)).toEqual([])
    expect(names(page({ type: 'perfboard' }).boards)).toEqual(['Perf'])
    expect(names(page().boards)).toEqual(['Bread', 'Strip', 'Perf'])
  })

  it('the type is what the board is: a stripboard has strips, a breadboard is one, anything else is a perfboard', () => {
    const made = (body: object) => getBoardRow(db, (api.createOrImport(db, JSON.stringify(body)).body as { id: string }).id)!
    expect(made({ name: 'S', cols: 20, rows: 8, type: 'one-sided', copper: 'strips' })).toMatchObject({ kind: 'stripboard', partCount: 0, boardLine: 'Stripboard, 20 × 8 holes (51 × 20 mm)' })
    expect(made({ name: 'P', cols: 10, rows: 10, type: 'two-sided' })).toMatchObject({ kind: 'perfboard', partCount: 0, boardLine: 'Two-sided perfboard, 10 × 10 holes (25 × 25 mm)' })
    expect(made({ board: fixture })).toMatchObject({ kind: 'perfboard', partCount: 30 })
    expect(listingFacts({ ...fixture, board: { ...fixture.board, type: 'breadboard' } } as BoardFile).kind).toBe('breadboard')
  })

  it('the row follows the board: adding the first part lists it, a day after', () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'Grows', { board: empty })
    expect(getBoardRow(db, b.id)!.partCount).toBe(0)
    expect(api.putBoard(db, { key: b.id, who: ada }, JSON.stringify({ board: { ...fixture, name: 'Grows' }, baseRevision: 1 })).status).toBe(200)
    expect(getBoardRow(db, b.id)!.partCount).toBe(30)
    expect(names(page().boards)).toEqual([])
    expect(names((explorePage(db, { tag: null, type: null, page: 1 }, BASE, null, NOW() + DAY + 1000) as ExplorePage).boards)).toEqual(['Grows'])
  })

  it('an empty server reads well: a page with nothing, not an error', () => {
    expect(page()).toMatchObject({ kind: 'page', featured: [], boards: [], next: false, tags: [] })
    boardOf(user('Ada'), 'Only')
    expect(page({ type: 'breadboard' })).toMatchObject({ featured: [], boards: [] })
    expect(names(page().boards)).toEqual(['Only'])
    expect(page().featured).toEqual([])
  })
})

describe('a tag\'s page', () => {
  it('every listable board with the tag, featured ones in their place by date', () => {
    const ada = user('Ada')
    boardOf(ada, 'Old fuzz', { tags: ['fuzz'] })
    boardOf(ada, 'Featured fuzz', { tags: ['fuzz', 'featured'] })
    boardOf(ada, 'Other', { tags: ['audio'] })
    boardOf(ada, 'New fuzz', { tags: ['fuzz', 'audio'] })
    const p = page({ tag: 'fuzz' })
    expect(p.featured).toEqual([])
    expect(names(p.boards)).toEqual(['New fuzz', 'Featured fuzz', 'Old fuzz'])
  })

  it('any tag has a page: with no listable board it is empty, not indexable, and tells nothing of boards that are not listed', () => {
    const ada = user('Ada')
    boardOf(ada, 'Fuzz', { tags: ['fuzz'] })
    boardOf(ada, 'Private synth', { set: { visibility: 'private' }, tags: ['synth'] })
    boardOf(ada, 'Hidden relay', { set: { hiddenAt: 1 }, tags: ['relay'] })
    // A board made today: the case of every new board, whose public page links to its tags' pages.
    boardOf(ada, 'New led', { set: { changedAt: Date.now() }, tags: ['led'] })
    const ask = (tag: string, type: 'breadboard' | null = null) => explorePage(db, { tag, type, page: 1 }, BASE, null, NOW())
    const unused = ask('nobody-uses-this')
    expect(unused).toMatchObject({ kind: 'page', tag: 'nobody-uses-this', boards: [], featured: [], next: false, tags: [{ tag: 'fuzz', count: 1 }] })
    // A tag only a private or a hidden board carries: the same page, to the byte, but for the tag asked.
    const same = (tag: string) => JSON.stringify(ask(tag)).replaceAll(tag, 'nobody-uses-this')
    expect(same('synth')).toBe(JSON.stringify(unused))
    expect(same('relay')).toBe(JSON.stringify(unused))
    expect(JSON.stringify(ask('synth', 'breadboard')).replaceAll('synth', 'x1')).toBe(JSON.stringify(ask('x1', 'breadboard')))
    expect(ask('fuzz', 'breadboard')).toMatchObject({ kind: 'page', boards: [] })
    expect(same('led')).toBe(JSON.stringify(unused))
    // Never indexed, no canonical address; the tag's page with a board still is.
    const head = exploreHead(unused)
    expect(head.meta).toContainEqual({ name: 'robots', content: 'noindex' })
    expect(head.link).toEqual([])
    expect(head.title).toBe('Boards tagged nobody-uses-this · WireBender')
    expect(exploreHead(ask('synth'))).toEqual(JSON.parse(JSON.stringify(head).replaceAll('nobody-uses-this', 'synth')))
    const used = exploreHead(ask('fuzz'))
    expect(used.meta).not.toContainEqual({ name: 'robots', content: 'noindex' })
    expect(used.link).toEqual([{ rel: 'canonical', href: `${BASE}/explore/tag/fuzz` }])
    // A second page of nothing is still no page, and neither is a reserved tag's.
    expect(explorePage(db, { tag: 'nobody-uses-this', type: null, page: 2 }, BASE, null, NOW())).toEqual({ kind: 'missing' })
    expect(ask('featured')).toEqual({ kind: 'missing' })
    // What cannot be a tag has no address at all.
    for (const bad of ['c++', 'x', 'a'.repeat(25)]) expect(exploreAsk(bad, {}), bad).toEqual({ ok: false })
    expect(exploreAsk('featured', {})).toEqual({ ok: false })
  })
})

describe('paging', () => {
  it(`${PAGE_SIZE} a page in a stable order, a next page while there is one, and no page past the last`, () => {
    const ada = user('Ada')
    const made = Array.from({ length: PAGE_SIZE * 2 + 3 }, (_, i) => boardOf(ada, `B${String(i).padStart(2, '0')}`).name).reverse()
    const one = page()
    const two = page({ page: 2 })
    const three = page({ page: 3 })
    expect(names(one.boards)).toEqual(made.slice(0, PAGE_SIZE))
    expect(names(two.boards)).toEqual(made.slice(PAGE_SIZE, PAGE_SIZE * 2))
    expect(names(three.boards)).toEqual(made.slice(PAGE_SIZE * 2))
    expect([one.next, two.next, three.next]).toEqual([true, true, false])
    expect(explorePage(db, { tag: null, type: null, page: 4 }, BASE, null, NOW())).toEqual({ kind: 'missing' })
    // The same again: nothing depends on when it is asked.
    expect(names(page({ page: 2 }).boards)).toEqual(names(two.boards))
  })

  it('boards changed at the same moment keep one order across pages', () => {
    const ada = user('Ada')
    const ids = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => boardOf(ada, `Same ${i}`, { set: { changedAt: 5000 } }).name)
    const seen = [...names(page().boards), ...names(page({ page: 2 }).boards)]
    expect(seen).toHaveLength(ids.length)
    expect(new Set(seen).size).toBe(ids.length)
  })

  it(`at most ${FEATURED_MAX} featured boards, on the first page only; a tag's page pages too`, () => {
    const ada = user('Ada')
    for (let i = 0; i < FEATURED_MAX + 2; i++) boardOf(ada, `F${i}`, { tags: ['featured', 'fuzz'] })
    for (let i = 0; i < PAGE_SIZE + 1; i++) boardOf(ada, `R${i}`, { tags: ['fuzz'] })
    expect(page().featured).toHaveLength(FEATURED_MAX)
    expect(names(page().featured)[0]).toBe(`F${FEATURED_MAX + 1}`)
    expect(page({ page: 2 }).featured).toEqual([])
    expect(page().boards.length + page().featured.length).toBeLessThanOrEqual(30)
    expect(page({ tag: 'fuzz' })).toMatchObject({ next: true })
    expect(page({ tag: 'fuzz', page: 2 }).boards).toHaveLength(FEATURED_MAX + 2 + 1)
  })
})

describe('the hidden switch', () => {
  it('takes a board out of the page, its tag\'s page, the counts and the sitemap at once; its own page, link and picture stay', async () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'Hide me', { tags: ['fuzz', 'featured'] })
    boardOf(ada, 'Stays', { tags: ['fuzz'] })
    const ask = { tag: null, type: null, page: 1 }
    const now = NOW()
    // Kept answers, as a visitor would have filled them.
    expect(names((explore(db, ask, BASE, null, now) as ExplorePage).featured)).toEqual(['Hide me'])
    expect(sitemap(db, BASE, now, ON)).toContain(b.linkId)
    expect(tagUses(db, now).find(u => u.tag === 'fuzz')!.count).toBe(2)
    const pageBefore = boardPageInfo(db, { key: b.linkId, who: ANON }, BASE)

    expect(patchAdminBoard(db, b.linkId, { hidden: true }).status).toBe(200)
    const after = explore(db, ask, BASE, null, now) as ExplorePage
    expect(names([...after.featured, ...after.boards])).toEqual(['Stays'])
    expect(names((explore(db, { ...ask, tag: 'fuzz' }, BASE, null, now) as ExplorePage).boards)).toEqual(['Stays'])
    expect(explore(db, { ...ask, tag: 'featured' }, BASE, null, now)).toEqual({ kind: 'missing' })
    expect(tagUses(db, now)).toMatchObject([{ tag: 'fuzz', count: 1 }])
    const xml = sitemap(db, BASE, now, ON)
    expect(xml).not.toContain(b.linkId)
    expect(xml).not.toContain('/explore/tag/featured')

    // The board's own page is exactly as it was: same words, still indexable, same picture route.
    expect(boardPageInfo(db, { key: b.linkId, who: ANON }, BASE)).toEqual(pageBefore)
    expect(boardHead(pageBefore).meta.some(m => 'name' in m && m.name === 'robots')).toBe(false)
    expect(api.getBoardResponse(db, { key: b.linkId, who: ANON }).status).toBe(200)
    resetPreviews()
    expect((await previewBoard(db, { key: b.linkId, who: ANON }, '*')).status).toBe(304)

    expect(patchAdminBoard(db, b.linkId, { hidden: false }).status).toBe(200)
    expect(names((explore(db, ask, BASE, null, now) as ExplorePage).featured)).toEqual(['Hide me'])
  })
})

describe('a reserved tag is not a tag to browse by', () => {
  it('no page, no link on a card or a board\'s page, no count, no suggestion, no sitemap entry; the boards are the first section', () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'Star', { tags: ['featured', 'fuzz'] })
    expect(exploreAsk('featured', {})).toEqual({ ok: false })
    expect(exploreAsk('Featured', {})).toEqual({ ok: false })
    expect(exploreAsk(null, { tag: 'featured' })).toEqual({ ok: false })
    expect(explorePage(db, { tag: 'featured', type: null, page: 1 }, BASE, null, NOW())).toEqual({ kind: 'missing' })
    const p = page()
    expect(p.featured).toMatchObject([{ name: 'Star', featured: true, tags: ['fuzz'] }])
    expect(page({ tag: 'fuzz' }).boards).toMatchObject([{ name: 'Star', featured: true, tags: ['fuzz'] }])
    expect(p.tags).toEqual([{ tag: 'fuzz', count: 1 }])
    expect(tagUses(db, NOW()).map(u => u.tag)).toEqual(['fuzz'])
    expect(suggestTags(db, ada.userId, 'fe', NOW()).tags).toEqual([])
    expect(boardPageInfo(db, { key: b.linkId, who: ANON }, BASE, ON)).toMatchObject({ kind: 'shared', tags: ['fuzz'] })
    const xml = sitemap(db, BASE, NOW(), ON)
    expect(xml).toContain(`${BASE}/explore/tag/fuzz`)
    expect(JSON.stringify([p, page({ tag: 'fuzz' })]) + xml).not.toContain('tag/featured')
    // The tag is still on the board, for its owner and the admin to read.
    expect(tagsOf(db, b.id)).toEqual(['featured', 'fuzz'])
  })
})

describe('a board that leaves the listable set is out of every kept listing at once', () => {
  const deps = { base: BASE, hash: async (x: string) => `h:${x}`, seal: (x: string) => `s:${x}` }
  const ask = { tag: null, type: null, page: 1 }

  /** A premium owner's listed board tagged `fuzz`, beside another that stays; every kept answer filled. */
  function warm() {
    const pam = { ...user(`Pam${clock}`), isPremium: true }
    db.update(users).set({ isPremium: 1 }).where(eq(users.id, pam.userId)).run()
    const b = boardOf(pam, 'Leaving', { tags: ['fuzz', 'featured'] })
    const stays = boardOf(user(`Sam${clock}`), 'Staying', { tags: ['fuzz'] })
    const now = NOW()
    const seen = () => {
      const all = explore(db, ask, BASE, null, now)
      const tagged = explore(db, { ...ask, tag: 'fuzz' }, BASE, null, now)
      return { text: JSON.stringify([all, tagged]) + sitemap(db, BASE, now, ON), fuzz: tagUses(db, now).find(u => u.tag === 'fuzz')?.count ?? 0 }
    }
    const before = seen()
    expect(before.text).toContain(b.linkId)
    expect(before.fuzz).toBe(2)
    return { pam, b, stays, seen }
  }
  /** Asked again at the same moment, so nothing has run out: only a reset can have changed the answers. */
  function gone(w: ReturnType<typeof warm>) {
    const after = w.seen()
    expect(after.text).not.toContain(w.b.linkId)
    expect(after.text).not.toContain('Leaving')
    expect(after.text).toContain(w.stays.linkId)
    expect(after.fuzz).toBe(1)
  }

  it('the link set to Edit: never listed as a link that edits', async () => {
    const w = warm()
    expect((await patchSharing(db, { key: w.b.id, who: w.pam }, JSON.stringify({ visibility: 'edit' }), deps)).status).toBe(200)
    gone(w)
  })

  it('made private', async () => {
    const w = warm()
    expect((await patchSharing(db, { key: w.b.id, who: w.pam }, JSON.stringify({ visibility: 'private' }), deps)).status).toBe(200)
    gone(w)
  })

  it('a link password set', async () => {
    const w = warm()
    expect((await patchSharing(db, { key: w.b.id, who: w.pam }, JSON.stringify({ password: 'hunter2' }), deps)).status).toBe(200)
    gone(w)
  })

  it('a new link: the old one is in no kept answer, the new one is', () => {
    const w = warm()
    expect(regenerateLink(db, { key: w.b.id, who: w.pam }, BASE).status).toBe(200)
    const after = w.seen()
    expect(after.text).not.toContain(w.b.linkId)
    expect(after.text).toContain(getBoardRow(db, w.b.id)!.linkId)
  })

  it('trashed, then deleted for good', () => {
    const w = warm()
    expect(trashBoard(db, { key: w.b.id, who: w.pam }).status).toBe(200)
    gone(w)
    expect(deleteBoardForGood(db, { key: w.b.id, who: w.pam }, JSON.stringify({ confirm: 'Leaving' })).status).toBe(200)
    gone(w)
  })

  it('purged from the trash while still in a kept answer', () => {
    const w = warm()
    // In the trash for longer than it is kept there, without a reset (as a kept answer from before would be).
    db.update(boards).set({ trashedAt: 1 }).where(eq(boards.id, w.b.id)).run()
    expect(purge(db).boards).toBe(1)
    gone(w)
  })

  it('hidden by the admin', () => {
    const w = warm()
    expect(patchAdminBoard(db, w.b.linkId, { hidden: true }).status).toBe(200)
    gone(w)
  })

  it('its owner suspended', () => {
    const w = warm()
    const admin = user('Admin')
    db.update(users).set({ isAdmin: 1 }).where(eq(users.id, admin.userId)).run()
    expect(patchAccount(db, admin.userId, w.pam.userId, { suspended: true }).status).toBe(200)
    gone(w)
  })

  it('its owner\'s account deleted (the 30 days starting), and later purged', () => {
    const w = warm()
    expect(deleteAccount(db, w.pam.userId)).toBe(true)
    gone(w)
    db.update(users).set({ deletedAt: 1 }).where(eq(users.id, w.pam.userId)).run()
    expect(purge(db).users).toBe(1)
    gone(w)
  })

  it('changed: any new revision starts its quiet day again', () => {
    const w = warm()
    expect(api.putBoard(db, { key: w.b.id, who: w.pam }, JSON.stringify({ board: { ...fixture, name: 'Leaving', parts: fixture.parts.slice(1), legFolds: [] }, baseRevision: 1 })).status).toBe(200)
    gone(w)
  })

  it('renamed: a revision too', () => {
    const w = warm()
    expect(api.renameBoard(db, { key: w.b.id, who: w.pam }, JSON.stringify({ name: 'Leaving, renamed' })).status).toBe(200)
    gone(w)
  })

  it('left without a part by a save that makes no revision', () => {
    const w = warm()
    saveCurrent(db, w.b.id, { ...empty, name: 'Leaving' })
    gone(w)
  })

  it('losing premium takes nothing out: what is set stays, so nothing is forgotten', () => {
    const w = warm()
    const admin = user('Admin')
    db.update(users).set({ isAdmin: 1 }).where(eq(users.id, admin.userId)).run()
    expect(patchAccount(db, admin.userId, w.pam.userId, { premium: false }).status).toBe(200)
    expect(w.seen().text).toContain(w.b.linkId)
  })

  it('a change to a board still inside its quiet day forgets nothing: an edit is not a way to empty the kept answers', () => {
    const w = warm()
    const draft = boardOf(w.pam, 'Draft', { set: { changedAt: NOW() } })
    const first = explore(db, ask, BASE, null, NOW())
    expect(api.renameBoard(db, { key: draft.id, who: w.pam }, JSON.stringify({ name: 'Draft 2' })).status).toBe(200)
    expect(keptPages()).toBeGreaterThan(0)
    expect(explore(db, ask, BASE, null, NOW())).toEqual(first)
  })
})

describe('tags given when a board is made', () => {
  it('are written in the board\'s own transaction: both, or neither', () => {
    const ada = user('Ada')
    const made = createBoard(db, fixture, 'create', 'Ada', ada.userId, ada.userId, undefined, null, ['audio', 'fuzz'])
    expect(tagsOf(db, made.id)).toEqual(['audio', 'fuzz'])
    const count = () => db.select().from(boards).all().length
    const before = count()
    // A tag row that cannot be written (the same tag twice) takes the board with it.
    expect(() => createBoard(db, fixture, 'create', 'Ada', ada.userId, ada.userId, undefined, null, ['fuzz', 'fuzz'])).toThrow()
    expect(count()).toBe(before)
    expect(db.select().from(revisions).all()).toHaveLength(before)
    expect(db.select().from(boardTags).all()).toHaveLength(2)
  })
})

describe('kept answers', () => {
  it('a page is made once a minute; an admin\'s change shows at once, an owner\'s tag within the minute', () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'One')
    const ask = { tag: null, type: null, page: 1 }
    const t = NOW()
    const first = explore(db, ask, BASE, null, t)
    writeTags(db, b.id, ['fuzz'])
    expect(explore(db, ask, BASE, null, t + EXPLORE_TTL_MS - 1)).toBe(first)
    expect((explore(db, ask, BASE, null, t + EXPLORE_TTL_MS) as ExplorePage).boards[0]!.tags).toEqual(['fuzz'])
    expect(patchAdminBoard(db, b.linkId, { tags: ['featured'] }).status).toBe(200)
    expect(names((explore(db, ask, BASE, null, t + EXPLORE_TTL_MS + 1) as ExplorePage).featured)).toEqual(['One'])
  })

  it(`never more than ${MAX_KEPT} answers, however many addresses are invented`, () => {
    const t = NOW()
    for (let i = 0; i < MAX_KEPT + 20; i++) explore(db, { tag: `t${i}`, type: null, page: 1 }, BASE, null, t)
    expect(keptPages()).toBeLessThanOrEqual(MAX_KEPT)
  })
})

describe('what the queries cost', () => {
  const planOf = (q: { sql: string, params: unknown[] }) => (db.$client.prepare(`explain query plan ${q.sql}`).all(...q.params) as { detail: string }[]).map(p => p.detail).join('\n')

  it('recent boards: read in order from the listing index, the owner and the tags by key; no scan, no sort', () => {
    const plan = planOf(listedBoards(db, 0, { type: null, without: 'featured', limit: 25, offset: 0 }).toSQL())
    expect(plan).toMatch(/SEARCH boards USING INDEX boards_listing_idx \(changed_at<\?\)/)
    expect(plan).toMatch(/SEARCH users USING (INDEX sqlite_autoindex_users_1|PRIMARY KEY) \(id=\?\)/)
    expect(plan).toMatch(/SEARCH x USING (COVERING INDEX sqlite_autoindex_board_tags_1|PRIMARY KEY) \(tag=\? AND board_id=\?\)/)
    expect(plan).toMatch(/SEARCH board_tags USING (COVERING )?INDEX board_tags_board_idx \(board_id=\?\)/)
    expect(plan).not.toMatch(/SCAN|TEMP B-TREE/)
  })

  it('boards with a tag: found from the tag\'s rows, each board by its key; no scan of the boards', () => {
    const plan = planOf(listedBoards(db, 0, { tag: 'fuzz', type: null, limit: 25, offset: 0 }).toSQL())
    expect(plan).toMatch(/SEARCH board_tags USING (COVERING INDEX sqlite_autoindex_board_tags_1|PRIMARY KEY) \(tag=\?\)/)
    expect(plan).toMatch(/SEARCH boards USING (INDEX sqlite_autoindex_boards_1|PRIMARY KEY) \(id=\?\)/)
    expect(plan).not.toMatch(/SCAN/)
  })

  it('the listing reads no board body', () => {
    expect(listedBoards(db, 0, { type: null, limit: 1, offset: 0 }).toSQL().sql).not.toMatch(/"current"|revisions/)
  })
})

describe('the setting', () => {
  it('WIREBENDER_EXPLORE is off unless it says on; anything else stops the server', () => {
    expect(exploreSetting({})).toBe(false)
    expect(exploreSetting({ WIREBENDER_EXPLORE: '' })).toBe(false)
    expect(exploreSetting({ WIREBENDER_EXPLORE: 'off' })).toBe(false)
    expect(exploreSetting({ WIREBENDER_EXPLORE: 'on' })).toBe(true)
    expect(exploreSetting({ WIREBENDER_EXPLORE: ' ON ' })).toBe(true)
    for (const bad of ['1', 'true', 'yes', 'enabled']) expect(() => exploreSetting({ WIREBENDER_EXPLORE: bad }), bad).toThrow('WIREBENDER_EXPLORE must be on or off')
  })

  it('local mode never has the browse page, whatever the setting says', () => {
    expect(exploreOn(ON)).toBe(true)
    expect(exploreOn({ WIREBENDER_MODE: 'public' })).toBe(false)
    expect(exploreOn({ WIREBENDER_MODE: 'local', WIREBENDER_EXPLORE: 'on' })).toBe(false)
    expect(exploreOn({ WIREBENDER_EXPLORE: 'on' })).toBe(false)
  })

  it('off: the sitemap has no browse entries; on: the page and each tag with a listable board, first', () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'Fuzz', { tags: ['fuzz', 'audio'] })
    boardOf(ada, 'Hidden synth', { set: { hiddenAt: 1 }, tags: ['synth'] })
    const changed = new Date(getBoardRow(db, b.id)!.changedAt!).toISOString()
    for (const env of [{ WIREBENDER_MODE: 'public' }, { WIREBENDER_MODE: 'public', WIREBENDER_EXPLORE: 'off' }, { WIREBENDER_MODE: 'local', WIREBENDER_EXPLORE: 'on' }]) {
      resetListings()
      expect(sitemapPages(db, NOW(), env)).toEqual([{ path: '/' }])
      expect(sitemap(db, BASE, NOW(), env)).not.toContain('/explore')
    }
    resetListings()
    const locs = [...sitemap(db, BASE, NOW(), ON).matchAll(/<loc>([^<]*)<\/loc><lastmod>([^<]*)</g)].map(m => [m[1], m[2]])
    expect(locs).toEqual([
      [`${BASE}/explore`, changed],
      [`${BASE}/explore/tag/audio`, changed],
      [`${BASE}/explore/tag/fuzz`, changed],
      [`${BASE}/b/${b.linkId}`, changed]
    ])
    // A sitemap kept with the setting off is not answered once it is on.
    resetListings()
    expect(sitemap(db, BASE, NOW(), { WIREBENDER_MODE: 'public' })).not.toContain('/explore')
    expect(sitemap(db, BASE, NOW(), ON)).toContain(`${BASE}/explore`)
  })

  it('no boards to show: the sitemap still names the browse page (it says so itself), with no date and no tag', () => {
    boardOf(user('Ada'), 'Private', { set: { visibility: 'private' }, tags: ['fuzz'] })
    expect(sitemapPages(db, NOW(), ON)).toEqual([{ path: '/' }, { path: '/explore' }])
  })

  it('robots.txt keeps crawlers out of /boards and not out of /explore', () => {
    const rules = robotsTxt('public', BASE).split('\n').filter(l => l.startsWith('Disallow: ')).map(l => l.slice('Disallow: '.length))
    expect(rules).toEqual(ROBOTS_DISALLOW)
    expect(rules).toContain('/boards')
    for (const p of ['/explore', '/explore?page=2', '/explore/tag/fuzz', '/explore/tag/boards']) expect(rules.filter(r => p.startsWith(r)), p).toEqual([])
  })

  it('anyone may read the page and its data; the data is under the request rate limit', () => {
    for (const p of ['/explore', '/explore/tag/fuzz', '/api/explore']) expect(publicGate('GET', p, false), p).toBe('pass')
    expect(publicGate('GET', '/api/tags', false)).toBe('deny')
    expect(publicGate('PATCH', '/api/admin/boards/x', false)).toBe('deny')
    // An unpaired device in local mode gets nothing of the API (and the page there is a 404 anyway).
    expect(gate('GET', '/api/explore', false)).toBe('deny')
    for (const p of ['/api/explore', '/api/tags', '/api/admin/boards/x', '/api/boards/x/tags', '/api/boards/x/preview.png']) expect(rateClass('GET', p), p).not.toBeNull()
    expect(rateClass('PUT', '/api/boards/x/tags')).toEqual({ write: true, signIn: false })
  })
})

describe('report this board', () => {
  it('WIREBENDER_REPORT_EMAIL: an address, or nothing; anything else stops the server', () => {
    expect(reportEmailSetting({})).toBeNull()
    expect(reportEmailSetting({ WIREBENDER_REPORT_EMAIL: '  ' })).toBeNull()
    expect(reportEmailSetting({ WIREBENDER_REPORT_EMAIL: ' abuse@wb.example ' })).toBe('abuse@wb.example')
    for (const bad of ['abuse', 'abuse@', 'a b@wb.example', 'abuse@wb.example?cc=x@y.z', 'abuse@wb.example,other@wb.example', '<abuse@wb.example>', 'mailto:abuse@wb.example']) {
      expect(() => reportEmailSetting({ WIREBENDER_REPORT_EMAIL: bad }), bad).toThrow('WIREBENDER_REPORT_EMAIL must be an email address')
    }
    expect(reportEmail({ WIREBENDER_MODE: 'public', WIREBENDER_REPORT_EMAIL: 'abuse@wb.example' })).toBe('abuse@wb.example')
    expect(reportEmail({ WIREBENDER_MODE: 'local', WIREBENDER_REPORT_EMAIL: 'abuse@wb.example' })).toBeNull()
  })

  it('WIREBENDER_CONTACT_EMAIL: the operator\'s address, else the report address; it never turns the report link on', () => {
    expect(contactEmailSetting({})).toBeNull()
    expect(contactEmailSetting({ WIREBENDER_CONTACT_EMAIL: ' admin@wb.example ' })).toBe('admin@wb.example')
    expect(contactEmailSetting({ WIREBENDER_REPORT_EMAIL: 'abuse@wb.example' })).toBe('abuse@wb.example')
    expect(contactEmailSetting({ WIREBENDER_CONTACT_EMAIL: 'admin@wb.example', WIREBENDER_REPORT_EMAIL: 'abuse@wb.example' })).toBe('admin@wb.example')
    expect(reportEmailSetting({ WIREBENDER_CONTACT_EMAIL: 'admin@wb.example' })).toBeNull()
    for (const bad of ['admin', 'admin@wb.example?cc=x@y.z', 'mailto:admin@wb.example']) {
      expect(() => contactEmailSetting({ WIREBENDER_CONTACT_EMAIL: bad }), bad).toThrow('WIREBENDER_CONTACT_EMAIL must be an email address')
    }
    // A wrong report address stops the server here too, whichever is read first.
    expect(() => contactEmailSetting({ WIREBENDER_REPORT_EMAIL: 'abuse' })).toThrow('WIREBENDER_REPORT_EMAIL must be an email address')
  })

  it('set: a public board page carries a mailto that names the page; unset: none; with or without the browse page', () => {
    const b = boardOf(user('Ada'), 'Reported')
    const info = (env: Record<string, string>) => boardPageInfo(db, { key: b.linkId, who: ANON }, BASE, env)
    expect(info({ WIREBENDER_MODE: 'public' })).toMatchObject({ kind: 'shared', report: null, explore: false })
    const set = info({ WIREBENDER_MODE: 'public', WIREBENDER_REPORT_EMAIL: 'abuse@wb.example' })
    expect(set).toMatchObject({ explore: false, report: reportHref('abuse@wb.example', `${BASE}/b/${b.linkId}`) })
    if (set.kind !== 'shared' || !set.report) throw new Error('no report link')
    expect(set.report.startsWith('mailto:abuse@wb.example?subject=')).toBe(true)
    expect(decodeURIComponent(set.report)).toContain(`${BASE}/b/${b.linkId}`)
    expect(set.report).not.toContain(b.id)
    expect(info({ ...ON, WIREBENDER_REPORT_EMAIL: 'abuse@wb.example' })).toMatchObject({ explore: true })
    expect(page({}, 'abuse@wb.example').report).toBe('abuse@wb.example')
  })
})

describe('the page\'s head', () => {
  it('the browse page: title, description, canonical, a picture; indexable', () => {
    const b = boardOf(user('Ada'), 'First')
    const h = exploreHead(page())
    expect(h.title).toBe('Explore boards · WireBender')
    expect(h.link).toEqual([{ rel: 'canonical', href: `${BASE}/explore` }])
    expect(h.meta).toContainEqual({ property: 'og:url', content: `${BASE}/explore` })
    expect(h.meta).toContainEqual({ property: 'og:image', content: `${BASE}/api/boards/${b.linkId}/preview.png?v=1` })
    expect(h.meta.find(m => 'name' in m && m.name === 'description')!.content).toContain('stripboard')
    expect(h.meta.some(m => 'name' in m && m.name === 'robots')).toBe(false)
    // Never a safety claim.
    expect(JSON.stringify(h)).not.toMatch(/safe|works|tested/i)
  })

  it('a tag\'s page has its own title, description and canonical; a later page its own canonical', () => {
    const ada = user('Ada')
    for (let i = 0; i < PAGE_SIZE + 1; i++) boardOf(ada, `B${i}`, { tags: ['fuzz'] })
    const h = exploreHead(page({ tag: 'fuzz' }))
    expect(h.title).toBe('Boards tagged fuzz · WireBender')
    expect(h.link).toEqual([{ rel: 'canonical', href: `${BASE}/explore/tag/fuzz` }])
    expect(h.meta.find(m => 'name' in m && m.name === 'description')!.content).toContain('tagged fuzz')
    const two = exploreHead(page({ tag: 'fuzz', page: 2 }))
    expect(two.title).toBe('Boards tagged fuzz, page 2 · WireBender')
    expect(two.link).toEqual([{ rel: 'canonical', href: `${BASE}/explore/tag/fuzz?page=2` }])
  })

  it('a page filtered by type, and no page at all, are noindex; nothing to show has no picture', () => {
    boardOf(user('Ada'), 'One')
    const filtered = exploreHead(page({ type: 'perfboard' }))
    expect(filtered.meta).toContainEqual({ name: 'robots', content: 'noindex' })
    expect(filtered.link).toEqual([])
    expect(exploreHead({ kind: 'missing' })).toEqual({ title: 'Page not found · WireBender', meta: [{ name: 'robots', content: 'noindex' }], link: [] })
    expect(exploreHead(null).meta).toEqual([{ name: 'robots', content: 'noindex' }])
    const none = exploreHead(page({ type: 'breadboard' }))
    expect(none.meta.some(m => 'property' in m && m.property === 'og:image')).toBe(false)
  })
})

describe('boards from before the listing columns', () => {
  it('are filled at the next start from the stored board and its head revision, and only then listed', () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'Old board', { tags: ['fuzz'] })
    const strip = getBoardRow(db, (api.createOrImport(db, JSON.stringify({ name: 'S', cols: 20, rows: 8, type: 'one-sided', copper: 'strips' }), ada.author, ada.userId).body as { id: string }).id)!
    const want = getBoardRow(db, b.id)!
    // As migration 0007 leaves a row that was there before it.
    db.update(boards).set({ changedAt: null, partCount: null, kind: null, boardLine: null }).run()
    expect(page().boards).toEqual([])
    expect(sitemapEntries(db, MAX_SITEMAP_URLS, NOW())).toEqual([])

    expect(backfillListing(db)).toBe(2)
    expect(getBoardRow(db, b.id)).toEqual(want)
    expect(getBoardRow(db, strip.id)).toEqual(strip)
    expect(names(page().boards)).toEqual(['Old board'])
    expect(backfillListing(db)).toBe(0)
  })

  it('a row an older version of the server changed (a new head revision, the listing columns untouched) is repaired at the next open; a second open does nothing', () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'Rolled back', { tags: ['fuzz'] })
    const other = boardOf(ada, 'Untouched')
    const untouched = getBoardRow(db, other.id)!
    expect(names(page().boards)).toEqual(['Untouched', 'Rolled back'])
    // As the previous version commits a revision: `current`, `head`, `name` and `updated_at`, and nothing of the listing.
    const at = NOW() - 60_000
    const emptied = JSON.stringify({ ...empty, name: 'Rolled back', revision: 2 })
    db.$client.prepare('insert into revisions (board_id, n, created_at, author, how, summary, board) values (?, 2, ?, \'Ada\', \'edit\', \'emptied\', ?)').run(b.id, at, emptied)
    db.$client.prepare('update boards set current = ?, head = 2, updated_at = ? where id = ?').run(emptied, at, b.id)
    expect(getBoardRow(db, b.id)).toMatchObject({ partCount: 30, changedAt: clock - 1000 })

    db.$client.close()
    db = openDb(dir)
    expect(getBoardRow(db, b.id)).toMatchObject({ partCount: 0, changedAt: at, kind: 'perfboard', boardLine: 'One-sided perfboard, 18 × 24 holes (46 × 61 mm)' })
    expect(getBoardRow(db, other.id)).toEqual(untouched)
    resetListings()
    expect(names(page().boards)).toEqual(['Untouched'])
    expect(sitemapEntries(db, MAX_SITEMAP_URLS, NOW()).map(e => e.linkId)).toEqual([other.linkId])
    // Nothing stale now: it writes nothing, at this open or the next.
    expect(backfillListing(db)).toBe(0)
    const stamp = db.$client.prepare('select total_changes() as n').get() as { n: number }
    expect(backfillListing(db)).toBe(0)
    expect(db.$client.prepare('select total_changes() as n').get()).toEqual(stamp)
  })

  it('the check for stale rows reads each head revision by key: no scan of the revisions, and no row when nothing is stale', () => {
    boardOf(user('Ada'), 'Fine')
    expect(db.$client.prepare(STALE_LISTING).all()).toEqual([])
    const plan = (db.$client.prepare(`explain query plan ${STALE_LISTING}`).all() as { detail: string }[]).map(x => x.detail).join('\n')
    expect(plan).toMatch(/SEARCH r USING (INDEX sqlite_autoindex_revisions_1|PRIMARY KEY) \(board_id=\? AND n=\?\)/)
    expect(plan).not.toMatch(/SCAN r\b/)
  })

  it('opening the database does it', () => {
    const ada = user('Ada')
    const b = boardOf(ada, 'Old board')
    db.update(boards).set({ changedAt: null, partCount: null, kind: null, boardLine: null }).run()
    db.$client.close()
    db = openDb(dir)
    expect(getBoardRow(db, b.id)).toMatchObject({ partCount: 30, kind: 'perfboard', boardLine: 'One-sided perfboard, 18 × 24 holes (46 × 61 mm)', changedAt: clock })
  })
})
