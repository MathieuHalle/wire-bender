import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { parseBoard, type BoardFile } from '../../core/schema'
import { eq } from 'drizzle-orm'
import { openDb, type Db } from '../../server/db'
import { boards, linkVisits, revisions } from '../../server/db/schema'
import { unlockEntry } from '../../server/utils/boardAccess'
import { signIn } from '../../server/utils/accounts'
import { deleteAccount, trashBoard } from '../../server/utils/lifecycle'
import { regenerateLink } from '../../server/utils/sharing'
import * as api from '../../server/utils/api'
import { MAX_BOARD_BYTES, MAX_BODY_BYTES, getBoard, getBoardRow, listBoards, listRevisions } from '../../server/utils/boards'
import { openRoom } from '../../server/utils/rooms'
import type { Who } from '../../server/utils/who'
import { docToBoard, writeBoard } from '../../shared/yboard'

let dir: string
let db: Db
const text = readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')
const fixture = JSON.parse(text) as BoardFile

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-api-'))
  db = openDb(dir)
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

/** The local user asking by board id, as every step 1 caller did. */
const own = (key: string, author = 'Local'): api.BoardRequest => ({ key, who: { kind: 'local', userId: 'local', author } })

function importFixture(): string {
  const r = api.createOrImport(db, JSON.stringify({ board: fixture }))
  expect(r.status).toBe(200)
  return (r.body as { id: string }).id
}

describe('create and import', () => {
  it('import then get returns the board with head 1', () => {
    const id = importFixture()
    const r = api.getBoardResponse(db, own(id))
    expect(r.status).toBe(200)
    const body = r.body as { id: string, name: string, head: number, board: BoardFile }
    expect(body).toMatchObject({ id, name: 'Channel board 2', head: 1 })
    expect(body.board.revision).toBe(1)
    expect(body.board.parts).toEqual(fixture.parts)
  })

  it('creates an empty board that parses', () => {
    const r = api.createOrImport(db, JSON.stringify({ name: 'Blank', cols: 10, rows: 8, type: 'two-sided' }))
    expect(r.status).toBe(200)
    const id = (r.body as { id: string }).id
    const got = api.getBoardResponse(db, own(id)).body as { board: BoardFile }
    expect(got.board).toMatchObject({ name: 'Blank', board: { cols: 10, rows: 8, pitchMm: 2.54, type: 'two-sided' }, parts: [] })
    expect(parseBoard(got.board).ok).toBe(true)
    expect(listRevisions(db, id)[0]).toMatchObject({ how: 'create', author: 'Local' })
  })

  it('an empty size field (null, as the form sends it) is a 422 naming the field', () => {
    const r = api.createOrImport(db, JSON.stringify({ name: 'Blank', cols: null, rows: 8, type: 'one-sided' }))
    expect(r.status).toBe(422)
    expect((r.body as { errors: string[] }).errors.join('\n')).toContain('cols')
  })

  describe('from a preset', () => {
    const PRESET_ERROR = 'preset: must be one of custom, proto-4x6, proto-5x7, proto-7x9, chogori-22004515, bb-830, bb-830-full, bb-400, bb-170, vero-95x127, vero-64x95'
    const create = (body: unknown) => api.createOrImport(db, JSON.stringify(body))
    const stored = (id: string) => (api.getBoardResponse(db, own(id)).body as { board: BoardFile }).board

    it('creates the connector board with J1, as the preset makes it', () => {
      const r = create({ name: 'Cable', preset: 'chogori-22004515' })
      expect(r.status).toBe(200)
      const b = stored((r.body as { id: string }).id)
      expect(b).toMatchObject({ name: 'Cable', board: { cols: 2, rows: 2, type: 'one-sided' } })
      expect(b.parts.map(p => p.ref)).toEqual(['J1'])
    })

    it('takes the bench sheet\'s paper for a new board (custom or preset), defaults to letter, and refuses another', () => {
      const paperOf = (r: ReturnType<typeof create>) => stored((r.body as { id: string }).id).bench.paper
      expect(paperOf(create({ name: 'A', cols: 12, rows: 4, type: 'one-sided', paper: 'a4' }))).toBe('a4')
      expect(paperOf(create({ name: 'V', preset: 'vero-64x95', paper: 'a4' }))).toBe('a4')
      expect(paperOf(create({ name: 'L', preset: 'vero-64x95', paper: 'letter' }))).toBe('letter')
      expect(paperOf(create({ name: 'D', cols: 12, rows: 4, type: 'one-sided' }))).toBe('letter')
      expect(paperOf(create({ name: 'P', preset: 'proto-5x7' }))).toBe('letter')
      const bad = create({ name: 'S', cols: 12, rows: 4, type: 'one-sided', paper: 'A3' })
      expect(bad.status).toBe(422)
      expect((bad.body as { errors: string[] }).errors).toEqual(['paper: must be letter or a4'])
    })

    it('an imported board keeps the paper its file says: a `paper` beside it is not read', () => {
      const made = create({ name: 'X', cols: 12, rows: 4, type: 'one-sided' })
      const file = stored((made.body as { id: string }).id)
      const r = create({ board: file, paper: 'a4' })
      expect(r.status).toBe(200)
      expect(stored((r.body as { id: string }).id).bench.paper).toBe('letter')
    })

    it('makes a custom stripboard with copper: strips, and refuses another copper', () => {
      const r = create({ name: 'S', cols: 12, rows: 4, type: 'one-sided', copper: 'strips' })
      expect(r.status).toBe(200)
      expect(stored((r.body as { id: string }).id).board.strips).toEqual([
        { from: 'A1', to: 'A12' }, { from: 'B1', to: 'B12' }, { from: 'C1', to: 'C12' }, { from: 'D1', to: 'D12' }
      ])
      const bad = create({ name: 'S', cols: 12, rows: 4, type: 'one-sided', copper: 'gold' })
      expect(bad.status).toBe(422)
      expect((bad.body as { errors: string[] }).errors).toEqual(['copper: must be pads or strips'])
    })

    it('a custom round stripboard: each row\'s strip runs between its own first and last hole', () => {
      const r = create({ name: 'R', cols: 6, rows: 6, type: 'one-sided', shape: { kind: 'round' }, copper: 'strips' })
      expect(r.status).toBe(200)
      const strips = stored((r.body as { id: string }).id).board.strips!
      expect(strips[0]).toEqual({ from: 'A3', to: 'A4' })
      expect(strips).toHaveLength(6)
    })

    it('creates a breadboard with its strips and printed row names', () => {
      const r = create({ name: 'Proto', preset: 'bb-400' })
      expect(r.status).toBe(200)
      const b = stored((r.body as { id: string }).id)
      expect(b.board).toMatchObject({ cols: 30, rows: 18, type: 'breadboard', shape: { kind: 'strips' } })
      expect(b.board.strips).toHaveLength(64)
      expect(b.board.rowLabels![14]).toBe('a')
    })

    it('says when the preset is not yet checked against a real board, and nothing for a checked one', () => {
      expect((create({ name: 'V', preset: 'vero-64x95' }).body as { note?: string }).note)
        .toBe('Not yet checked against a real board: compare the number of holes each way (37 × 24) with yours.')
      expect(create({ name: 'P', preset: 'proto-5x7' }).body).not.toHaveProperty('note')
      expect(create({ name: 'C', preset: 'custom', cols: 14, rows: 20, type: 'two-sided' }).body).not.toHaveProperty('note')
    })

    it('the preset decides: size fields sent with it are ignored', () => {
      const r = create({ name: 'B', preset: 'proto-5x7', cols: 3, rows: 3, type: 'one-sided' })
      expect(stored((r.body as { id: string }).id).board).toMatchObject({ cols: 18, rows: 24, type: 'two-sided' })
    })

    it('an unknown or non-string preset is a 422 naming the ids, and creates nothing', () => {
      for (const preset of ['nope', 7, null]) {
        const r = create({ name: 'B', preset })
        expect(r.status).toBe(422)
        expect((r.body as { errors: string[] }).errors).toEqual([PRESET_ERROR])
      }
      expect(listBoards(db, 'local', 'mine')).toEqual([])
    })

    it('a blank name is refused as today', () => {
      const r = create({ name: '  ', preset: 'proto-5x7' })
      expect(r.status).toBe(422)
      expect((r.body as { errors: string[] }).errors).toEqual(['name: must be a non-empty string'])
    })

    it('a Custom create may name a shape; a bad one is a 422 from the board check', () => {
      const r = create({ name: 'Round', cols: 10, rows: 10, type: 'one-sided', shape: { kind: 'round' } })
      expect(r.status).toBe(200)
      expect(stored((r.body as { id: string }).id).board.shape).toEqual({ kind: 'round' })
      const bad = create({ name: 'Bad', cols: 10, rows: 10, type: 'one-sided', shape: { kind: 'oval' } })
      expect(bad.status).toBe(422)
      const empty = create({ name: 'Bad', cols: 10, rows: 10, type: 'one-sided', shape: { kind: 'corners', corners: { topLeft: { cut: 'notch', holes: 5 }, topRight: { cut: 'notch', holes: 5 } } } })
      expect((empty.body as { errors: string[] }).errors).toEqual(['board.shape: the top edge\'s corner cuts leave no hole (5 + 5 of 10)'])
    })

    it('custom is today\'s create', () => {
      const r = create({ name: 'B', preset: 'custom', cols: 4, rows: 3, type: 'one-sided' })
      expect(stored((r.body as { id: string }).id).board).toMatchObject({ cols: 4, rows: 3, pitchMm: 2.54, type: 'one-sided' })
    })
  })

  it('rejects a bad create with 422', () => {
    for (const body of [{ name: '', cols: 4, rows: 4, type: 'one-sided' }, { name: 'x', cols: 0, rows: 4, type: 'one-sided' }, { name: 'x', cols: 4, rows: 4, type: 'round' }, {}]) {
      const r = api.createOrImport(db, JSON.stringify(body))
      expect(r.status).toBe(422)
      expect((r.body as { errors: string[] }).errors.length).toBeGreaterThan(0)
    }
    expect(listBoards(db, 'local', 'mine')).toEqual([])
  })

  it('bad import creates nothing', () => {
    expect(api.createOrImport(db, '{ nope').status).toBe(422)
    const schema = api.createOrImport(db, JSON.stringify({ board: { name: 'x' } }))
    expect(schema.status).toBe(422)
    expect((schema.body as { errors: string[] }).errors.length).toBeGreaterThan(0)
    expect(api.createOrImport(db, 'x'.repeat(MAX_BODY_BYTES + 1)).status).toBe(413)
    expect(listBoards(db, 'local', 'mine')).toEqual([])
  })
})

/** The fixture with part JA's label padded so the board's compact JSON is `bytes` long. */
function boardOfSize(bytes: number): BoardFile {
  const base = { ...fixture, parts: fixture.parts.map(p => p.ref === 'JA' ? { ...p, label: '' } : p) }
  const parsed = parseBoard(base)
  if (!parsed.ok) throw new Error(parsed.errors.join('; '))
  const pad = bytes - Buffer.byteLength(JSON.stringify(parsed.board))
  return { ...parsed.board, parts: parsed.board.parts.map(p => p.ref === 'JA' ? { ...p, label: 'x'.repeat(pad) } : p) }
}

describe('board size', () => {
  it('a board at the cap downloads and imports again (the cap is on the board, not the body)', () => {
    const big = boardOfSize(MAX_BOARD_BYTES - 64)
    const r = api.createOrImport(db, JSON.stringify({ board: big }))
    expect(r.status).toBe(200)
    const id = (r.body as { id: string }).id
    const file = api.downloadBoard(db, own(id)).body as string
    // Pretty-printed with the revision added: more than the cap as text.
    expect(Buffer.byteLength(file)).toBeGreaterThan(MAX_BOARD_BYTES)
    const again = api.createOrImport(db, `{ "board": ${file} }`)
    expect(again.status).toBe(200)
    expect(api.putBoard(db, own(id), `{ "board": ${file} }`).status).toBe(200)
  })

  it('a board over the cap is 413 even when its body is under the body cap', () => {
    const over = JSON.stringify({ board: boardOfSize(MAX_BOARD_BYTES + 10) })
    expect(Buffer.byteLength(over)).toBeLessThan(MAX_BODY_BYTES)
    expect(api.createOrImport(db, over)).toEqual({ status: 413, body: { error: `the board is larger than ${MAX_BOARD_BYTES} bytes` } })
    const id = importFixture()
    expect(api.putBoard(db, own(id), over).status).toBe(413)
    expect(listRevisions(db, id)).toHaveLength(1)
    // The body cap still stops a huge body before it is parsed.
    expect(api.createOrImport(db, 'x'.repeat(MAX_BODY_BYTES + 1)).status).toBe(413)
  })
})

describe('put', () => {
  it('with a stale baseRevision is 409 and changes nothing', () => {
    const id = importFixture()
    const r = api.putBoard(db, own(id), JSON.stringify({ board: { ...fixture, name: 'Other' }, baseRevision: 0 }))
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ current: 1 })
    expect(listRevisions(db, id)).toHaveLength(1)
    expect((api.getBoardResponse(db, own(id)).body as { name: string }).name).toBe('Channel board 2')
  })

  it('with a stale baseRevision on a room with no peers drops the room', () => {
    const id = importFixture()
    const room = openRoom(db, id)!
    expect(api.putBoard(db, own(id), JSON.stringify({ board: fixture, baseRevision: 0 })).status).toBe(409)
    expect(openRoom(db, id)).not.toBe(room)
    openRoom(db, id)!.leave('nobody')
  })

  it('PUT with base = head during an open group is 409, and the tablet edit survives', () => {
    vi.useFakeTimers()
    try {
      const id = importFixture()
      const claudeView = getBoard(db, id)!
      const room = openRoom(db, id)!
      const doc = new Y.Doc()
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(room.doc), 'remote')
      room.join('tablet', 'Tablet', { update: u => Y.applyUpdate(doc, u, 'remote'), awareness: () => {} })
      doc.on('update', (u: Uint8Array, origin: unknown) => {
        if (origin !== 'remote') expect(room.receive('tablet', 'Tablet', u)).toEqual({ ok: true })
      })
      const before = docToBoard(doc, 0)
      if (!before.ok) throw new Error(before.errors.join())
      writeBoard(doc, before.board, { ...before.board, name: 'tablet rename' })

      const r = api.putBoard(db, own(id, 'Claude'), JSON.stringify({ board: claudeView.board, baseRevision: claudeView.head }))
      expect(r).toEqual({ status: 409, body: { current: 2 } })
      expect(getBoard(db, id)!.board.name).toBe('tablet rename')
      expect(listRevisions(db, id).map(x => [x.n, x.how, x.author])).toEqual([[2, 'edit', 'Tablet'], [1, 'import', 'Local']])
      expect(api.putBoard(db, own(id, 'Claude'), JSON.stringify({ board: { ...claudeView.board, name: 'Claude' }, baseRevision: 2 })).status).toBe(200)
      room.leave('tablet')
      doc.destroy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('without baseRevision writes a revision how api', () => {
    const id = importFixture()
    const r = api.putBoard(db, own(id), JSON.stringify({ board: { ...fixture, name: 'Other' } }))
    expect(r).toEqual({ status: 200, body: { revision: 2 } })
    expect(listRevisions(db, id)[0]).toMatchObject({ n: 2, how: 'api', author: 'Local' })
    expect(api.putBoard(db, own(id), JSON.stringify({ board: fixture, baseRevision: 2 })).status).toBe(200)
  })

  it('is 422 for an invalid board and 404 for an unknown one', () => {
    const id = importFixture()
    expect(api.putBoard(db, own(id), JSON.stringify({ board: { name: 'x' } })).status).toBe(422)
    expect(api.putBoard(db, own(id), JSON.stringify({ board: fixture, baseRevision: 'one' })).status).toBe(422)
    expect(api.putBoard(db, own('nope'), JSON.stringify({ board: fixture })).status).toBe(404)
    expect(api.putBoard(db, own(id), 'x'.repeat(MAX_BODY_BYTES + 1)).status).toBe(413)
    expect(listRevisions(db, id)).toHaveLength(1)
  })
})

describe('rename', () => {
  it('is a board change by Local through the API', () => {
    const id = importFixture()
    expect(api.renameBoard(db, own(id), JSON.stringify({ name: '  New name ' })).body).toEqual({ revision: 2 })
    expect((api.getBoardResponse(db, own(id)).body as { name: string }).name).toBe('New name')
    expect(listRevisions(db, id)[0]).toMatchObject({ how: 'api', author: 'Local' })
    expect(api.renameBoard(db, own(id), JSON.stringify({ name: '   ' })).status).toBe(422)
    expect(api.renameBoard(db, own(id), JSON.stringify({ name: 3 })).status).toBe(422)
    expect(api.renameBoard(db, own('nope'), JSON.stringify({ name: 'a' })).status).toBe(404)
  })
})

describe('revisions, restore, undo, redo', () => {
  it('lists revisions and returns one board', () => {
    const id = importFixture()
    api.putBoard(db, own(id), JSON.stringify({ board: { ...fixture, name: 'B' } }))
    const list = api.listRevisionsResponse(db, own(id)).body as { n: number }[]
    expect(list.map(r => r.n)).toEqual([2, 1])
    expect((api.getRevisionResponse(db, own(id), '1').body as BoardFile).name).toBe('Channel board 2')
    expect(api.getRevisionResponse(db, own(id), '9').status).toBe(404)
    expect(api.getRevisionResponse(db, own(id), 'abc').status).toBe(404)
  })

  it('restore makes revision n the current board as a new revision', () => {
    const id = importFixture()
    api.putBoard(db, own(id), JSON.stringify({ board: { ...fixture, name: 'B' } }))
    const r = api.restoreRevision(db, own(id), '1')
    expect(r).toEqual({ status: 200, body: { revision: 3 } })
    const got = api.getBoardResponse(db, own(id)).body as { name: string, head: number }
    expect(got).toMatchObject({ name: 'Channel board 2', head: 3 })
    expect(listRevisions(db, id)[0]).toMatchObject({ n: 3, how: 'restore', target: 1 })
    expect(api.restoreRevision(db, own(id), '9').status).toBe(404)
  })

  it('undo with nothing to undo is 409; undo and redo otherwise', () => {
    const id = importFixture()
    expect(api.undoBoard(db, own(id))).toEqual({ status: 409, body: { reason: 'nothing to undo' } })
    expect(api.redoBoard(db, own(id))).toEqual({ status: 409, body: { reason: 'nothing to redo' } })
    api.putBoard(db, own(id), JSON.stringify({ board: { ...fixture, name: 'B' } }))
    expect(api.undoBoard(db, own(id))).toEqual({ status: 200, body: { revision: 3 } })
    expect((api.getBoardResponse(db, own(id)).body as { name: string }).name).toBe('Channel board 2')
    expect(api.redoBoard(db, own(id))).toEqual({ status: 200, body: { revision: 4 } })
    expect((api.getBoardResponse(db, own(id)).body as { name: string }).name).toBe('B')
    expect(api.undoBoard(db, own('nope')).status).toBe(404)
  })
})

describe('check, bench, download', () => {
  it('check returns findings, stats and the stats line', () => {
    const id = importFixture()
    const r = api.checkBoard(db, own(id))
    expect(r.status).toBe(200)
    const body = r.body as { findings: unknown[], stats: { errors: number }, statsLine: string, advisory: string }
    expect(Array.isArray(body.findings)).toBe(true)
    expect(body.statsLine).toMatch(/^\d+ nets?, \d+ groups?: \d+ errors?/)
    expect(body.advisory).toBe('Advisory only. Check the board with a meter before powering it.')
    expect(api.checkBoard(db, own('nope')).status).toBe(404)
  })

  it('bench returns HTML containing the board name, keyed by id and head', () => {
    const id = importFixture()
    const r = api.benchBoard(db, own(id), '2026-11-06')
    expect(r.status).toBe(200)
    expect(r.headers?.['content-type']).toBe('text/html; charset=utf-8')
    expect(r.headers?.['content-disposition']).toBe('inline; filename="Channel-board-2.bench.html"')
    expect(r.body as string).toContain('Channel board 2')
    expect(r.body as string).toMatch(/wirebender:Channel board 2:[0-9a-f]{12}/)
    api.putBoard(db, own(id), JSON.stringify({ board: fixture }))
    const again = api.benchBoard(db, own(id), '2026-11-06').body as string
    expect(again).not.toBe(r.body)
    expect(api.benchBoard(db, own('nope')).status).toBe(404)
  })

  it('bench ?flip= draws the bottom left-right (the default) or top-bottom; anything else is 422', () => {
    const id = importFixture()
    const page = (flip?: unknown) => api.benchBoard(db, own(id), '2026-11-06', flip)
    const lr = page()
    expect(lr.status).toBe(200)
    expect(lr.body as string).toContain('seen from below (mirrored left↔right)')
    expect(page('lr').body).toBe(lr.body)
    const tb = page('tb')
    expect(tb.status).toBe(200)
    expect(tb.body as string).toContain('seen from below (mirrored top↔bottom)')
    expect(tb.body as string).not.toContain('left↔right')
    for (const bad of ['', 'TB', 'none', 'lr,tb', ['tb', 'lr'], 1]) {
      const r = page(bad)
      expect(r.status, JSON.stringify(bad)).toBe(422)
      expect(r.body).toEqual({ errors: ['flip: must be lr or tb'] })
    }
    // an unknown board is still the 404, whatever the flip
    expect(api.benchBoard(db, own('nope'), undefined, 'bad').status).toBe(404)
  })

  it('download sets the filename and returns a board that parses', () => {
    const id = importFixture()
    const r = api.downloadBoard(db, own(id))
    expect(r.status).toBe(200)
    expect(r.headers?.['content-disposition']).toBe('attachment; filename="Channel-board-2.wirebender.json"')
    expect(parseBoard(JSON.parse(r.body as string)).ok).toBe(true)
    expect(api.downloadBoard(db, own('nope')).status).toBe(404)
  })
})

describe('access by key and role', () => {
  function user(name: string): Who & { kind: 'user' } {
    const r = signIn(db, 'github', { id: `gh-${name}`, name })
    if (!r.ok) throw new Error('sign-in failed')
    return { kind: 'user', userId: r.userId, author: name, isAdmin: false, isPremium: false }
  }
  const ANON: Who = { kind: 'anonymous' }

  /** A board Ada imported, with one more revision so undo, redo and restore have something to do. */
  function adaBoard(set: Partial<typeof boards.$inferInsert> = {}): { id: string, linkId: string, owner: Who & { kind: 'user' } } {
    const owner = user('Ada')
    const r = api.createOrImport(db, JSON.stringify({ board: fixture }), 'Ada', owner.userId)
    const id = (r.body as { id: string }).id
    expect(api.putBoard(db, { key: id, who: owner }, JSON.stringify({ board: { ...fixture, name: 'B' } })).status).toBe(200)
    if (Object.keys(set).length > 0) db.update(boards).set(set).where(eq(boards.id, id)).run()
    return { id, linkId: getBoardRow(db, id)!.linkId, owner }
  }

  /** Every board route, as one call each. */
  const routes = (req: api.BoardRequest): Record<string, () => api.ApiResult> => ({
    get: () => api.getBoardResponse(db, req),
    put: () => api.putBoard(db, req, JSON.stringify({ board: fixture })),
    patch: () => api.renameBoard(db, req, JSON.stringify({ name: 'X' })),
    check: () => api.checkBoard(db, req),
    bench: () => api.benchBoard(db, req, '2026-11-07'),
    download: () => api.downloadBoard(db, req),
    revisions: () => api.listRevisionsResponse(db, req),
    revision: () => api.getRevisionResponse(db, req, '1'),
    restore: () => api.restoreRevision(db, req, '1'),
    undo: () => api.undoBoard(db, req),
    redo: () => api.redoBoard(db, req),
    thumbnail: () => api.thumbnailBoard(db, req)
  })

  it('board id is 404 for non-owners', () => {
    const b = adaBoard({ visibility: 'edit' })
    const unknown = routes({ key: 'no-such-board', who: user('Bob') })
    for (const who of [user('Bob'), ANON, { kind: 'local', userId: 'local', author: 'Local' } as Who]) {
      for (const [name, call] of Object.entries(routes({ key: b.id, who }))) {
        const r = call()
        expect(r, name).toEqual(unknown[name]!())
        expect(r, name).toEqual({ status: 404, body: { error: 'not found' } })
      }
    }
    expect(listRevisions(db, b.id)).toHaveLength(2)
    expect(api.getBoardResponse(db, { key: b.id, who: b.owner })).toMatchObject({ status: 200, body: { id: b.id, role: 'owner', signInToEdit: false, owner: { name: 'Ada' } } })
  })

  it('link responses carry the link id only', () => {
    const b = adaBoard({ visibility: 'edit', forkedFrom: 'the-original-board' })
    const req = { key: b.linkId, who: user('Bob') }
    expect(api.getBoardResponse(db, req)).toMatchObject({ status: 200, body: { id: b.linkId, name: 'B', role: 'edit', signInToEdit: false, owner: { name: 'Ada' } } })
    for (const [name, call] of Object.entries(routes(req))) {
      if (name === 'patch') continue
      const r = call()
      expect(r.status, name).toBe(200)
      const json = typeof r.body === 'string' ? r.body : JSON.stringify(r.body)
      expect(json, name).not.toContain(b.id)
      expect(json, name).not.toContain('the-original-board')
    }
  })

  it('anonymous on an edit link can read but PUT is 403 Sign in to edit.', () => {
    const b = adaBoard({ visibility: 'edit' })
    const req = { key: b.linkId, who: ANON }
    expect(api.getBoardResponse(db, req)).toMatchObject({ status: 200, body: { id: b.linkId, role: 'view', signInToEdit: true } })
    const r = routes(req)
    for (const name of ['check', 'bench', 'download', 'revisions', 'revision']) expect(r[name]!().status, name).toBe(200)
    for (const name of ['put', 'restore', 'undo', 'redo']) expect(r[name]!(), name).toEqual({ status: 403, body: { error: 'Sign in to edit.' } })
    expect(r.patch!()).toEqual({ status: 404, body: { error: 'not found' } })
    expect(listRevisions(db, b.id)).toHaveLength(2)
  })

  it('a view link reads only; an edit link writes under the visitor\'s name; rename is the owner\'s', () => {
    const b = adaBoard()
    const bob = user('Bob')
    const view = routes({ key: b.linkId, who: bob })
    expect(view.get!()).toMatchObject({ body: { role: 'view', signInToEdit: false } })
    for (const name of ['put', 'patch', 'restore', 'undo', 'redo']) expect(view[name]!(), name).toEqual({ status: 404, body: { error: 'not found' } })
    for (const name of ['get', 'check', 'download', 'revisions', 'revision']) expect(view[name]!().status, name).toBe(200)

    db.update(boards).set({ visibility: 'edit' }).where(eq(boards.id, b.id)).run()
    const edit = routes({ key: b.linkId, who: bob })
    expect(edit.put!()).toEqual({ status: 200, body: { revision: 3 } })
    expect(listRevisions(db, b.id)[0]).toMatchObject({ n: 3, author: 'Bob', how: 'api' })
    expect(edit.patch!()).toEqual({ status: 404, body: { error: 'not found' } })
    expect(api.renameBoard(db, { key: b.linkId, who: b.owner }, JSON.stringify({ name: 'X' })).status).toBe(404)
    expect(api.renameBoard(db, { key: b.id, who: b.owner }, JSON.stringify({ name: 'X' })).status).toBe(200)
  })

  it('edit-link PUT can\'t rename: the board keeps the owner\'s name, the rest is saved', () => {
    const b = adaBoard({ visibility: 'edit' })
    const bob = user('Bob')
    const moved = { ...fixture, name: 'Renamed by Bob', trails: fixture.trails.slice(1) }
    expect(api.putBoard(db, { key: b.linkId, who: bob }, JSON.stringify({ board: moved }))).toEqual({ status: 200, body: { revision: 3 } })
    expect(getBoardRow(db, b.id)!.name).toBe('B')
    const stored = getBoard(db, b.id)!.board
    expect(stored.name).toBe('B')
    expect(stored.trails).toHaveLength(fixture.trails.length - 1)
    // The owner still renames by PUT.
    expect(api.putBoard(db, { key: b.id, who: b.owner }, JSON.stringify({ board: { ...fixture, name: 'Mine' } })).status).toBe(200)
    expect(getBoardRow(db, b.id)!.name).toBe('Mine')
  })

  it('password link needs unlock, then opens', () => {
    const b = adaBoard({ passwordHash: 'h:secret' })
    const bob = user('Bob')
    for (const [name, call] of Object.entries(routes({ key: b.linkId, who: bob }))) {
      // Rename is owner-only: every refusal there is the plain 404.
      expect(call(), name).toEqual(name === 'patch' ? { status: 404, body: { error: 'not found' } } : { status: 401, body: { password: true } })
    }
    expect(api.getBoardResponse(db, { key: b.linkId, who: bob, unlocked: [unlockEntry(b.linkId, 'h:secret')] })).toMatchObject({ status: 200, body: { id: b.linkId } })
    // The owner by board id never needs it.
    expect(api.getBoardResponse(db, { key: b.id, who: b.owner }).status).toBe(200)
  })

  it('private link is 404 even for the owner by link', () => {
    const b = adaBoard({ visibility: 'private' })
    expect(api.getBoardResponse(db, { key: b.linkId, who: b.owner })).toEqual({ status: 404, body: { error: 'not found' } })
  })

  it('trashed board is 404 by link', () => {
    const b = adaBoard({ trashedAt: Date.now() })
    expect(api.getBoardResponse(db, { key: b.linkId, who: user('Bob') })).toEqual({ status: 404, body: { error: 'not found' } })
    expect(api.getBoardResponse(db, { key: b.id, who: b.owner }).status).toBe(200)
  })

  it('a signed-in non-owner who opens a board by link gets a link_visits row', () => {
    const b = adaBoard()
    const bob = user('Bob')
    vi.useFakeTimers({ now: 1000 })
    try {
      api.getBoardResponse(db, { key: b.linkId, who: bob })
      vi.setSystemTime(5000)
      api.getBoardResponse(db, { key: b.linkId, who: bob })
      api.getBoardResponse(db, { key: b.linkId, who: b.owner })
      api.getBoardResponse(db, { key: b.linkId, who: ANON })
      api.getBoardResponse(db, { key: b.id, who: b.owner })
    } finally {
      vi.useRealTimers()
    }
    expect(db.select().from(linkVisits).all()).toEqual([{ userId: bob.userId, boardId: b.id, linkId: b.linkId, lastOpened: 5000 }])
  })

  it('a revision written by a signed-in user stores their id', () => {
    const b = adaBoard({ visibility: 'edit' })
    const bob = user('Bob')
    const ids = () => db.select({ n: revisions.n, how: revisions.how, authorId: revisions.authorId }).from(revisions)
      .where(eq(revisions.boardId, b.id)).orderBy(revisions.n).all().map(r => [r.n, r.how, r.authorId])
    const req = { key: b.linkId, who: bob }
    expect(api.putBoard(db, req, JSON.stringify({ board: { ...fixture, name: 'Bob' } })).status).toBe(200)
    expect(api.undoBoard(db, req).status).toBe(200)
    expect(api.redoBoard(db, req).status).toBe(200)
    expect(api.restoreRevision(db, req, '1').status).toBe(200)
    expect(api.renameBoard(db, { key: b.id, who: b.owner }, JSON.stringify({ name: 'Z' })).status).toBe(200)
    expect(ids()).toEqual([
      [1, 'import', b.owner.userId], [2, 'api', b.owner.userId], [3, 'api', bob.userId],
      [4, 'undo', bob.userId], [5, 'redo', bob.userId], [6, 'restore', bob.userId], [7, 'api', b.owner.userId]
    ])
    // The local user's are 'local'.
    const local = importFixture()
    api.putBoard(db, own(local), JSON.stringify({ board: fixture }))
    expect(db.select({ authorId: revisions.authorId }).from(revisions).where(eq(revisions.boardId, local)).all()).toEqual([{ authorId: 'local' }, { authorId: 'local' }])
  })

  it('the bench tick key does not tie a link to the board id', () => {
    const b = adaBoard()
    const key = (r: api.ApiResult) => /wirebender:B:([0-9a-f]{12})/.exec(r.body as string)![1]
    const byId = key(api.benchBoard(db, { key: b.id, who: b.owner }, '2026-11-07'))
    const byLink = key(api.benchBoard(db, { key: b.linkId, who: user('Bob') }, '2026-11-07'))
    expect(byLink).not.toBe(byId)
    expect(key(api.benchBoard(db, { key: b.id, who: b.owner }, '2026-11-07'))).toBe(byId)
  })

  it('boards are created and listed for who asks', () => {
    const owner = user('Ada')
    const r = api.createOrImport(db, JSON.stringify({ board: fixture }), 'Ada', owner.userId)
    const id = (r.body as { id: string }).id
    expect(getBoardRow(db, id)!.ownerId).toBe(owner.userId)
    expect((api.listBoardsResponse(db, owner.userId).body as { id: string }[]).map(x => x.id)).toEqual([id])
    expect(api.listBoardsResponse(db, 'local').body).toEqual([])
  })
  /** Bob's "Shared with me" list. */
  const shared = (who: Who & { kind: 'user' }) => {
    const r = api.listBoardsResponse(db, who.userId, 'shared')
    expect(r.status).toBe(200)
    return r.body as { key: string, name: string, owner: string, role: string, lastOpened: number }[]
  }

  it('shared list drops a board whose link was regenerated', () => {
    const b = adaBoard({ visibility: 'edit' })
    const bob = user('Bob')
    api.getBoardResponse(db, { key: b.linkId, who: bob })
    const [row] = shared(bob)
    expect(row).toMatchObject({ key: b.linkId, name: 'B', owner: 'Ada', role: 'edit' })
    expect(Object.keys(row!).sort()).toEqual(['key', 'lastOpened', 'name', 'owner', 'role'])
    expect(JSON.stringify(shared(bob))).not.toContain(b.id)

    expect(regenerateLink(db, { key: b.id, who: b.owner }, 'https://wire.example.org').status).toBe(200)
    // The visit still holds the old link id: it no longer opens, so it is not listed.
    expect(db.select().from(linkVisits).all()).toHaveLength(1)
    expect(shared(bob)).toEqual([])
    // Opening the new link lists it again, under the new key.
    const fresh = getBoardRow(db, b.id)!.linkId
    api.getBoardResponse(db, { key: fresh, who: bob })
    expect(shared(bob).map(x => x.key)).toEqual([fresh])
  })

  it('shared list never shows private boards', () => {
    const b = adaBoard()
    const bob = user('Bob')
    api.getBoardResponse(db, { key: b.linkId, who: bob })
    expect(shared(bob).map(x => [x.key, x.role])).toEqual([[b.linkId, 'view']])
    db.update(boards).set({ visibility: 'private' }).where(eq(boards.id, b.id)).run()
    expect(shared(bob)).toEqual([])
    // Nor trashed boards, nor boards of a deleted account.
    db.update(boards).set({ visibility: 'view' }).where(eq(boards.id, b.id)).run()
    expect(shared(bob)).toHaveLength(1)
    expect(trashBoard(db, { key: b.id, who: b.owner }).status).toBe(200)
    expect(shared(bob)).toEqual([])
    db.update(boards).set({ trashedAt: null }).where(eq(boards.id, b.id)).run()
    expect(shared(bob)).toHaveLength(1)
    expect(deleteAccount(db, b.owner.userId)).toBe(true)
    expect(shared(bob)).toEqual([])
    // The owner's own list is not affected by anyone's visits.
    expect(api.listBoardsResponse(db, b.owner.userId, 'shared').body).toEqual([])
  })

  it('lists are mine, shared or trash; anything else is 422', () => {
    const b = adaBoard({ visibility: 'edit' })
    const mine = api.listBoardsResponse(db, b.owner.userId, 'mine').body as { id: string, visibility: string, hasPassword: boolean }[]
    expect(mine).toMatchObject([{ id: b.id, name: 'B', visibility: 'edit', hasPassword: false }])
    expect(api.listBoardsResponse(db, b.owner.userId, 'trash').body).toEqual([])
    trashBoard(db, { key: b.id, who: b.owner }, 1234)
    expect(api.listBoardsResponse(db, b.owner.userId, 'mine').body).toEqual([])
    expect(api.listBoardsResponse(db, b.owner.userId, 'trash').body).toMatchObject([{ id: b.id, trashedAt: 1234 }])
    expect(api.listBoardsResponse(db, b.owner.userId, 'nope')).toEqual({ status: 422, body: { errors: ['list: must be mine, shared or trash'] } })
  })

  it('thumbnail needs view', () => {
    const b = adaBoard()
    const bob = user('Bob')
    const svg = (r: api.ApiResult) => {
      expect(r.status).toBe(200)
      expect(r.headers).toMatchObject({ 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'private, max-age=60' })
      expect(r.body as string).toMatch(/^<svg[\s\S]*<\/svg>\s*$/)
      // An <img> renders an SVG only with its namespace.
      expect((r.body as string).startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
      // No in-drawing title: it can't be read at thumbnail size.
      expect(r.body as string).not.toContain(': TOP — parts side')
      return r.body as string
    }
    const byOwner = svg(api.thumbnailBoard(db, { key: b.id, who: b.owner }))
    expect(svg(api.thumbnailBoard(db, { key: b.linkId, who: ANON }))).toBe(byOwner)
    expect(svg(api.thumbnailBoard(db, { key: b.linkId, who: bob }))).not.toContain(b.id)
    // No view: the same 404 as an unknown board, or 401 for a password not entered.
    for (const req of [{ key: b.id, who: bob }, { key: b.id, who: ANON }, { key: 'no-such-board', who: bob }]) {
      expect(api.thumbnailBoard(db, req)).toEqual({ status: 404, body: { error: 'not found' } })
    }
    db.update(boards).set({ passwordHash: 'h:x' }).where(eq(boards.id, b.id)).run()
    expect(api.thumbnailBoard(db, { key: b.linkId, who: bob })).toEqual({ status: 401, body: { password: true } })
    db.update(boards).set({ passwordHash: null, visibility: 'private' }).where(eq(boards.id, b.id)).run()
    expect(api.thumbnailBoard(db, { key: b.linkId, who: bob })).toEqual({ status: 404, body: { error: 'not found' } })
    svg(api.thumbnailBoard(db, { key: b.id, who: b.owner }))
  })
})
