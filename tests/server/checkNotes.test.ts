// GET /api/boards/:key/check (which the MCP `check_board` tool reads) carries the check's own
// notes: a board with parts and not one net does not answer like a clean one.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ADVISORY } from '../../core/advisory'
import { noNetsNote } from '../../core/check'
import type { BoardFile } from '../../core/schema'
import { openDb, type Db } from '../../server/db'
import * as api from '../../server/utils/api'
import type { Who } from '../../server/utils/who'

const fixture = JSON.parse(readFileSync(path.resolve(__dirname, '../fixtures/channel-board-2.json'), 'utf8')) as BoardFile
/** The fixture as someone who placed its parts by hand would have it: no pin on a net. */
const byHand: BoardFile = {
  ...fixture,
  name: 'by hand',
  parts: fixture.parts.map(p => ({ ...p, pins: Object.fromEntries(Object.keys(p.pins).map(k => [k, null])) })),
  trails: [], wires: [], legFolds: [], solderBridges: []
}
const LOCAL: Who = { kind: 'local', userId: 'local', author: 'Local' }

let dir: string
let db: Db
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'wirebender-checknotes-'))
  db = openDb(dir)
})
afterEach(() => {
  db.$client.close()
  rmSync(dir, { recursive: true, force: true })
})

function check(board: BoardFile) {
  const made = api.createOrImport(db, JSON.stringify({ board }), 'Local')
  if (made.status !== 201 && made.status !== 200) throw new Error(JSON.stringify(made.body))
  const r = api.checkBoard(db, { key: (made.body as { id: string }).id, who: LOCAL })
  expect(r.status).toBe(200)
  return r.body as { statsLine: string, notes?: string[], findings: unknown[], advisory: string }
}

describe('the check of a board with parts and no nets', () => {
  it('says in `notes` that the pins need nets, before the findings, the advisory last', () => {
    const body = check(byHand)
    expect(body.statsLine).toMatch(/^0 nets, /)
    expect(body.notes).toEqual([noNetsNote(byHand)])
    expect(body.notes![0]).toMatch(/The pins need nets for the wiring to be checked/)
    const keys = Object.keys(body)
    expect(keys.indexOf('notes')).toBeLessThan(keys.indexOf('findings'))
    expect(keys.at(-1)).toBe('advisory')
    expect(body.advisory).toBe(ADVISORY)
  })
  it('has no such note for a board with nets', () => {
    expect((check(fixture).notes ?? []).some(n => n.startsWith('No pin on this board'))).toBe(false)
  })
})
