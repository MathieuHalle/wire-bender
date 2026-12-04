// Review of pull request 11: a tact switch placed as it always is got "Cut at …" for the pair
// of pins it joins inside; every part on a breadboard was told a chip goes across the channel;
// and the no-nets note was in the Findings panel only.
import { describe, expect, it } from 'vitest'
import { formatCheck } from '../../cli/format'
import { ADVISORY } from '~core/advisory'
import { noNetsNote, runCheck } from '~core/check'
import { straddles } from '~core/check/cuts'
import { FOOTPRINTS, joinedInside, type Footprint } from '~core/footprints'
import { newPart } from '~core/placeParts'
import { axial, breadboard400, mk } from './helpers'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const COLS = 30
/** A 30 x 26 stripboard with its strips along the rows, or along the columns. */
const stripboard = (along: 'rows' | 'cols') => ({
  cols: COLS, rows: LETTERS.length,
  strips: along === 'rows'
    ? LETTERS.map(l => ({ from: `${l}1`, to: `${l}${COLS}` }))
    : Array.from({ length: COLS }, (_, i) => ({ from: `A${i + 1}`, to: `Z${i + 1}` }))
})
const place = (fp: Footprint, board: Parameters<typeof mk>[0] extends infer O ? O extends { board?: infer B } ? B : never : never, at = 'D10') =>
  mk({ board, parts: [newPart({ ref: 'X1', footprint: fp.id, at, rotation: 0 })] })
const joined = (b: ReturnType<typeof mk>) => runCheck(b).findings.filter(f => f.rule === 'pinsJoined')
/** The two pins a "Pins joined" message names. */
const pair = (message: string): [string, string] => {
  const m = /joins X1\.(\S+) \(at [^)]*\) and X1\.(\S+) \(at /.exec(message)
  if (!m) throw new Error(`not a pins-joined message: ${message}`)
  return [m[1]!, m[2]!]
}
/** Pins next to each other along one strip, at rotation 0: by row (`dy`) or by column (`dx`). */
function neighbours(fp: Footprint, along: 'rows' | 'cols'): [string, string][] {
  const line = (p: Footprint['pins'][number]) => (along === 'rows' ? p.dy : p.dx)
  const pos = (p: Footprint['pins'][number]) => (along === 'rows' ? p.dx : p.dy)
  const out: [string, string][] = []
  for (const l of new Set(fp.pins.map(line))) {
    const on = fp.pins.filter(p => line(p) === l).sort((a, b) => pos(a) - pos(b))
    for (let i = 1; i < on.length; i++) out.push([on[i - 1]!.name, on[i]!.name])
  }
  return out
}

const withJoins = Object.values(FOOTPRINTS).filter(fp => fp.joinedInside?.length)

describe('pins joined inside the part', () => {
  it('are declared by the tact switches and the two big modules, with names the footprint has', () => {
    expect([...new Set(withJoins.map(fp => fp.id.replace(/-h[\d.]+$/, '').replace(/-socket$/, '')))].sort())
      .toEqual(['button-6x6', 'module-nano', 'module-pico'])
    for (const fp of withJoins)
      for (const g of fp.joinedInside!) {
        expect(g.length).toBeGreaterThan(1)
        for (const n of g) expect(fp.pins.some(p => p.name === n), `${fp.id} has no pin ${n}`).toBe(true)
      }
  })

  it.each(withJoins.map(fp => [fp.id, fp] as const))('%s: a strip under an inside pair says nothing; under any other pair of its pins it still does', (_id, fp) => {
    let skipped = 0
    for (const along of ['rows', 'cols'] as const) {
      const near = neighbours(fp, along)
      const inside = near.filter(([a, b]) => joinedInside(fp, a, b))
      const apart = near.filter(([a, b]) => !joinedInside(fp, a, b))
      skipped += inside.length
      const found = joined(place(fp, stripboard(along))).map(f => pair(f.message).sort().join('|'))
      expect(found.sort()).toEqual(apart.map(p => [...p].sort().join('|')).sort())
      for (const [a, b] of inside) expect(found).not.toContain([a, b].sort().join('|'))
    }
    // A Pico's grounds are never neighbours on a strip; the others have a pair that is.
    if (!fp.id.startsWith('module-pico')) expect(skipped).toBeGreaterThan(0)
  })

  it('a tact switch across the strips as it is always placed: no finding (was two "Cut at")', () => {
    const fp = FOOTPRINTS['button-6x6-h5']!
    expect(joined(place(fp, stripboard('rows')))).toEqual([])
    // Turned a quarter, each strip joins one pin of each pair: the switch is bridged, and said so.
    const turned = joined(place(fp, stripboard('cols')))
    expect(turned.map(f => pair(f.message))).toEqual([['1', '3'], ['2', '4']])
    expect(turned[0]!.message).toMatch(/\. Cut at .*, unless they are meant to be joined\.$/)
  })

  it('a Nano\'s two RESET pins on one strip say nothing; its other rows do', () => {
    const found = joined(place(FOOTPRINTS['module-nano']!, stripboard('rows'))).map(f => pair(f.message))
    expect(found).toHaveLength(14)
    expect(found.some(p => p.includes('RESET3') || p.includes('RESET28'))).toBe(false)
    expect(found).toContainEqual(['D1/TX', 'VIN'])
  })
})

describe('the breadboard wording', () => {
  const said = (footprint: string, at: string, rotation: 0 | 90 = 0) =>
    joined(mk({ board: breadboard400(), parts: [newPart({ ref: 'X1', footprint, at, rotation })] })).map(f => f.message)

  it('tells a part with two rows of pins to go across the channel', () => {
    const dip = said('dip8', 'D5')
    expect(dip.length).toBeGreaterThan(0)
    for (const m of dip) expect(m).toMatch(/\. Move the part to other strips, unless they are meant to be joined \(a chip goes across the channel\)\.$/)
  })
  it('tells a part with one row to turn, and says nothing of a channel', () => {
    // Along a clip strip (down a column): every pin in one strip.
    for (const [footprint, at] of [['to92', 'D5'], ['header-1x3', 'D5'], ['trimmer-3296w', 'D5']] as const) {
      const msgs = said(footprint, at, 90)
      expect(msgs.length, footprint).toBeGreaterThan(0)
      for (const m of msgs) {
        expect(m).toMatch(/\. Turn or move the part so each pin is on its own strip, unless they are meant to be joined\.$/)
        expect(m).not.toMatch(/channel|chip|cut/i)
      }
    }
  })
  it('knows which footprints can straddle the channel', () => {
    const yes = ['dip8', 'dip14-socket', 'relay-g5v2', 'module-nano', 'module-pico', 'button-6x6-h5']
    const no = ['to92', 'header-1x4', 'header-2x4', 'trimmer-3296w', 'module-esp01', 'relay-srd', 'jst-xh-3p', 'axial']
    for (const id of yes) expect(straddles(FOOTPRINTS[id]!), id).toBe(true)
    for (const id of no) expect(straddles(FOOTPRINTS[id]!), id).toBe(false)
  })
})

describe('the no-nets note travels with the result', () => {
  const bare = mk({ parts: [axial('R1', 'B2', 'B6', null)] })
  const wired = mk({ parts: [axial('R1', 'B2', 'B6', 'X', 'Y')] })

  it('runCheck carries it, in one wording, and none for a board with nets or without parts', () => {
    const note = noNetsNote(bare)!
    expect(runCheck(bare).notes).toEqual([note])
    expect(note).toMatch(/The pins need nets for the wiring to be checked/)
    expect(note).toMatch(/the editor cannot yet/)
    expect(note).not.toMatch(/safe/i)
    expect(runCheck(wired).notes).toEqual([])
    expect(runCheck(mk()).notes).toEqual([])
  })
  it('the CLI text prints it before the summary line, the advisory last', () => {
    const lines = formatCheck(runCheck(bare))
    expect(lines).toEqual([`NOTE ${noNetsNote(bare)}`, '0 nets, 2 groups: 0 errors, 0 warnings, 0 cautions', ADVISORY])
    expect(formatCheck(runCheck(wired)).some(l => l.startsWith('NOTE'))).toBe(false)
    expect(formatCheck(runCheck(wired)).at(-1)).toBe(ADVISORY)
  })
})
