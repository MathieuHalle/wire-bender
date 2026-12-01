import { describe, expect, it } from 'vitest'
import { benchModel } from '~core/bench/sheet'
import { boardSummary } from '~core/boardSummary'
import { CATALOGUE, searchCatalogue } from '~core/catalogue'
import { runCheck } from '~core/check'
import { BEND_TO_FIT_MM, canTabDir, FOOTPRINT_PITCH_MM, FOOTPRINTS, pinFitMm, placePart, TO220_PINOUTS, type PlacedPart } from '~core/footprints'
import { holeMm, holeName } from '~core/holes'
import { addPart, newPart } from '~core/placeParts'
import { buildScene, COLORS, type Prim } from '~core/scene3d'
import { parseBoard, type Part } from '~core/schema'
import { boardOverviewSvg } from '../../export/svg'
import { axial, mk } from './helpers'

// Spec 2026-12-01: TO-220 pin-outs for regulators and bipolar transistors beside `to220-gds`,
// and the crystal, the light-dependent resistor, the TO-18 can and the 8-pin Wi-Fi module.

const P = FOOTPRINT_PITCH_MM
const part = (over: Partial<Part> & Pick<Part, 'ref' | 'footprint' | 'at'>): Part => ({ rotation: 0, pins: {}, ...over })
const scene = (parts: Part[]) => buildScene(mk({ board: { cols: 30, rows: 30 }, parts }))
const bodyOf = (prims: Prim[], ref: string) => prims.filter(p => p.tag.kind === 'part' && p.tag.id === ref)
const holesOf = (pp: PlacedPart) => Object.fromEntries(pp.pins.map(p => [p.name, holeName(p.hole)]))
const row = (parts: Part[], ref: string) => benchModel(mk({ board: { cols: 30, rows: 30 }, parts })).placement.find(r => r.ref === ref)!
const ids = (q: string) => searchCatalogue(q).map(e => e.id)

describe('boards made before this change', () => {
  it('to220-gds is what it was: names, holes, body, tab', () => {
    expect(FOOTPRINTS['to220-gds']).toEqual({
      id: 'to220-gds', name: 'TO-220 (G D S)',
      pins: [{ name: 'G', dx: 0, dy: 0 }, { name: 'D', dx: 0, dy: 1 }, { name: 'S', dx: 0, dy: 2 }],
      body: { rect: { x: 2.5 - 4.5, y: P - 5, w: 4.5, h: 10 }, heightMm: 15.5, side: 'top' },
      shape: 'to220', mark: 'tab', tab: { dx: 1, dy: 0 }, tabPin: 'D'
    })
  })

  it('to92 is what it was: pins 1, 2, 3 in a row, the flat toward +y', () => {
    expect(FOOTPRINTS['to92']).toEqual({
      id: 'to92', name: 'TO-92',
      pins: [{ name: '1', dx: 0, dy: 0 }, { name: '2', dx: 1, dy: 0 }, { name: '3', dx: 2, dy: 0 }],
      body: { rect: { x: P - 2.4, y: -2.3, w: 4.8, h: 3.8 }, heightMm: 7.5, side: 'top' },
      shape: 'to92', mark: 'flat', tab: { dx: 0, dy: 1 }
    })
  })

  it('a MOSFET board parses, checks and reads at the bench as before', () => {
    const b = mk({ parts: [part({ ref: 'Q1', footprint: 'to220-gds', at: 'C5', pins: { G: 'g', D: 'd', S: 's' } }), axial('R1', 'D6', 'D9', 'x')] })
    expect(runCheck(b).findings.filter(f => f.rule === 'touchesTab').map(f => f.message))
      .toEqual(['R1.a at D6 touches the metal tab of Q1 (connected to d, pin D)'])
    expect(benchModel(b).placement.find(r => r.ref === 'Q1')).toMatchObject({ orientation: 'metal tab toward column 6', holes: 'G:C5 D:D5 S:E5' })
  })
})

describe('TO-220 pin-outs', () => {
  const variants = TO220_PINOUTS.map(names => ({ names, fp: FOOTPRINTS[`to220-${names.map(n => n[0]!.toLowerCase()).join('')}`]! }))

  it('has G D S, IN GND OUT, ADJ OUT IN and B C E, in lead order 1 to 3', () => {
    expect(variants.map(v => v.fp.id)).toEqual(['to220-gds', 'to220-igo', 'to220-aoi', 'to220-bce'])
    expect(FOOTPRINTS['to220-igo']!.pins.map(p => p.name)).toEqual(['IN', 'GND', 'OUT'])
    expect(FOOTPRINTS['to220-aoi']!.pins.map(p => p.name)).toEqual(['ADJ', 'OUT', 'IN'])
    expect(FOOTPRINTS['to220-bce']!.pins.map(p => p.name)).toEqual(['B', 'C', 'E'])
    expect(variants.map(v => v.fp.name)).toEqual(['TO-220 (G D S)', 'TO-220 (IN GND OUT)', 'TO-220 (ADJ OUT IN)', 'TO-220 (B C E)'])
  })

  it('the tab is joined to the middle lead: drain, ground, output, collector', () => {
    expect(variants.map(v => v.fp.tabPin)).toEqual(['D', 'GND', 'OUT', 'C'])
    for (const v of variants) expect(v.fp.tabPin).toBe(v.fp.pins[1]!.name)
  })

  it('seen from the front (the tab at the back), legs down, lead 1 is on the left', () => {
    // Rotation 0: the tab faces +x, so the viewer stands at -x looking toward +x. With y down
    // the screen, their left is -y: the first pin (the smallest row) is the leftmost lead.
    for (const { fp } of variants) {
      const pp = placePart(part({ ref: 'U1', footprint: fp.id, at: 'C3' }))
      expect(pp.tab).toEqual({ dx: 1, dy: 0 })
      expect(pp.pins.map(p => p.hole.col)).toEqual([3, 3, 3])
      expect(pp.pins.map(p => p.hole.row)).toEqual([3, 4, 5])
    }
    // Turned 90 degrees clockwise the tab faces +y (the viewer looks down the screen from above
    // it, their left is +x): lead 1 is still on the left.
    const r90 = placePart(part({ ref: 'U1', footprint: 'to220-igo', at: 'C8', rotation: 90 }))
    expect(r90.tab).toEqual({ dx: 0, dy: 1 })
    expect(holesOf(r90)).toEqual({ IN: 'C8', GND: 'C7', OUT: 'C6' })
  })

  it('every pin-out has the holes, body, height and tab of to220-gds, at every rotation and flip', () => {
    const gds = FOOTPRINTS['to220-gds']!
    for (const { fp } of variants) {
      expect({ ...fp, id: '', name: '', tabPin: '', pins: fp.pins.map(p => ({ ...p, name: '' })) })
        .toEqual({ ...gds, id: '', name: '', tabPin: '', pins: gds.pins.map(p => ({ ...p, name: '' })) })
      for (const rotation of [0, 90, 180, 270] as const)
        for (const flip of [false, true]) {
          const a = placePart(part({ ref: 'X', footprint: 'to220-gds', at: 'H8', rotation, flip }))
          const b = placePart(part({ ref: 'X', footprint: fp.id, at: 'H8', rotation, flip }))
          expect(b.pins.map(p => p.hole)).toEqual(a.pins.map(p => p.hole))
          expect(b.bodyRectMm).toEqual(a.bodyRectMm)
          expect(b.bodyHoles).toEqual(a.bodyHoles)
          expect(b.tab).toEqual(a.tab)
        }
    }
  })

  it('draws the same model as the MOSFET', () => {
    const shapes = (footprint: string) =>
      bodyOf(scene([part({ ref: 'X', footprint, at: 'H8' })]).prims, 'X').map(p => ({ ...p, tag: null }))
    for (const { fp } of variants) expect(shapes(fp.id)).toEqual(shapes('to220-gds'))
  })

  it('the bench sheet names the regulator\'s legs and which way the tab faces', () => {
    const r = row([part({ ref: 'U1', footprint: 'to220-igo', at: 'C3', value: '7805', pins: { IN: 'vin', GND: 'gnd', OUT: '5v' } })], 'U1')
    expect(r).toMatchObject({ orientation: 'metal tab toward column 4', holes: 'IN:C3 GND:D3 OUT:E3', value: '7805' })
    expect(row([part({ ref: 'U2', footprint: 'to220-aoi', at: 'C3', rotation: 90 })], 'U2'))
      .toMatchObject({ orientation: 'metal tab toward row D', holes: 'ADJ:C3 OUT:C2 IN:C1' })
    expect(row([part({ ref: 'Q1', footprint: 'to220-bce', at: 'C3' })], 'Q1').holes).toBe('B:C3 C:D3 E:E3')
  })

  it('the printed drawing marks the tab on the tab side, as the app does: a line along the legs, behind them', () => {
    // The line is the body's tab-side edge: parallel to the row of legs, and on the side the
    // tab faces (+x at rotation 0, +y at 90, and so on).
    const tabLine = (rotation: 0 | 90 | 180 | 270) => {
      const svg = boardOverviewSvg(mk({ parts: [part({ ref: 'U1', footprint: 'to220-igo', at: 'E5', rotation })] }), 'top')
      const m = /<line stroke="#8d969b" stroke-width="0.9" stroke-linecap="round" x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"/.exec(svg)!
      const [x1, y1, x2, y2] = m.slice(1).map(Number) as [number, number, number, number]
      return { dx: Math.abs(x2 - x1), dy: Math.abs(y2 - y1), x: (x1 + x2) / 2, y: (y1 + y2) / 2 }
    }
    const at = (rotation: 0 | 90 | 180 | 270) => tabLine(rotation)
    expect(at(0).dx).toBeCloseTo(0)
    expect(at(0).dy).toBeCloseTo(10 - 0.6)
    expect(at(90).dy).toBeCloseTo(0)
    expect(at(90).dx).toBeCloseTo(10 - 0.6)
    // Opposite rotations put it on opposite sides of the same pin 1 hole: 2 x (2.5 - 0.3) mm apart.
    expect(at(0).x - at(180).x).toBeCloseTo(4.4)
    expect(at(90).y - at(270).y).toBeCloseTo(4.4)
  })

  it('a TO-92\'s flat is drawn on its flat side, the long edge in front of the legs', () => {
    const svg = boardOverviewSvg(mk({ parts: [part({ ref: 'Q1', footprint: 'to92', at: 'E5' })] }), 'top')
    const lines = [...svg.matchAll(/<line stroke="#16201b" stroke-width="0.35" stroke-linecap="round" x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"/g)]
    expect(lines).toHaveLength(1)
    const [x1, y1, x2, y2] = lines[0]!.slice(1).map(Number) as [number, number, number, number]
    expect(y1).toBeCloseTo(y2)
    expect(Math.abs(x2 - x1)).toBeCloseTo(4.8 - 0.6)
  })

  it('a lead against the tab is reported with the tab\'s own net: ground on a 78xx, the output on an LM317', () => {
    const tab = (footprint: string, pins: Part['pins'], net: string) => runCheck(mk({
      parts: [part({ ref: 'U1', footprint, at: 'C5', pins }), axial('R1', 'D6', 'D9', net)]
    })).findings.filter(f => f.rule === 'touchesTab').map(f => f.message)
    const igo = { IN: 'vin', GND: 'gnd', OUT: '5v' }
    expect(tab('to220-igo', igo, 'x')).toEqual(['R1.a at D6 touches the metal tab of U1 (connected to gnd, pin GND)'])
    expect(tab('to220-igo', igo, 'gnd')).toEqual([])
    const aoi = { ADJ: 'adj', OUT: 'vout', IN: 'vin' }
    expect(tab('to220-aoi', aoi, 'vin')).toEqual(['R1.a at D6 touches the metal tab of U1 (connected to vout, pin OUT)'])
    expect(tab('to220-aoi', aoi, 'vout')).toEqual([])
    expect(tab('to220-bce', { B: 'b', C: 'c', E: 'e' }, 'e')).toEqual(['R1.a at D6 touches the metal tab of U1 (connected to c, pin C)'])
  })

  it('places from the picker with its own pin names, all unassigned', () => {
    const r = addPart(mk(), newPart({ ref: 'U1', footprint: 'to220-igo', at: 'C3', rotation: 0 }))
    expect(r.reason).toBeNull()
    expect(r.board.parts[0]!.pins).toEqual({ IN: null, GND: null, OUT: null })
  })

  it('reads in a board file like any footprint', () => {
    const raw = { ...mk(), parts: [{ ref: 'U1', footprint: 'to220-aoi', at: 'C3', rotation: 0, pins: { ADJ: 'adj', OUT: 'out', IN: 'in' } }], nets: {} }
    expect(parseBoard(JSON.parse(JSON.stringify(raw))).ok).toBe(true)
    expect(parseBoard(JSON.parse(JSON.stringify({ ...raw, parts: [{ ...raw.parts[0], footprint: 'to220-goi' }] }))).ok).toBe(false)
  })
})

describe('quartz crystal, HC-49', () => {
  it('two leads two holes apart, the tall can and the low one, no polarity', () => {
    for (const [id, h] of [['crystal-hc49u', 13.5], ['crystal-hc49s', 3.5]] as const) {
      const fp = FOOTPRINTS[id]!
      expect(fp.twoLead).toEqual({ minSpan: 2, maxSpan: 2 })
      expect(fp.pins.map(p => p.name)).toEqual(['a', 'b'])
      expect(fp.body).toMatchObject({ rect: { w: 11.05, h: 4.65 }, heightMm: h })
      expect(fp.mark).toBeUndefined()
    }
  })

  it('its 4.88 mm leads are 0.1 mm from holes 5.08 apart: no bending', () => {
    const fp = FOOTPRINTS['crystal-hc49s']!
    expect(pinFitMm(fp)).toBeCloseTo(0.1)
    expect(pinFitMm(fp)).toBeLessThan(BEND_TO_FIT_MM)
    expect(row([part({ ref: 'Y1', footprint: 'crystal-hc49s', at: 'C3', to: 'C5', value: '16 MHz' })], 'Y1'))
      .toMatchObject({ orientation: 'either way', holes: 'a:C3 b:C5', heightMm: 3.5, value: '16 MHz' })
  })

  it('the body lies along its leads, centred between them, along a row or a column', () => {
    const along = placePart(part({ ref: 'Y1', footprint: 'crystal-hc49u', at: 'E5', to: 'E7' })).bodyRectMm
    expect(along.w).toBeCloseTo(11.05)
    expect(along.h).toBeCloseTo(4.65)
    expect(along.x + along.w / 2).toBeCloseTo(5 * P)
    expect(along.y + along.h / 2).toBeCloseTo(4 * P)
    const down = placePart(part({ ref: 'Y1', footprint: 'crystal-hc49u', at: 'E5', to: 'G5' })).bodyRectMm
    expect(down.w).toBeCloseTo(4.65)
    expect(down.h).toBeCloseTo(11.05)
  })

  it('is refused at any other span', () => {
    const r = addPart(mk(), newPart({ ref: 'Y1', footprint: 'crystal-hc49s', at: 'C3', to: 'C6', rotation: 0 }))
    expect(r.reason).toBe('Crystal HC-49/S (low profile) leads are 2 holes apart.')
  })

  it('in 3D: a metal can with rounded ends on the board, as long as its body along the leads', () => {
    for (const to of ['E7', 'G5']) {
      const p = part({ ref: 'Y1', footprint: 'crystal-hc49u', at: 'E5', to })
      const r = placePart(p).bodyRectMm
      const can = bodyOf(scene([p]).prims, 'Y1').filter(q => q.kind === 'extrude')
      expect(can).toHaveLength(3)
      expect(can.every(q => q.metal && q.color === COLORS.can)).toBe(true)
      const base = can.find(q => q.kind === 'extrude' && q.y0 === 0)!
      if (base.kind !== 'extrude') continue
      const xs = base.outline.map(q => q.x)
      const zs = base.outline.map(q => q.z)
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(r.w, 1)
      expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(r.h, 1)
      expect(Math.max(...can.map(q => (q.kind === 'extrude' ? q.y1 : 0)))).toBeCloseTo(13.5)
    }
  })
})

describe('light-dependent resistor', () => {
  const fp = FOOTPRINTS['ldr-5mm']!

  it('a round 5.1 mm head, its leads one hole apart, no polarity', () => {
    expect(fp.twoLead).toEqual({ minSpan: 1, maxSpan: 1 })
    expect(fp.body).toMatchObject({ rect: { w: 5.1, h: 5.1 }, round: true, heightMm: 5 })
    expect(fp.mark).toBeUndefined()
  })

  it('its 3.4 mm leads are 0.43 mm from their holes: the bench sheet says to bend them', () => {
    expect(pinFitMm(fp)).toBeCloseTo(0.43)
    expect(row([part({ ref: 'R1', footprint: 'ldr-5mm', at: 'C3', to: 'C4' })], 'R1').orientation)
      .toBe('either way; bend the legs to fit (up to 0.4 mm)')
  })

  it('in 3D: the head on 3 mm of leg, centred between the leads, the track on its face', () => {
    const p = part({ ref: 'R1', footprint: 'ldr-5mm', at: 'E5', to: 'F5' })
    const s = scene([p])
    const head = bodyOf(s.prims, 'R1').find(q => q.kind === 'lathe')!
    if (head.kind !== 'lathe') throw new Error('no head')
    expect(Math.min(...head.profile.map(q => q.y))).toBeCloseTo(3)
    expect(Math.max(...head.profile.map(q => q.r))).toBeCloseTo(2.55)
    expect(head.axis.x).toBeCloseTo(4 * P)
    expect(head.axis.z).toBeCloseTo(4.5 * P)
    expect(bodyOf(s.prims, 'R1').filter(q => q.color === COLORS.ldrTrack)).toHaveLength(5)
    // Each leg leaves the head 1.7 mm from its middle and ends in its hole.
    const legs = s.prims.filter(q => q.tag.kind === 'leg' && q.kind === 'tube')
    expect(legs).toHaveLength(2)
    for (const leg of legs) if (leg.kind === 'tube') expect(Math.abs(leg.points[0]![2] - 4.5 * P)).toBeCloseTo(1.7)
  })
})

describe('TO-18 metal can', () => {
  const fp = FOOTPRINTS['to18-ebc']!
  const centreOf = (pp: PlacedPart) => ({ x: pp.bodyRectMm.x + pp.bodyRectMm.w / 2, y: pp.bodyRectMm.y + pp.bodyRectMm.h / 2 })
  const mmOf = (pp: PlacedPart, name: string) => holeMm(pp.pins.find(p => p.name === name)!.hole, P)
  /** Negative when b is counter-clockwise from a as the top view shows it (y down the screen). */
  const cross = (a: { x: number, y: number }, b: { x: number, y: number }) => a.x * b.y - a.y * b.x

  it('its leads are a triangle: E and C two holes apart, B one row over between them', () => {
    expect(fp.pins).toEqual([{ name: 'E', dx: 0, dy: 0 }, { name: 'B', dx: 1, dy: 1 }, { name: 'C', dx: 2, dy: 0 }])
    expect(fp.body).toMatchObject({ round: true, heightMm: 8.3, rect: { w: 5.4, h: 5.4 } })
    expect(holesOf(placePart(part({ ref: 'Q1', footprint: 'to18-ebc', at: 'C3' })))).toEqual({ E: 'C3', B: 'D4', C: 'C5' })
    // Turned a quarter, the three leads are on three rows (three strips of a stripboard).
    expect(holesOf(placePart(part({ ref: 'Q1', footprint: 'to18-ebc', at: 'C3', rotation: 90 })))).toEqual({ E: 'C3', B: 'D2', C: 'E3' })
  })

  it('the real leads are on a 2.54 mm circle, the holes on the same triangle twice the size, the can centred on both', () => {
    const c = { x: fp.body.rect.x + fp.body.rect.w / 2, y: fp.body.rect.y + fp.body.rect.h / 2 }
    expect(c.x).toBeCloseTo(P)
    expect(c.y).toBeCloseTo(0)
    for (const pin of fp.pins) {
      expect(Math.hypot(pin.dx * P - c.x, pin.dy * P - c.y)).toBeCloseTo(2.54)
      const pad = fp.padsMm![pin.name]!
      // Its hole is straight out from where the leg leaves the can: 1.27 mm of bend each.
      expect(Math.hypot(pad.x - 1.27, pad.y)).toBeCloseTo(1.27)
      expect((pin.dx * P - c.x) / 2).toBeCloseTo(pad.x - 1.27)
      expect((pin.dy * P - c.y) / 2).toBeCloseTo(pad.y)
    }
    expect(pinFitMm(fp)).toBeGreaterThan(BEND_TO_FIT_MM)
  })

  it('seen from above, counter-clockwise: the tab, E, B, C (from below, clockwise), at every rotation', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const pp = placePart(part({ ref: 'Q1', footprint: 'to18-ebc', at: 'H8', rotation }))
      const c = centreOf(pp)
      const from = (q: { x: number, y: number }) => ({ x: q.x - c.x, y: q.y - c.y })
      const [e, b, k] = ['E', 'B', 'C'].map(n => from(mmOf(pp, n))) as [{ x: number, y: number }, { x: number, y: number }, { x: number, y: number }]
      const tab = canTabDir(c, mmOf(pp, 'E'), mmOf(pp, 'B'))
      expect(cross(tab, e), `r${rotation}`).toBeLessThan(0)
      expect(cross(e, b), `r${rotation}`).toBeLessThan(0)
      expect(cross(b, k), `r${rotation}`).toBeLessThan(0)
      // The tab is 45 degrees from the emitter, and directly opposite the middle of B and C.
      expect((tab.x * e.x + tab.y * e.y) / Math.hypot(e.x, e.y)).toBeCloseTo(Math.SQRT1_2)
      expect((tab.x * k.x + tab.y * k.y) / Math.hypot(k.x, k.y)).toBeCloseTo(-Math.SQRT1_2)
    }
    // Rotation 0 on the screen: E on the left, C on the right, B below, the tab up and to the left.
    const t = canTabDir({ x: P, y: 0 }, { x: 0, y: 0 }, { x: P, y: P })
    expect(t.x).toBeCloseTo(-Math.SQRT1_2)
    expect(t.y).toBeCloseTo(-Math.SQRT1_2)
  })

  it('the bench sheet says where the tab is, and to bend the legs', () => {
    const r = row([part({ ref: 'Q1', footprint: 'to18-ebc', at: 'C3', value: 'BC108' })], 'Q1')
    expect(r.orientation).toBe('tab beside E at C3; bend the legs to fit (up to 1.3 mm)')
    expect(r.holes).toBe('E:C3 B:D4 C:C5')
  })

  it('in 3D: a can on its flange on 3 mm of leg, the tab out of the flange beside the emitter', () => {
    const p = part({ ref: 'Q1', footprint: 'to18-ebc', at: 'H8' })
    const pp = placePart(p)
    const s = scene([p])
    const can = bodyOf(s.prims, 'Q1').find(q => q.kind === 'lathe')!
    if (can.kind !== 'lathe') throw new Error('no can')
    expect(can.metal).toBe(true)
    expect(Math.min(...can.profile.map(q => q.y))).toBeCloseTo(3)
    expect(Math.max(...can.profile.map(q => q.y))).toBeCloseTo(8.3)
    expect(Math.max(...can.profile.map(q => q.r))).toBeCloseTo(2.7)
    const tab = bodyOf(s.prims, 'Q1').find(q => q.kind === 'box')!
    if (tab.kind !== 'box') throw new Error('no tab')
    const c = centreOf(pp)
    const e = mmOf(pp, 'E')
    const b = mmOf(pp, 'B')
    const k = mmOf(pp, 'C')
    const d = (q: { x: number, y: number }) => Math.hypot(tab.center[0] - q.x, tab.center[2] - q.y)
    expect(Math.hypot(tab.center[0] - c.x, tab.center[2] - c.y)).toBeCloseTo(3)
    expect(d(e)).toBeLessThan(d(b))
    expect(d(e)).toBeLessThan(d(k))
    expect(d(k)).toBeCloseTo(d(b))
    // The legs leave the can on its pin circle.
    for (const leg of s.prims.filter(q => q.tag.kind === 'leg' && q.kind === 'tube'))
      if (leg.kind === 'tube') expect(Math.hypot(leg.points[0]![0] - c.x, leg.points[0]![2] - c.y)).toBeCloseTo(1.27)
  })

  it('the printed drawing has the tab tick too', () => {
    const b = (parts: Part[]) => boardOverviewSvg(mk({ parts }), 'top')
    const ticks = (svg: string) => svg.match(/stroke-width="0.9" stroke-linecap="round"/g)?.length ?? 0
    expect(ticks(b([part({ ref: 'Q1', footprint: 'to18-ebc', at: 'C3' })])) - ticks(b([]))).toBe(1)
  })
})

describe('the 8-pin Wi-Fi module', () => {
  const fp = FOOTPRINTS['module-esp01']!
  const at = (n: string) => fp.pins.find(p => p.name === n)!

  it('2 x 4: GND GPIO2 GPIO0 RX toward the antenna, TX CH_PD RST VCC at the edge under them', () => {
    expect(fp.pins.map(p => [p.name, p.dx, p.dy])).toEqual([
      ['GND', 0, 0], ['GPIO2', 1, 0], ['GPIO0', 2, 0], ['RX', 3, 0],
      ['TX', 0, 1], ['CH_PD', 1, 1], ['RST', 2, 1], ['VCC', 3, 1]
    ])
    // GND is across from TX, RX across from VCC; the supply pins are at opposite corners.
    expect([at('TX').dx - at('GND').dx, at('VCC').dx - at('RX').dx]).toEqual([0, 0])
    expect(Math.abs(at('VCC').dx - at('GND').dx) + Math.abs(at('VCC').dy - at('GND').dy)).toBe(4)
    expect(fp.pins.filter(p => p.role === 'pwr').map(p => p.name)).toEqual(['GND', 'VCC'])
  })

  it('the PCB is centred across the header and runs 24.75 mm from just past the TX row to the antenna end', () => {
    const r = fp.body.rect
    expect(r.w).toBe(14.5)
    expect(r.h).toBe(24.75)
    expect(r.x + r.w / 2).toBeCloseTo(1.5 * P)
    expect(r.y + r.h).toBeCloseTo(P + 1.5)
    expect(r.y).toBeLessThan(-18)
  })

  it('in a female header it stands 8.5 mm higher, on the same holes', () => {
    const s = FOOTPRINTS['module-esp01-socket']!
    expect(s.body.heightMm - fp.body.heightMm).toBeCloseTo(8.5)
    expect(s.pins).toEqual(fp.pins)
    expect(s.module).toEqual({ socket: true })
  })

  it('places with every pin unassigned, and the bench sheet names pin 1 (GND)', () => {
    const b = mk({ board: { cols: 20, rows: 20 } })
    const r = addPart(b, newPart({ ref: 'A1', footprint: 'module-esp01', at: 'L5', rotation: 0 }))
    expect(r.reason).toBeNull()
    expect(Object.values(r.board.parts[0]!.pins).every(n => n === null)).toBe(true)
    const placed = benchModel(r.board).placement[0]!
    expect(placed.orientation).toBe('pin 1 at L5')
    expect(placed.holes).toBe('GND:L5 GPIO2:L6 GPIO0:L7 RX:L8 TX:M5 CH_PD:M6 RST:M7 VCC:M8')
  })

  it('in 3D: the PCB over the header plastic, the antenna at the end away from the pins, at every rotation', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const p = newPart({ ref: 'A1', footprint: 'module-esp01', at: 'O15', rotation })
      const pp = placePart(p)
      const own = bodyOf(scene([p]).prims, 'A1')
      const pcb = own.find(q => q.color === COLORS.pcbEsp01)!
      if (pcb.kind !== 'box') throw new Error('no PCB')
      expect(pcb.center[1] - pcb.size[1] / 2).toBeCloseTo(2.5)
      const centre = (q: Prim) => (q.kind === 'box' ? { x: q.center[0], y: q.center[2] } : { x: 0, y: 0 })
      const pins = pp.pins.map(pin => holeMm(pin.hole, P))
      const mid = { x: pins.reduce((a, q) => a + q.x, 0) / 8, y: pins.reduce((a, q) => a + q.y, 0) / 8 }
      const antenna = own.filter(q => q.color === COLORS.antenna)
      expect(antenna.length).toBeGreaterThan(3)
      for (const a of antenna) expect(Math.hypot(centre(a).x - mid.x, centre(a).y - mid.y), `r${rotation}`).toBeGreaterThan(14)
      // Everything is over the PCB.
      const r = pp.bodyRectMm
      for (const q of own) if (q.kind === 'box' && q.center[1] > 4.1) {
        expect(q.center[0]).toBeGreaterThan(r.x)
        expect(q.center[0]).toBeLessThan(r.x + r.w)
        expect(q.center[2]).toBeGreaterThan(r.y)
        expect(q.center[2]).toBeLessThan(r.y + r.h)
      }
    }
  })

  it('in a female header: the header under the plastic, the PCB 8.5 mm higher', () => {
    const own = bodyOf(scene([newPart({ ref: 'A1', footprint: 'module-esp01-socket', at: 'O15', rotation: 0 })]).prims, 'A1')
    const socket = own.find(q => q.color === COLORS.socket)!
    if (socket.kind !== 'box') throw new Error('no socket')
    expect(socket.size[0]).toBeCloseTo(4 * P)
    expect(socket.size[1]).toBeCloseTo(8.5)
    expect(socket.size[2]).toBeCloseTo(2 * P)
    const pcb = own.find(q => q.color === COLORS.pcbEsp01)!
    if (pcb.kind === 'box') expect(pcb.center[1] - pcb.size[1] / 2).toBeCloseTo(11)
  })
})

describe('the picker finds them', () => {
  it('by name, by what people call them, and by the parts they are for', () => {
    expect(ids('regulator')).toEqual(['regulator-to220'])
    expect(ids('7805')).toEqual(['regulator-to220'])
    expect(ids('lm317')).toEqual(['regulator-to220'])
    expect(ids('in gnd out')).toEqual(['regulator-to220'])
    expect(ids('mosfet')).toEqual(['to220'])
    expect(ids('tip120')).toEqual(['to220'])
    expect(ids('to-220')).toEqual(['to220', 'regulator-to220'])
    expect(ids('crystal')).toEqual(['crystal'])
    expect(ids('xtal')).toEqual(['crystal'])
    expect(ids('hc-49')).toEqual(['crystal'])
    expect(ids('ldr')).toEqual(['ldr'])
    expect(ids('photoresistor')).toEqual(['ldr'])
    expect(ids('light')).toEqual(['ldr'])
    expect(ids('metal can')).toEqual(['to18'])
    expect(ids('to-18')).toEqual(['to18'])
    expect(ids('bc108')).toEqual(['to18'])
    expect(ids('wifi')).toEqual(['wifi-esp01'])
    expect(ids('wi-fi')).toEqual(['wifi-esp01'])
    expect(ids('esp-01')).toEqual(['wifi-esp01'])
  })

  it('gives each its ref letter and the size picked first', () => {
    const e = (id: string) => CATALOGUE.find(x => x.id === id)!
    expect(e('regulator-to220')).toMatchObject({ prefix: 'U', category: 'Semiconductors', defaultFootprint: 'to220-igo' })
    expect(e('to220')).toMatchObject({ prefix: 'Q', defaultFootprint: 'to220-gds' })
    expect(e('to220').sizes.map(s => s.footprint)).toEqual(['to220-gds', 'to220-bce'])
    expect(e('crystal')).toMatchObject({ prefix: 'Y', category: 'Passives', defaultFootprint: 'crystal-hc49s' })
    expect(e('ldr')).toMatchObject({ prefix: 'R', category: 'Passives' })
    expect(e('to18')).toMatchObject({ prefix: 'Q', category: 'Semiconductors' })
    expect(e('wifi-esp01')).toMatchObject({ prefix: 'A', category: 'Modules', defaultFootprint: 'module-esp01' })
  })
})

describe('a board in words', () => {
  it('names the new kinds; a TO-220 regulator is a voltage regulator, a TO-220 MOSFET still a TO-220 part', () => {
    const b = mk({
      board: { cols: 30, rows: 30 },
      parts: [
        part({ ref: 'U1', footprint: 'to220-igo', at: 'C3', value: '7805' }),
        part({ ref: 'U2', footprint: 'to220-aoi', at: 'C8', value: 'LM317' }),
        part({ ref: 'Q1', footprint: 'to220-gds', at: 'C13' }),
        part({ ref: 'Q2', footprint: 'to220-bce', at: 'C18' }),
        part({ ref: 'Q3', footprint: 'to18-ebc', at: 'J3' }),
        part({ ref: 'Y1', footprint: 'crystal-hc49s', at: 'J8', to: 'J10' }),
        part({ ref: 'R1', footprint: 'ldr-5mm', at: 'J14', to: 'J15' }),
        part({ ref: 'A1', footprint: 'module-esp01', at: 'T20' })
      ]
    })
    const s = boardSummary(b)
    expect(s.kinds.map(k => k.text).sort()).toEqual([
      '1 TO-18 transistor', '1 Wi-Fi module', '1 crystal', '1 light-dependent resistor', '2 TO-220 parts', '2 voltage regulators'
    ])
    expect(s.parts).toContain('U1: voltage regulator, 7805')
    expect(runCheck(b).findings.filter(f => f.severity === 'error')).toEqual([])
  })
})
