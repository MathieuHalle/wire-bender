// What a board's page and its preview picture may give away (spec 2026-11-29 public board
// pages): only a link anyone may view without a password shows the board. A private board, a
// trashed one, a locked link and a board id asked for by a stranger show nothing of it.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { boardHead } from '../../shared/boardPage'
import { openDb, type Db } from '../../server/db'
import { boards, users } from '../../server/db/schema'
import { gate, publicGate } from '../../server/utils/access'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { unlockEntry } from '../../server/utils/boardAccess'
import { boardPageInfo, boardPageKey, MAX_PAGE_PARTS } from '../../server/utils/boardPage'
import { getBoardRow } from '../../server/utils/boards'
import { trashBoard } from '../../server/utils/lifecycle'
import { LOCKED_SVG, MAX_PREVIEW_HOLES, PLAIN_SVG, closePreviewFont, PREVIEW_FONT, previewBoard, previewSvg, renderPng, resetPreviews, usePreviewFont } from '../../server/utils/preview'
import { robotsTxt } from '../../server/utils/robots'
import type { Who } from '../../server/utils/who'
import { MAX_PREVIEW_PARTS, MAX_PREVIEW_POINTS } from '../../export/previewSvg'

/** The font's bytes, from the repository. */
const FONT = () => readFileSync(path.resolve(__dirname, '../../server/assets', PREVIEW_FONT))

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
/** A name and a part value found nowhere else: any trace of them is a leak. */
const NAME = 'Zanzibar-preamp'
const VALUE = 'quixotic-47k'
const secret: BoardFile = { ...fixture, name: NAME, parts: fixture.parts.map((p, i) => i === 0 ? { ...p, value: VALUE } : p) }
const BASE = 'https://wb.example'
const ANON: Who = { kind: 'anonymous' }

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-page-'))
  db = openDb(dir)
  resetPreviews()
})
afterEach(() => {
  // The font's copy in the temporary folder goes with each test.
  closePreviewFont()
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function user(name: string): Who & { kind: 'user' } {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  return { kind: 'user', userId: r.userId, author: name, isAdmin: false, isPremium: false }
}

/** Ada's board, with its sharing set as given. */
function adaBoard(set: Partial<typeof boards.$inferInsert> = {}, name = 'Ada') {
  const board = secret
  const owner = user(name)
  const id = (api.createOrImport(db, JSON.stringify({ board }), 'Ada', owner.userId).body as { id: string }).id
  if (Object.keys(set).length > 0) db.update(boards).set(set).where(eq(boards.id, id)).run()
  return { id, linkId: getBoardRow(db, id)!.linkId, owner }
}

/** Everything the page would put in its HTML for `req`: the info and the head made from it. */
const pageText = (req: api.BoardRequest, base: string | null = BASE): string => {
  const info = boardPageInfo(db, req, base)
  return JSON.stringify([info, boardHead(info)])
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
/** A PNG's width and height, from its IHDR. */
const sizeOf = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) })
const png = (r: api.ApiResult): Buffer => {
  expect(r.status).toBe(200)
  expect(r.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff' })
  const body = r.body as Buffer
  expect(body.subarray(0, 8).equals(PNG_MAGIC)).toBe(true)
  expect(sizeOf(body)).toEqual({ width: 1200, height: 630 })
  return body
}

describe('boardPageInfo', () => {
  it('a view link: the board in words, its link and picture by link id; indexable', () => {
    const b = adaBoard()
    const info = boardPageInfo(db, { key: b.linkId, who: ANON }, BASE)
    // Owner, 2026-12-01: every public board is indexed, so a view link carries no robots tag.
    expect(boardHead(info).meta.some(m => 'name' in m && m.name === 'robots')).toBe(false)
    expect(boardPageInfo(db, { key: b.linkId, who: user('Bob') }, BASE)).toMatchObject({ kind: 'shared', index: true })
    expect(info).toMatchObject({
      kind: 'shared', name: NAME, index: true,
      url: `${BASE}/b/${b.linkId}`,
      image: `${BASE}/api/boards/${b.linkId}/preview.png?v=1`,
      bench: `/api/boards/${b.linkId}/bench`,
      boardLine: 'One-sided perfboard, 18 × 24 holes (46 × 61 mm)',
      moreParts: 0
    })
    if (info.kind !== 'shared') throw new Error('not shared')
    expect(info.description).toContain('with 30 parts')
    expect(info.parts).toHaveLength(30)
    expect(info.parts.join('\n')).toContain(VALUE)
    // The board id is in none of it, whoever asks through the link.
    expect(pageText({ key: b.linkId, who: ANON })).not.toContain(b.id)
    expect(pageText({ key: b.linkId, who: b.owner })).not.toContain(b.id)
  })

  it('an edit link keeps its preview but is noindex', () => {
    const b = adaBoard({ visibility: 'edit' })
    expect(boardPageInfo(db, { key: b.linkId, who: ANON }, BASE)).toMatchObject({ kind: 'shared', index: false })
    expect(boardPageInfo(db, { key: b.linkId, who: user('Bob') }, BASE)).toMatchObject({ kind: 'shared', index: false })
  })

  it('a private board, a trashed board, a deleted or suspended owner and an unknown key are the same nothing', () => {
    const cases: (() => api.BoardRequest)[] = [
      () => ({ key: adaBoard({ visibility: 'private' }).linkId, who: ANON }),
      () => ({ key: adaBoard({ visibility: 'private' }).linkId, who: user('Bob') }),
      () => {
        const b = adaBoard()
        trashBoard(db, { key: b.id, who: b.owner })
        return { key: b.linkId, who: ANON }
      },
      () => {
        const b = adaBoard({}, 'Sue')
        db.update(users).set({ suspendedAt: 1 }).where(eq(users.id, b.owner.userId)).run()
        return { key: b.linkId, who: ANON }
      },
      () => {
        const b = adaBoard({}, 'Del')
        db.update(users).set({ deletedAt: 1 }).where(eq(users.id, b.owner.userId)).run()
        return { key: b.linkId, who: ANON }
      },
      // The board id is the owner's alone: a stranger who has it learns nothing.
      () => ({ key: adaBoard().id, who: ANON }),
      () => ({ key: adaBoard({ visibility: 'edit' }).id, who: user('Bob') }),
      () => ({ key: 'no-such-board', who: ANON })
    ]
    for (const [i, make] of cases.entries()) {
      const req = make()
      expect(boardPageInfo(db, req, BASE), `case ${i}`).toEqual({ kind: 'missing' })
      const text = pageText(req)
      expect(text, `case ${i}`).not.toContain(NAME)
      expect(text, `case ${i}`).not.toContain(VALUE)
      expect(text, `case ${i}`).not.toContain('perfboard')
      expect(boardHead(boardPageInfo(db, req, BASE)).meta, `case ${i}`).toEqual([{ name: 'robots', content: 'noindex' }])
    }
  })

  it('a locked link says it needs a password and nothing of the board', () => {
    const b = adaBoard({ passwordHash: 'h:pw' })
    for (const who of [ANON, user('Bob')]) {
      const req = { key: b.linkId, who }
      expect(boardPageInfo(db, req, BASE)).toEqual({ kind: 'locked', url: `${BASE}/b/${b.linkId}`, image: `${BASE}/api/boards/${b.linkId}/preview.png` })
      const text = pageText(req)
      for (const leak of [NAME, VALUE, 'perfboard', 'parts', b.id]) expect(text).not.toContain(leak)
      expect(text).toContain('"robots","content":"noindex"')
    }
    // A wrong or stale unlock (another password's tag) is still locked.
    expect(boardPageInfo(db, { key: b.linkId, who: ANON, unlocked: [unlockEntry(b.linkId, 'h:old')] }, BASE)).toMatchObject({ kind: 'locked' })
  })

  it('an unlocked password link, the owner by board id and local mode get the name only, noindex', () => {
    const b = adaBoard({ passwordHash: 'h:pw' })
    const named = { kind: 'named', name: NAME }
    const unlocked = { key: b.linkId, who: ANON, unlocked: [unlockEntry(b.linkId, 'h:pw')] }
    expect(boardPageInfo(db, unlocked, BASE)).toEqual(named)
    expect(boardPageInfo(db, { key: b.id, who: b.owner }, BASE)).toEqual(named)
    const open = adaBoard()
    expect(boardPageInfo(db, { key: open.id, who: open.owner }, BASE)).toEqual(named)
    // Local mode has no public address: no link metadata, even through a link id.
    expect(boardPageInfo(db, { key: open.linkId, who: ANON }, null)).toEqual(named)
    for (const req of [unlocked, { key: b.id, who: b.owner }]) {
      const text = pageText(req)
      expect(text).not.toContain(VALUE)
      expect(text).not.toContain('og:')
      expect(text).toContain('"robots","content":"noindex"')
    }
  })

  it('a board made private stops being described at once', () => {
    const b = adaBoard()
    const req = { key: b.linkId, who: ANON }
    expect(boardPageInfo(db, req, BASE).kind).toBe('shared')
    db.update(boards).set({ visibility: 'private' }).where(eq(boards.id, b.id)).run()
    expect(boardPageInfo(db, req, BASE)).toEqual({ kind: 'missing' })
  })

  it('an indexable board stops being indexable at once: made private, given a password, trashed, or set to Edit', () => {
    const noindex = { name: 'robots', content: 'noindex' }
    const changes: [string, (b: ReturnType<typeof adaBoard>) => void, string][] = [
      ['private', b => db.update(boards).set({ visibility: 'private' }).where(eq(boards.id, b.id)).run(), 'missing'],
      ['password', b => db.update(boards).set({ passwordHash: 'h:pw' }).where(eq(boards.id, b.id)).run(), 'locked'],
      ['trashed', b => void trashBoard(db, { key: b.id, who: b.owner }), 'missing'],
      ['edit', b => db.update(boards).set({ visibility: 'edit' }).where(eq(boards.id, b.id)).run(), 'shared']
    ]
    for (const [what, change, kind] of changes) {
      const b = adaBoard({}, `Ada-${what}`)
      const req = { key: b.linkId, who: ANON }
      expect(boardHead(boardPageInfo(db, req, BASE)).meta, what).not.toContainEqual(noindex)
      change(b)
      const after = boardPageInfo(db, req, BASE)
      expect(after.kind, what).toBe(kind)
      expect(boardHead(after).meta, what).toContainEqual(noindex)
    }
  })

  it('lists at most MAX_PAGE_PARTS parts and counts the rest', () => {
    const many: BoardFile = { ...fixture, parts: Array.from({ length: MAX_PAGE_PARTS + 5 }, (_, i) => ({ ...fixture.parts[0]!, ref: `R${i + 1}` })) }
    const owner = user('Ada')
    // Stored directly: the parts overlap, which the API's import would refuse.
    const id = (api.createOrImport(db, JSON.stringify({ board: fixture }), 'Ada', owner.userId).body as { id: string }).id
    db.update(boards).set({ current: JSON.stringify(many) }).where(eq(boards.id, id)).run()
    const info = boardPageInfo(db, { key: getBoardRow(db, id)!.linkId, who: ANON }, BASE)
    expect(info).toMatchObject({ kind: 'shared', moreParts: 5 })
    expect(info.kind === 'shared' && info.parts).toHaveLength(MAX_PAGE_PARTS)
  })
})

describe('boardPageKey', () => {
  it('reads the key of a board page request only', () => {
    expect(boardPageKey('GET', '/b/abc-123')).toBe('abc-123')
    expect(boardPageKey('HEAD', '/b/abc-123/?x=1')).toBe('abc-123')
    expect(boardPageKey('GET', '/b/a%20b')).toBe('a b')
    for (const [method, p] of [['POST', '/b/abc'], ['GET', '/b/'], ['GET', '/b/abc/more'], ['GET', '/boards'], ['GET', '/api/boards/abc'], ['GET', '/b/%E0%A4%A']]) {
      expect(boardPageKey(method!, p!), `${method} ${p}`).toBeNull()
    }
  })
})

describe('previewBoard', () => {
  it('the board\'s picture carries its name; the padlock and the plain picture hold no text and no board', () => {
    const svg = previewSvg(secret)
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"')).toBe(true)
    expect(svg).toContain(`>${NAME}</text>`)
    expect(svg).toContain('<circle')
    for (const s of [LOCKED_SVG, PLAIN_SVG]) {
      expect(s).not.toContain('<text')
      expect(s).not.toContain(NAME)
      expect(s).not.toContain(VALUE)
    }
  })

  it('its text is drawn with the bundled font, and with no other', async () => {
    const svg = previewSvg(secret)
    const drawn = await renderPng(svg)
    // The text makes pixels: the font was found (no system font is ever read).
    expect(drawn.equals(await renderPng(svg.replace(/<text\b.*?<\/text>/g, '')))).toBe(false)
    // Text asking for another family is drawn in the same font: there is no other.
    expect((await renderPng(svg.replace('font-family="IBM Plex Sans Condensed"', 'font-family="Arial, sans-serif"'))).equals(drawn)).toBe(true)
    // Without the font there is no picture, rather than one whose labels are missing.
    usePreviewFont(() => new Uint8Array())
    await expect(renderPng(svg)).rejects.toThrow('the preview font is missing')
    usePreviewFont(FONT)
    expect((await renderPng(svg)).equals(drawn)).toBe(true)
  })

  it('the font\'s copy on disk may vanish: it is written again, and no picture goes without its text', async () => {
    const copies = () => readdirSync(os.tmpdir()).filter(f => f.startsWith('wirebender-font-')).map(f => path.join(os.tmpdir(), f))
    const before = copies()
    usePreviewFont(FONT)
    const svg = previewSvg(secret)
    const first = await renderPng(svg)
    const mine = copies().filter(f => !before.includes(f))
    expect(mine).toHaveLength(1)
    // The file deleted, then its whole folder, then the file cut short: the same picture each time.
    const file = path.join(mine[0]!, path.basename(PREVIEW_FONT))
    rmSync(file)
    expect((await renderPng(svg)).equals(first)).toBe(true)
    rmSync(mine[0]!, { recursive: true })
    expect((await renderPng(svg)).equals(first)).toBe(true)
    writeFileSync(file, 'cut short')
    expect((await renderPng(svg)).equals(first)).toBe(true)
    expect(readFileSync(file).equals(FONT())).toBe(true)
    // Through the route: a vanished copy does not put a text-less picture in the cache.
    const b = adaBoard()
    rmSync(mine[0]!, { recursive: true })
    expect(png(await previewBoard(db, { key: b.id, who: b.owner })).equals(first)).toBe(true)
    // Put away, nothing is left behind.
    closePreviewFont()
    expect(copies()).toEqual(before)
  })

  it('bytes that draw no text give no picture: nothing is kept, and the next asker gets the real one', async () => {
    const b = adaBoard()
    const req = { key: b.linkId, who: ANON }
    for (const bad of [new Uint8Array(), new Uint8Array(2000), new TextEncoder().encode('not a font')]) {
      usePreviewFont(() => bad)
      await expect(previewBoard(db, req)).rejects.toThrow(/the preview font (is missing|draws no text)/)
      // The padlock and the plain picture are not served either: nothing is rendered without the proof.
      await expect(renderPng(PLAIN_SVG)).rejects.toThrow(/the preview font/)
    }
    usePreviewFont(FONT)
    const good = await previewBoard(db, req)
    expect(good.status).toBe(200)
    expect(png(good).equals(await renderPng(previewSvg(secret)))).toBe(true)
    // It was rendered now, not taken from a cache the failures filled.
    expect(resetPreviews()).toBe(4)
  })

  it('refuses to render an SVG holding an image, a reference, a script or a stylesheet', async () => {
    const wrap = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">${inner}</svg>`
    for (const inner of ['<image href="/etc/hostname"/>', '< image href="x"/>', '<IMAGE href="x"/>', '<use href="x.svg#a"/>', '<foreignObject/>', '<script/>', '<style>@import url(x)</style>', '<filter><feImage href="x"/></filter>']) {
      await expect(renderPng(wrap(inner)), inner).rejects.toThrow('holds an element it must not')
    }
    // Text that only spells one is escaped by the drawing, and is drawn.
    const named = previewSvg({ ...secret, name: '<image href="/etc/hostname"/> href=x' })
    expect(named).toContain('&lt;image href=')
    expect((await renderPng(named)).length).toBeGreaterThan(1000)
  })

  it('a board with too many parts or too much copper gets the plain picture, at once', async () => {
    const plain = await renderPng(PLAIN_SVG)
    const many: BoardFile = { ...fixture, parts: Array.from({ length: MAX_PREVIEW_PARTS + 1 }, (_, i) => ({ ...fixture.parts[0]!, ref: `X${i}` })) }
    const wired: BoardFile = { ...fixture, wires: [{ id: 'W', kind: 'laid', side: 'bottom', points: ['A1', 'A2'], bareSegments: Array.from({ length: MAX_PREVIEW_POINTS + 1 }, () => 0), joints: [] }] }
    for (const board of [many, wired]) {
      expect(previewSvg(board)).toBe(PLAIN_SVG)
      const b = adaBoard({}, `Owner${board.parts.length}`)
      db.update(boards).set({ current: JSON.stringify(board) }).where(eq(boards.id, b.id)).run()
      const t = performance.now()
      expect(png(await previewBoard(db, { key: b.linkId, who: ANON })).equals(plain)).toBe(true)
      expect(performance.now() - t).toBeLessThan(500)
    }
  })

  it('a view link: a 1200 × 630 PNG anyone may cache, the same for every asker', async () => {
    const b = adaBoard()
    const anon = await previewBoard(db, { key: b.linkId, who: ANON })
    const body = png(anon)
    expect(anon.headers).toMatchObject({ 'cache-control': 'public, max-age=300' })
    expect(anon.headers!.etag).toMatch(/^"[0-9a-f]{32}"$/)
    // The board is not the plain picture or the padlock.
    expect(body.equals(await renderPng(PLAIN_SVG))).toBe(false)
    expect(body.equals(await renderPng(LOCKED_SVG))).toBe(false)
    const bob = await previewBoard(db, { key: b.linkId, who: user('Bob') })
    expect(png(bob).equals(body)).toBe(true)
    expect(bob.headers!.etag).toBe(anon.headers!.etag)
    // The owner by board id: the same picture, kept by their browser only, under another ETag.
    const own = await previewBoard(db, { key: b.id, who: b.owner })
    expect(png(own).equals(body)).toBe(true)
    expect(own.headers).toMatchObject({ 'cache-control': 'private, no-cache' })
    expect(own.headers!.etag).not.toBe(anon.headers!.etag)
  })

  it('renders a board once, and answers 304 to a picture the asker has', async () => {
    const b = adaBoard()
    const req = { key: b.linkId, who: ANON }
    const [first, second] = await Promise.all([previewBoard(db, req), previewBoard(db, req)])
    await previewBoard(db, req)
    expect(resetPreviews()).toBe(1)
    expect((first.body as Buffer).equals(second.body as Buffer)).toBe(true)

    const etag = first.headers!.etag!
    for (const header of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      expect(await previewBoard(db, req, header), header).toEqual({ status: 304, body: '', headers: { 'cache-control': 'public, max-age=300', etag, 'x-content-type-options': 'nosniff' } })
    }
    expect(resetPreviews()).toBe(0)
    expect((await previewBoard(db, req, '"other"')).status).toBe(200)

    // A changed board is a new picture and a new ETag; the old one no longer matches.
    expect(api.putBoard(db, { key: b.id, who: b.owner }, JSON.stringify({ board: { ...secret, parts: secret.parts.slice(1) } })).status).toBe(200)
    const changed = await previewBoard(db, req, etag)
    expect(changed.status).toBe(200)
    expect(changed.headers!.etag).not.toBe(etag)
    expect((changed.body as Buffer).equals(first.body as Buffer)).toBe(false)
  })

  it('no view: the same 404 as an unknown board, with no picture, even with a matching ETag', async () => {
    const b = adaBoard()
    const etag = (await previewBoard(db, { key: b.linkId, who: ANON })).headers!.etag
    const gone = { status: 404, body: { error: 'not found' } }
    expect(await previewBoard(db, { key: b.id, who: ANON })).toEqual(gone)
    expect(await previewBoard(db, { key: b.id, who: user('Bob') })).toEqual(gone)
    expect(await previewBoard(db, { key: 'no-such-board', who: ANON })).toEqual(gone)
    db.update(boards).set({ visibility: 'private' }).where(eq(boards.id, b.id)).run()
    expect(await previewBoard(db, { key: b.linkId, who: ANON })).toEqual(gone)
    expect(await previewBoard(db, { key: b.linkId, who: ANON }, etag)).toEqual(gone)
    expect(await previewBoard(db, { key: b.linkId, who: user('Carol') })).toEqual(gone)
    db.update(boards).set({ visibility: 'view' }).where(eq(boards.id, b.id)).run()
    trashBoard(db, { key: b.id, who: b.owner })
    expect(await previewBoard(db, { key: b.linkId, who: ANON }, etag)).toEqual(gone)
    png(await previewBoard(db, { key: b.id, who: b.owner }))
  })

  it('a locked link is the padlock, never the board; unlocked, the board for that session only', async () => {
    const b = adaBoard({ passwordHash: 'h:pw' })
    const board = png(await previewBoard(db, { key: b.id, who: b.owner }))
    const padlock = await renderPng(LOCKED_SVG)
    expect(board.equals(padlock)).toBe(false)
    for (const req of [{ key: b.linkId, who: ANON }, { key: b.linkId, who: user('Bob') }, { key: b.linkId, who: ANON, unlocked: [unlockEntry(b.linkId, 'h:old')] }]) {
      const r = await previewBoard(db, req)
      expect(png(r).equals(padlock)).toBe(true)
      expect(r.headers).toMatchObject({ 'cache-control': 'private, no-cache' })
    }
    const locked = await previewBoard(db, { key: b.linkId, who: ANON })
    const unlocked = await previewBoard(db, { key: b.linkId, who: ANON, unlocked: [unlockEntry(b.linkId, 'h:pw')] })
    expect(png(unlocked).equals(board)).toBe(true)
    expect(unlocked.headers).toMatchObject({ 'cache-control': 'private, no-cache' })
    // The padlock's ETag never validates the board, nor the board's the padlock.
    expect(unlocked.headers!.etag).not.toBe(locked.headers!.etag)
    expect((await previewBoard(db, { key: b.linkId, who: ANON }, unlocked.headers!.etag)).status).toBe(200)
    expect(png(await previewBoard(db, { key: b.linkId, who: ANON }, unlocked.headers!.etag)).equals(padlock)).toBe(true)
  })

  it('a board too large to draw gets the plain picture', async () => {
    const huge: BoardFile = { ...fixture, board: { ...fixture.board, cols: MAX_PREVIEW_HOLES + 1, rows: 1 } }
    const b = adaBoard()
    db.update(boards).set({ current: JSON.stringify(huge) }).where(eq(boards.id, b.id)).run()
    expect(png(await previewBoard(db, { key: b.linkId, who: ANON })).equals(await renderPng(PLAIN_SVG))).toBe(true)
  })
})

describe('robots.txt', () => {
  it('public mode: pages and preview pictures allowed; the API, sign-in and the app\'s own pages are not', () => {
    const lines = robotsTxt('public', BASE).split('\n')
    expect(lines[0]).toBe('User-agent: *')
    for (const p of ['/api/', '/auth/', '/oauth/', '/mcp', '/_ws/', '/settings', '/account', '/boards', '/login', '/logout', '/pair', '/setup']) expect(lines).toContain(`Disallow: ${p}`)
    // The picture's Allow comes before the API's Disallow, for readers that take the first match.
    expect(lines.indexOf('Allow: /api/boards/*/preview.png')).toBe(1)
    // No rule's prefix covers a board page, the front page or the sitemap.
    const rules = lines.filter(l => l.startsWith('Disallow: ')).map(l => l.slice('Disallow: '.length))
    for (const page of ['/', '/b/3f0c8a52-0000-4000-8000-000000000000', '/sitemap.xml']) expect(rules.some(r => page.startsWith(r))).toBe(false)
    // The sitemap by its full address, once, after a blank line (it belongs to no user-agent group).
    expect(lines.filter(l => /^sitemap:/i.test(l))).toEqual([`Sitemap: ${BASE}/sitemap.xml`])
    expect(lines[lines.indexOf(`Sitemap: ${BASE}/sitemap.xml`) - 1]).toBe('')
    expect(robotsTxt('public', BASE).endsWith('\n')).toBe(true)
  })

  it('local mode: nothing is for crawlers, and no sitemap', () => {
    expect(robotsTxt('local')).toBe('User-agent: *\nDisallow: /\n')
    expect(robotsTxt('local', BASE)).toBe('User-agent: *\nDisallow: /\n')
  })

  it('is served to anyone: signed out, a session waiting for its restore, an unpaired device', () => {
    expect(publicGate('GET', '/robots.txt', false)).toBe('pass')
    expect(publicGate('GET', '/robots.txt', false, true)).toBe('pass')
    expect(gate('GET', '/robots.txt', false)).toBe('pass')
    // The sitemap too (in local mode its route answers 404).
    expect(publicGate('GET', '/sitemap.xml', false)).toBe('pass')
    expect(publicGate('GET', '/sitemap.xml', false, true)).toBe('pass')
    expect(gate('GET', '/sitemap.xml', false)).toBe('pass')
  })
})
