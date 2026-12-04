// The Pencil on the parts side of a one-sided board draws a wire link (a laid top wire whose
// ends go through two holes and are soldered underneath), not a trail: a stripboard is built
// with them, and until 0.4.4 the editor refused the click ("no pads on the top side").
import { describe, expect, it } from 'vitest'
import { runCheck } from '~core/check'
import { buildConnectivity } from '~core/connectivity'
import { wireCards } from '~core/bench/cards'
import { presetBoard } from '~core/boardPresets'
import { drawsLink, eraseSegment, linkClick, NO_TOP_TRAIL, pencilClick, type Drawing } from '~core/edit'
import { parseHole } from '~core/holes'
import { parseBoard, type BoardFile, type Side } from '~core/schema'
import { breadboard400, mk } from './helpers'

const H = parseHole
const rows = 'ABCDEFGHIJ'.split('')
const strips = { cols: 20, strips: rows.map(r => ({ from: `${r}1`, to: `${r}20` })) }
const header = (ref: string, at: string, net: string | null) => ({ ref, footprint: 'header-1x1', at, rotation: 0 as const, pins: { 1: net } })
const dip8 = (at: string) => ({ ref: 'U1', footprint: 'dip8', at, rotation: 0 as const, pins: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, null])) })

/** Pencil clicks on `side` in turn; throws on a refusal. */
function clicks(board: BoardFile, side: Side, names: string[]) {
  let b = board
  let d: Drawing | null = null
  for (const n of names) {
    const r = pencilClick(b, side, H(n), d)
    if (!r.ok) throw new Error(r.reason)
    b = r.board
    d = r.drawing
  }
  return { board: b, drawing: d }
}

describe('the Pencil on the parts side of a one-sided board', () => {
  it('draws a wire link on a stripboard: nothing on the first click, the wire on the second, ended on the last hole again', () => {
    const start = mk({ board: strips })
    const one = clicks(start, 'top', ['B5'])
    expect(one.board).toBe(start)
    expect(one.drawing).toEqual({ trailId: 'W1', side: 'top', jumper: true, start: 'B5' })
    const r = clicks(start, 'top', ['B5', 'F5', 'F5'])
    expect(r.drawing).toBeNull()
    expect(r.board.trails).toEqual([])
    expect(r.board.wires).toEqual([{ id: 'W1', kind: 'laid', side: 'top', points: ['B5', 'F5'], bareSegments: [], joints: [] }])
    // The file format already allowed it: a top wire with no joints on a one-sided board.
    expect(parseBoard(JSON.parse(JSON.stringify(r.board))).ok).toBe(true)
  })

  it('works on the stripboard preset and on a one-sided perfboard, with corners', () => {
    const vero = presetBoard('vero-64x95', 'v')!
    expect(clicks(vero, 'top', ['C3', 'H3', 'H3']).board.wires.map(w => w.points)).toEqual([['C3', 'H3']])
    const perf = clicks(mk(), 'top', ['A1', 'A6', 'D6', 'D6'])
    expect(perf.board.wires.map(w => w.points)).toEqual([['A1', 'A6', 'D6']])
    expect(parseBoard(JSON.parse(JSON.stringify(perf.board))).ok).toBe(true)
  })

  it('still draws a trail on the bottom of a one-sided board and on both sides of a two-sided one', () => {
    expect(drawsLink(mk(), 'top')).toBe(true)
    expect(drawsLink(mk(), 'bottom')).toBe(false)
    expect(drawsLink(mk({ board: { type: 'two-sided' } }), 'top')).toBe(false)
    expect(drawsLink(mk({ board: breadboard400() }), 'top')).toBe(false)
    const bottom = clicks(mk({ board: strips }), 'bottom', ['B5', 'F5', 'F5']).board
    expect(bottom.wires).toEqual([])
    expect(bottom.trails.map(t => [t.side, t.points])).toEqual([['bottom', ['B5', 'F5']]])
    const two = clicks(mk({ board: { type: 'two-sided' } }), 'top', ['B5', 'F5', 'F5']).board
    expect(two.wires).toEqual([])
    expect(two.trails.map(t => [t.side, t.points])).toEqual([['top', ['B5', 'F5']]])
  })

  it('never makes a bare trail on a side with no pads, and says what to do instead', () => {
    // No click reaches this any more (a top-side click starts a wire); a trail drawing carried over would.
    const b = mk({ board: strips })
    expect(pencilClick(b, 'top', H('B5'), { trailId: 'T1', side: 'top' })).toEqual({ ok: false, reason: NO_TOP_TRAIL })
    expect(NO_TOP_TRAIL).toContain('A link on the parts side is a wire')
  })

  it('refuses an end where it cannot go: a leg\'s hole, under a body, another wire\'s end, a cut, off the board, a diagonal', () => {
    const b = mk({
      board: strips,
      parts: [dip8('E10')],
      wires: [{ id: 'W7', kind: 'laid', side: 'top', points: ['A2', 'C2'], bareSegments: [], joints: [] }],
      cuts: ['D15']
    })
    const no = (n: string, d: Drawing | null = null) => {
      const r = linkClick(b, H(n), d)
      return r.ok ? 'ok' : r.reason
    }
    expect(no('E10')).toBe('Hole E10 holds U1.1: a wire end needs a hole of its own (click another hole on the same strip).')
    expect(no('F11')).toBe('Hole F11 is under U1')
    expect(no('C2')).toBe('Hole C2 holds an end of wire W7: a wire end needs a hole of its own (click another hole on the same strip).')
    expect(no('D15')).toBe('Hole D15 is cut: a wire end there would be soldered to nothing.')
    expect(no('K1')).toBe('Hole K1 is off the board.')
    expect(no('B6', { trailId: 'W1', side: 'top', jumper: true, start: 'A5' })).toBe('A wire link runs along a row or a column: click a hole in the same row or column.')
    // Without strips the advice is a bottom trail.
    const perf = mk({ parts: [header('J1', 'B2', 'X')] })
    const r = linkClick(perf, H('B2'), null)
    expect(r).toEqual({ ok: false, reason: 'Hole B2 holds J1.1: a wire end needs a hole of its own (click a free hole next to it and join the two with a trail on the bottom).' })
  })

  it('ends on the last hole again even where a new end would be refused', () => {
    const b = clicks(mk({ board: strips }), 'top', ['B5', 'F5'])
    const r = linkClick(b.board, H('F5'), b.drawing)
    expect(r).toMatchObject({ ok: true, drawing: null })
  })
})

describe('a hand-drawn wire link down the chain', () => {
  it('joins the two strips into one group, and their leads into one net', () => {
    const b = mk({ board: strips, parts: [header('J1', 'B2', 'V9'), header('J2', 'F9', 'V9')] })
    const before = buildConnectivity(b)
    expect(before.groupOfLead.get('J1.1')).not.toBe(before.groupOfLead.get('J2.1'))
    expect(runCheck(b).findings.some(f => f.rule === 'openNet')).toBe(true)
    const linked = clicks(b, 'top', ['B5', 'F5', 'F5']).board
    const c = buildConnectivity(linked)
    expect(c.groupOfLead.get('J1.1')).toBe(c.groupOfLead.get('J2.1'))
    const g = c.groups[c.groupOfLead.get('J1.1')!]!
    expect(g.nets).toEqual(['V9'])
    expect(g.conductors.filter(x => x.kind === 'strip').map(x => x.kind === 'strip' && x.id).sort()).toEqual(['B1-B20', 'F1-F20'])
    expect(g.conductors).toContainEqual({ kind: 'wire', id: 'W1' })
    expect(c.netAtHole(H('F5'), 'bottom')).toBe('V9')
    expect(runCheck(linked).findings.some(f => f.rule === 'openNet')).toBe(false)
  })

  it('is a short when the two strips carry different nets', () => {
    const b = mk({ board: strips, parts: [header('J1', 'B2', 'V9'), header('J2', 'F9', 'GND')] })
    expect(runCheck(b).findings.filter(f => f.rule === 'short')).toEqual([])
    const linked = clicks(b, 'top', ['B5', 'F5', 'F5']).board
    const shorts = runCheck(linked).findings.filter(f => f.rule === 'short')
    expect(shorts).toHaveLength(1)
    expect(shorts[0]!.severity).toBe('error')
    expect(shorts[0]!.message).toContain('GND')
    expect(shorts[0]!.message).toContain('V9')
  })

  it('"Pins joined" follows it: a link end in a hole takes that hole off the holes to cut, and erasing it gives the hole back', () => {
    // A DIP-8 at E10: strip E joins pins 1 (E10) and 8 (E13); the free holes between are E11, E12.
    const b = mk({ board: strips, parts: [dip8('E10')] })
    const onE = (x: BoardFile) => runCheck(x).findings.filter(f => f.rule === 'pinsJoined' && f.message.includes('strip E1'))[0]!
    expect(onE(b).holes).toEqual(['E11', 'E12'])
    // E11 and E12 are under the chip: the link's end goes beside it, the cut holes stay.
    const beside = clicks(b, 'top', ['E5', 'B5', 'B5']).board
    expect(onE(beside).holes).toEqual(['E11', 'E12'])
    // An end soldered in E11 (as a file from the API can have it) is not a hole to cut.
    const inside: BoardFile = { ...b, wires: [{ id: 'W1', kind: 'laid', side: 'top', points: ['E11', 'B11'], bareSegments: [], joints: [] }] }
    expect(onE(inside).holes).toEqual(['E12'])
    const erased = eraseSegment(inside, 'top', H('C11'), H('D11'))
    expect(erased.ok && onE(erased.board).holes).toEqual(['E11', 'E12'])
  })

  it('a link between two pins of one chip is the builder\'s own join: the strip rule "Pins joined" does not report it', () => {
    const b = mk({ board: strips, parts: [dip8('E10')], cuts: ['E11', 'F11', 'G11', 'H11'] })
    const joined = (x: BoardFile) => runCheck(x).findings.filter(f => f.rule === 'pinsJoined')
    expect(joined(b)).toEqual([])
    const linked = clicks(b, 'top', ['E5', 'F5', 'F5']).board
    const c = buildConnectivity(linked)
    expect(c.groupOfLead.get('U1.1')).toBe(c.groupOfLead.get('U1.2'))
    expect(joined(linked)).toEqual([])
  })

  it('gets a wire card on the bench sheet: cut length, both ends', () => {
    const linked = clicks(mk({ board: strips }), 'top', ['B5', 'F5', 'F5']).board
    const [card] = wireCards(linked)
    expect(card).toMatchObject({ id: 'W1', kind: 'laid', start: 'B5', end: 'F5' })
    // 4 holes of path (10.16 mm) + two 5 mm end leads + 5 mm spare, rounded up to 5 mm.
    expect(card!.cutMm).toBe(30)
  })
})

describe('Erase on the parts side of a one-sided board', () => {
  const link = (points: string[], side: Side = 'top', kind: 'laid' | 'flying' = 'laid') =>
    ({ id: 'W1', kind, side, points, bareSegments: [] as number[], joints: [] as string[] })
  it('takes the whole link out from any of its segments, and says so when there is none', () => {
    const b = mk({ board: strips, wires: [link(['B5', 'F5', 'F9'])] })
    const r = eraseSegment(b, 'top', H('F6'), H('F7'))
    expect(r.ok && r.board.wires).toEqual([])
    expect(eraseSegment(b, 'top', H('A1'), H('A2'))).toEqual({ ok: false, reason: 'No wire between A1 and A2 on this side.' })
  })
  it('leaves flying wires, bottom wires and a two-sided board\'s wires alone', () => {
    expect(eraseSegment(mk({ wires: [link(['B5', 'F5'], 'top', 'flying')] }), 'top', H('C5'), H('D5')).ok).toBe(false)
    expect(eraseSegment(mk({ wires: [link(['B5', 'F5'], 'bottom')] }), 'bottom', H('C5'), H('D5')).ok).toBe(false)
    expect(eraseSegment(mk({ board: { type: 'two-sided' }, wires: [link(['B5', 'F5'])] }), 'top', H('C5'), H('D5')).ok).toBe(false)
  })
})
