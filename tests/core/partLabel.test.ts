import { describe, expect, it } from 'vitest'
import { FOOTPRINTS } from '~core/footprints'
import { fitPartLabel, labelRoom, labelValue, lineText, LABEL_MIN_FONT } from '~core/partLabel'

/** The editor's text size for a body (app/components/board/Parts.vue). */
const fontFor = (b: { w: number, h: number }) => Math.min(1.8, Math.max(0.8, Math.min(b.w, b.h) * 0.45))
const label = (footprint: string, part: { ref: string, value?: string }, turned = false) => {
  const fp = FOOTPRINTS[footprint]!
  const r = fp.body.rect
  const body = turned ? { w: r.h, h: r.w } : { w: r.w, h: r.h }
  const l = fitPartLabel(part, labelRoom(body, !!fp.body.round), fontFor(body))
  return { text: l.lines.map(lineText), font: l.font, full: l.font === fontFor(body) }
}

describe('labelValue', () => {
  it('drops what is in brackets, and a value too long to sit on a board', () => {
    expect(labelValue('10k')).toBe('10k')
    expect(labelValue('10k (pull-up)')).toBe('10k')
    expect(labelValue(undefined)).toBe('')
    expect(labelValue('0123456789')).toBe('0123456789')
    expect(labelValue('01234567890')).toBe('')
  })
})

describe('fitPartLabel', () => {
  it('shows a resistor\'s value beside its reference (browser test C4: R1 10k showed as R1)', () => {
    expect(label('axial', { ref: 'R1', value: '10k' })).toMatchObject({ text: ['R1 10k'], full: true })
  })
  it('puts the value under the reference where the body is tall: a chip, a resistor turned', () => {
    expect(label('dip8', { ref: 'U1', value: 'NE555' })).toMatchObject({ text: ['U1', 'NE555'], full: true })
    const turned = label('axial', { ref: 'R1', value: '10k' }, true)
    expect(turned.text).toEqual(['R1', '10k'])
    expect(turned.font).toBeGreaterThanOrEqual(LABEL_MIN_FONT)
  })
  it('keeps the reference alone when there is no value, or no room for it', () => {
    expect(label('axial', { ref: 'R1' }).text).toEqual(['R1'])
    expect(label('axial', { ref: 'R1', value: '' }).text).toEqual(['R1'])
    // A single header pin: nothing but the reference fits.
    expect(label('header-1x1', { ref: 'J1', value: 'VCC' })).toMatchObject({ text: ['J1'], full: true })
    // Too long for any body: left to the part's card.
    expect(label('dip8', { ref: 'U1', value: 'ATmega328P-PU' }).text).toEqual(['U1'])
    expect(label('axial', { ref: 'R100', value: '4.7k 1%' }).text).toEqual(['R100'])
  })
  it('never shrinks the text under the smallest size, and never changes the reference\'s size without a value', () => {
    for (const fp of Object.values(FOOTPRINTS)) {
      const r = fp.body.rect
      const f = fontFor(r)
      const room = labelRoom(r, !!fp.body.round)
      expect(fitPartLabel({ ref: 'X1' }, room, f).font).toBe(f)
      const l = fitPartLabel({ ref: 'X1', value: '100n' }, room, f)
      expect(l.font).toBeGreaterThanOrEqual(Math.min(f, LABEL_MIN_FONT))
      expect(l.lines[0]!.ref).toBe('X1')
    }
  })
})
