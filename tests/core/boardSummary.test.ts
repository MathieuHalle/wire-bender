import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { boardSummary } from '~core/boardSummary'
import { parseBoard, type BoardFile, type Part } from '~core/schema'

function board2(): BoardFile {
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/channel-board-2.json', import.meta.url)), 'utf8'))
  const res = parseBoard(raw)
  if (!res.ok) throw new Error(res.errors.join('\n'))
  return res.board
}
const part = (ref: string, footprint: string, more: Partial<Part> = {}): Part => ({ ref, footprint, at: 'A1', rotation: 0, pins: {}, ...more })
/** The fixture's board with other parts and no copper. */
const withParts = (parts: Part[], board: Partial<BoardFile['board']> = {}): BoardFile =>
  ({ ...board2(), parts, trails: [], wires: [], board: { ...board2().board, ...board } })

describe('boardSummary', () => {
  it('describes the fixture board: type, size, parts by kind, copper', () => {
    const b = board2()
    const s = boardSummary(b)
    expect(s.name).toBe('Channel board 2')
    expect(s.boardLine).toBe('One-sided perfboard, 18 × 24 holes (46 × 61 mm)')
    expect(s.kinds.reduce((n, k) => n + k.count, 0)).toBe(b.parts.length)
    expect(s.kinds.map(k => k.count)).toEqual([...s.kinds.map(k => k.count)].sort((x, y) => y - x))
    expect(s.description).toMatch(/^One-sided perfboard, 18 × 24 holes \(46 × 61 mm\), with 30 parts: /)
    expect(s.description).toContain('with 30 parts: 14 diodes, 4 resistors, 3 screw terminals, 2 polyfuses, 2 relays, 2 TO-220 parts and 3 more.')
    expect(s.kinds.find(k => k.kind === 'DIP chip')).toEqual({ kind: 'DIP chip', count: 1, text: '1 DIP chip' })
    expect(s.description).toContain(`${b.trails.length} copper trails and ${b.wires.length} wires.`)
    expect(s.description.endsWith(' Planned with WireBender.')).toBe(true)
    expect(s.parts).toHaveLength(b.parts.length)
  })

  it('never says the board is checked, safe or working', () => {
    expect(boardSummary(board2()).description).not.toMatch(/safe|ok\b|pass|works|checked|no (errors|findings)/i)
  })

  it('names the board types', () => {
    expect(boardSummary(withParts([], { type: 'two-sided' })).boardLine).toMatch(/^Two-sided perfboard, /)
    expect(boardSummary(withParts([], { type: 'breadboard' })).boardLine).toMatch(/^Breadboard, /)
    expect(boardSummary(withParts([], { strips: [{ from: 'A1', to: 'A18' }] })).boardLine).toMatch(/^Stripboard, /)
  })

  it('an empty board has no parts yet and no copper sentence', () => {
    expect(boardSummary(withParts([])).description).toBe('One-sided perfboard, 18 × 24 holes (46 × 61 mm), no parts yet. Planned with WireBender.')
  })

  it('counts singular and plural, tells a diode from a resistor, and sorts the list by ref', () => {
    const s = boardSummary(withParts([
      part('R10', 'axial', { value: '10k' }),
      part('R2', 'axial', { value: '220', label: 'LED series' }),
      part('D1', 'axial', { value: '1N4148' }),
      part('X1', 'no-such-footprint')
    ]))
    expect(s.description).toContain('with 4 parts: 2 resistors, 1 diode and 1 part.')
    expect(s.parts).toEqual(['D1: diode, 1N4148', 'R2: resistor, 220 (LED series)', 'R10: resistor, 10k', 'X1: part'])
  })

  it('names the six most common kinds and counts the rest', () => {
    const kinds = ['axial', 'led-5mm', 'dip8', 'to92', 'cap-disc', 'header-1x4', 'polyfuse-radial', 'relay-g5v2']
    const s = boardSummary(withParts(kinds.map((fp, i) => part(`P${i}`, fp))))
    expect(s.kinds).toHaveLength(8)
    expect(s.description).toMatch(/with 8 parts: (1 [^,]+, ){5}1 [^,]+ and 2 more\./)
  })
})
