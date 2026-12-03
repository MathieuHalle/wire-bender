import { describe, expect, it } from 'vitest'
import { sideTitle } from '../../app/utils/sideTitle'

describe('sideTitle', () => {
  it('keeps the titles the canvas had', () => {
    expect(sideTitle('top', 'lr').title).toBe('Top (parts side)')
    expect(sideTitle('bottom', 'lr').title).toBe('Bottom (solder side, mirrored left↔right: seen from below)')
    expect(sideTitle('bottom', 'tb').title).toBe('Bottom (solder side, mirrored top↔bottom: seen from below)')
    expect(sideTitle('bottom', 'none').title).toBe('Bottom (solder side, seen through the board)')
  })
  it('has a short one that still says which way the bottom is turned', () => {
    expect(sideTitle('bottom', 'lr').short).toBe('Bottom, mirrored left↔right')
    expect(sideTitle('bottom', 'tb').short).toBe('Bottom, mirrored top↔bottom')
    expect(sideTitle('bottom', 'none').short).toBe('Bottom, seen through')
    for (const m of ['lr', 'tb', 'none'] as const)
      for (const s of ['top', 'bottom'] as const) expect(sideTitle(s, m).short.length).toBeLessThanOrEqual(28)
  })
})
