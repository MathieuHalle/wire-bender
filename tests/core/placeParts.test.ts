import { describe, it, expect } from 'vitest'
import { addPart, deletePart, editPart, leadBToward, newPart, nextRef } from '~core/placeParts'
import { parseBoard, type BoardFile, type Part } from '~core/schema'
import { parseHole } from '~core/holes'
import { mk, axial } from './helpers'

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object') {
    Object.values(o).forEach(deepFreeze)
    Object.freeze(o)
  }
  return o
}
const frozen = (over: Parameters<typeof mk>[0]): BoardFile => deepFreeze(mk(over))
const dip8 = (ref: string, at: string): Part => newPart({ ref, footprint: 'dip8', at, rotation: 0 })
const valid = (b: BoardFile) => expect(parseBoard(b).ok).toBe(true)

describe('nextRef', () => {
  it('takes the lowest free number for the prefix', () => {
    const b = mk({ parts: [axial('R1', 'A1', 'A4', null), axial('R2', 'B1', 'B4', null), axial('R4', 'C1', 'C4', null)] })
    expect(nextRef(b, 'R')).toBe('R3')
    expect(nextRef(b, 'C')).toBe('C1')
  })
})

describe('newPart', () => {
  it('fills every footprint pin with null', () => {
    expect(dip8('U1', 'B2').pins).toEqual({ 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null, 8: null })
  })
})

describe('addPart', () => {
  it('adds a part on free holes, a board the format reads', () => {
    const b = frozen({})
    const r = addPart(b, dip8('U1', 'B2'))
    expect(r.reason).toBeNull()
    expect(r.board.parts.map(p => p.ref)).toEqual(['U1'])
    valid(r.board)
    expect(b.parts).toEqual([])
  })

  it('refuses a used ref, an unknown footprint, a bad ref', () => {
    const b = frozen({ parts: [dip8('U1', 'B2')] })
    expect(addPart(b, dip8('U1', 'B6')).reason).toBe('There is already a U1.')
    expect(addPart(b, { ...dip8('U2', 'B6'), footprint: 'nope' }).reason).toBe('No footprint "nope".')
    expect(addPart(b, dip8('U.2', 'B6')).reason).toMatch(/dot or a space/)
    expect(addPart(b, dip8(' ', 'B6')).reason).toBe('A part needs a ref.')
  })

  it('refuses what a move refuses: off the board, a blocked hole, another part', () => {
    const b = frozen({ parts: [dip8('U1', 'B2')], board: { blocked: [{ holes: ['I9'], reason: 'standoff' }] } })
    expect(addPart(b, dip8('U2', 'J9')).reason).toBe('U2 would be off the board.')
    expect(addPart(b, dip8('U2', 'F6')).reason).toBe('Hole I9 is blocked: standoff')
    expect(addPart(b, dip8('U2', 'B3')).reason).toMatch(/U2 would/)
    // The copy is still the board with the part on it.
    expect(addPart(b, dip8('U2', 'B3')).board.parts).toHaveLength(2)
  })

  it('checks a two-lead span and that the leads share a row or column', () => {
    const b = frozen({})
    expect(addPart(b, axial('R1', 'B2', 'B5', null)).reason).toBeNull()
    expect(addPart(b, axial('R1', 'B2', 'B3', null)).reason).toBe('Axial (resistor, diode) leads are 3 to 6 holes apart.')
    expect(addPart(b, axial('R1', 'B2', 'B9', null)).reason).toMatch(/3 to 6/)
    expect(addPart(b, axial('R1', 'B2', 'D5', null)).reason).toMatch(/one row or one column/)
    expect(addPart(b, axial('R1', 'B2', 'E2', null)).reason).toBeNull()
  })
})

describe('deletePart', () => {
  it('removes the part and its leg folds, and leaves the wiring', () => {
    const b = frozen({
      parts: [axial('R1', 'B2', 'B5', 'N1'), axial('R2', 'D2', 'D5', null)],
      trails: [{ id: 't1', side: 'bottom', points: ['B2', 'B1'], joints: ['B2'] }],
      legFolds: [{ lead: 'R1.a', to: 'C2' }, { lead: 'R2.a', to: 'E2' }]
    })
    const r = deletePart(b, 'R1')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.board.parts.map(p => p.ref)).toEqual(['R2'])
    expect(r.board.legFolds).toEqual([{ lead: 'R2.a', to: 'E2' }])
    expect(r.board.trails).toBe(b.trails)
    valid(r.board)
  })

  it('says when there is no such part', () => {
    expect(deletePart(frozen({}), 'R9')).toEqual({ ok: false, reason: 'No part R9.' })
  })
})

describe('editPart', () => {
  const b = frozen({
    parts: [{ ...axial('R1', 'B2', 'B5', 'N1'), value: '10k' }, axial('R2', 'D2', 'D5', null)],
    legFolds: [{ lead: 'R1.b', to: 'C5' }, { lead: 'R10.a', to: 'F2' }]
  })

  it('renames, and the leg folds follow (R10 is not R1)', () => {
    const r = editPart(b, 'R1', { ref: 'R7' })
    if (!r.ok) throw new Error(r.reason)
    expect(r.board.parts[0]).toMatchObject({ ref: 'R7', value: '10k' })
    expect(r.board.legFolds).toEqual([{ lead: 'R7.b', to: 'C5' }, { lead: 'R10.a', to: 'F2' }])
  })

  it('refuses a used or bad ref', () => {
    expect(editPart(b, 'R1', { ref: 'R2' })).toEqual({ ok: false, reason: 'There is already a R2.' })
    expect(editPart(b, 'R1', { ref: '' }).ok).toBe(false)
    expect(editPart(b, 'R9', { value: 'x' })).toEqual({ ok: false, reason: 'No part R9.' })
  })

  it('sets and clears value and label; nothing changed is the same board', () => {
    const r = editPart(b, 'R1', { value: '  ', label: 'pull-up ' })
    if (!r.ok) throw new Error(r.reason)
    expect(r.board.parts[0]).not.toHaveProperty('value')
    expect(r.board.parts[0]!.label).toBe('pull-up')
    valid(r.board)
    const same = editPart(b, 'R1', { ref: 'R1', value: '10k' })
    expect(same.ok && same.board).toBe(b)
  })
})

describe('leadBToward', () => {
  const span = { minSpan: 3, maxSpan: 6 }
  it('follows the nearer axis and clamps to the span', () => {
    const a = parseHole('E5')
    expect(leadBToward(a, parseHole('F7'), span)).toEqual({ col: 8, row: 5 })
    expect(leadBToward(a, parseHole('E20'), span)).toEqual({ col: 11, row: 5 })
    expect(leadBToward(a, parseHole('A5'), span)).toEqual({ col: 5, row: 1 })
    expect(leadBToward(a, parseHole('D5'), span)).toEqual({ col: 5, row: 2 })
    expect(leadBToward(a, parseHole('E5'), span)).toEqual({ col: 8, row: 5 })
  })
})
