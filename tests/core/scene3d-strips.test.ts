import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { buildScene, BREADBOARD_THICKNESS_MM, COLORS } from '~core/scene3d'
import { presetBoard } from '~core/boardPresets'
import { parseBoard } from '~core/schema'
import { breadboard400, mk } from './helpers'

const dip8 = { ref: 'U1', footprint: 'dip8', at: 'H5', rotation: 90 as const, pins: {} }
const jumper = { id: 'W1', kind: 'laid' as const, side: 'top' as const, points: ['K20', 'K24'], bareSegments: [], joints: [] }

describe('a breadboard in 3D', () => {
  const s = buildScene(mk({ board: breadboard400(), parts: [dip8], wires: [jumper] }))
  it('is an ivory block, its top at y = 0, with square holes and no pads', () => {
    expect(s.board.thicknessMm).toBe(BREADBOARD_THICKNESS_MM)
    expect(s.board.center[1]).toBeCloseTo(-BREADBOARD_THICKNESS_MM / 2)
    expect(s.board.look).toEqual({ color: COLORS.breadboard, print: COLORS.breadboardPrint, squareHoles: true })
    expect(s.holes).toHaveLength(400)
    expect(s.pads).toEqual({ top: [], bottom: [] })
  })
  it('has no solder', () => {
    expect(s.prims.filter(p => p.kind === 'cone')).toEqual([])
  })
  it('prints the channel and four rail lines', () => {
    const boxes = s.prims.filter(p => p.kind === 'box' && p.tag.kind === 'board')
    expect(boxes.map(b => b.color).sort()).toEqual([COLORS.channel, COLORS.railMinus, COLORS.railMinus, COLORS.railPlus, COLORS.railPlus].sort())
  })
  it('keeps its parts and jumpers', () => {
    expect(s.prims.some(p => p.tag.kind === 'part' && p.tag.id === 'U1')).toBe(true)
    expect(s.prims.some(p => p.tag.kind === 'wire' && p.tag.id === 'W1')).toBe(true)
  })
})

describe('a stripboard in 3D', () => {
  it('has one copper band per strip on the bottom', () => {
    const s = buildScene(mk({ board: { strips: [{ from: 'A1', to: 'A10' }, { from: 'B1', to: 'B10' }] } }))
    const bands = s.prims.filter(p => p.kind === 'box' && p.color === COLORS.copper)
    expect(bands).toHaveLength(2)
    expect(bands[0]!.kind === 'box' && bands[0]!.center[1]).toBeLessThan(-1.6)
    expect(s.board.look).toBeUndefined()
  })
})

describe('a cut stripboard in 3D', () => {
  it('splits the band at the cut', () => {
    const s = buildScene(mk({ board: { strips: [{ from: 'A1', to: 'A10' }] }, cuts: ['A4'] }))
    expect(s.prims.filter(p => p.kind === 'box' && p.color === COLORS.copper)).toHaveLength(2)
  })
})

describe('the holes in a stripboard\'s copper bands', () => {
  const P = 2.54
  const at = (col: number, row: number) => ({ x: (col - 1) * P, z: (row - 1) * P })
  const near = (list: { x: number, z: number }[], q: { x: number, z: number }) =>
    list.some(h => Math.abs(h.x - q.x) < 1e-9 && Math.abs(h.z - q.z) < 1e-9)
  const strips = [{ from: 'A1', to: 'A10' }, { from: 'B1', to: 'B10' }]

  it('one per strip hole, at the hole, on a bare stripboard', () => {
    const s = buildScene(mk({ board: { strips } }))
    expect(s.stripHoles).toHaveLength(20)
    for (let c = 1; c <= 10; c++) for (const r of [1, 2]) expect(near(s.stripHoles!, at(c, r)), `${c},${r}`).toBe(true)
    // Row C has no strip: its holes are only the slab's.
    expect(near(s.stripHoles!, at(1, 3))).toBe(false)
    // The slab's own holes are as they were.
    expect(s.holes).toHaveLength(100)
  })
  it('none at a cut (no band there: the slab\'s hole shows) and none under a solder joint', () => {
    const header = { ref: 'J1', footprint: 'header-1x1', at: 'B3', rotation: 0 as const, pins: { 1: null } }
    const link = { id: 'W1', kind: 'laid' as const, side: 'top' as const, points: ['A8', 'B8'], bareSegments: [], joints: [] }
    const s = buildScene(mk({ board: { strips }, cuts: ['A4'], parts: [header], wires: [link] }))
    // 20 strip holes, less the cut, the header's joint and the link's two ends.
    expect(s.stripHoles).toHaveLength(16)
    for (const [c, r] of [[4, 1], [3, 2], [8, 1], [8, 2]] as const) expect(near(s.stripHoles!, at(c, r)), `${c},${r}`).toBe(false)
    expect(near(s.stripHoles!, at(5, 1))).toBe(true)
    // Each of the three joints is a cone facing down at its hole.
    const cones = s.prims.filter(p => p.kind === 'cone' && p.up === -1)
    expect(cones).toHaveLength(3)
  })
  it('none at a `skip` hole (never drilled) or under an opening', () => {
    const skip = buildScene(mk({ board: { strips: [{ from: 'A1', to: 'A10', skip: ['A5'] }] } }))
    expect(skip.stripHoles).toHaveLength(9)
    expect(near(skip.stripHoles!, at(5, 1))).toBe(false)
    const inner = [{ from: 'C1', to: 'C10' }, { from: 'D1', to: 'D10' }]
    const cutout = buildScene(mk({ board: { strips: inner, cutouts: [{ kind: 'grid', from: 'C6', to: 'D7' }] } }))
    expect(cutout.stripHoles).toHaveLength(16)
    expect(near(cutout.stripHoles!, at(6, 3))).toBe(false)
    expect(near(cutout.stripHoles!, at(5, 3))).toBe(true)
  })
  it('the stripboard preset has one for every hole', () => {
    const s = buildScene(presetBoard('vero-64x95', 'v')!)
    expect(s.stripHoles).toHaveLength(37 * 24)
  })
  it('no other board has the field: a perfboard, a two-sided board, a breadboard, channel board 2', () => {
    expect('stripHoles' in buildScene(mk())).toBe(false)
    expect('stripHoles' in buildScene(mk({ board: { type: 'two-sided' } }))).toBe(false)
    expect('stripHoles' in buildScene(mk({ board: breadboard400() }))).toBe(false)
    const parsed = parseBoard(JSON.parse(readFileSync('data/channel-board-2.wirebender.json', 'utf8')))
    expect(parsed.ok && 'stripHoles' in buildScene(parsed.board)).toBe(false)
  })
})
