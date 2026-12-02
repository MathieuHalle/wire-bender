// The optional mark in the caption of a preview picture (`WIREBENDER_PREVIEW_MARK`): drawn for
// boards whose owner is not premium, in public mode, and never otherwise; the picture with it
// and the one without are two pictures to every cache.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardFile } from '../../core/schema'
import { MARK_MAX } from '../../export/previewSvg'
import { openDb, type Db } from '../../server/db'
import { boards, users } from '../../server/db/schema'
import { signIn } from '../../server/utils/accounts'
import * as api from '../../server/utils/api'
import { getBoardRow } from '../../server/utils/boards'
import { LOCKED_SVG, MAX_PREVIEW_HOLES, PLAIN_SVG, closePreviewFont, previewBoard, previewSvg, renderPng, resetPreviews } from '../../server/utils/preview'
import { PREVIEW_MARK_ENV, previewMarkFor, previewMarkSetting } from '../../server/utils/previewMark'
import type { Who } from '../../server/utils/who'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
const ANON: Who = { kind: 'anonymous' }
const MARK = 'wire.example.org'
const PUBLIC = { WIREBENDER_MODE: 'public', [PREVIEW_MARK_ENV]: MARK }
const LOCAL = { WIREBENDER_MODE: 'local', [PREVIEW_MARK_ENV]: MARK }

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-mark-'))
  db = openDb(dir)
  resetPreviews()
})
afterEach(() => {
  closePreviewFont()
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A board of a new account, premium or not. */
function boardOf(name: string, premium: boolean, board: BoardFile = fixture, set: Partial<typeof boards.$inferInsert> = {}) {
  const r = signIn(db, 'github', { id: `gh-${name}`, name })
  if (!r.ok) throw new Error('sign-in failed')
  setPremium(r.userId, premium)
  const id = (api.createOrImport(db, JSON.stringify({ board }), name, r.userId).body as { id: string }).id
  if (Object.keys(set).length > 0) db.update(boards).set(set).where(eq(boards.id, id)).run()
  return { id, linkId: getBoardRow(db, id)!.linkId, ownerId: r.userId }
}
const setPremium = (userId: string, premium: boolean) => db.update(users).set({ isPremium: premium ? 1 : 0 }).where(eq(users.id, userId)).run()
const body = (r: api.ApiResult): Buffer => {
  expect(r.status).toBe(200)
  return r.body as Buffer
}

describe('the setting', () => {
  it('unset or blank: no mark; set: its text, trimmed', () => {
    expect(previewMarkSetting({})).toBeNull()
    expect(previewMarkSetting({ [PREVIEW_MARK_ENV]: '' })).toBeNull()
    expect(previewMarkSetting({ [PREVIEW_MARK_ENV]: '   ' })).toBeNull()
    expect(previewMarkSetting({ [PREVIEW_MARK_ENV]: MARK })).toBe(MARK)
    expect(previewMarkSetting({ [PREVIEW_MARK_ENV]: '  made with wire.example.org ' })).toBe('made with wire.example.org')
    // Characters with a meaning in SVG are text like any other: allowed here, escaped in the drawing.
    expect(previewMarkSetting({ [PREVIEW_MARK_ENV]: 'a<b> & "c"' })).toBe('a<b> & "c"')
    expect(previewMarkSetting({ [PREVIEW_MARK_ENV]: 'x'.repeat(MARK_MAX) })).toBe('x'.repeat(MARK_MAX))
    expect(MARK_MAX).toBe(40)
  })

  it('a wrong value stops the server, naming the variable', () => {
    expect(() => previewMarkSetting({ [PREVIEW_MARK_ENV]: 'x'.repeat(41) })).toThrow('WIREBENDER_PREVIEW_MARK must be at most 40 characters; this has 41')
    for (const bad of ['wire\u0007bell', 'two\nlines', 'tab\there', 'two  spaces', '電源.example', 'smile 🙂', 'zero​width']) {
      expect(() => previewMarkSetting({ [PREVIEW_MARK_ENV]: bad }), JSON.stringify(bad)).toThrow(/^WIREBENDER_PREVIEW_MARK may only hold characters the preview picture's font can draw/)
    }
  })
})

describe('whose boards carry it', () => {
  it('a non-premium owner\'s, in public mode, with the setting; nobody\'s otherwise', () => {
    const free = boardOf('Ada', false)
    const paid = boardOf('Pam', true)
    expect(previewMarkFor(db, free.ownerId, PUBLIC)).toBe(MARK)
    expect(previewMarkFor(db, paid.ownerId, PUBLIC)).toBeNull()
    // Unset: a self-hosted copy has no mark.
    expect(previewMarkFor(db, free.ownerId, { WIREBENDER_MODE: 'public' })).toBeNull()
    // Local mode never draws it, and the built-in Local user is premium by the app's own rule.
    expect(previewMarkFor(db, free.ownerId, LOCAL)).toBeNull()
    expect(previewMarkFor(db, 'local', LOCAL)).toBeNull()
    expect(previewMarkFor(db, 'local', PUBLIC)).toBeNull()
    // The flag is read at each request.
    setPremium(free.ownerId, true)
    expect(previewMarkFor(db, free.ownerId, PUBLIC)).toBeNull()
  })

  it('the drawing: the mark is the caption\'s last text, and only when one is given', () => {
    const texts = (svg: string) => [...(/<g data-caption="">(.*?)<\/g>/.exec(svg)![1]!).matchAll(/<text\b[^>]*>(.*?)<\/text>/g)].map(m => m[1])
    expect(texts(previewSvg(fixture, MARK))).toEqual([fixture.name, 'One-sided perfboard, 18 × 24 holes (46 × 61 mm)', MARK])
    expect(previewSvg(fixture, null)).toBe(previewSvg(fixture))
    expect(previewSvg(fixture)).not.toContain('data-mark')
    expect(texts(previewSvg(fixture))).toHaveLength(2)
  })
})

describe('previewBoard', () => {
  it('draws the mark for a non-premium owner and not for a premium one; the same for every asker and key', async () => {
    const free = boardOf('Ada', false)
    const paid = boardOf('Pam', true)
    const plain = await renderPng(previewSvg(fixture))
    const marked = await renderPng(previewSvg(fixture, MARK))
    expect(marked.equals(plain)).toBe(false)
    expect(body(await previewBoard(db, { key: free.linkId, who: ANON }, undefined, PUBLIC)).equals(marked)).toBe(true)
    expect(body(await previewBoard(db, { key: paid.linkId, who: ANON }, undefined, PUBLIC)).equals(plain)).toBe(true)
    // The owner by board id sees what everyone sees.
    const owner: Who = { kind: 'user', userId: free.ownerId, author: 'Ada', isAdmin: false, isPremium: false }
    expect(body(await previewBoard(db, { key: free.id, who: owner }, undefined, PUBLIC)).equals(marked)).toBe(true)
    // Without the setting, and in local mode with it: no mark.
    expect(body(await previewBoard(db, { key: free.linkId, who: ANON }, undefined, { WIREBENDER_MODE: 'public' })).equals(plain)).toBe(true)
    expect(body(await previewBoard(db, { key: free.linkId, who: ANON }, undefined, LOCAL)).equals(plain)).toBe(true)
    // Two pictures were rendered through the route, however many asked: one with the mark, one without.
    expect(resetPreviews()).toBe(2)
  })

  it('an owner who becomes premium, or stops being, gets a fresh picture: the ETag and the cache key change', async () => {
    const b = boardOf('Ada', false)
    const req = { key: b.linkId, who: ANON }
    const withMark = await previewBoard(db, req, undefined, PUBLIC)
    const marked = body(withMark)
    const etag = withMark.headers!.etag!
    expect((await previewBoard(db, req, etag, PUBLIC)).status).toBe(304)

    setPremium(b.ownerId, true)
    // The asker's copy has the mark: it is not a 304 any more, and the picture has none.
    const without = await previewBoard(db, req, etag, PUBLIC)
    expect(without.headers!.etag).not.toBe(etag)
    expect(body(without).equals(marked)).toBe(false)
    expect(body(without).equals(await renderPng(previewSvg(fixture)))).toBe(true)
    // That tag is the one the board has with no mark at all (the setting unset).
    expect((await previewBoard(db, req, undefined, { WIREBENDER_MODE: 'public' })).headers!.etag).toBe(without.headers!.etag)

    setPremium(b.ownerId, false)
    const again = await previewBoard(db, req, without.headers!.etag, PUBLIC)
    expect(again.headers!.etag).toBe(etag)
    expect(body(again).equals(marked)).toBe(true)
    // Another text is another picture too (the setting changed and the server was started again).
    const other = await previewBoard(db, req, etag, { ...PUBLIC, [PREVIEW_MARK_ENV]: 'other.example' })
    expect(other.headers!.etag).not.toBe(etag)
    expect(body(other).equals(marked)).toBe(false)
  })

  it('the padlock and the plain picture carry no mark', async () => {
    const locked = boardOf('Lou', false, fixture, { passwordHash: 'h:pw' })
    const huge = boardOf('Hugh', false, { ...fixture, board: { ...fixture.board, cols: MAX_PREVIEW_HOLES + 1, rows: 1 }, parts: [], legFolds: [], trails: [], wires: [], solderBridges: [] })
    for (const [b, svg] of [[locked, LOCKED_SVG], [huge, PLAIN_SVG]] as const) {
      const set = await previewBoard(db, { key: b.linkId, who: ANON }, undefined, PUBLIC)
      const unset = await previewBoard(db, { key: b.linkId, who: ANON }, undefined, { WIREBENDER_MODE: 'public' })
      expect(body(set).equals(await renderPng(svg))).toBe(true)
      expect(set.headers!.etag).toBe(unset.headers!.etag)
    }
    for (const s of [LOCKED_SVG, PLAIN_SVG]) expect(s).not.toContain('<text')
  })
})
