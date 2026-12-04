// The bench sheet's paper: the edit, the region rule, and what a new board starts on.
import { describe, expect, it } from 'vitest'
import { BENCH_DEFAULTS, parseBoard } from '~core/schema'
import { LETTER_REGIONS, PAPER_NAMES, PAPERS, isPaper, paperOfRegion, setPaper } from '~core/paper'
import { defaultPaper, regionOf } from '../../app/utils/paper'
import { newBoardBody, type NewBoardDraft } from '../../app/utils/newBoard'
import { mk } from '../core/helpers'

describe('setPaper', () => {
  it('changes only bench.paper, and the result is a valid board', () => {
    const b = mk()
    expect(b.bench.paper).toBe('letter')
    const a4 = setPaper(b, 'a4')
    expect(a4.bench).toEqual({ ...b.bench, paper: 'a4' })
    expect({ ...a4, bench: b.bench }).toEqual(b)
    expect(parseBoard(JSON.parse(JSON.stringify(a4))).ok).toBe(true)
    expect(b.bench.paper).toBe('letter') // the board given is not changed
  })
  it('gives the same board back when the paper is already that one (no empty revision)', () => {
    const b = mk()
    expect(setPaper(b, 'letter')).toBe(b)
    const a4 = setPaper(b, 'a4')
    expect(setPaper(a4, 'a4')).toBe(a4)
    expect(setPaper(a4, 'letter').bench.paper).toBe('letter')
  })
  it('the file\'s default is still letter, and both sizes have a name', () => {
    expect(BENCH_DEFAULTS.paper).toBe('letter')
    expect(PAPERS).toEqual(['letter', 'a4'])
    expect(PAPER_NAMES).toEqual({ letter: 'Letter (8.5 × 11 in)', a4: 'A4 (210 × 297 mm)' })
    expect([isPaper('a4'), isPaper('letter'), isPaper('A4'), isPaper(undefined), isPaper(4)]).toEqual([true, true, false, false, false])
  })
})

describe('the paper of a region', () => {
  it('letter in the United States, Canada, Mexico and the others that print on it; A4 everywhere else', () => {
    for (const r of ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'us']) expect(paperOfRegion(r), r).toBe('letter')
    for (const r of ['FR', 'DE', 'GB', 'JP', 'AU', 'BR', 'AR', 'IN', 'CN', 'ZA', 'nl']) expect(paperOfRegion(r), r).toBe('a4')
    expect(LETTER_REGIONS.size).toBe(14)
  })
  it('letter when the region is not known', () => {
    expect(paperOfRegion(null)).toBe('letter')
    expect(paperOfRegion('')).toBe('letter')
  })
})

describe('the paper a new board starts on, from the browser\'s languages', () => {
  it('reads the region of a tag, or the likely one of a bare language', () => {
    expect(regionOf('fr-CA')).toBe('CA')
    expect(regionOf('en-GB')).toBe('GB')
    expect(regionOf('en')).toBe('US')
    expect(regionOf('de')).toBe('DE')
    expect(regionOf('zh-Hant-TW')).toBe('TW')
    expect(regionOf('es-419')).toBeNull()
    expect(regionOf('not a tag')).toBeNull()
  })
  it('A4 outside the letter regions, letter inside', () => {
    expect(defaultPaper(['fr-FR', 'fr', 'en'])).toBe('a4')
    expect(defaultPaper(['en-GB'])).toBe('a4')
    expect(defaultPaper(['de'])).toBe('a4')
    expect(defaultPaper(['ja'])).toBe('a4')
    expect(defaultPaper(['pt-BR'])).toBe('a4')
    expect(defaultPaper(['en-US', 'fr'])).toBe('letter')
    expect(defaultPaper(['fr-CA'])).toBe('letter')
    expect(defaultPaper(['es-MX'])).toBe('letter')
    expect(defaultPaper(['en'])).toBe('letter')
  })
  it('the first language with a region decides; with none, letter', () => {
    expect(defaultPaper(['es-419', 'es-AR'])).toBe('a4')
    expect(defaultPaper(['??', 'en-AU'])).toBe('a4')
    expect(defaultPaper([])).toBe('letter')
    expect(defaultPaper(undefined)).toBe('letter')
    expect(defaultPaper(['es-419'])).toBe('letter')
  })
  it('goes with the create request, for Custom and for a preset; left out when not given', () => {
    const d: NewBoardDraft = { name: 'B', preset: 'custom', cols: 30, rows: 20, type: 'one-sided', shape: 'rect', cornerHoles: 2 }
    expect(newBoardBody(d, 'a4')).toEqual({ name: 'B', cols: 30, rows: 20, type: 'one-sided', paper: 'a4' })
    expect(newBoardBody({ ...d, preset: 'vero-64x95' }, 'letter')).toEqual({ name: 'B', preset: 'vero-64x95', paper: 'letter' })
    expect(newBoardBody(d)).toEqual({ name: 'B', cols: 30, rows: 20, type: 'one-sided' })
  })
})
