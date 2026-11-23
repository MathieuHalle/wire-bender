import { describe, expect, it } from 'vitest'
import { ohms, resistorBands } from '~core/scene3d/resistorBands'

describe('ohms', () => {
  it('reads the usual ways of writing a value', () => {
    expect(ohms('4k7')).toBeCloseTo(4700)
    expect(ohms('4.7k')).toBeCloseTo(4700)
    expect(ohms('10K')).toBe(10000)
    expect(ohms('220')).toBe(220)
    expect(ohms('220R')).toBe(220)
    expect(ohms('4R7')).toBeCloseTo(4.7)
    expect(ohms('1M')).toBe(1e6)
    expect(ohms('10 kΩ')).toBe(10000)
    expect(ohms('100 ohm')).toBe(100)
  })
  it('is null for what is not a resistance', () => {
    for (const v of [undefined, '', '1N4148', 'pull-up', '10uF', 'k'])
      expect(ohms(v), String(v)).toBeNull()
  })
})

describe('resistorBands', () => {
  it('codes two digits, a multiplier and gold', () => {
    expect(resistorBands('4k7')).toEqual(['yellow', 'violet', 'red', 'gold'])
    expect(resistorBands('10k')).toEqual(['brown', 'black', 'orange', 'gold'])
    expect(resistorBands('220')).toEqual(['red', 'red', 'brown', 'gold'])
    expect(resistorBands('1M')).toEqual(['brown', 'black', 'green', 'gold'])
    expect(resistorBands('10')).toEqual(['brown', 'black', 'black', 'gold'])
    expect(resistorBands('4R7')).toEqual(['yellow', 'violet', 'gold', 'gold'])
    expect(resistorBands('0.47')).toEqual(['yellow', 'violet', 'silver', 'gold'])
  })
  it('rounds to two digits, carries 99.5 up, and makes a zero-ohm link one black band', () => {
    expect(resistorBands('1234')).toEqual(['brown', 'red', 'red', 'gold'])
    expect(resistorBands('996')).toEqual(['brown', 'black', 'red', 'gold'])
    expect(resistorBands('0R')).toEqual(['black'])
  })
  it('is null when it is not ohms or out of range', () => {
    expect(resistorBands('1N4001')).toBeNull()
    expect(resistorBands('0.001')).toBeNull()
  })
})
