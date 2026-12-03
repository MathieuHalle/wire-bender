// The preview picture as a layout drawing (spec 2026-12-01 preview picture): what is in the SVG
// for each kind of board. How it looks is judged by eye; what it holds is pinned here.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { presetBoard } from '~core/boardPresets'
import { FOOTPRINTS } from '~core/footprints'
import type { BoardFile } from '~core/schema'
import { holeMm, parseHole } from '~core/holes'
import { boardPreviewSvg, FONT_FAMILY, MAX_LABELS, MAX_PREVIEW_OPENINGS, MAX_PREVIEW_PARTS, MAX_PREVIEW_POINTS, previewDrawable, printable, TEXT_MAX, textWidth } from '../../export/previewSvg'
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

  it('no parts list unless it adds something: a part without a value is not listed, and one entry is no list', () => {
    const tall = (parts: ReturnType<typeof part>[]) => boardPreviewSvg(mk({ name: 'Tall', board: { cols: 8, rows: 20 }, parts }))
    const boardX = (svg: string) => Number(/<g transform="translate\(([-\d.]+)/.exec(svg)![1])
    // Two-account browser test, 2026-12-03: one resistor with no value drew "R1" on the part and a second "R1" alone in the margin.
    const one = tall([part('R1', 'axial', 'B2', { to: 'B6' })])
    expect(one).not.toContain('data-list=')
    expect(count(one, />R1</g)).toBe(1)
    expect(label(one, 'R1')).toBe('R1')
    // Bare references, however many: nothing the board does not say.
    const bare = tall([part('R1', 'axial', 'B2', { to: 'B6' }), part('R2', 'axial', 'D2', { to: 'D6' }), part('R3', 'axial', 'F2', { to: 'F6' })])
    expect(bare).not.toContain('data-list=')
    // One value alone goes on the board, not in a one-line list.
    const single = tall([part('R1', 'axial', 'B2', { to: 'B6', value: '10k' }), part('R2', 'axial', 'D2', { to: 'D6' })])
    expect(single).not.toContain('data-list=')
    expect(label(single, 'R1')).toBe('R1 10k')
    // Two values: the list, with those two; the part without a value is on the board only.
    const two = tall([part('R1', 'axial', 'B2', { to: 'B6', value: '10k' }), part('R2', 'axial', 'D2', { to: 'D6' }), part('R3', 'axial', 'F2', { to: 'F6', value: '4k7' })])
    expect(texts(/<g data-list="parts"[^>]*>(.*?)<\/g>/.exec(two)![1]!)).toEqual(['R1', '10k', 'R3', '4k7'])
    expect(label(two, 'R2')).toBe('R2')
    // Without the list the board has the room: it sits in the middle, not pushed aside.
    expect(boardX(one)).toBeGreaterThan(boardX(two))
    expect(boardX(one)).toBe(boardX(tall([])))
  })

  it('the example boards keep their parts list: every part that has a value', () => {
    for (const file of ['docs/format/examples/channel-board-2.wirebender.json', 'tests/fixtures/channel-board-2.json']) {
      const board = JSON.parse(readFileSync(root(file), 'utf8')) as BoardFile
      const list = texts(/<g data-list="parts"[^>]*>(.*?)<\/g>/.exec(boardPreviewSvg(board))?.[1] ?? '')
      const valued = board.parts.filter(x => x.value)
      expect(valued.length, file).toBeGreaterThan(20)
      expect(list.length, file).toBe(2 * valued.length)
      expect(list.slice(0, 2), file).toEqual(['DA1', 'Diode 1N4001'])
    }
    // The one-part example: its value is on the board, with no list of one line.
    const minimal = boardPreviewSvg(JSON.parse(readFileSync(root('docs/format/examples/minimal.wirebender.json'), 'utf8')) as BoardFile)
    expect(minimal).not.toContain('data-list=')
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

  it('the caption\'s mark: after the board line, the name cut first; capped, printable, escaped; none unless given', () => {
    const caption = (svg: string) => texts(/<g data-caption="">(.*?)<\/g>/.exec(svg)![1]!)
    const board = mk({ name: 'Fuzz Face', board: { cols: 12, rows: 6, strips: rows(12, 6) } })
    const svg = boardPreviewSvg(board, undefined, { mark: 'wire.example.org' })
    expect(caption(svg)).toEqual(['Fuzz Face', 'Stripboard, 12 × 6 holes (30 × 15 mm)', 'wire.example.org'])
    // The mark ends at the right margin; the board line ends before it, with room between.
    const x = (re: RegExp) => Number(re.exec(svg)![1])
    expect(x(/<text data-mark="" x="([\d.]+)"/)).toBe(1200 - 26)
    const whatEnd = x(/<text x="([\d.]+)"[^>]*text-anchor="end" fill="#b9c7bf"/)
    expect(whatEnd).toBeLessThan(1200 - 26 - textWidth('wire.example.org', 21) - 20)
    // No mark: the caption as it always was, to the byte.
    for (const none of [{}, { mark: null }, { mark: '' }, { mark: '  ' }, { mark: '電源' }]) expect(boardPreviewSvg(board, undefined, none)).toBe(boardPreviewSvg(board))
    expect(boardPreviewSvg(board)).not.toContain('data-mark')
    // A long name gives way first: all three fit in the picture, the board line and the mark whole.
    const site = 'boards.a-long-site-name.example.org/b'
    const long = caption(boardPreviewSvg(mk({ name: 'x'.repeat(300) }), undefined, { mark: site }))
    expect(long[0]).toMatch(/^x+…$/)
    expect(long.slice(1)).toEqual(['One-sided perfboard, 10 × 10 holes (25 × 25 mm)', site])
    const used = (c: string[]) => textWidth(c[0]!, 30) + textWidth(c[1]!, 21) + textWidth(c[2]!, 21) + 40 + 30
    expect(used(long)).toBeLessThanOrEqual(1200 - 2 * 26)
    // The widest mark there can be (40 capital W): the name keeps a quarter of the strip, the board line is cut next.
    const widest = caption(boardPreviewSvg(mk({ name: 'x'.repeat(300) }), undefined, { mark: 'W'.repeat(40) }))
    expect(widest).toHaveLength(3)
    expect(widest[0]).toMatch(/^x{10,}…$/)
    expect(widest[1]).toMatch(/^One-sided.*…$/)
    expect(widest[2]).toMatch(/^W+…$/)
    expect(used(widest)).toBeLessThanOrEqual(1200 - 2 * 26)
    // A short name takes only what it needs.
    expect(caption(boardPreviewSvg(mk({ name: 'Amp' }), undefined, { mark: site }))).toEqual(['Amp', 'One-sided perfboard, 10 × 10 holes (25 × 25 mm)', site])
    // Like any text: 40 characters at most, only what the font holds, escaped.
    expect(caption(boardPreviewSvg(board, undefined, { mark: 'y'.repeat(90) })).at(-1)).toBe('y'.repeat(40))
    expect(caption(boardPreviewSvg(board, undefined, { mark: 'wb\u0007 電 \n net' })).at(-1)).toBe('wb net')
    const hostile = boardPreviewSvg(board, undefined, { mark: '</text><image href="/etc/passwd"/> & "q"' })
    expect(hostile).not.toContain('<image')
    expect(hostile).toContain('&lt;/text&gt;&lt;image href=&quot;/etc/passwd&quot;/&gt; &amp; &quot;q&quot;</text>')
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

describe('where things are drawn', () => {
  const xy = (name: string) => holeMm(parseHole(name), 2.54)
  /** The group of part X1, and a point of it turned as its `rotate(deg cx cy)` turns it. */
  const drawn = (p: object) => {
    const svg = boardPreviewSvg(mk({ parts: [p as BoardFile['parts'][number]] }))
    const inner = /<g data-part="X1"[^>]*>(.*?)<\/g><(?:rect|circle)/.exec(svg)![1]!
    const t = /rotate\(([-\d.]+) ([-\d.]+) ([-\d.]+)\)/.exec(inner)!
    const [deg, cx, cy] = [Number(t[1]), Number(t[2]), Number(t[3])]
    const turn = (x: number, y: number) => {
      const r = (deg * Math.PI) / 180
      return { x: cx + (x - cx) * Math.cos(r) - (y - cy) * Math.sin(r), y: cy + (x - cx) * Math.sin(r) + (y - cy) * Math.cos(r) }
    }
    return { inner, turn }
  }
  const dist = (p: { x: number, y: number }, hole: string) => Math.hypot(p.x - xy(hole).x, p.y - xy(hole).y)
  /** Lead a at `at`, lead b at `to`: left to right, right to left, downward, upward. */
  const ways: [string, string][] = [['C2', 'C6'], ['C6', 'C2'], ['B4', 'F4'], ['F4', 'B4']]

  it('a cut is drawn at its hole', () => {
    const svg = boardPreviewSvg(mk({ board: { cols: 10, rows: 4, strips: rows(10, 4) }, cuts: ['B5', 'D9'] }))
    for (const name of ['B5', 'D9']) {
      const c = new RegExp(`<g data-cut="${name}"><circle cx="([-\\d.]+)" cy="([-\\d.]+)"`).exec(svg)!
      expect({ x: Number(c[1]), y: Number(c[2]) }, name).toEqual(xy(name))
    }
    expect(xy('B5')).toEqual({ x: 10.16, y: 2.54 })
  })

  it('a diode\'s band is at lead b (the cathode), whichever way the diode lies', () => {
    for (const [at, to] of ways) {
      const { inner, turn } = drawn(part('X1', 'axial', at, { to, value: '1N4001' }))
      const band = [...inner.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([-\d.]+)" height="([-\d.]+)"/g)][1]!.slice(1).map(Number)
      const centre = turn(band[0]! + band[2]! / 2, band[1]! + band[3]! / 2)
      expect(dist(centre, to), `${at}>${to}`).toBeLessThan(dist(centre, at) - 3)
    }
  })

  it('an LED\'s flat and an electrolytic\'s minus stripe are at lead b', () => {
    for (const footprint of ['led-5mm', 'cap-elec-8x12']) {
      const span = FOOTPRINTS[footprint]!.twoLead!.minSpan
      for (const [at, to] of [['C2', `C${2 + span}`], [`C${2 + span}`, 'C2'], ['B4', `${String.fromCharCode(66 + span)}4`], [`${String.fromCharCode(66 + span)}4`, 'B4']] as [string, string][]) {
        const { inner, turn } = drawn(part('X1', footprint, at, { to }))
        // The mark's path starts and ends on its chord: the flat itself, the stripe's inner edge.
        const m = /<path d="M([-\d.]+) ([-\d.]+)A[^"]* ([-\d.]+) ([-\d.]+)Z"/.exec(inner)!
        const chord = turn((Number(m[1]) + Number(m[3])) / 2, (Number(m[2]) + Number(m[4])) / 2)
        expect(dist(chord, to), `${footprint} ${at}>${to}`).toBeLessThan(dist(chord, at))
      }
    }
  })

  it('a bottom-side trail and wire run between their holes as seen from the top: not mirrored', () => {
    const svg = boardPreviewSvg(mk({
      board: { cols: 12, rows: 6 },
      trails: [trail('T1', ['B3', 'B9', 'E9'], 'bottom')],
      wires: [wire('W1', 'bottom', ['A2', 'A5'])]
    }))
    const d = (attr: string) => new RegExp(`${attr}[^>]*><path d="([^"]+)"`).exec(svg)![1]
    expect(d('data-trail="T1"')).toBe('M5.08 2.54L20.32 2.54L20.32 10.16')
    expect(d('data-wire="W1"')).toBe('M2.54 0L10.16 0')
    expect([xy('B3'), xy('B9'), xy('E9')]).toEqual([{ x: 5.08, y: 2.54 }, { x: 20.32, y: 2.54 }, { x: 20.32, y: 10.16 }])
  })
})

describe('labels keep off wires and each other', () => {
  const xy = (name: string) => holeMm(parseHole(name), 2.54)
  type B = { x0: number, y0: number, x1: number, y1: number }
  /** The box of each line of a part's label, in board mm: its text measured with the font's widths, its capitals' height. */
  const labelBoxes = (svg: string, ref: string): (B & { text: string })[] => {
    const g = new RegExp(`<g data-label="${ref}">(.*?)</g>`).exec(svg)![1]!
    return [...g.matchAll(/<text\b[^>]* x="([-\d.]+)" y="([-\d.]+)" font-size="([-\d.]+)"[^>]*>(.*?)<\/text>/g)].map((m) => {
      const [x, y, size] = [Number(m[1]), Number(m[2]), Number(m[3])]
      const text = m[4]!.replace(/<[^>]+>/g, '')
      const w = textWidth(text, size)
      return { text, x0: x - w / 2, x1: x + w / 2, y0: y - 0.698 * size, y1: y }
    })
  }
  const meet = (a: B, b: B) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
  /** A straight top-side link as it is drawn: the insulation (1.5 mm wide) and the dot at each end (0.85 mm and its edge). */
  const wireShapes = ([a, z]: string[]): B[] => {
    const [p, q] = [xy(a!), xy(z!)]
    return [
      { x0: Math.min(p.x, q.x) - 0.75, y0: Math.min(p.y, q.y) - 0.75, x1: Math.max(p.x, q.x) + 0.75, y1: Math.max(p.y, q.y) + 0.75 },
      ...[p, q].map(c => ({ x0: c.x - 0.96, y0: c.y - 0.96, x1: c.x + 0.96, y1: c.y + 0.96 }))
    ]
  }
  const strip = (parts: object[], links: string[][]) => mk({
    board: { cols: 20, rows: 8, strips: rows(20, 8) },
    parts: parts as BoardFile['parts'], wires: links.map((w, i) => wire(`W${i}`, 'top', w))
  })
  const onWire = (svg: string, ref: string, links: string[][]) => labelBoxes(svg, ref).some(b => links.flatMap(wireShapes).some(w => meet(b, w)))

  it('a wire link beside a resistor: the label\'s box does not meet the wire or its end dots', () => {
    const r3 = part('R3', 'axial', 'C5', { to: 'C9', value: '470R' })
    // The link lies along the resistor in the next row: where the label would go first.
    for (const links of [[['B5', 'B9']], [['D5', 'D9']], [['B5', 'B9'], ['D5', 'D9']], [['A7', 'B7']], [['B4', 'D4'], ['B10', 'D10'], ['B6', 'B8']]]) {
      const svg = boardPreviewSvg(strip([r3], links))
      expect(label(svg, 'R3'), JSON.stringify(links)).toMatch(/^R3/)
      expect(onWire(svg, 'R3', links), JSON.stringify(links)).toBe(false)
    }
    // With nothing in the way it is where it always was: above the body, with its value.
    const alone = labelBoxes(boardPreviewSvg(strip([r3], [])), 'R3')
    expect(alone.map(b => b.text)).toEqual(['R3 470R'])
    expect(alone[0]!.y1).toBeLessThan(xy('C5').y)
    // The link above it sends the label below.
    const below = labelBoxes(boardPreviewSvg(strip([r3], [['B5', 'B9']])), 'R3')
    expect(below.map(b => b.text)).toEqual(['R3 470R'])
    expect(below[0]!.y0).toBeGreaterThan(xy('C5').y)
  })

  it('a wire laid over a body: the label inside the body moves off it, or goes beside', () => {
    // A link across a chip, and one across a part whose label sat inside it (0.3.0 drew both labels over the wire).
    const chip = [part('U1', 'dip8', 'C5', { value: 'NE555' })]
    const fuse = [part('F1', 'axial', 'C5', { to: 'C10', value: 'fuse' })]
    for (const [parts, ref, links] of [[chip, 'U1', [['B7', 'G7']]], [chip, 'U1', [['B6', 'G6'], ['B7', 'G7']]], [fuse, 'F1', [['B7', 'D7']]]] as [object[], string, string[][]][]) {
      const svg = boardPreviewSvg(strip(parts, links))
      expect(label(svg, ref)).toMatch(new RegExp(`^${ref}`))
      expect(onWire(svg, ref, links), `${ref} ${JSON.stringify(links)}`).toBe(false)
    }
  })

  it('no two labels meet, and with no free spot a label goes where it covers least, inside the picture', () => {
    // Resistors in every other row, links between them: little room, and none for some.
    const parts = Array.from({ length: 8 }, (_, i) => part(`R${i + 1}`, 'axial', `${'ACEG'[i % 4]}${i < 4 ? 2 : 11}`, { to: `${'ACEG'[i % 4]}${i < 4 ? 6 : 15}`, value: '470R' }))
    const links = [['B2', 'B6'], ['D2', 'D6'], ['F2', 'F6'], ['B11', 'B15'], ['D11', 'D15'], ['F11', 'F15'], ['A8', 'H8'], ['A9', 'H9']]
    const svg = boardPreviewSvg(strip(parts, links))
    const all = parts.map(x => labelBoxes(svg, x.ref))
    expect(all.every(l => l.length === 1)).toBe(true)
    const boxes = all.map(l => l[0]!)
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(meet(boxes[i]!, boxes[j]!), `${boxes[i]!.text} / ${boxes[j]!.text}`).toBe(false)
    for (const x of parts) expect(onWire(svg, x.ref, links), x.ref).toBe(false)
    // Hemmed in on every side by links, with a link over the body too: still labelled, on the board.
    const boxed = strip([part('R1', 'axial', 'D8', { to: 'D12', value: '470R' })], [['C7', 'C13'], ['E7', 'E13'], ['B6', 'F6'], ['B14', 'F14'], ['B10', 'F10']])
    const hemmed = labelBoxes(boardPreviewSvg(boxed), 'R1')
    expect(hemmed).toHaveLength(1)
    expect(hemmed[0]!.text).toMatch(/^R1/)
    expect(hemmed[0]!.x0).toBeGreaterThan(xy('A1').x - 1.27)
    expect(hemmed[0]!.x1).toBeLessThan(xy('A20').x + 1.27)
  })
})

describe('a hostile board costs no more than a plain one', () => {
  /** Milliseconds `f` takes, and what it gives. Each is under 20 ms on the machine this was written on. */
  const timed = <T>(f: () => T): { ms: number, out: T } => {
    const t = performance.now()
    const out = f()
    return { ms: performance.now() - t, out }
  }
  const LIMIT = 500

  it('an 80,000-character name', () => {
    const board = mk({ name: 'W'.repeat(80_000) })
    const { ms, out } = timed(() => boardPreviewSvg(board))
    expect(ms).toBeLessThan(LIMIT)
    expect(out.length).toBeLessThan(40_000)
  })

  it('a 40,000-character value in the parts list, and one of 80,000 spaces', () => {
    for (const value of ['k'.repeat(40_000), `${' '.repeat(80_000)}(`, `10k${' '.repeat(80_000)}`, '('.repeat(80_000)]) {
      // Two plain values beside it, so the list is drawn whatever the hostile one reads as.
      const board = mk({ board: { cols: 8, rows: 20 }, parts: [part('R1', 'axial', 'B2', { to: 'B6', value }), part('R2', 'axial', 'D2', { to: 'D6', value: '1k' }), part('R3', 'axial', 'F2', { to: 'F6', value: '1k' })] })
      const tall = timed(() => boardPreviewSvg(board))
      expect(tall.ms, value.slice(0, 5)).toBeLessThan(LIMIT)
      expect(tall.out).toContain('data-list=')
      const wide = timed(() => boardPreviewSvg({ ...board, board: { ...board.board, cols: 30, rows: 8 } }))
      expect(wide.ms, value.slice(0, 5)).toBeLessThan(LIMIT)
    }
  })

  it('no text of the board is read past its first 200 characters', () => {
    const long = `${'a'.repeat(TEXT_MAX)}QQQ`
    const svg = boardPreviewSvg(mk({
      name: long, board: { cols: 8, rows: 20 },
      parts: [{ ...part(long, 'axial', 'B2', { to: 'B6', value: long, label: long }) }],
      trails: [trail(long, ['A1', 'A5'])], wires: [wire(`w${long}`, 'top', ['D1', 'D5'])]
    }))
    expect(svg).not.toContain('Q')
    // A long reference does not push the board out of the frame.
    expect(Number(/translate\(([-\d.]+) /.exec(svg)![1])).toBeGreaterThan(0)
    expect(printable(long)).toHaveLength(TEXT_MAX)
  })

  it('20,000 overlapping parts: too many to draw, said in one pass; the most it draws stay quick', () => {
    const pile = (count: number) => Array.from({ length: count }, (_, i) => part(`R${i}`, 'axial', 'B2', { to: 'B6', value: '10k' }))
    const huge = { ...mk({ board: { cols: 30, rows: 8 } }), parts: pile(20_000) as BoardFile['parts'] }
    const said = timed(() => previewDrawable(huge))
    expect(said.out).toBe(false)
    expect(said.ms).toBeLessThan(50)
    // Drawn all the same, it draws no more than the limit.
    const forced = timed(() => boardPreviewSvg(huge))
    expect(forced.ms).toBeLessThan(LIMIT)
    expect(count(forced.out, /data-part=/g)).toBe(MAX_PREVIEW_PARTS)

    const most = { ...huge, parts: pile(MAX_PREVIEW_PARTS) as BoardFile['parts'] }
    expect(previewDrawable(most)).toBe(true)
    const { ms, out } = timed(() => boardPreviewSvg(most))
    expect(ms).toBeLessThan(LIMIT)
    expect(count(out, /data-label=/g)).toBe(MAX_LABELS)
  })

  it('the most parts, each of 40 pins, with the most copper: still quick', () => {
    const base = mk({ board: { cols: 130, rows: 150, type: 'two-sided' } })
    const board: BoardFile = {
      ...base,
      parts: Array.from({ length: MAX_PREVIEW_PARTS }, (_, i) => part(`U${i}`, 'dip40-wide', `${'ABCDEFGH'[i % 8]}${1 + (i % 120)}`, { value: 'x'.repeat(TEXT_MAX) })) as BoardFile['parts'],
      wires: Array.from({ length: MAX_PREVIEW_POINTS / 2 }, (_, i) => wire(`W${i}`, 'top', ['A1', `A${2 + (i % 100)}`]))
    }
    expect(previewDrawable(board)).toBe(true)
    expect(timed(() => boardPreviewSvg(board)).ms).toBeLessThan(LIMIT)
  })

  it('too much copper or too many openings is not drawable either', () => {
    const base = mk()
    expect(previewDrawable(base)).toBe(true)
    expect(previewDrawable({ ...base, wires: [{ ...wire('W1', 'top', ['A1', 'A2']), bareSegments: Array.from({ length: MAX_PREVIEW_POINTS }, (_, i) => i) }] })).toBe(false)
    expect(previewDrawable({ ...base, trails: Array.from({ length: MAX_PREVIEW_POINTS / 2 + 1 }, (_, i) => trail(`T${i}`, ['A1', 'A2'])) })).toBe(false)
    expect(previewDrawable({ ...base, cuts: Array.from({ length: MAX_PREVIEW_POINTS + 1 }, () => 'A1') })).toBe(false)
    expect(previewDrawable({ ...base, board: { ...base.board, blocked: [{ holes: Array.from({ length: MAX_PREVIEW_POINTS + 1 }, () => 'A1'), reason: 'x' }] } })).toBe(false)
    const holes = (k: number) => Array.from({ length: k }, () => ({ x: 5, y: 5, diameterMm: 3 }))
    expect(previewDrawable({ ...base, board: { ...base.board, mountingHoles: holes(MAX_PREVIEW_OPENINGS) } })).toBe(true)
    expect(previewDrawable({ ...base, board: { ...base.board, mountingHoles: holes(MAX_PREVIEW_OPENINGS + 1) } })).toBe(false)
  })

  it('the drawing holds no element that could make a renderer read a file or run anything', () => {
    const evil = '<image href="/etc/passwd"/><use href="x#y"/><script>1</script><foreignObject/>'
    const svg = boardPreviewSvg(mk({
      name: evil, board: { cols: 8, rows: 20 },
      parts: [{ ...part(evil, 'axial', 'B2', { to: 'B6', value: evil, label: evil }) }],
      trails: [trail(evil, ['A1', 'A5'])], wires: [wire(`w${evil}`, 'top', ['D1', 'D5'])]
    }))
    expect(svg).not.toMatch(/<\s*(image|feImage|use|foreignObject|script|style|a)\b/i)
    expect(svg).not.toMatch(/\bhref\s*=\s*"/)
    expect(svg).toContain('&lt;image href=')
    // Only these elements are ever written.
    expect([...new Set([...svg.matchAll(/<([a-zA-Z]+)\b/g)].map(m => m[1]))].sort()).toEqual(['circle', 'g', 'line', 'path', 'rect', 'svg', 'text'])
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
