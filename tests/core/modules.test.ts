import { describe, expect, it } from 'vitest'
import { FOOTPRINTS, placePart } from '~core/footprints'
import { benchModel } from '~core/bench/sheet'
import { buildScene, COLORS } from '~core/scene3d'
import { addPart, newPart } from '~core/placeParts'
import { mk } from './helpers'

describe('modules', () => {
  it('Nano: 2 x 15, rows 6 holes apart, D13 beside D12, VIN beside D1/TX, power pins marked', () => {
    const fp = FOOTPRINTS['module-nano']!
    expect(fp.pins).toHaveLength(30)
    expect(new Set(fp.pins.map(p => p.name)).size).toBe(30)
    const at = (n: string) => fp.pins.find(p => p.name === n)!
    expect(at('D1/TX')).toMatchObject({ dx: 0, dy: 0 })
    expect(at('VIN')).toMatchObject({ dx: 6, dy: 0 })
    expect(at('D12')).toMatchObject({ dx: 0, dy: 14 })
    expect(at('D13')).toMatchObject({ dx: 6, dy: 14 })
    expect(fp.pins.filter(p => p.role === 'pwr').map(p => p.name).sort()).toEqual(['3V3', '5V', 'GND29', 'GND4', 'VIN'])
    expect(fp.body.rect.w).toBe(18)
    expect(fp.body.rect.h).toBeCloseTo(43.18)
  })

  it('Pico: 2 x 20, rows 7 holes apart, VBUS beside GP0, eight grounds', () => {
    const fp = FOOTPRINTS['module-pico']!
    expect(fp.pins).toHaveLength(40)
    expect(new Set(fp.pins.map(p => p.name)).size).toBe(40)
    const at = (n: string) => fp.pins.find(p => p.name === n)!
    expect(at('GP0')).toMatchObject({ dx: 0, dy: 0 })
    expect(at('VBUS')).toMatchObject({ dx: 7, dy: 0 })
    expect(at('GP15')).toMatchObject({ dx: 0, dy: 19 })
    expect(at('GP16')).toMatchObject({ dx: 7, dy: 19 })
    expect(fp.pins.filter(p => /GND/.test(p.name))).toHaveLength(8)
    // The PCB is centred on the pins both ways.
    const r = fp.body.rect
    expect(r.x + r.w / 2).toBeCloseTo(7 * 2.54 / 2)
    expect(r.y + r.h / 2).toBeCloseTo(19 * 2.54 / 2)
  })

  it('in female headers it stands 8.5 mm higher', () => {
    for (const m of ['nano', 'pico'])
      expect(FOOTPRINTS[`module-${m}-socket`]!.body.heightMm - FOOTPRINTS[`module-${m}`]!.body.heightMm).toBeCloseTo(8.5)
  })

  it('places from the Place tool with every pin unassigned, and the bench sheet names pin 1', () => {
    const b = mk({ board: { cols: 30, rows: 30 } })
    const r = addPart(b, newPart({ ref: 'A1', footprint: 'module-nano', at: 'D4', rotation: 0 }))
    expect(r.reason).toBeNull()
    expect(Object.values(r.board.parts[0]!.pins).every(n => n === null)).toBe(true)
    expect(benchModel(r.board).placement[0]!.orientation).toBe('pin 1 at D4')
  })

  it('draws the USB socket at its end, the PCB over the header plastic', () => {
    const part = newPart({ ref: 'A1', footprint: 'module-pico', at: 'D4', rotation: 0 })
    const pp = placePart(part)
    const sc = buildScene(mk({ board: { cols: 30, rows: 60 }, parts: [part] }))
    const own = sc.prims.filter(p => p.tag.kind === 'part' && p.tag.id === 'A1')
    const usb = own.find(p => p.color === COLORS.usbShell)
    expect(usb?.kind).toBe('box')
    if (usb?.kind !== 'box') return
    // Pico: the USB end is past GP0 (pin 1), the low-z end at rotation 0.
    expect(usb.center[2] - usb.size[2] / 2).toBeCloseTo(pp.bodyRectMm.y)
    expect(usb.center[1] + usb.size[1] / 2).toBeCloseTo(pp.fp.body.heightMm)
  })
})
