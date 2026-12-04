// One rule for a wire link, whoever makes it (review of pull request 16). The Pencil and the Move
// tool refuse exactly what the check calls an ERROR for the wire, and nothing else; what the
// check calls a warning or a caution they allow, and the Findings panel reports. The API's write
// rules (`judgeWrite`) refuse none of these: they hold a write to details the reader would drop
// in silence (pin names, classes), not to the check, which reports the board as written.
//
// Each case below is ONE board: the link is drawn with the Pencil, the same end is set there
// with `moveWireEnd`, the board holding the link is given to `judgeWrite`, and the check reads it.
//
// | case                        | Pencil  | Move    | API     | check                   |
// | end in a leg's hole         | refuses | refuses | accepts | twoInOneHole, error     |
// | end in another wire's end   | refuses | refuses | accepts | twoInOneHole, error     |
// | end on its own start        | refuses | refuses | accepts | twoInOneHole, error     |
// | under a part that sits flat | refuses | refuses | accepts | underBody, error        |
// | end in a cut hole           | allows  | allows  | accepts | onCut, warning          |
// | under a chip / two-lead part| allows  | allows  | accepts | underBody, warning      |
// | both ends on one strip piece| allows  | allows  | accepts | idleLink, caution       |
// | an end soldered to nothing  | allows  | allows  | accepts | looseEnd, warning       |
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { runCheck, type Finding } from '~core/check'
import { eraseSegment, linkClick, pencilClick, type Drawing } from '~core/edit'
import { parseHole } from '~core/holes'
import { moveWire, moveWireEnd } from '~core/move'
import { parseBoard, type BoardFile, type Wire } from '~core/schema'
import { judgeWrite } from '~core/writeRules'
import { axial, breadboard400, mk } from './helpers'

const H = parseHole
const rows = 'ABCDEFGHIJ'.split('')
const strips = { cols: 20, strips: rows.map(r => ({ from: `${r}1`, to: `${r}20` })) }
const dip8 = { ref: 'U1', footprint: 'dip8', at: 'E10', rotation: 0 as const, pins: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, null])) }
const header = (ref: string, at: string, net: string | null = null) => ({ ref, footprint: 'header-1x1', at, rotation: 0 as const, pins: { 1: net } })
const link = (id: string, points: string[]): Wire => ({ id, kind: 'laid', side: 'top', points, bareSegments: [], joints: [] })

/** The Pencil: the holes clicked in turn, the last one twice to end. The refusal, or the board. */
function pencil(board: BoardFile, clicks: string[]): { reason: string } | { board: BoardFile } {
  let b = board
  let d: Drawing | null = null
  for (const n of [...clicks, clicks[clicks.length - 1]!]) {
    const r = pencilClick(b, 'top', H(n), d)
    if (!r.ok) return { reason: r.reason }
    b = r.board
    d = r.drawing
  }
  return { board: b }
}

interface Case {
  name: string
  board: BoardFile
  /** The link as the Pencil draws it; its last hole is the end in question. */
  clicks: string[]
  /** A link beside it for Move: its last end is moved to the end in question. */
  parked: string[]
  refused: RegExp | null
  finding: { rule: Finding['rule'], severity: Finding['severity'], message: RegExp }
}

const CASES: Case[] = [
  {
    name: 'an end in a leg\'s hole',
    board: mk({ board: strips, parts: [dip8] }),
    clicks: ['B10', 'E10'], parked: ['B10', 'D10'],
    refused: /^Hole E10 holds U1\.1: a wire end needs a hole of its own \(use another hole on the same strip\)\./,
    finding: { rule: 'twoInOneHole', severity: 'error', message: /^Two in one hole: U1\.1 and wire W1 end share E10$/ }
  },
  {
    name: 'an end in another wire\'s end hole',
    board: mk({ board: strips, wires: [link('W7', ['F5', 'H5'])] }),
    clicks: ['B5', 'F5'], parked: ['B5', 'E5'],
    refused: /^Hole F5 holds an end of wire W7: a wire end needs a hole of its own \(use another hole on the same strip\)\./,
    finding: { rule: 'twoInOneHole', severity: 'error', message: /^Two in one hole: wire W7 end and wire W1 end share F5$/ }
  },
  {
    name: 'an end on its own start',
    board: mk({ board: strips }),
    clicks: ['B5', 'F5', 'F9', 'B9', 'B5'], parked: ['B5', 'F5', 'F9', 'B9', 'B8'],
    refused: /^A wire link can't come back to B5, where it starts: its two ends are two different holes\.$|^Both ends of wire W1 would be in B5\.$/,
    finding: { rule: 'twoInOneHole', severity: 'error', message: /^Two in one hole: both ends of wire W1 are in B5$/ }
  },
  {
    name: 'an end under a part that sits flat on the board',
    board: mk({ board: strips, parts: [{ ref: 'J1', footprint: 'terminal-2p-508', at: 'C3', rotation: 0, pins: { 1: null, 2: null } }] }),
    clicks: ['A4', 'C4'], parked: ['A4', 'B4'],
    refused: /^Hole C4 is under J1, which sits flat on the board: a wire has no room there\. Go round J1\.$/,
    finding: { rule: 'underBody', severity: 'error', message: /^Under a body: wire W1 end at C4 is under the body of J1$/ }
  },
  {
    name: 'an end in a cut hole',
    board: mk({ board: strips, cuts: ['F10'], parts: [header('J1', 'F3', 'A'), header('J2', 'F15', 'B'), header('J3', 'D3', 'A')] }),
    clicks: ['D10', 'F10'], parked: ['D10', 'E10'],
    refused: null,
    finding: { rule: 'onCut', severity: 'warning', message: /^In a cut hole: wire W1 at F10, where the copper is cut away: there is nothing to solder it to$/ }
  },
  {
    name: 'an end under a chip (between its rows)',
    board: mk({ board: strips, parts: [dip8] }),
    clicks: ['B11', 'F11'], parked: ['B11', 'D11'],
    refused: null,
    finding: { rule: 'underBody', severity: 'warning', message: /^Under a body: wire W1 end at F11 is under the body of U1\. A wire fits there only if U1 stands clear of the board \(in a socket, or raised on its legs\)$/ }
  },
  {
    name: 'both ends on one piece of strip',
    board: mk({ board: strips }),
    clicks: ['B5', 'D5', 'D9', 'B9'], parked: ['B5', 'D5', 'D9', 'C9'],
    refused: null,
    finding: { rule: 'idleLink', severity: 'caution', message: /^Link not needed: both ends of wire W1 \(B5 and B9\) are on strip B1–B20$/ }
  },
  {
    name: 'an end soldered to nothing (a one-sided perfboard)',
    board: mk({ parts: [header('J1', 'B2', 'A')], trails: [{ id: 'T1', side: 'bottom', points: ['B2', 'B5'], joints: [] }] }),
    clicks: ['B5', 'F5'], parked: ['B5', 'E5'],
    refused: null,
    finding: { rule: 'looseEnd', severity: 'warning', message: /^Loose end: wire W1 ends at F5, where there is no strip, lead, trail or bridge to solder it to$/ }
  }
]

describe('a wire link: the Pencil, the Move tool, the write rules and the check agree', () => {
  for (const c of CASES) {
    it(c.name, () => {
      const end = c.clicks[c.clicks.length - 1]!
      // The board with the link on it, as a file or an assistant can write it.
      const written: BoardFile = { ...c.board, wires: [...c.board.wires, link('W1', c.clicks)] }
      expect(parseBoard(JSON.parse(JSON.stringify(written))).ok, 'the format takes it').toBe(true)

      // The check: the agreed rule at the agreed level for this link's end (and for nothing
      // of this link at another level: a link into a chip also lies under it on the way).
      const found = runCheck(written).findings.filter(f => f.rule === c.finding.rule && f.message.includes('W1'))
      expect(found.filter(f => c.finding.message.test(f.message)).map(f => f.message), `check: ${found.map(f => f.message).join(' | ')}`).toHaveLength(1)
      expect(found.every(f => f.severity === c.finding.severity)).toBe(true)

      // The API's write rules: never refused for this (the check reports it).
      expect(judgeWrite(written), 'judgeWrite').toEqual({ refused: [], kept: [] })
      expect(judgeWrite(written, c.board).refused).toEqual([])

      // The Pencil and the Move tool: refuse exactly the check's errors.
      const drawn = pencil(c.board, c.clicks)
      const parked: BoardFile = { ...c.board, wires: [...c.board.wires, link('W1', c.parked)] }
      const moved = moveWireEnd(parked, 'W1', 'last', H(end), 'row-first')
      if (c.refused) {
        expect(c.finding.severity).toBe('error')
        expect('reason' in drawn && drawn.reason, 'Pencil').toMatch(c.refused)
        expect(moved.reason, 'Move').toMatch(c.refused)
      } else {
        expect(c.finding.severity).not.toBe('error')
        expect('board' in drawn && drawn.board.wires.find(w => w.id === 'W1')?.points, 'Pencil').toEqual(c.clicks)
        expect(moved.reason, 'Move').toBeNull()
        expect(moved.board.wires.find(w => w.id === 'W1')!.points.at(-1)).toBe(end)
        // What the Pencil drew is the board that was checked above.
        expect('board' in drawn && runCheck(drawn.board).findings.some(f => f.rule === c.finding.rule && f.message.includes('W1'))).toBe(true)
      }
    })
  }

  it('the whole wire moved onto a leg\'s hole or under a flat part is refused too; one that keeps its holes is not', () => {
    const b = mk({ board: strips, parts: [dip8, { ref: 'J1', footprint: 'terminal-2p-508', at: 'B15', rotation: 0, pins: { 1: null, 2: null } }], wires: [link('W1', ['A5', 'C5'])] })
    expect(moveWire(b, 'W1', { from: H('C5'), to: H('E10'), turns: 0 }).reason).toMatch(/^Hole E10 holds U1\.1/)
    expect(moveWire(b, 'W1', { from: H('C5'), to: H('C16'), turns: 0 }).reason).toMatch(/is under J1, which sits flat on the board/)
    expect(moveWire(b, 'W1', { from: H('C5'), to: H('D6'), turns: 0 }).reason).toBeNull()
  })
})

describe('corners and ends are judged by their own rules', () => {
  it('a corner is not in its hole: it may be a cut hole, a leg\'s hole, another wire\'s end, a hole under a chip', () => {
    const b = mk({ board: strips, parts: [dip8], cuts: ['D5'], wires: [link('W7', ['B14', 'C14'])] })
    const ok = (clicks: string[]) => {
      const r = pencil(b, clicks)
      return 'board' in r ? r.board.wires.find(w => w.id === 'W1')!.points : r.reason
    }
    // The reviewer's case: D5, D10, F10 with a cut on the way and at the corner.
    expect(ok(['B5', 'D5', 'D8'])).toEqual(['B5', 'D5', 'D8'])
    expect(ok(['B10', 'E10', 'E7'])).toEqual(['B10', 'E10', 'E7'])
    expect(ok(['B12', 'B14', 'A14'])).toEqual(['B12', 'B14', 'A14'])
    expect(ok(['C11', 'F11', 'F16'])).toEqual(['C11', 'F11', 'F16'])
    // The check then reads the wire as drawn: nothing for a corner over a cut or a leg.
    const drawn = pencil(b, ['B5', 'D5', 'D8'])
    expect('board' in drawn && runCheck(drawn.board).findings.filter(f => f.message.includes('W1') && f.rule !== 'idleLink')).toEqual([])
  })
  it('the start is an end: a leg\'s hole or another wire\'s end is refused at the first click', () => {
    const b = mk({ board: strips, parts: [dip8], wires: [link('W7', ['B14', 'C14'])] })
    expect(linkClick(b, H('E10'), null)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Hole E10 holds U1\.1/) })
    expect(linkClick(b, H('C14'), null)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Hole C14 holds an end of wire W7/) })
  })
  it('no part of the wire goes under a part that sits flat: not a corner, not the way to the next hole', () => {
    const b = mk({ board: strips, parts: [{ ref: 'J1', footprint: 'terminal-2p-508', at: 'C3', rotation: 0, pins: { 1: null, 2: null } }] })
    expect(pencil(b, ['H4', 'C4', 'C9'])).toEqual({ reason: 'Hole D4 is under J1, which sits flat on the board: a wire has no room there. Go round J1.' })
    expect(pencil(b, ['H4', 'A4'])).toEqual({ reason: 'Hole D4 is under J1, which sits flat on the board: a wire has no room there. Go round J1.' })
    expect('board' in pencil(b, ['H4', 'H9', 'A9'])).toBe(true)
  })
  it('a link never passes a hole twice, so its ends are two holes (review: B5,F5,F9,B9,B5 was stored)', () => {
    const b = mk({ board: strips })
    expect(pencil(b, ['B5', 'F5', 'F9', 'B9', 'B5'])).toEqual({ reason: 'A wire link can\'t come back to B5, where it starts: its two ends are two different holes.' })
    expect(pencil(b, ['B5', 'F5', 'C5'])).toEqual({ reason: 'A wire link can\'t pass E5 twice: end it, or take another way.' })
    expect(pencil(b, ['B5', 'F5', 'F9', 'D9', 'D3'])).toEqual({ reason: 'A wire link can\'t pass D5 twice: end it, or take another way.' })
    // A breadboard's jumper is not held to it (unchanged).
    const bb = mk({ board: breadboard400() })
    let d: Drawing | null = null
    let board = bb
    for (const n of ['D3', 'D9', 'D5']) {
      const r = pencilClick(board, 'top', H(n), d)
      expect(r.ok).toBe(false) // the Pencil itself: jumpers are the Jumper tool's
      void r
    }
    for (const n of ['D3', 'D9', 'D5']) {
      const r = linkClick(board, H(n), d)
      if (!r.ok) throw new Error(r.reason)
      board = r.board
      d = r.drawing
    }
    expect(board.wires[0]!.points).toEqual(['D3', 'D9', 'D5'])
  })
})

describe('the check on wires nobody could build, or that do nothing', () => {
  const of = (b: BoardFile, rule: Finding['rule']) => runCheck(b).findings.filter(f => f.rule === rule)
  it('two wire ends in one hole, as an assistant can write them: an error', () => {
    const b = mk({ board: strips, wires: [link('W1', ['B5', 'F5']), link('W2', ['F5', 'H5'])] })
    const f = of(b, 'twoInOneHole')
    expect(f).toEqual([{ rule: 'twoInOneHole', severity: 'error', holes: ['F5'], message: 'Two in one hole: wire W1 end and wire W2 end share F5' }])
  })
  it('a wire whose two ends are the same hole: an error (the format takes it, as it takes a trail of one point)', () => {
    const b = mk({ board: strips, wires: [link('W1', ['B5', 'F5', 'F9', 'B9', 'B5'])] })
    expect(of(b, 'twoInOneHole')).toEqual([{ rule: 'twoInOneHole', severity: 'error', holes: ['B5'], message: 'Two in one hole: both ends of wire W1 are in B5' }])
    expect(of(b, 'idleLink')).toEqual([])
    expect(of(b, 'looseEnd')).toEqual([])
  })
  it('a lead and a wire end, and two leads, are reported as before', () => {
    const b = mk({ board: strips, parts: [header('J1', 'F5')], wires: [link('W1', ['B5', 'F5'])] })
    expect(of(b, 'twoInOneHole').map(f => f.message)).toEqual(['Two in one hole: J1.1 and wire W1 end share F5'])
  })
  it('"Link not needed": both ends on one piece of strip; not once a cut is between them', () => {
    const b = mk({ board: strips, wires: [link('W1', ['B5', 'B9'])] })
    expect(of(b, 'idleLink')).toEqual([{ rule: 'idleLink', severity: 'caution', holes: ['B5', 'B9'], message: 'Link not needed: both ends of wire W1 (B5 and B9) are on strip B1–B20' }])
    expect(of({ ...b, cuts: ['B7'] }, 'idleLink')).toEqual([])
  })
  it('"Link not needed": the ends are joined through the rest of the wiring (a second link beside the first)', () => {
    const b = mk({ board: strips, wires: [link('W1', ['B5', 'F5']), link('W2', ['B9', 'F9'])] })
    expect(of(b, 'idleLink').map(f => f.message)).toEqual([
      'Link not needed: the ends of wire W1 (B5 and F5) are already joined without it',
      'Link not needed: the ends of wire W2 (B9 and F9) are already joined without it'
    ])
    const one = eraseSegment(b, 'top', H('C9'), H('D9'))
    expect(one.ok && of(one.board, 'idleLink')).toEqual([])
  })
  it('"Link longer than needed": a wire that runs back over itself', () => {
    const b = mk({ board: strips, wires: [link('W1', ['B5', 'F5', 'C5'])] })
    expect(of(b, 'idleLink')).toEqual([{
      rule: 'idleLink', severity: 'caution', holes: ['F5', 'E5'],
      message: 'Link longer than needed: wire W1 runs back over itself between F5 and E5; a shorter wire from B5 to C5 joins the same holes'
    }])
  })
  it('"Loose end": on a perfboard an end with nothing soldered there; both ends, one finding', () => {
    const both = mk({ wires: [link('W1', ['B5', 'F5'])] })
    expect(of(both, 'looseEnd')).toEqual([{
      rule: 'looseEnd', severity: 'warning', holes: ['B5', 'F5'],
      message: 'Loose ends: wire W1 joins nothing: neither B5 nor F5 has a strip, a lead, a trail or a bridge to solder it to'
    }])
    // A bottom trail ending at each end: the link is wired in, and says nothing.
    const wired = mk({
      parts: [axial('R1', 'B2', 'B4', 'A'), axial('R2', 'F7', 'F9', 'A')],
      trails: [{ id: 'T1', side: 'bottom', points: ['B4', 'B5'], joints: [] }, { id: 'T2', side: 'bottom', points: ['F5', 'F7'], joints: [] }],
      wires: [link('W1', ['B5', 'F5'])]
    })
    expect(runCheck(wired).findings.filter(f => f.message.includes('W1'))).toEqual([])
  })
  it('a wire with a bare stretch or a joint, and a breadboard\'s jumper, are not read by these rules', () => {
    const bare = mk({ board: { type: 'two-sided' }, wires: [{ ...link('W1', ['B5', 'F5']), side: 'bottom', bareSegments: [0] }] })
    expect([...of(bare, 'idleLink'), ...of(bare, 'looseEnd')]).toEqual([])
    const bb = mk({ board: breadboard400(), wires: [link('W1', ['D3', 'G3'])] })
    expect([...of(bb, 'idleLink'), ...of(bb, 'looseEnd')]).toEqual([])
  })
  it('a wire under a part: a warning under a chip or a part on two leads, an error under one that sits flat; a lead or a trail there is an error as before', () => {
    const under = (b: BoardFile) => of(b, 'underBody').map(f => [f.severity, f.message])
    expect(under(mk({ board: strips, parts: [dip8], wires: [link('W1', ['B11', 'I11'])] }))).toEqual(
      ['E11', 'F11', 'G11', 'H11'].map(n => ['warning', `Under a body: wire W1 at ${n} is under the body of U1. A wire fits there only if U1 stands clear of the board (in a socket, or raised on its legs)`]))
    expect(under(mk({ parts: [axial('R1', 'C2', 'C6', null)], wires: [link('W1', ['A4', 'H4'])] }))).toEqual(
      [['warning', 'Under a body: wire W1 at C4 is under the body of R1. A wire fits there only if R1 stands clear of the board (in a socket, or raised on its legs)']])
    expect(under(mk({ board: { type: 'two-sided' }, parts: [axial('R1', 'C2', 'C6', null)], trails: [{ id: 'T1', side: 'top', points: ['A4', 'H4'], joints: [] }] })))
      .toEqual([['error', 'Under a body: trail T1 at C4 is under the body of R1']])
  })
})

describe('no board that was clean gains a finding', () => {
  const NEW: Finding['rule'][] = ['idleLink', 'looseEnd']
  it('the fixture and the data board: none of the new findings, no wire called "two in one hole", no "under a body" changed', () => {
    for (const file of ['tests/fixtures/channel-board-2.json', ...readdirSync('data').filter(f => f.endsWith('.wirebender.json')).map(f => `data/${f}`)]) {
      const parsed = parseBoard(JSON.parse(readFileSync(file, 'utf8')))
      if (!parsed.ok) throw new Error(`${file}: ${parsed.errors.join('; ')}`)
      const findings = runCheck(parsed.board).findings
      expect(findings.filter(f => NEW.includes(f.rule)), file).toEqual([])
      expect(findings.filter(f => f.rule === 'twoInOneHole' || f.rule === 'underBody'), file).toEqual([])
    }
  })
})
