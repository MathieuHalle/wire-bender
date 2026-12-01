import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '~core/catalogue'
import { runCheck } from '~core/check'
import { FOOTPRINTS, placePart } from '~core/footprints'
import { holeName, parseHole } from '~core/holes'
import { familiesWithoutGuide, footprintGuide, FULL_DETAIL_LIMIT, partsAnswer } from '~core/partsGuide'
import type { Part } from '~core/schema'
import { writeProblems } from '~core/writeRules'
import { mk } from './helpers'

const ids = (q: Parameters<typeof partsAnswer>[0]) => {
  const a = partsAnswer(q)
  if (!a.ok) throw new Error(a.error)
  return a.parts?.map(p => p.id) ?? a.families!.map(f => f.family)
}

describe('parts guide', () => {
  it('every catalogue family has its words, and every footprint is in a family', () => {
    expect(familiesWithoutGuide()).toEqual([])
    const inCatalogue = new Set(CATALOGUE.flatMap(e => e.sizes.map(s => s.footprint)))
    expect(Object.keys(FOOTPRINTS).filter(id => !inCatalogue.has(id))).toEqual([])
  })

  it('one call for an 8-pin DIP gives everything needed to place it', () => {
    const a = partsAnswer({ search: '8 pin dip' })
    if (!a.ok) throw new Error(a.error)
    expect(a.parts!.map(p => p.id)).toEqual(['dip8', 'dip8-socket'])
    const dip = a.parts![0]!
    expect(dip).toMatchObject({ refPrefix: 'U', category: 'ICs', pinNames: ['1', '2', '3', '4', '5', '6', '7', '8'] })
    expect(dip.rotations!['0']).toEqual({
      pins: '1:0,0 2:0,1 3:0,2 4:0,3 5:3,3 6:3,2 7:3,1 8:3,0',
      under: { dx: [1, 2], dy: [0, 3] },
      room: { left: 0, right: 3, up: 0, down: 3 }
    })
    // Clockwise seen from the top, about pin 1: the column of pins 1 to 4 now runs to the left.
    expect(dip.rotations!['90'].pins).toBe('1:0,0 2:-1,0 3:-2,0 4:-3,0 5:-3,3 6:-2,3 7:-1,3 8:0,3')
    expect(dip.rotations!['90'].room).toEqual({ left: 3, right: 0, up: 0, down: 3 })
    expect(dip.example).toEqual({
      part: { ref: 'U1', footprint: 'dip8', at: 'C3', rotation: 0, pins: { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null, 8: null } },
      holes: '1:C3 2:D3 3:E3 4:F3 5:F6 6:E6 7:D6 8:C6'
    })
    expect(a.rules.join(' ')).toMatch(/clockwise seen from the top, turning about the `at` hole/)
    expect(JSON.stringify(a).length).toBeLessThan(6000)
  })

  it('the offsets of every footprint and rotation are where placePart puts the pins', () => {
    for (const id of Object.keys(FOOTPRINTS)) {
      const g = footprintGuide(id)!
      if (!g.rotations) continue
      for (const rotation of [0, 90, 180, 270] as const) {
        const at = { col: 60, row: 60 }
        const pp = placePart({ ref: 'X1', footprint: id, at: holeName(at), rotation, pins: {} })
        const want = pp.pins.map(p => `${p.name}:${p.hole.col - at.col},${p.hole.row - at.row}`).join(' ')
        expect(g.rotations[String(rotation) as '0'].pins, `${id} at ${rotation}`).toBe(want)
      }
    }
  })

  it('a part placed with exactly its room passes the write rules and the edge check, for every footprint and rotation', () => {
    for (const id of Object.keys(FOOTPRINTS)) {
      const g = footprintGuide(id)!
      const pins = Object.fromEntries(g.pinNames.map(n => [n, null]))
      const parts: { part: Part, cols: number, rows: number }[] = []
      if (g.twoLead) {
        const { beside, pastLeads } = g.twoLead.room
        const span = g.twoLead.span.min
        parts.push({
          part: { ref: 'X1', footprint: id, at: holeName({ col: 1 + pastLeads, row: 1 + beside }), to: holeName({ col: 1 + pastLeads + span, row: 1 + beside }), rotation: 0, pins },
          cols: 1 + 2 * pastLeads + span, rows: 1 + 2 * beside
        })
      } else {
        for (const rotation of [0, 90, 180, 270] as const) {
          const r = g.rotations![String(rotation) as '0'].room
          parts.push({ part: { ref: 'X1', footprint: id, at: holeName({ col: 1 + r.left, row: 1 + r.up }), rotation, pins }, cols: 1 + r.left + r.right, rows: 1 + r.up + r.down })
        }
      }
      for (const { part, cols, rows } of parts) {
        const b = mk({ board: { cols, rows }, parts: [part] })
        expect(writeProblems(b), `${id} ${part.rotation}`).toEqual([])
        expect(runCheck(b).findings.filter(f => f.rule === 'overEdge' || f.rule === 'blockedHole' || f.rule === 'leadSpan').map(f => f.message), `${id} ${part.rotation}`).toEqual([])
      }
    }
  })

  it('the example of every footprint is a part the API would accept', () => {
    for (const id of Object.keys(FOOTPRINTS)) {
      const { example } = footprintGuide(id)!
      const b = mk({ board: { cols: 60, rows: 60 }, parts: [example.part] })
      expect(writeProblems(b), id).toEqual([])
      const at = parseHole(example.part.at)
      expect(example.holes.split(' ')[0], id).toBe(`${footprintGuide(id)!.pinNames[0]}:${holeName(at)}`)
    }
  })

  it('search finds parts by what they are, by a part number and by id; many matches come back as families', () => {
    expect(ids({ search: 'resistor' })).toEqual(['axial', 'ldr-5mm'])
    expect(ids({ search: 'LED' })).toEqual(['led-3mm', 'led-5mm'])
    expect(ids({ search: '7805' })).toEqual(['to220-igo', 'to220-aoi'])
    expect(ids({ search: 'screw terminal 2' })).toEqual(['terminal-2p-508'])
    expect(ids({ search: 'header-1x2' })).toEqual(['header-1x2'])
    // A number is a pin count (or a size in an id), not a row count in a label.
    expect(partsAnswer({ search: '2 pin connector' })).toMatchObject({ families: [
      { family: 'Pin header, 1 row', matched: ['header-1x2'] }, { family: 'Pin header, 2 rows', matched: ['header-2x1'] },
      { family: 'Female header, 1 row', matched: ['socket-1x2'] }, { family: 'Female header, 2 rows', matched: ['socket-2x1'] },
      { family: 'Screw terminal, 5.08', matched: ['terminal-2p-508'] }, { family: 'JST XH connector (2.50)', matched: ['jst-xh-2p'] }
    ] })
    expect(ids({ search: 'led 5' })).toEqual(['led-5mm'])
    expect(ids({ search: 'dip 8' })).toEqual(['dip8', 'dip8-socket'])
    expect(ids({ search: 'trimmer 3362' })).toEqual(['trimmer-3362p'])
    expect(ids({ search: 'dip' })).toEqual(['DIP chip', 'DIP chip, 0.6" wide', 'DIP chip in a socket', 'DIP chip, 0.6" wide, in a socket'])
    expect(ids({ category: 'leds' })).toEqual(['LED'])
    expect(ids({}).length).toBe(CATALOGUE.length)
    const many = partsAnswer({ search: 'header' })
    if (!many.ok) throw new Error(many.error)
    expect(many.families![0]).toMatchObject({ family: 'Pin header, 1 row', footprints: 'header-1xN (N 1 to 40)' })
    expect(many.families![0]!.matched!.at(-1)).toBe('and 32 more')
    expect(many.hint).toMatch(/too many to give in full/)
    const none = partsAnswer({ search: 'flux capacitor 9000' })
    expect(none).toMatchObject({ ok: true, families: [] })
    expect(FULL_DETAIL_LIMIT).toBe(4)
  })

  it('two-lead parts say their span, their polarity and that rotation is ignored', () => {
    const led = footprintGuide('led-5mm')!
    // A round body also covers the holes beside its leads: a wire end there is under it.
    expect(led.twoLead).toEqual({ span: { min: 1, max: 1 }, bodyMm: { along: 5.8, across: 5.8, round: true }, room: { beside: 0, pastLeads: 0 }, under: '0,-1 1,-1 0,1 1,1' })
    expect(footprintGuide('axial')!.twoLead!.under).toBe('1,0 2,0')
    expect(footprintGuide('led-3mm')!.twoLead!.under).toBe('')
    expect(led.notes.join(' ')).toMatch(/flat side of the rim is at lead b \(the cathode\)/)
    expect(led.example).toEqual({ part: { ref: 'D1', footprint: 'led-5mm', at: 'C3', to: 'C4', rotation: 0, pins: { a: null, b: null } }, holes: 'a:C3 b:C4' })
    const axial = footprintGuide('axial')!
    expect(axial.families).toEqual(['Resistor', 'Diode'])
    expect(axial.twoLead!.span).toEqual({ min: 3, max: 6 })
    expect(axial.notes.join(' ')).toMatch(/A diode shares the `axial` footprint/)
    // A 10 mm can is wider than its row: it needs a row free on each side.
    expect(footprintGuide('cap-elec-10x16')!.twoLead).toMatchObject({ room: { beside: 1, pastLeads: 0 } })
  })

  it('an unknown footprint is refused with the nearest ids; an unknown category with the list', () => {
    expect(partsAnswer({ footprint: 'terminal-2p' })).toEqual({
      ok: false, status: 404, error: 'footprint: unknown "terminal-2p"; nearest ids: terminal-2p-508. Search without `footprint` to list the families.'
    })
    expect(partsAnswer({ category: 'Widgets' })).toMatchObject({ ok: false, status: 422 })
  })
})
