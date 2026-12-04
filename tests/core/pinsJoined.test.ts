import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { noNetsNote, proposedCuts, runCheck } from '~core/check'
import { toggleCut } from '~core/edit'
import { parseHole } from '~core/holes'
import { parseBoard } from '~core/schema'
import { axial, breadboard400, mk } from './helpers'

// A stripboard as the browser tester's: strips along every row, 20 holes long.
const rows = 'ABCDEFGHIJ'.split('')
const strips = { cols: 20, strips: rows.map(r => ({ from: `${r}1`, to: `${r}20` })) }
const nets = (list: (string | null)[]) => Object.fromEntries(list.map((n, i) => [i + 1, n]))
const dip8 = (at: string, rotation: 0 | 90 = 0, pins: (string | null)[] = Array(8).fill(null)) =>
  ({ ref: 'U1', footprint: 'dip8', at, rotation, pins: nets(pins) })
const header = (ref: string, at: string, net: string | null) => ({ ref, footprint: 'header-1x1', at, rotation: 0 as const, pins: { 1: net } })
const of = (b: ReturnType<typeof mk>, r = 'pinsJoined') => runCheck(b).findings.filter(f => f.rule === r)

describe('pinsJoined on a stripboard', () => {
  it('reports each strip under a chip placed by hand (no nets), with the holes to cut', () => {
    // Browser test D3: a DIP-8 across strips E to H at columns 10 and 13 got "No findings".
    const b = mk({ board: strips, parts: [dip8('E10')] })
    const f = of(b)
    expect(f.map(x => x.message)).toEqual([
      'Pins joined: strip E1–E20 joins U1.1 (at E10) and U1.8 (at E13), two pins of U1 with no net. Cut at one of E11 or E12, unless they are meant to be joined.',
      'Pins joined: strip F1–F20 joins U1.2 (at F10) and U1.7 (at F13), two pins of U1 with no net. Cut at one of F11 or F12, unless they are meant to be joined.',
      'Pins joined: strip G1–G20 joins U1.3 (at G10) and U1.6 (at G13), two pins of U1 with no net. Cut at one of G11 or G12, unless they are meant to be joined.',
      'Pins joined: strip H1–H20 joins U1.4 (at H10) and U1.5 (at H13), two pins of U1 with no net. Cut at one of H11 or H12, unless they are meant to be joined.'
    ])
    expect(f.every(x => x.severity === 'warning')).toBe(true)
    expect(f[0]!.holes).toEqual(['E11', 'E12'])
    expect(proposedCuts(f[0]!)).toEqual(['E11', 'E12'])
    expect(runCheck(b).stats.warnings).toBe(4)
  })
  it('is gone once the strip is cut between the pins, and the cuts are not called needless', () => {
    let b = mk({ board: strips, parts: [dip8('E10')] })
    for (const n of ['E11', 'F11', 'G11', 'H12']) {
      const r = toggleCut(b, parseHole(n))
      if (!r.ok) throw new Error(r.reason)
      b = r.board
    }
    expect(of(b)).toEqual([])
    expect(of(b, 'idleCut')).toEqual([])
  })
  it('says a two-lead part with both leads on one strip is shorted out', () => {
    const f = of(mk({ board: strips, parts: [axial('R1', 'B2', 'B6', null)] }))
    expect(f.map(x => x.message)).toEqual(['Shorted out: strip B1–B20 joins both leads of R1 (B2 and B6), so the current goes past the part. Cut at one of B3, B4 or B5.'])
    expect(f[0]!.holes).toEqual(['B3', 'B4', 'B5'])
    // One lead with a net, one without: still shorted out.
    expect(of(mk({ board: strips, parts: [axial('R1', 'B2', 'B6', 'X', null)] }))).toHaveLength(1)
  })
  it('says nothing when both pins are on the same net: that is meant', () => {
    expect(of(mk({ board: strips, parts: [dip8('E10', 0, ['GND', 'A', 'B', 'C', 'C', 'B', 'A', 'GND'])] }))).toEqual([])
    expect(of(mk({ board: strips, parts: [axial('R1', 'B2', 'B6', 'X', 'X')] }))).toEqual([])
  })
  it('leaves two pins on different nets to "Cut needed": never both for one pair', () => {
    const b = mk({ board: strips, parts: [dip8('E10', 0, ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8'])] })
    expect(of(b)).toEqual([])
    expect(of(b, 'cutProposal')).toHaveLength(4)
  })
  it('names the pin without a net when only one of the two has none', () => {
    const b = mk({ board: strips, parts: [dip8('E10', 0, ['VCC', null, null, null, null, null, null, null])] })
    const f = of(b)
    expect(f).toHaveLength(4)
    expect(f[0]!.message).toBe('Pins joined: strip E1–E20 joins U1.1 (at E10) and U1.8 (at E13), two pins of U1 (U1.8 has no net). Cut at one of E11 or E12, unless they are meant to be joined.')
    expect(of(b, 'cutProposal')).toEqual([])
  })
  it('proposes no hole another lead is in, and says when none is free', () => {
    const taken = mk({ board: strips, parts: [dip8('E10'), header('J1', 'E11', null)] })
    expect(of(taken)[0]!.holes).toEqual(['E12'])
    expect(of(taken)[0]!.message).toMatch(/\. Cut at E12, unless they are meant to be joined\.$/)
    // Turned: pins 1 to 4 along one strip, hole by hole, and 5 to 8 along another.
    const along = of(mk({ board: strips, parts: [dip8('E10', 90)] }))
    expect(along).toHaveLength(6)
    expect(along[0]!.message).toMatch(/with no free hole between them to cut\. Move or turn the part, unless they are meant to be joined\.$/)
    expect(proposedCuts(along[0]!)).toEqual([])
    expect(along[0]!.holes).toHaveLength(2)
  })
  it('says nothing of pins of different parts, or of a board without strips', () => {
    expect(of(mk({ board: strips, parts: [header('J1', 'B2', null), header('J2', 'B8', null)] }))).toEqual([])
    expect(of(mk({ board: { cols: 20 }, parts: [dip8('E10')] }))).toEqual([])
  })
})

describe('pinsJoined on a breadboard', () => {
  it('reports a chip not across the channel that has no nets, and proposes no cut', () => {
    // Not turned: pins 1–4 down column 5, one clip strip (the case `short` reports when it has nets).
    const f = of(mk({ board: breadboard400(), parts: [dip8('D5')] }))
    expect(f).toHaveLength(6)
    expect(f[0]!.message).toBe('Pins joined: strip j5–f5 (D5–H5) joins U1.1 (at j5 (D5)) and U1.2 (at i5 (E5)), two pins of U1 with no net. Move the part to other strips, unless they are meant to be joined (a chip goes across the channel).')
    expect(f.every(x => proposedCuts(x).length === 0 && !/cut/i.test(x.message))).toBe(true)
  })
  it('says nothing for a chip across the channel', () => {
    expect(of(mk({ board: breadboard400(), parts: [dip8('H5', 90)] }))).toEqual([])
  })
  it('leaves a chip with nets to "Short": one or the other, not both', () => {
    const b = mk({ board: breadboard400(), parts: [dip8('D5', 0, ['N1', 'N2', 'N3', 'N4', 'N5', 'N6', 'N7', 'N8'])] })
    expect(of(b)).toEqual([])
    expect(of(b, 'short').length).toBeGreaterThan(0)
  })
  it('says a resistor with both leads in one clip strip is shorted out', () => {
    const f = of(mk({ board: breadboard400(), parts: [axial('R1', 'D5', 'G5', null)] }))
    expect(f.map(x => x.message)).toEqual(['Shorted out: strip j5–f5 (D5–H5) joins both leads of R1 (j5 (D5) and g5 (G5)), so the current goes past the part. Move one lead to another strip.'])
  })
})

describe('proposedCuts', () => {
  it('gives the holes of a "Cut needed" too, and none for other findings', () => {
    const b = mk({ board: strips, parts: [axial('R1', 'B2', 'B6', 'X', 'Y')] })
    expect(proposedCuts(of(b, 'cutProposal')[0]!)).toEqual(['B3', 'B4', 'B5'])
    expect(proposedCuts(of(b, 'short')[0]!)).toEqual([])
    const tight = mk({ board: strips, parts: [header('J1', 'B2', 'X'), header('J2', 'B3', 'Y')] })
    expect(proposedCuts(of(tight, 'cutProposal')[0]!)).toEqual([])
  })
})

describe('noNetsNote', () => {
  it('speaks only for a board with parts and not one pin on a net', () => {
    expect(noNetsNote(mk())).toBeNull()
    expect(noNetsNote(mk({ parts: [axial('R1', 'B2', 'B6', 'X', null)] }))).toBeNull()
    const note = noNetsNote(mk({ parts: [axial('R1', 'B2', 'B6', null)] }))
    expect(note).toMatch(/^No pin on this board has a net, so the check could only look at placement, spacing and strips: /)
    expect(note).not.toMatch(/safe/i)
  })
})

describe('boards that were clean stay clean', () => {
  const files = [
    ...readdirSync('tests/fixtures').filter(f => f.endsWith('.json')).map(f => `tests/fixtures/${f}`),
    ...readdirSync('data').filter(f => f.endsWith('.wirebender.json')).map(f => `data/${f}`)
  ]
  it.each(files)('%s gains no pinsJoined finding and no note', (file) => {
    const r = parseBoard(JSON.parse(readFileSync(file, 'utf8')))
    if (!r.ok) throw new Error(r.errors.join('\n'))
    expect(of(r.board)).toEqual([])
    expect(noNetsNote(r.board)).toBeNull()
  })
})
