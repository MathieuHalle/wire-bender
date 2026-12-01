// What the API refuses on a write, and what it does with a board stored before those rules
// (spec 2026-12-01 connector friction); the read-only routes an assistant learns from.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { boardFileSchema, type BoardFile, type Part } from '../../core/schema'
import { openDb, type Db } from '../../server/db'
import * as api from '../../server/utils/api'
import { createBoard, getBoard, listRevisions } from '../../server/utils/boards'
import { openRoom } from '../../server/utils/rooms'
import { mk } from '../core/helpers'

let dir: string
let db: Db
const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-write-rules-'))
  db = openDb(dir)
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

const own = (key: string): api.BoardRequest => ({ key, who: { kind: 'local', userId: 'local', author: 'Local' } })
const all8 = Object.fromEntries(['1', '2', '3', '4', '5', '6', '7', '8'].map(n => [n, null]))
const dip = (ref: string, at: string, pins: Part['pins']): Part => ({ ref, footprint: 'dip8', at, rotation: 0, pins })
const put = (id: string, board: BoardFile, baseRevision?: number) => api.putBoard(db, own(id), JSON.stringify({ board, baseRevision }))
const WRONG = 'parts[0].pins: "VCC" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.'
const LEFT_OUT = 'parts[0].pins: U1 (dip8) leaves out pins 2, 3, 4, 5, 6, 7, 8. Name every pin; use null for a pin that connects to nothing.'

describe('a write with a wrong detail is refused, not stored without it', () => {
  it('create: 422 with the part, the bad value and the valid choices; nothing is made', () => {
    const r = api.createOrImport(db, JSON.stringify({ board: mk({ parts: [dip('U1', 'C3', { 1: 'GND', VCC: 'V9' })] }) }))
    expect(r).toEqual({ status: 422, body: { errors: [WRONG, LEFT_OUT] } })
    expect(api.listBoardsResponse(db).body).toEqual([])
  })

  it('create answers the id and the head', () => {
    const r = api.createOrImport(db, JSON.stringify({ name: 'Strip', cols: 20, rows: 8, type: 'one-sided', copper: 'strips' }))
    expect(r).toEqual({ status: 200, body: { id: expect.any(String), head: 1 } })
  })

  it('replace: 422, the board and its head unchanged; the corrected board goes through with the same base', () => {
    const id = (api.createOrImport(db, JSON.stringify({ name: 'B', cols: 20, rows: 8, type: 'one-sided' })).body as { id: string }).id
    const blank = getBoard(db, id)!.board
    const bad = put(id, { ...blank, parts: [dip('U1', 'C3', { ...all8, VCC: 'V9' })] }, 1)
    expect(bad).toEqual({ status: 422, body: { errors: [WRONG] } })
    expect(getBoard(db, id)).toMatchObject({ head: 1, board: { parts: [] } })
    expect(put(id, { ...blank, parts: [dip('U1', 'C3', { ...all8, 8: 'V9' })] }, 1)).toEqual({ status: 200, body: { revision: 2 } })
  })

  it('replace: a pin off the board, an unknown footprint, a wire off the board and an unknown class each say what is allowed', () => {
    const id = (api.createOrImport(db, JSON.stringify({ name: 'B', cols: 20, rows: 8, type: 'one-sided' })).body as { id: string }).id
    const blank = getBoard(db, id)!.board
    const errors = (board: unknown) => (api.putBoard(db, own(id), JSON.stringify({ board, baseRevision: 1 })).body as { errors: string[] }).errors
    expect(errors({ ...blank, parts: [dip('U1', 'G3', all8)] })[0])
      .toBe('parts[0]: pin 3 of U1 (dip8 at G3, rotation 0) lands on row 9, outside the 20 x 8 board (columns 1 to 20, rows 1 to 8).')
    expect(errors({ ...blank, parts: [{ ...dip('J1', 'A1', { 1: null, 2: null }), footprint: 'terminal-2p' }] }))
      .toEqual(['parts[0].footprint: unknown "terminal-2p" (nearest ids: terminal-2p-508)'])
    expect(errors({ ...blank, parts: [{ ...dip('U1', 'A1', all8), rotation: 45 }] }))
      .toEqual(['parts[0].rotation: must be 0, 90, 180 or 270 (a number; required, also on a two-lead part)'])
    expect(errors({ ...blank, wires: [{ id: 'W1', kind: 'laid', side: 'top', points: ['A1', 'A21'], bareSegments: [], joints: [] }] }))
      .toEqual(['wires[0].points[1]: hole A21 is outside the 20 x 8 board'])
    expect(errors({ ...blank, nets: { GND: { class: 'ground' } } }))
      .toEqual(['nets.GND.class: "ground" is not in netClasses (netClasses is empty: add the class there).'])
    expect(getBoard(db, id)!.head).toBe(1)
  })
})

describe('a board stored before the rules', () => {
  /** As an older server stored it: straight into the database, wrong pin name and all. */
  function oldBoard(): string {
    return createBoard(db, mk({ name: 'Old', parts: [dip('U1', 'C3', { 1: 'GND', VCC: 'V9' })] }), 'import', 'Local').id
  }

  it('still opens, checks (with a warning for the pin) and gives its bench sheet', () => {
    const id = oldBoard()
    expect(api.getBoardResponse(db, own(id))).toMatchObject({ status: 200, body: { head: 1, board: { parts: [{ pins: { 1: 'GND', VCC: 'V9' } }] } } })
    const check = api.checkBoard(db, own(id)).body as { findings: { rule: string, severity: string, message: string }[] }
    expect(check.findings.filter(f => f.rule === 'unknownPin')).toMatchObject([{ severity: 'warning', message: expect.stringMatching(/^Unknown pin: U1 names pin "VCC"/) }])
    expect(api.benchBoard(db, own(id), undefined, 'lr', 'text').status).toBe(200)
  })

  it('edited live in the editor: saved as before, the detail still there', () => {
    const id = oldBoard()
    const room = openRoom(db, id)!
    const n = room.serverWrite({ ...getBoard(db, id)!.board, name: 'Old, renamed' }, { author: 'Ann', how: 'edit' })
    expect(n).toBe(2)
    expect(getBoard(db, id)!.board.parts[0]!.pins).toEqual({ 1: 'GND', VCC: 'V9' })
  })

  it('replaced through the API: what it already had goes through with a warning; a new mistake is refused', () => {
    const id = oldBoard()
    const stored = getBoard(db, id)!.board
    const more = { ...stored, parts: [...stored.parts, dip('U2', 'C7', all8)] }
    const r = put(id, more, 1)
    expect(r).toEqual({ status: 200, body: { revision: 2, warnings: [WRONG, LEFT_OUT] } })
    expect(getBoard(db, id)!.board.parts.map(p => p.ref)).toEqual(['U1', 'U2'])
    const worse = { ...more, parts: [more.parts[0]!, dip('U2', 'C7', { ...all8, OUT: 'x' })] }
    expect(put(id, worse, 2)).toEqual({ status: 422, body: { errors: ['parts[1].pins: "OUT" is not a pin of U2 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.'] } })
    // Corrected, the old part's warnings are gone from the answer.
    expect(put(id, { ...more, parts: [dip('U1', 'C3', { ...all8, 1: 'GND', 8: 'V9' }), more.parts[1]!] }, 2)).toEqual({ status: 200, body: { revision: 3 } })
    expect(listRevisions(db, id).map(r => r.n)).toEqual([3, 2, 1])
  })

  it('a stored dip8 lacks pins 7 and 8: a PUT that adds only pin 7 goes through, warned about pin 8', () => {
    const six = { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null }
    const id = createBoard(db, mk({ name: 'Old', parts: [dip('U1', 'C3', six)] }), 'import', 'Local').id
    const stored = getBoard(db, id)!.board
    expect(put(id, { ...stored, parts: [dip('U1', 'C3', { ...six, 7: 'OUT' })] }, 1)).toEqual({
      status: 200,
      body: { revision: 2, warnings: ['parts[0].pins: U1 (dip8) leaves out pin 8. Name every pin; use null for a pin that connects to nothing.'] }
    })
    expect(put(id, { ...stored, parts: [dip('U1', 'C3', { ...six, 7: 'OUT', 8: null })] }, 2)).toEqual({ status: 200, body: { revision: 3 } })
    // Once whole, leaving a pin out again is refused.
    expect(put(id, { ...stored, parts: [dip('U1', 'C3', { ...six, 7: 'OUT' })] }, 3).status).toBe(422)
  })

  it('undo and restore of such a board are never refused', () => {
    const id = oldBoard()
    put(id, { ...getBoard(db, id)!.board, parts: [] }, 1)
    expect(api.restoreRevision(db, own(id), '1')).toEqual({ status: 200, body: { revision: 3 } })
    expect(api.undoBoard(db, own(id)).status).toBe(200)
    expect(api.redoBoard(db, own(id)).status).toBe(200)
    expect(getBoard(db, id)!.board.parts[0]!.pins).toEqual({ 1: 'GND', VCC: 'V9' })
  })

  it('its downloaded file imports again with lenient (the app\'s button, the CLI); without, the import says why not', () => {
    const id = oldBoard()
    const file = JSON.parse(api.downloadBoard(db, own(id)).body as string) as BoardFile
    expect(api.createOrImport(db, JSON.stringify({ board: file })).status).toBe(422)
    const again = api.createOrImport(db, JSON.stringify({ board: file, lenient: true }))
    expect(again.status).toBe(200)
    expect(getBoard(db, (again.body as { id: string }).id)!.board.parts).toEqual(file.parts)
    // lenient is this one flag, exactly true.
    expect(api.createOrImport(db, JSON.stringify({ board: file, lenient: 'yes' })).status).toBe(422)
  })
})

describe('what an assistant learns from', () => {
  it('GET /api/parts: families, a search, one footprint; 404 with the nearest ids, 422 for a category', () => {
    const all = api.partsResponse({}).body as { families: { family: string }[], rules: string[] }
    expect(all.families.length).toBeGreaterThan(25)
    expect(all).not.toHaveProperty('ok')
    expect((api.partsResponse({ search: '8 pin dip' }).body as { parts: { id: string }[] }).parts.map(p => p.id)).toEqual(['dip8', 'dip8-socket'])
    expect((api.partsResponse({ footprint: 'axial' }).body as { parts: { id: string }[] }).parts.map(p => p.id)).toEqual(['axial'])
    expect(api.partsResponse({ footprint: 'dip9' })).toMatchObject({ status: 404, body: { error: expect.stringMatching(/^footprint: unknown "dip9"; nearest ids: /) } })
    expect(api.partsResponse({ category: 'Widgets' })).toMatchObject({ status: 422, body: { errors: [expect.stringMatching(/^category: must be one of Passives, /)] } })
    // A repeated query key (an array) is no search.
    expect(api.partsResponse({ search: ['a', 'b'] }).status).toBe(200)
  })

  it('GET /api/format: the reference and the example; the JSON Schema only when asked', () => {
    const short = api.formatResponse(false).body as Record<string, unknown>
    expect(Object.keys(short)).toEqual(['format', 'reference', 'fields', 'example', 'exampleNotes', 'advisory'])
    expect(short.fields).toContain('parts[].rotation: 0 | 90 | 180 | 270, required')
    expect(api.createOrImport(db, JSON.stringify({ board: short.example })).status).toBe(200)
    const long = api.formatResponse(true).body as { schema: unknown }
    expect(long.schema).toEqual({ title: 'WireBender board, wirebender/1', ...z.toJSONSchema(boardFileSchema, { io: 'input' }) })
  })

  it('GET .../bench?format=text and json: the same sheet without its drawings; another format is 422', () => {
    const id = (api.createOrImport(db, JSON.stringify({ board: fixture })).body as { id: string }).id
    const text = api.benchBoard(db, own(id), undefined, 'lr', 'text')
    expect(text.headers).toMatchObject({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
    expect(text.body as string).toMatch(/^Bench sheet: Channel board 2 \(revision 1\)\n/)
    expect((text.body as string).endsWith('\nAdvisory only. Check the board with a meter before powering it.\n')).toBe(true)
    expect(text.body as string).not.toContain('<')
    const json = api.benchBoard(db, own(id), undefined, 'lr', 'json')
    expect(json.headers).toBeUndefined()
    expect(json.body).toMatchObject({ name: 'Channel board 2', text: text.body, advisory: 'Advisory only. Check the board with a meter before powering it.' })
    expect(api.benchBoard(db, own(id), undefined, 'lr', 'pdf')).toEqual({ status: 422, body: { errors: ['format: must be html, text or json'] } })
    expect(api.benchBoard(db, own('nope'), undefined, 'lr', 'text').status).toBe(404)
  })

  it('GET .../check: the summary first; a note when no adjacency rule makes every neighbour harmless', () => {
    const id = (api.createOrImport(db, JSON.stringify({ board: mk({ parts: [{ ref: 'R1', footprint: 'axial', at: 'A1', to: 'A4', rotation: 0, pins: { a: 'VCC', b: 'GND' } }] }) })).body as { id: string }).id
    const body = api.checkBoard(db, own(id)).body as { notes: string[] }
    expect(Object.keys(body)).toEqual(['statsLine', 'stats', 'notes', 'findings', 'advisory'])
    expect(body.notes).toEqual([expect.stringMatching(/^No adjacency rule: /)])
    const ruled = (api.createOrImport(db, JSON.stringify({ board: fixture })).body as { id: string }).id
    expect(Object.keys(api.checkBoard(db, own(ruled)).body as object)).toEqual(['statsLine', 'stats', 'findings', 'advisory'])
  })
})
