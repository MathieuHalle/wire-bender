import { describe, expect, it } from 'vitest'
import { BEND_TO_FIT_MM, FOOTPRINTS, pinFitMm, placePart } from '~core/footprints'
import { benchModel } from '~core/bench/sheet'
import { buildScene, COLORS } from '~core/scene3d'
import { newPart } from '~core/placeParts'
import { mk } from './helpers'

describe('off-grid parts', () => {
  it('measures the worst pin with the part centred on its holes', () => {
    expect(pinFitMm(FOOTPRINTS['dip8']!)).toBe(0)
    expect(pinFitMm(FOOTPRINTS['jst-xh-2p']!)).toBeCloseTo(0.02)
    expect(pinFitMm(FOOTPRINTS['jst-xh-8p']!)).toBeCloseTo(0.14)
    expect(pinFitMm(FOOTPRINTS['relay-srd']!)).toBeGreaterThan(1)
  })

  it('JST XH comes in 2 to 8 pins, one hole apart, its housing centred on them', () => {
    for (let n = 2; n <= 8; n++) {
      const fp = FOOTPRINTS[`jst-xh-${n}p`]!
      expect(fp.pins.map(p => p.dx)).toEqual([...Array(n).keys()])
      expect(pinFitMm(fp)).toBeLessThan(BEND_TO_FIT_MM)
      const r = fp.body.rect
      expect(r.x + r.w / 2).toBeCloseTo(((n - 1) * 2.54) / 2)
      expect(r.w).toBeCloseTo((n - 1) * 2.5 + 4.9)
    }
    expect(FOOTPRINTS['jst-xh-9p']).toBeUndefined()
  })

  it('the bench sheet says to bend a relay SRD to fit, and not a JST XH', () => {
    const b = mk({
      board: { cols: 30, rows: 20 },
      parts: [newPart({ ref: 'K1', footprint: 'relay-srd', at: 'E3', rotation: 0 }), newPart({ ref: 'J1', footprint: 'jst-xh-4p', at: 'P3', rotation: 0 })]
    })
    const rows = benchModel(b).placement
    expect(rows.find(r => r.ref === 'K1')!.orientation).toMatch(/^pin 1 at E3; bend the legs to fit \(up to \d(\.\d)? mm\)$/)
    expect(rows.find(r => r.ref === 'J1')!.orientation).toBe('pin 1 at P3')
  })

  it('draws a JST XH as an ivory shroud, its top at 7 mm, with a post per pin', () => {
    const part = newPart({ ref: 'J1', footprint: 'jst-xh-3p', at: 'C3', rotation: 0 })
    const sc = buildScene(mk({ parts: [part] }))
    const own = sc.prims.filter(p => p.tag.kind === 'part' && p.tag.id === 'J1')
    const housing = own.filter(p => p.color === COLORS.jstHousing)
    expect(housing.length).toBe(5)
    const tops = housing.map(p => (p.kind === 'box' ? p.center[1] + p.size[1] / 2 : 0))
    expect(Math.max(...tops)).toBeCloseTo(7)
    expect(own.filter(p => p.kind === 'box' && p.color === COLORS.leg)).toHaveLength(placePart(part).pins.length)
  })
})
