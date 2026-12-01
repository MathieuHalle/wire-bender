// The preview picture as a layout drawing (spec 2026-12-01 preview picture): what is in the SVG
// for each kind of board. How it looks is judged by eye; what it holds is pinned here.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { presetBoard } from '~core/boardPresets'
import { FOOTPRINTS } from '~core/footprints'
import type { BoardFile } from '~core/schema'
import { boardPreviewSvg, FONT_FAMILY, printable, textWidth } from '../../export/previewSvg'
import { FONT_FILE, fontMetrics, METRICS_FILE, metricsSource } from '../../tools/fontMetrics'
import { axial, breadboard400, mk, trail } from '../core/helpers'

const root = (file: string) => fileURLToPath(new URL(`../../${file}`, import.meta.url))
const count = (svg: string, re: RegExp) => [...svg.matchAll(re)].length
/** The text of every `<text>` in the group opened by `open` (a `data-` attribute). */
const texts = (svg: string) => [...svg.matchAll(/<text\b[^>]*>(.*?)<\/text>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ''))
/** A part's label as read: its lines joined by a space. */
const label = (svg: string, ref: string) => texts(new RegExp(`<g data-label="${ref}">(.*?)</g>`).exec(svg)?.[1] ?? '').join(' ')
const rows = (cols: number, n: number) => Array.from({ length: n }, (_, i) => ({ from: `${String.fromCharCode(65 + i)}1`, to: `${String.fromCharCode(65 + i)}${cols}` }))
const part = (ref: string, footprint: string, at: string, extra: object = {}) => ({ ref, footprint, at, rotation: 0 as const, pins: {}, ...extra })
const wire = (id: string, side: 'top' | 'bottom', points: string[], kind: 'laid' | 'flying' = 'laid') =>
  ({ id, kind, side, points, color: '#d62839', bareSegments: [], joints: [] })

describe('the preview drawing', () => {
  it('is a 1200 × 630 SVG whose text names the bundled font and nothing else', () => {
    const svg = boardPreviewSvg(mk({ name: 'Fuzz', parts: [axial('R1', 'B2', 'B6', null)] }))
    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" font-family="${FONT_FAMILY}"`)).toBe(true)
    expect(count(svg, /font-family=/g)).toBe(1)
    expect(boardPreviewSvg(mk(), { width: 600, height: 400 })).toContain('width="600" height="400"')
  })

  it('a stripboard: every strip under the parts, cut into pieces, each cut marked over the parts', () => {
    const board = mk({
      board: { cols: 10, rows: 4, strips: rows(10, 4) }, cuts: ['B5', 'C5'],
      parts: [part('U1', 'dip8', 'A4')]
    })
    const svg = boardPreviewSvg(board)
    expect(svg).toContain('data-board="stripboard"')
    // Rows A and D whole, B and C in two pieces each.
    expect([...svg.matchAll(/data-strip="([^"]+)"/g)].map(m => m[1])).toEqual(['A1-A10', 'B1-B4', 'B6-B10', 'C1-C4', 'C6-C10', 'D1-D10'])
    expect([...svg.matchAll(/data-cut="([^"]+)"/g)].map(m => m[1])).toEqual(['B5', 'C5'])
    // Strips are under the part; the cuts are drawn after it.
    expect(svg.indexOf('data-strip=')).toBeLessThan(svg.indexOf('data-part="U1"'))
    expect(svg.indexOf('data-part="U1"')).toBeLessThan(svg.indexOf('data-cut='))
  })

  it('a perfboard has no strips and no cuts', () => {
    const svg = boardPreviewSvg(mk({ parts: [axial('R1', 'B2', 'B6', null)] }))
    expect(svg).toContain('data-board="perfboard"')
    expect(svg).not.toContain('data-strip=')
    expect(svg).not.toContain('data-cut=')
  })

  it('the bottom side shows through, unmirrored: trails, wires, bridges and folded legs under the parts', () => {
    const board = mk({
      board: { type: 'two-sided' },
      parts: [axial('R1', 'B2', 'B6', null)],
      trails: [trail('T1', ['A1', 'A9'], 'bottom'), trail('T2', ['J1', 'J9'], 'top')],
      wires: [wire('W1', 'bottom', ['C1', 'C9']), wire('W2', 'top', ['D1', 'D9'])],
      solderBridges: [{ side: 'bottom', a: 'F1', b: 'F2' }],
      legFolds: [{ lead: 'R1.a', to: 'B1' }]
    })
    const svg = boardPreviewSvg(board)
    const through = /<g data-through="bottom">(.*?)<\/g><g fill=/.exec(svg)![1]!
    expect(through).toContain('data-trail="T1" data-side="bottom"')
    expect(through).toContain('data-wire="W1" data-side="bottom"')
    expect(through).toContain('data-bridge="bottom"')
    expect(through).toContain('data-fold="R1.a"')
    expect(through).not.toContain('data-trail="T2"')
    expect(through).not.toContain('data-wire="W2"')
    // The bottom's wire is dashed; the top's is solid and drawn over the parts.
    expect(/data-wire="W1"[^>]*>(<path[^>]*>)/.exec(svg)![1]).toContain('stroke-dasharray')
    expect(/data-wire="W2"[^>]*>(<line[^>]*>)/.exec(svg)![1]).not.toContain('stroke-dasharray')
    expect(svg.indexOf('data-through=')).toBeLessThan(svg.indexOf('data-part="R1"'))
    expect(svg.indexOf('data-part="R1"')).toBeLessThan(svg.indexOf('data-wire="W2"'))
    // Not mirrored: column 1 is on the left on both sides (the trail runs left to right from A1).
    const x = (id: string) => Number(new RegExp(`data-trail="${id}"[^>]*>(?:<path d="M[^"]*"[^>]*>)*?<path d="M([-\\d.]+) `).exec(svg)![1])
    expect(x('T1')).toBe(0)
    expect(x('T2')).toBe(0)
  })

  it('a breadboard: its clips and rails as strips, the channel and a line beside each rail', () => {
    const svg = boardPreviewSvg(mk({ board: breadboard400(), parts: [part('U1', 'dip8', 'H5')] }))
    expect(svg).toContain('data-board="breadboard"')
    expect(count(svg, /data-strip=/g)).toBe(64)
    expect(svg).toContain('data-channel=')
    expect(count(svg, /data-rail="\+"/g)).toBe(2)
    expect(count(svg, /data-rail="-"/g)).toBe(2)
    // The preset draws the same way.
    expect(boardPreviewSvg(presetBoard('bb-400', 'x')!)).toContain('data-channel=')
  })

  it('cutouts and mounting holes are cut out of the board and outlined', () => {
    const board = mk({
      board: {
        cols: 14, rows: 12,
        cutouts: [{ kind: 'grid', from: 'D4', to: 'F7' }, { kind: 'round', x: 25.4, y: 20.32, diameterMm: 6 }],
        mountingHoles: [{ x: 2.54, y: 2.54, diameterMm: 3.2, clearanceMm: 1.5 }],
        blocked: [{ holes: ['L14'], reason: 'standoff' }]
      }
    })
    const svg = boardPreviewSvg(board)
    const boardPath = /<path data-board="perfboard" d="([^"]+)" fill-rule="evenodd"/.exec(svg)![1]!
    // The outline and three openings in one path.
    expect(count(boardPath, /Z/g)).toBe(4)
    expect([...svg.matchAll(/data-cutout="(\w+)"/g)].map(m => m[1])).toEqual(['grid', 'round'])
    expect(svg).toContain('data-mounting-hole="3.2"')
    expect(svg).toContain('data-blocked="L14"')
    expect(svg).toContain('stroke-dasharray="0.8 0.5"')
  })

  it('draws every footprint, each kind in its own shape', () => {
    for (const id of Object.keys(FOOTPRINTS)) {
      const fp = FOOTPRINTS[id]!
      const board = mk({ board: { cols: 30, rows: 30 }, parts: [part('X1', id, 'K10', fp.twoLead ? { to: `K${10 + fp.twoLead.minSpan}` } : {})] })
      expect(boardPreviewSvg(board), id).toContain(`data-part="X1" data-kind="${fp.shape}"`)
    }
    const one = (p: object) => /<g data-part="X1"[^>]*>(.*?)<\/g><(?:rect|circle)/.exec(boardPreviewSvg(mk({ parts: [p as BoardFile['parts'][number]] })))![1]!
    // A resistor's bands come from its value; a diode has one band and no resistor colours.
    expect(count(one(part('X1', 'axial', 'B2', { to: 'B6', value: '4k7' })), /<rect /g)).toBe(1 + 4)
    expect(count(one(part('X1', 'axial', 'B2', { to: 'B6', value: 'about right' })), /<rect /g)).toBe(1)
    expect(count(one(part('X1', 'axial', 'B2', { to: 'B6', value: '1N4001' })), /<rect /g)).toBe(1 + 1)
    // An LED takes its colour from its value; an electrolytic has its minus stripe.
    expect(one(part('X1', 'led-5mm', 'B2', { to: 'B3', value: 'green' }))).toContain('#2fb34a')
    expect(one(part('X1', 'cap-elec-5x11', 'B2', { to: 'B3' }))).toContain('#c9d2dc')
    // A socketed DIP: the frame, the chip, the notch and the pin-1 dot.
    expect(count(one(part('X1', 'dip8-socket', 'B2')), /<rect /g)).toBe(2)
    expect(count(one(part('X1', 'dip8', 'B2')), /<rect /g)).toBe(1)
    // A TO-220's metal tab.
    expect(one(part('X1', 'to220-igo', 'B2'))).toContain('#c0c4c8')
  })

  it('a part it cannot place is left out, not the picture', () => {
    const board = { ...mk({ parts: [axial('R1', 'B2', 'B6', null)] }) }
    board.parts = [...board.parts, part('Z9', 'no-such-footprint', 'A1') as BoardFile['parts'][number]]
    const svg = boardPreviewSvg(board)
    expect(svg).toContain('data-part="R1"')
    expect(svg).not.toContain('data-part="Z9"')
  })

  it('labels: every reference; the value where it fits; long values left to the parts list', () => {
    // A wide board leaves no room for a list: the values go on the board.
    const wide = mk({
      name: 'Wide', board: { cols: 30, rows: 8 },
      parts: [
        part('R1', 'axial', 'B2', { to: 'B6', value: '10k' }),
        part('U1', 'dip8-socket', 'C10', { value: 'NE555 (bipolar 555 timer)' }),
        part('D1', 'led-5mm', 'B20', { to: 'B21', value: 'LED red 5 mm' })
      ]
    })
    const svg = boardPreviewSvg(wide)
    expect(svg).not.toContain('data-list=')
    expect(label(svg, 'R1')).toBe('R1 10k')
    expect(label(svg, 'U1')).toBe('U1 NE555')
    expect(label(svg, 'D1')).toBe('D1')
    // A tall board has the list beside it: references on the board, values in the list.
    const at = ['B2', 'J2', 'Q3']
    const tall = boardPreviewSvg(mk({ name: 'Tall', board: { cols: 8, rows: 20 }, parts: wide.parts.map((x, i) => ({ ...x, at: at[i]!, ...(x.to ? { to: i ? 'Q4' : 'B6' } : {}) })) }))
    expect(label(tall, 'R1')).toBe('R1')
    const list = /<g data-list="parts"[^>]*>(.*?)<\/g>/.exec(tall)![1]!
    expect(texts(list)).toEqual(['D1', 'LED red 5 mm', 'R1', '10k', 'U1', 'NE555 (bipolar 555 timer)'])
  })

  it('the parts list says how many parts it has no room for', () => {
    const parts = Array.from({ length: 40 }, (_, i) => part(`R${i + 1}`, 'axial', `${String.fromCharCode(65 + (i % 20))}${i < 20 ? 1 : 6}`, { to: `${String.fromCharCode(65 + (i % 20))}${i < 20 ? 4 : 9}`, value: '1k' }))
    const svg = boardPreviewSvg(mk({ board: { cols: 10, rows: 22 }, parts }))
    const list = texts(/<g data-list="parts"[^>]*>(.*?)<\/g>/.exec(svg)![1]!)
    expect(list.at(-1)).toMatch(/^\+ \d+ more$/)
    expect((list.length - 1) / 2 + Number(/\d+/.exec(list.at(-1)!)![0])).toBe(40)
    expect(count(svg, /data-label=/g)).toBe(40)
  })

  it('the caption: the board\'s name, cut to fit, and what the board is; never a claim', () => {
    const svg = boardPreviewSvg(mk({ name: 'Fuzz Face', board: { cols: 12, rows: 6, strips: rows(12, 6) } }))
    const caption = texts(/<g data-caption="">(.*?)<\/g>/.exec(svg)![1]!)
    expect(caption).toEqual(['Fuzz Face', 'Stripboard, 12 × 6 holes (30 × 15 mm)'])
    const long = texts(/<g data-caption="">(.*?)<\/g>/.exec(boardPreviewSvg(mk({ name: 'x'.repeat(300) })))![1]!)
    expect(long[0]).toMatch(/^x+…$/)
    expect(textWidth(long[0]!, 30) + textWidth(long[1]!, 21)).toBeLessThan(1200 - 2 * 26)
    // Characters the font does not hold are left out; a name of nothing else leaves no name.
    expect(texts(/<g data-caption="">(.*?)<\/g>/.exec(boardPreviewSvg(mk({ name: '電源 PSU' })))![1]!)[0]).toBe('PSU')
    expect(texts(/<g data-caption="">(.*?)<\/g>/.exec(boardPreviewSvg(mk({ name: '電源' })))![1]!)).toHaveLength(1)
    expect(svg).not.toMatch(/safe|works|\bok\b/i)
  })

  it('text and ids from the board are escaped', () => {
    const evil = '"><script>alert(1)</script>'
    const svg = boardPreviewSvg(mk({
      name: evil,
      parts: [{ ...axial(evil, 'B2', 'B6', null), value: '<b>&' }],
      trails: [trail(`t${evil}`, ['A1', 'A9'])],
      wires: [{ ...wire(`w${evil}`, 'top', ['D1', 'D9']), color: 'red" onload="x' }]
    }))
    expect(svg).not.toContain('<script')
    expect(svg).not.toContain('onload')
    expect(svg).not.toContain('<b>')
    expect(svg).toContain('&lt;script&gt;')
    expect(svg).toContain('stroke="#1f6fb2"')
  })

  it('frames a tiny board and a large one inside the picture, above the caption', () => {
    for (const board of [presetBoard('chogori-22004515', 'tiny')!, presetBoard('proto-5x7', '5 × 7 cm')!, presetBoard('vero-95x127', 'big strip')!, presetBoard('bb-830', 'breadboard')!]) {
      const svg = boardPreviewSvg(board)
      const m = /<g transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([\d.]+)\)">/.exec(svg)!
      const [tx, ty, scale] = [Number(m[1]), Number(m[2]), Number(m[3])]
      const p = board.board.pitchMm
      const x0 = tx - (p / 2) * scale
      const x1 = tx + (board.board.cols - 0.5) * p * scale
      const y0 = ty - (p / 2) * scale
      const y1 = ty + (board.board.rows - 0.5) * p * scale
      expect(x0, board.name).toBeGreaterThanOrEqual(25)
      expect(x1, board.name).toBeLessThanOrEqual(1200 - 25)
      expect(y0, board.name).toBeGreaterThanOrEqual(25)
      expect(y1, board.name).toBeLessThanOrEqual(630 - 64 - 25)
      // It fills the height or the width, unless it is so small that the scale's limit holds it.
      const fills = y1 - y0 > 630 - 64 - 60 || x1 - x0 > 1200 - 60
      expect(fills || scale === 48, board.name).toBe(true)
    }
  })
})

describe('the font\'s widths', () => {
  it('the table in the repository is the one the font file gives', () => {
    expect(readFileSync(root(METRICS_FILE), 'utf8')).toBe(metricsSource(readFileSync(root(FONT_FILE)), FONT_FILE))
  })

  it('measures text with them, and leaves out what the font lacks', () => {
    const m = fontMetrics(readFileSync(root(FONT_FILE)))
    expect(m.family).toBe(FONT_FAMILY)
    expect(textWidth('R1', 1000)).toBe(m.widths.get(0x52)! + m.widths.get(0x31)!)
    expect(textWidth('R1', 10)).toBeCloseTo(textWidth('R1', 1000) / 100, 9)
    // Greek Ω and μ are drawn with the ohm and micro signs, which the font holds.
    expect(printable('  4k7\n \u03a9  × \u03bc ')).toBe('4k7 \u2126 × \u00b5')
    expect(printable('抵抗 R1 \u0007 Жук')).toBe('R1')
  })
})
