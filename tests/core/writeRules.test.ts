import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runCheck } from '~core/check'
import { benchModel } from '~core/bench/sheet'
import { benchText } from '~core/bench/text'
import { parseBoard, type BoardFile, type Part } from '~core/schema'
import { judgeWrite, writeProblems } from '~core/writeRules'
import { axial, mk } from './helpers'

const messages = (b: BoardFile) => writeProblems(b).map(p => p.message)
const dip = (pins: Part['pins'], more: Partial<Part> = {}): Part => ({ ref: 'U1', footprint: 'dip8', at: 'C3', rotation: 0, pins, ...more })
const all8 = Object.fromEntries(['1', '2', '3', '4', '5', '6', '7', '8'].map(n => [n, null]))

describe('write rules', () => {
  it('a pin name the footprint does not have names the part and its real pins', () => {
    const b = mk({ parts: [dip({ ...all8, VCC: 'V9', GND: 'GND' })] })
    expect(messages(b)).toEqual([
      'parts[0].pins: "VCC" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.',
      'parts[0].pins: "GND" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.'
    ])
  })

  it('pins left out are listed, with what to write for a pin that connects to nothing', () => {
    const b = mk({ parts: [dip({ 1: 'GND', 8: 'V9' }), axial('R1', 'A1', 'A4', 'x')] })
    expect(messages(b)).toEqual([
      'parts[0].pins: U1 (dip8) leaves out pins 2, 3, 4, 5, 6, 7. Name every pin; use null for a pin that connects to nothing.'
    ])
    expect(messages(mk({ parts: [{ ref: 'R1', footprint: 'axial', at: 'A1', to: 'A4', rotation: 0, pins: { a: 'x' } }] }))).toEqual([
      'parts[0].pins: R1 (axial) leaves out pin b. Name every pin; use null for a pin that connects to nothing.'
    ])
  })

  it('a role for a pin that does not exist', () => {
    const b = mk({ parts: [dip(all8, { roles: { OUT: 'out' } })] })
    expect(messages(b)).toEqual(['parts[0].roles: "OUT" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.'])
  })

  it('a pin outside the grid says which pin, where the part is and how large the board is', () => {
    const b = mk({ board: { cols: 20, rows: 8 }, parts: [
      { ref: 'J1', footprint: 'header-1x3', at: 'A19', rotation: 0, pins: { 1: null, 2: null, 3: null } },
      { ref: 'J2', footprint: 'header-1x2', at: 'C1', rotation: 180, pins: { 1: null, 2: null } },
      dip(all8, { at: 'G3' })
    ] })
    expect(messages(b)).toEqual([
      'parts[0]: pin 3 of J1 (header-1x3 at A19, rotation 0) lands on column 21, outside the 20 x 8 board (columns 1 to 20, rows 1 to 8).',
      'parts[1]: pin 2 of J2 (header-1x2 at C1, rotation 180) lands on column 0, outside the 20 x 8 board (columns 1 to 20, rows 1 to 8).',
      ...['3', '4', '5', '6'].map(n => `parts[2]: pin ${n} of U1 (dip8 at G3, rotation 0) lands on row ${n === '3' || n === '6' ? 9 : 10}, outside the 20 x 8 board (columns 1 to 20, rows 1 to 8).`)
    ])
  })

  it('a class that netClasses does not hold, on a net or in a rule', () => {
    const b = mk({
      netClasses: { power: {}, signal: {} }, nets: { GND: { class: 'ground' }, V: { class: 'power' } },
      rules: { keepAway: [{ a: 'power', b: 'logic', holes: 1 }], adjacency: [{ classes: ['power', 'ground'], level: 'supply' }] }
    })
    expect(messages(b)).toEqual([
      'nets.GND.class: "ground" is not in netClasses (netClasses has power, signal).',
      'rules.keepAway[0].b: "logic" is not in netClasses (netClasses has power, signal).',
      'rules.adjacency[0].classes[1]: "ground" is not in netClasses (netClasses has power, signal).'
    ])
    expect(messages(mk({ nets: { GND: { class: 'ground' } } }))).toEqual(['nets.GND.class: "ground" is not in netClasses (netClasses is empty: add the class there).'])
  })

  it('the boards of the repository have no problem', () => {
    for (const f of ['tests/fixtures/channel-board-2.json', 'docs/format/examples/minimal.wirebender.json', 'docs/format/examples/channel-board-2.wirebender.json']) {
      const r = parseBoard(JSON.parse(readFileSync(path.resolve(__dirname, '../..', f), 'utf8')))
      if (!r.ok) throw new Error(r.errors.join('\n'))
      expect(writeProblems(r.board), f).toEqual([])
    }
  })

  it('parseBoard still reads a board with these problems: reading stays lenient', () => {
    expect(() => mk({ parts: [dip({ VCC: 'V9' })], nets: { GND: { class: 'ground' } } })).not.toThrow()
  })

  it('a write over a stored board: what it already had is kept, what is new is refused', () => {
    const old = mk({ parts: [dip({ 1: 'GND', VCC: 'V9' })] })
    // The same board again, a part added, a part moved in the list: nothing new.
    expect(judgeWrite(old, old).refused).toEqual([])
    expect(judgeWrite(old, old).kept).toHaveLength(2)
    const more = mk({ parts: [axial('R1', 'A1', 'A4', 'x', 'y'), ...old.parts] })
    expect(judgeWrite(more, old)).toMatchObject({ refused: [] })
    expect(judgeWrite(more, old).kept[0]).toMatch(/^parts\[1\]\.pins: "VCC"/)
    // A new wrong name on the old part, and a new part with one: refused, the old ones not repeated.
    const worse = mk({ parts: [dip({ 1: 'GND', VCC: 'V9', OUT: 'x' }), { ...dip({ ...all8, Q: 'x' }), ref: 'U2', at: 'C7' }] })
    expect(judgeWrite(worse, old).refused).toEqual([
      'parts[0].pins: "OUT" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.',
      'parts[1].pins: "Q" is not a pin of U2 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.'
    ])
    // Without a stored board (a new one) everything is refused.
    expect(judgeWrite(old, undefined).kept).toEqual([])
    expect(judgeWrite(old).refused).toHaveLength(2)
  })

  it('a partial fix is let through: each pin left out is its own stored problem, so a board can only get better', () => {
    const six = { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null }
    const old = mk({ parts: [dip(six)] })
    expect(writeProblems(old)).toEqual([{
      keys: ['missing|U1|dip8|7', 'missing|U1|dip8|8'],
      message: 'parts[0].pins: U1 (dip8) leaves out pins 7, 8. Name every pin; use null for a pin that connects to nothing.'
    }])
    // Pin 7 named, pin 8 still left out: nothing new, and the warning names only what is left.
    const better = mk({ parts: [dip({ ...six, 7: 'x' })] })
    expect(judgeWrite(better, old)).toEqual({
      refused: [],
      kept: ['parts[0].pins: U1 (dip8) leaves out pin 8. Name every pin; use null for a pin that connects to nothing.']
    })
    // Leaving out one more than before is new: only that pin is refused, the old ones are kept.
    const worse = mk({ parts: [dip({ 1: null, 2: null, 3: null, 4: null, 5: null })] })
    expect(judgeWrite(worse, old)).toEqual({
      refused: ['parts[0].pins: U1 (dip8) leaves out pin 6. Name every pin; use null for a pin that connects to nothing.'],
      kept: ['parts[0].pins: U1 (dip8) leaves out pins 7, 8. Name every pin; use null for a pin that connects to nothing.']
    })
    // Moving the part or renaming the net on its unknown pin leaves the same stored problem, and
    // a problem of another kind on the same part is still new.
    const vcc = mk({ parts: [dip({ ...all8, VCC: 'V9' })] })
    expect(judgeWrite(mk({ parts: [dip({ ...all8, VCC: 'V5' }, { at: 'E5' })] }), vcc).refused).toEqual([])
    const moved = judgeWrite(mk({ parts: [dip({ ...all8, VCC: 'V9' }, { at: 'H9' })] }), vcc)
    expect(moved.refused).toHaveLength(5)
    expect(moved.refused[0]).toBe('parts[0]: pin 4 of U1 (dip8 at H9, rotation 0) lands on row 11, outside the 10 x 10 board (columns 1 to 10, rows 1 to 10).')
    expect(moved.kept).toEqual(['parts[0].pins: "VCC" is not a pin of U1 (dip8). Its pins are 1, 2, 3, 4, 5, 6, 7, 8.'])
  })
})

describe('check rules for what a write would refuse, and for bodies and spans', () => {
  const rule = (b: BoardFile, id: string) => runCheck(b).findings.filter(f => f.rule === id)

  it('unknownPin: a stored board with a pin name its footprint lacks gets a warning', () => {
    const f = rule(mk({ parts: [dip({ ...all8, VCC: 'V9', GND: 'G' })] }), 'unknownPin')
    expect(f).toEqual([{
      rule: 'unknownPin', severity: 'warning', holes: ['C3', 'D3', 'E3', 'F3', 'F6', 'E6', 'D6', 'C6'],
      message: 'Unknown pin: U1 names pins "VCC" and "GND", which DIP-8 does not have (its pins are 1, 2, 3, 4, 5, 6, 7, 8); they connect to nothing'
    }])
    expect(rule(mk({ parts: [dip(all8)] }), 'unknownPin')).toEqual([])
  })

  it('overEdge: a screw terminal with its body past the left edge; its wire side at the edge passes', () => {
    const term = (rotation: 0 | 90 | 180 | 270, at: string): Part => ({ ref: 'J1', footprint: 'terminal-2p-508', at, rotation, pins: { 1: null, 2: null } })
    // Rotation 90: the pins run down column 1 and the body's deep side is toward the left.
    const off = rule(mk({ parts: [term(90, 'B1')] }), 'overEdge')
    expect(off).toEqual([{ rule: 'overEdge', severity: 'warning', holes: ['B1', 'D1'], message: 'Over the edge: the body of J1 reaches 3.8 mm past the left edge of the board' }])
    // Rotation 270: the wire side is toward the left, 1.3 mm past the edge: let pass.
    expect(rule(mk({ parts: [term(270, 'D1')] }), 'overEdge')).toEqual([])
    expect(rule(mk({ parts: [term(0, 'A1')] }), 'overEdge')).toEqual([])
  })

  it('overEdge: a 5 mm LED in the edge row passes, a 10 mm can does not; each edge is named', () => {
    const two = (ref: string, footprint: string, at: string, to: string): Part => ({ ref, footprint, at, to, rotation: 0, pins: { a: null, b: null } })
    expect(rule(mk({ parts: [two('D1', 'led-5mm', 'A1', 'A2')] }), 'overEdge')).toEqual([])
    expect(rule(mk({ parts: [two('C1', 'cap-elec-10x16', 'A4', 'A6'), two('C2', 'cap-elec-10x16', 'J4', 'J6'), two('C3', 'cap-elec-10x16', 'D10', 'F10'), two('C4', 'cap-elec-10x16', 'D1', 'F1')] }), 'overEdge').map(f => f.message).sort()).toEqual([
      'Over the edge: the body of C1 reaches 3.7 mm past the top edge of the board',
      'Over the edge: the body of C2 reaches 3.7 mm past the bottom edge of the board',
      'Over the edge: the body of C3 reaches 3.7 mm past the right edge of the board',
      'Over the edge: the body of C4 reaches 3.7 mm past the left edge of the board'
    ])
  })

  it('leadSpan: a lying resistor one hole long, an LED three holes long, a diagonal part; standing parts pass', () => {
    const b = mk({ parts: [
      axial('R1', 'A1', 'A2', null), axial('R2', 'C1', 'C4', null), { ...axial('R3', 'E1', 'E2', null), standing: true },
      { ref: 'D1', footprint: 'led-5mm', at: 'G1', to: 'G4', rotation: 0, pins: { a: null, b: null } },
      axial('R4', 'H6', 'J9', null)
    ] })
    expect(rule(b, 'leadSpan').map(f => [f.severity, f.message])).toEqual([
      ['caution', 'Span: the leads of R1 are 1 hole apart; Axial (resistor, diode) needs 3 to 6 (or set "standing")'],
      ['caution', 'Span: the leads of D1 are 3 holes apart; LED 5 mm needs 1'],
      ['caution', 'Span: the leads of R4 (H6, J9) are not on one row or one column']
    ])
  })
})

describe('the bench sheet as text', () => {
  it('lists cuts, placement, wires and the meter tests, and ends with the advisory line', () => {
    const b = mk({
      board: { cols: 12, rows: 4, strips: ['A', 'B', 'C', 'D'].map(r => ({ from: `${r}1`, to: `${r}12` })) },
      netClasses: { supply: {}, ground: {} }, nets: { VCC: { class: 'supply' }, GND: { class: 'ground' } },
      rules: { keepAway: [], adjacency: [{ classes: ['supply', 'ground'], level: 'supply' }] },
      parts: [
        { ref: 'J1', footprint: 'header-1x2', at: 'A1', rotation: 90, label: 'Power in', pins: { 1: 'VCC', 2: 'GND' } },
        { ...axial('R1', 'C3', 'C6', 'VCC', 'LED_A'), value: '470R' },
        { ref: 'D1', footprint: 'led-5mm', at: 'C9', to: 'B9', rotation: 0, pins: { a: 'LED_A', b: 'GND' } }
      ],
      wires: [{ id: 'W1', kind: 'laid', side: 'top', points: ['A2', 'C2'], color: 'red', bareSegments: [], joints: [] }],
      cuts: ['C5']
    })
    const text = benchText(benchModel(b))
    expect(text.split('\n')).toEqual([
      'Bench sheet: test (revision 0)',
      expect.stringMatching(/^Check: 0 errors, 0 warnings, \d+ cautions$/),
      '',
      'CUT THE STRIPS (1; before placing anything, on the copper side; check each with the meter: no beep across it)',
      '  C5 (strip C1–C12)',
      '',
      'PARTS PLACEMENT (lowest parts first; holes are pin:hole)',
      '  1. R1: Axial (resistor, diode), 470R. Holes a:C3 b:C6. Orientation: either way. lying, 2.5 mm high',
      '  2. J1: Power in. Holes 1:A1 2:B1. Orientation: pin 1 at A1. upright, 8.5 mm high',
      '  3. D1: LED 5 mm. Holes a:C9 b:B9. Orientation: cathode (flat side) at B9. upright, 9.6 mm high',
      '',
      'WIRES AND TRAILS (1)',
      '  W1: laid wire, top, net VCC, red: A2 > C2. Cut 25 mm (path 5.1 mm + leads 10 mm + spare 5 mm)',
      '',
      'METER TESTS (continuity mode, board unpowered)',
      'Must beep:',
      '  [GND]',
      '  J1.2 (B1) to D1.b (B9): beep (GND continuous)',
      '  [LED_A]',
      '  R1.b (C6) to D1.a (C9): beep (LED_A continuous)',
      '  [VCC]',
      '  J1.1 (A1) to R1.a (C3): beep (VCC continuous)',
      'Must not beep:',
      '  [Shorts the supply]',
      '  J1.1 (A1) to D1.b (B9): no beep (supply not shorted)',
      ...Array.from({ length: text.split('\n').length - 28 }, () => expect.any(String)),
      '',
      'Advisory only. Check the board with a meter before powering it.',
      ''
    ])
  })

  it('a board with errors says so first', () => {
    const b = mk({ parts: [axial('R1', 'A1', 'A4', 'x', 'y'), axial('R2', 'A1', 'D1', 'x', 'z')] })
    const lines = benchText(benchModel(b)).split('\n')
    expect(lines[3]).toMatch(/^THIS BOARD HAS \d+ ERRORS?: fix them before building$/)
    expect(lines.slice(4, 8).some(l => /^ {2}Two in one hole: R1\.a and R2\.a share A1$/.test(l))).toBe(true)
  })
})
