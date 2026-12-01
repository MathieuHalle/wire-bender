// The over-the-edge finding: a body's real shape against the board's real outline, and a
// tolerance chosen so that ordinary edge placement of every part in the catalogue raises
// nothing (spec 2026-12-01 connector friction).
import { describe, expect, it } from 'vitest'
import { presetBoard } from '~core/boardPresets'
import { holeExists } from '~core/boardShape'
import { runCheck } from '~core/check'
import { EDGE_OVERHANG_TOLERANCE_MM } from '~core/check/placement'
import { FOOTPRINTS, placePart } from '~core/footprints'
import { holeName } from '~core/holes'
import { parseBoard, type BoardFile, type Part } from '~core/schema'
import { mk } from './helpers'

const over = (b: BoardFile) => runCheck(b).findings.filter(f => f.rule === 'overEdge').map(f => f.message)
const two = (ref: string, footprint: string, at: string, to: string): Part => ({ ref, footprint, at, to, rotation: 0, pins: {} })

/** The part on the smallest plain board that holds its pins: every side of it is an edge row. */
function atEveryEdge(id: string, rotation: 0 | 90 | 180 | 270): BoardFile {
  const fp = FOOTPRINTS[id]!
  const O = { col: 100, row: 100 }
  const span = fp.twoLead?.minSpan
  const far = placePart({ ref: 'X1', footprint: id, at: holeName(O), rotation, pins: {}, ...(span ? { to: holeName({ col: O.col + span, row: O.row }) } : {}) })
  const cols = far.pins.map(p => p.hole.col)
  const rows = far.pins.map(p => p.hole.row)
  const at = { col: O.col - Math.min(...cols) + 1, row: O.row - Math.min(...rows) + 1 }
  const part: Part = { ref: 'X1', footprint: id, at: holeName(at), rotation, pins: {}, ...(span ? { to: holeName({ col: at.col + span, row: at.row }) } : {}) }
  return mk({ board: { cols: Math.max(...cols) - Math.min(...cols) + 1, rows: Math.max(...rows) - Math.min(...rows) + 1 }, parts: [part] })
}

describe('overEdge across the catalogue', () => {
  it('the tolerance is 3 mm', () => {
    expect(EDGE_OVERHANG_TOLERANCE_MM).toBe(3)
  })

  it('with its pins in the edge rows, only a part that sticks well out is reported: a new footprint cannot start warning unseen', () => {
    // Every footprint, every rotation, on the board that just holds its pins. What is reported,
    // and by how much at the most (mm past an edge):
    const reported: Record<string, number> = {}
    for (const id of Object.keys(FOOTPRINTS))
      for (const rotation of FOOTPRINTS[id]!.twoLead ? [0] as const : [0, 90, 180, 270] as const)
        for (const m of over(atEveryEdge(id, rotation))) reported[id] = Math.max(reported[id] ?? 0, Number(/reaches ([\d.]+) mm/.exec(m)![1]))
    expect(reported).toEqual({
      // A 10 mm can is 5 mm from its leads' line to its rim.
      'cap-elec-10x16': 3.7, 'cap-elec-10x20': 3.7,
      // A screw terminal with its back (not its wire openings) toward the edge.
      'terminal-2p-508': 3.8, 'terminal-3p-508': 3.8, 'terminal-4p-508': 3.8, 'terminal-5p-508': 3.8, 'terminal-6p-508': 3.8,
      // The Nano's USB end, 5 mm past its last pins; the Wi-Fi module's antenna end.
      'module-nano': 3.8, 'module-nano-socket': 3.8, 'module-esp01': 19.4, 'module-esp01-socket': 19.4
    })
  })

  it('connectors, trimmers and small cans at the edge raise nothing', () => {
    for (const id of ['jst-xh-2p', 'jst-xh-8p', 'trimmer-3362p', 'trimmer-3296w', 'led-5mm', 'cap-elec-8x12', 'to92', 'to220-igo', 'crystal-hc49u', 'relay-srd', 'header-1x40', 'dip40-wide-socket', 'module-pico'])
      for (const rotation of [0, 90, 180, 270] as const) expect(over(atEveryEdge(id, rotation)), `${id} at ${rotation}`).toEqual([])
    // A screw terminal with its wire openings toward the edge it sits at.
    expect(over(mk({ parts: [{ ref: 'J1', footprint: 'terminal-2p-508', at: 'A1', rotation: 0, pins: {} }] }))).toEqual([])
    expect(over(mk({ parts: [{ ref: 'J1', footprint: 'terminal-2p-508', at: 'J1', rotation: 0, pins: {} }] }))).toEqual(['Over the edge: the body of J1 reaches 3.8 mm past the bottom edge of the board'])
  })
})

describe('overEdge on a round board', () => {
  const round = (parts: Part[]) => mk({ board: { cols: 15, rows: 15, shape: { kind: 'round' } }, parts })

  it('a round body is measured as a circle: a 5 mm LED on any two holes of a round board is inside the tolerance', () => {
    // At C3 the body's box has a corner 2.1 mm outside the circle; the LED itself is 0.5 mm out.
    expect(over(round([two('D1', 'led-5mm', 'C3', 'C4')]))).toEqual([])
    const b = round([]).board
    for (let row = 1; row <= 15; row++)
      for (let col = 1; col < 15; col++) {
        if (!holeExists(b, { col, row }) || !holeExists(b, { col: col + 1, row })) continue
        const at = holeName({ col, row })
        expect(over(round([two('D1', 'led-5mm', at, holeName({ col: col + 1, row }))])), at).toEqual([])
        expect(over(round([two('D1', 'led-5mm', holeName({ col: row, row: col }), holeName({ col: row, row: col + 1 }))])), `${at}, turned`).toEqual([])
      }
  })

  it('a round body that truly hangs over the round edge is reported, by its real overhang', () => {
    // A 10 mm can centred between A7 and A9 (the top of the circle): 5 mm of it above its leads.
    expect(over(round([two('C1', 'cap-elec-10x16', 'A7', 'A9')]))).toEqual(['Over the edge: the body of C1 reaches 3.7 mm past the edge of the board'])
    // One row in, it is on the board.
    expect(over(round([two('C1', 'cap-elec-10x16', 'C7', 'C9')]))).toEqual([])
  })

  it('a rectangular body is held to the circle by its corners', () => {
    expect(over(round([{ ref: 'U1', footprint: 'dip8', at: 'F7', rotation: 0, pins: {} }]))).toEqual([])
    expect(over(round([{ ref: 'K1', footprint: 'relay-g5v2', at: 'B2', rotation: 0, pins: {} }]))[0]).toMatch(/^Over the edge: the body of K1 reaches \d+\.\d mm past the edge of the board$/)
  })
})

describe('overEdge on a board with cut corners', () => {
  const cut = (corner: 'chamfer' | 'notch', parts: Part[]) =>
    mk({ board: { cols: 12, rows: 12, shape: { kind: 'corners', corners: { topLeft: { cut: corner, holes: 4 } } } }, parts })

  it('a body beside a notch is on the board; one that reaches into it is not', () => {
    const term = (at: string): Part => ({ ref: 'J1', footprint: 'terminal-3p-508', at, rotation: 0, pins: {} })
    // Row E is the first row left of the notch (rows A to D, columns 1 to 4 are gone).
    expect(over(cut('notch', [term('G1')]))).toEqual([])
    // Its wire side reaches up into the notch by 1.3 mm from row E: let pass, as at any edge.
    expect(over(cut('notch', [term('E1')]))).toEqual([])
    // A 10 mm can on the same row: 3.7 mm into the notch.
    expect(over(cut('notch', [two('C1', 'cap-elec-10x16', 'E1', 'E3')]))).toEqual(['Over the edge: the body of C1 reaches 3.7 mm past the edge of the board'])
    // Right of the notch the same can is on the board.
    expect(over(cut('notch', [two('C1', 'cap-elec-10x16', 'C6', 'C8')]))).toEqual([])
  })

  it('a chamfer is followed along its slope, for a round body as a circle', () => {
    // The corner hole of a 4-hole chamfer's diagonal is D1 / A4; E1-E2 lies just inside it.
    expect(over(cut('chamfer', [two('D1', 'led-5mm', 'E1', 'E2')]))).toEqual([])
    // Where a notch left the 10 mm can 3.7 mm in the air, the slope leaves board under most of it.
    expect(over(cut('chamfer', [two('C1', 'cap-elec-10x16', 'E1', 'E3')]))).toEqual([])
    // Nearer the corner it hangs over the slope itself, by more than over the top edge (1.2 mm).
    const far = over(cut('chamfer', [two('C1', 'cap-elec-10x16', 'B3', 'B5')]))
    expect(far).toHaveLength(1)
    expect(Number(/reaches ([\d.]+) mm past the edge/.exec(far[0]!)![1])).toBeGreaterThan(EDGE_OVERHANG_TOLERANCE_MM)
  })
})

describe('overEdge on a breadboard', () => {
  it('is never reported: a module standing over the end of a breadboard is the usual way', () => {
    const bb = presetBoard('bb-400', 'Proto')!
    const b = parseBoard({ ...bb, parts: [{ ref: 'A1', footprint: 'module-nano', at: 'F15', rotation: 90, pins: {} }] })
    if (!b.ok) throw new Error(b.errors.join('\n'))
    // Turned 90: the USB end (past pin 15) is toward column 1, 3.8 mm past the left edge.
    expect(placePart(b.board.parts[0]!).pins.find(p => p.name === 'D12')!.hole.col).toBe(1)
    expect(over(b.board)).toEqual([])
    // The same placement on a soldered board of that size is reported.
    const soldered = mk({ board: { cols: bb.board.cols, rows: bb.board.rows }, parts: b.board.parts })
    expect(over(soldered)).toEqual(['Over the edge: the body of A1 reaches 3.8 mm past the left edge of the board'])
  })
})
