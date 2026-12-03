// The picture of a board for link previews (spec 2026-12-01 preview picture): a layout drawing
// as the forums draw them. Everything is seen from the parts side, nothing is mirrored: the
// strips, the bottom's trails and wires show through the board; parts are drawn by kind and
// labelled; cuts are marked over the parts. Pure: a board in, an SVG string out. Its text names
// one font family (`FONT_FAMILY`); whoever turns the SVG into pixels loads that font.
import { boardOutline, existingHoles } from '../core/boardShape'
import { boardSummary } from '../core/boardSummary'
import { safeColor } from '../core/color'
import { cutoutShape, mountingShapes, type FeatureShape } from '../core/features'
import {
  canTabDir, DIP_SOCKET_RIM_MM, FOOTPRINT_PITCH_MM, isDiodePart, isStanding, placePart, rotateOffset, tabPlateMm,
  type PlacedPart, type Rect
} from '../core/footprints'
import { holeMm, parseHole, type Hole } from '../core/holes'
import { beforeBracket, VALUE_LABEL_MAX } from '../core/partLabel'
import { COLORS } from '../core/scene3d/dims'
import { GLASS_DIODE, ledColor } from '../core/scene3d/parts'
import { BAND_COLORS, resistorBands } from '../core/scene3d/resistorBands'
import type { BoardFile, Side } from '../core/schema'
import { isBreadboard, isStripboard, stripSegments } from '../core/strips'
import { CAP_HEIGHT, FONT_FAMILY, UNITS_PER_EM, WIDTH_RUNS } from './previewFontMetrics'
import { COPPER, esc, INSULATED_FALLBACK } from './svg'

export { FONT_FAMILY }

const INK = '#16201b'
const MUTED = '#5b6a62'
export const PREVIEW_BACKGROUND = '#dfe7e2'
/** Free space round the drawing, px. */
const MARGIN = 26
/** The caption strip along the bottom, px. */
const CAPTION = 64
/** The largest scale, px per mm, so a 2 × 2 board is not drawn as four giant holes. */
const MAX_PX_PER_MM = 48
/** The parts list: its text and line, px; the least room it is drawn in; the gap to the board. */
const LIST_FONT = 22
const LIST_LINE = 30
const LIST_MIN = 250
const LIST_GAP = 40
const LIST_COLUMN = 300
/** The list is drawn for at least this many parts that have a value: one line beside a board reads as a stray label. */
const LIST_MIN_ENTRIES = 2
/** Part labels, px: never smaller than the first, never larger than the second. */
const LABEL_MIN = 17
const LABEL_MAX = 30
/** The caption's smaller text (the board line, the mark), px; and the room between those two. */
const CAPTION_SMALL = 21
const MARK_GAP = 30
/** A reference on the board is cut to this many characters (the parts list has it whole). */
const REF_MAX = 12
/** No label reaches further from its part than this many times its text size (22 characters and a gap). */
const LABEL_REACH = 16

const STRIP_FILL = '#e3bc8b'
const STRIP_EDGE = '#c99a63'
const CUT = '#b3261e'
const RAIL: Record<'+' | '-', string> = { '+': '#d62839', '-': '#1f5fbf' }

type Pt = { x: number, y: number }
interface Box { x0: number, y0: number, x1: number, y1: number }

/** Short decimal: 2 places, no -0. */
function n(x: number): string {
  const v = Math.round(x * 100) / 100
  return String(v === 0 ? 0 : v)
}

// ---- text: measured with the font's own widths ------------------------------------------------

const WIDTHS = new Map<number, number>()
for (const run of WIDTH_RUNS) for (let i = 1; i < run.length; i++) WIDTHS.set(run[0]! + i - 1, run[i]!)

/** Greek letters the font holds only as their signs: Ω as the ohm sign, μ as the micro sign. */
const SIGNS: Record<string, string> = { Ω: '\u2126', μ: '\u00b5' }

/**
 * The most of any text of the board that is ever read, in UTF-16 units: the name, a part's
 * reference, value and label, an id. The picture cannot show more, and nothing here (measuring,
 * fitting, a regex) then costs more than this, whatever the board says.
 */
export const TEXT_MAX = 200
/** A board with more parts, or more copper and marks, gets the plain picture (`previewDrawable`). */
export const MAX_PREVIEW_PARTS = 500
/** Trail and wire points, joints, bare segments, bridges, folded legs, cuts and blocked holes, together. */
export const MAX_PREVIEW_POINTS = 5000
/** Cutouts and mounting holes, together: every hole is tested against each. */
export const MAX_PREVIEW_OPENINGS = 100
/** Parts that get a label on the board, largest first; the rest are drawn without one. */
export const MAX_LABELS = 150
/** The most characters of a caption mark (`PreviewOptions.mark`) that are drawn. */
export const MARK_MAX = 40

const clip = (s: string | undefined): string => (s ?? '').slice(0, TEXT_MAX)

/**
 * True when the board is small enough to draw: its parts, its copper and its openings are each
 * under their limit. One pass over the board, no drawing. (The number of holes is the caller's.)
 */
export function previewDrawable(board: BoardFile): boolean {
  if (board.parts.length > MAX_PREVIEW_PARTS) return false
  if ((board.board.cutouts?.length ?? 0) + (board.board.mountingHoles?.length ?? 0) > MAX_PREVIEW_OPENINGS) return false
  let points = board.solderBridges.length + board.legFolds.length + (board.cuts?.length ?? 0)
  for (const t of board.trails) points += t.points.length + t.joints.length
  for (const w of board.wires) points += w.points.length + w.joints.length + w.bareSegments.length
  for (const z of board.board.blocked) points += z.holes.length
  return points <= MAX_PREVIEW_POINTS
}

/** `s` (its first `TEXT_MAX` units) with the characters the font does not hold left out, and its white space tidied. */
export function printable(s: string): string {
  const out: string[] = []
  let space = false
  for (const raw of clip(s)) {
    const c = SIGNS[raw] ?? raw
    if (c.trim() === '') space = out.length > 0
    else if (WIDTHS.has(c.codePointAt(0)!)) {
      if (space) out.push(' ')
      space = false
      out.push(c)
    }
  }
  return out.join('')
}

/** The width of printable text at `size`, in the unit of `size`. */
export function textWidth(s: string, size: number): number {
  let w = 0
  for (const c of s) w += WIDTHS.get(c.codePointAt(0)!) ?? 0
  return (w / UNITS_PER_EM) * size
}

const ELLIPSIS = WIDTHS.has(0x2026) ? '…' : '...'

/** `s` cut to fit `max`, ending in an ellipsis when it was cut; '' when not even that fits. */
function fitText(s: string, size: number, max: number): string {
  if (textWidth(s, size) <= max) return s
  // One pass: the longest start of `s` that fits with the ellipsis after it.
  const room = max - textWidth(ELLIPSIS, size)
  let w = 0
  let kept = ''
  for (const c of s) {
    w += textWidth(c, size)
    if (w > room) break
    kept += c
  }
  kept = kept.trimEnd()
  return kept ? `${kept}${ELLIPSIS}` : ''
}

const byRef = new Intl.Collator('en', { numeric: true })

// ---- small geometry ---------------------------------------------------------------------------

const boxOf = (r: Rect): Box => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h })
const grown = (b: Box, d: number): Box => ({ x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d })
const hits = (a: Box, b: Box) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
const inside = (a: Box, b: Box) => a.x0 >= b.x0 && a.x1 <= b.x1 && a.y0 >= b.y0 && a.y1 <= b.y1

/** True for a colour dark enough that text on it must be light. */
function isDark(hex: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return false
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map(v => parseInt(v, 16) / 255) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5
}

const circlePath = (cx: number, cy: number, r: number) =>
  `M${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)}Z`
const rectPath = (b: Box) => `M${n(b.x0)} ${n(b.y0)}H${n(b.x1)}V${n(b.y1)}H${n(b.x0)}Z`
const featurePath = (f: FeatureShape) => (f.kind === 'circle' ? circlePath(f.cx, f.cy, f.r) : rectPath(f))
const featureBox = (f: FeatureShape): Box => (f.kind === 'circle' ? { x0: f.cx - f.r, y0: f.cy - f.r, x1: f.cx + f.r, y1: f.cy + f.r } : f)

const rect = (b: Box, attrs: string) => `<rect x="${n(b.x0)}" y="${n(b.y0)}" width="${n(b.x1 - b.x0)}" height="${n(b.y1 - b.y0)}" ${attrs}/>`
const circle = (c: Pt, r: number, attrs: string) => `<circle cx="${n(c.x)}" cy="${n(c.y)}" r="${n(r)}" ${attrs}/>`
const line = (a: Pt, b: Pt, attrs: string) => `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" ${attrs}/>`
const poly = (pts: Pt[], attrs: string) => `<path d="${pts.map((q, i) => `${i ? 'L' : 'M'}${n(q.x)} ${n(q.y)}`).join('')}" ${attrs}/>`

/** Runs `f`; a board with a bad hole name or an unknown footprint loses that item, not the picture. */
function each<T>(items: readonly T[], f: (item: T) => string): string {
  return items.map((item) => {
    try {
      return f(item)
    } catch {
      return ''
    }
  }).join('')
}

// ---- parts by kind ----------------------------------------------------------------------------

interface Drawn {
  pp: PlacedPart
  /** Leads, under every body. */
  under: string
  body: string
  pins: string
  /** The body's box, board mm, and the colour a label inside it sits on. */
  box: Box
  fill: string
  round: boolean
  /** The body carries marks a label would hide (a resistor's bands): label it beside the body first. */
  marked: boolean
  /** What a label inside the body must stay clear of: the pins, a terminal's screws. */
  keep: Box[]
}

const EDGE = `stroke="${INK}" stroke-width="0.16"`

function drawPart(pp: PlacedPart, pitch: number): Drawn {
  const { fp, part } = pp
  const mm = (h: Hole) => holeMm(h, pitch)
  const pins = pp.pins.map(p => mm(p.hole))
  const r = pp.bodyRectMm
  const box = boxOf(r)
  const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
  const text = `${part.value ?? ''} ${part.label ?? ''}`
  let under = ''
  let body: string
  let fill = '#ffffff'
  let marked = false
  let round = !!fp.body.round
  let pinFill = '#d5d9dc'
  /** How far round each pin a label inside the body stays away, mm. */
  let clear = 0.6

  /** A footprint-mm rectangle (from pin 1, rotation 0) as it lies on the board. */
  const origin = holeMm(parseHole(part.at), FOOTPRINT_PITCH_MM)
  const local = (x: number, y: number): Pt => {
    const q = rotateOffset(x * (part.flip ? -1 : 1), y, part.rotation)
    return { x: origin.x + q.dx, y: origin.y + q.dy }
  }
  const localBox = (x: number, y: number, w: number, h: number): Box => {
    const a = local(x, y)
    const b = local(x + w, y + h)
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }
  }
  const lr = fp.body.rect
  const plain = (color: string, rx = 0.4, extra = '') => {
    fill = color
    return rect(box, `rx="${rx}" fill="${color}" ${EDGE}${extra}`)
  }

  if (fp.twoLead && pins.length === 2) {
    const [a, b] = pins as [Pt, Pt]
    const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
    under = line(a, b, `stroke="#8d969b" stroke-width="0.55" stroke-linecap="round"`)
    /** Drawn lying along +x about the body's centre, then turned onto the leads. */
    const turned = (inner: string) => `<g transform="rotate(${n(deg)} ${n(c.x)} ${n(c.y)})">${inner}</g>`
    const W = lr.w
    const H = lr.h
    const lying: Box = { x0: c.x - W / 2, y0: c.y - H / 2, x1: c.x + W / 2, y1: c.y + H / 2 }
    const band = (at: number, w: number, color: string) =>
      rect({ x0: c.x + at - w / 2, y0: lying.y0 + 0.08, x1: c.x + at + w / 2, y1: lying.y1 - 0.08 }, `fill="${color}"`)
    if (isStanding(part, fp)) {
      // Stood on end over lead a: a circle, the other lead looped over to b.
      round = true
      fill = isDiodePart(part) ? COLORS.diode : COLORS.resistor
      body = circle(c, r.w / 2, `fill="${fill}" ${EDGE}`) + circle(c, r.w / 5, `fill="#8d969b"`)
    } else if (fp.shape === 'axial' && isDiodePart(part)) {
      const glass = GLASS_DIODE.test(text)
      fill = glass ? COLORS.diodeGlass : COLORS.diode
      body = turned(rect(lying, `rx="0.5" fill="${fill}" ${EDGE}`) + band(W * 0.3, 0.8, glass ? COLORS.black : '#d7dde3'))
      marked = true
    } else if (fp.shape === 'axial') {
      fill = COLORS.resistor
      const bands = resistorBands(part.value) ?? []
      const at = bands.length === 1 ? [0] : [-0.3, -0.15, 0, 0.3].map(k => k * W)
      body = turned(rect(lying, `rx="1" fill="${fill}" stroke="#7d6c45" stroke-width="0.16"`)
        + bands.map((color, i) => band(at[i]!, 0.5, BAND_COLORS[color])).join(''))
      marked = bands.length > 0
    } else if (fp.shape === 'cap-disc') {
      fill = COLORS.capDisc
      body = turned(`<ellipse cx="${n(c.x)}" cy="${n(c.y)}" rx="${n(W / 2)}" ry="${n(H / 2)}" fill="${fill}" stroke="#8a4f14" stroke-width="0.16"/>`)
    } else if (fp.shape === 'led') {
      // A circle with its flat on lead b (the cathode), and the dome inside.
      fill = ledColor(part)
      const R = W / 2
      const d = R - 0.45
      const h = Math.sqrt(R * R - d * d)
      body = turned(`<path d="M${n(c.x + d)} ${n(c.y - h)}A${n(R)} ${n(R)} 0 1 0 ${n(c.x + d)} ${n(c.y + h)}Z" fill="${fill}" ${EDGE} stroke-linejoin="round"/>`
        + circle(c, R * 0.68, `fill="#ffffff" fill-opacity="0.28"`))
    } else if (fp.shape === 'cap-elec') {
      // The can from above, its minus stripe on lead b.
      fill = COLORS.capElec
      const R = W / 2
      const d = R * 0.5
      const h = Math.sqrt(R * R - d * d)
      body = turned(circle(c, R, `fill="${fill}" ${EDGE}`)
        + `<path d="M${n(c.x + d)} ${n(c.y - h)}A${n(R)} ${n(R)} 0 0 1 ${n(c.x + d)} ${n(c.y + h)}Z" fill="${COLORS.capElecStripe}"/>`
        + line({ x: c.x + (d + R) / 2 - 0.05, y: c.y - 0.55 }, { x: c.x + (d + R) / 2 - 0.05, y: c.y + 0.55 }, `stroke="${COLORS.capElec}" stroke-width="0.3"`)
        + circle(c, R, `fill="none" ${EDGE}`))
    } else if (fp.shape === 'ldr') {
      fill = COLORS.ldr
      const k = W / 2 - 1
      const zig = [-1, -0.5, 0, 0.5, 1].map((t, i) => ({ x: c.x + t * k, y: c.y + (i % 2 ? 0.8 : -0.8) }))
      body = turned(circle(c, W / 2, `fill="${fill}" ${EDGE}`) + poly(zig, `fill="none" stroke="${COLORS.ldrTrack}" stroke-width="0.3" stroke-linejoin="round"`))
      marked = true
    } else if (fp.shape === 'crystal-hc49') {
      fill = COLORS.can
      body = turned(rect(lying, `rx="${n(H / 2)}" fill="${fill}" ${EDGE}`) + rect(grown(lying, -0.5), `rx="${n(H / 2 - 0.5)}" fill="none" stroke="#8d969b" stroke-width="0.12"`))
    } else {
      fill = fp.shape === 'polyfuse' ? COLORS.polyfuse : '#ffffff'
      body = turned(rect(lying, `rx="${n(Math.min(1.2, H / 2))}" fill="${fill}" ${EDGE}`))
    }
  } else if (fp.shape === 'dip') {
    // The chip between its pin rows, the notch and the dot at pin 1; a socket's frame under it.
    const rim = fp.dip?.socket ? DIP_SOCKET_RIM_MM : 0
    fill = COLORS.black
    const chip = localBox(lr.x + rim, lr.y, lr.w - 2 * rim, lr.h)
    const notch = Array.from({ length: 9 }, (_, i) => local(lr.x + lr.w / 2 + Math.cos((Math.PI * i) / 8) * 0.9, lr.y + Math.sin((Math.PI * i) / 8) * 0.9))
    body = (rim ? rect(box, `rx="0.3" fill="#3a3d41" ${EDGE}`) : '')
      + rect(chip, `rx="0.3" fill="${fill}" ${EDGE}`)
      + poly(notch, `fill="#8d969b"`)
      + circle(local(lr.x + rim + 1.1, lr.y + 1.7), 0.42, `fill="${COLORS.markLight}"`)
  } else if (fp.shape === 'to220') {
    fill = COLORS.black
    const tab = tabPlateMm(pp)
    body = plain(fill, 0.3) + (tab ? rect(boxOf(tab), `fill="${COLORS.tab}" ${EDGE}`) : '')
  } else if (fp.shape === 'to92') {
    // A D: the flat face on the `tab` side, the back rounded.
    fill = COLORS.black
    const t = pp.tab ?? { dx: 0, dy: 1 }
    const deg = t.dy > 0 ? 0 : t.dx < 0 ? 90 : t.dy < 0 ? 180 : 270
    const W = lr.w
    const H = lr.h
    const y1 = c.y + H / 2
    const ya = y1 - 1
    body = `<g transform="rotate(${deg} ${n(c.x)} ${n(c.y)})"><path d="M${n(c.x - W / 2)} ${n(y1)}H${n(c.x + W / 2)}V${n(ya)}A${n(W / 2)} ${n(ya - (c.y - H / 2))} 0 0 0 ${n(c.x - W / 2)} ${n(ya)}Z" fill="${fill}" ${EDGE} stroke-linejoin="round"/>`
      + line({ x: c.x - W / 2 + 0.5, y: y1 - 0.4 }, { x: c.x + W / 2 - 0.5, y: y1 - 0.4 }, `stroke="#8d969b" stroke-width="0.2"`) + '</g>'
  } else if (fp.shape === 'to18') {
    fill = COLORS.can
    round = true
    const t = canTabDir(c, pins[0]!, pins[1]!)
    const R = r.w / 2
    body = line({ x: c.x + t.x * (R - 0.2), y: c.y + t.y * (R - 0.2) }, { x: c.x + t.x * (R + 0.7), y: c.y + t.y * (R + 0.7) }, `stroke="${INK}" stroke-width="1" stroke-linecap="round"`)
      + circle(c, R, `fill="${fill}" ${EDGE}`) + circle(c, R - 0.6, `fill="none" stroke="#8d969b" stroke-width="0.12"`)
  } else if (fp.shape === 'header') {
    body = plain(COLORS.black, 0.3)
    pinFill = COLORS.headerPin
  } else if (fp.shape === 'socket') {
    body = plain(COLORS.black, 0.3) + pins.map(q => rect({ x0: q.x - 0.8, y0: q.y - 0.8, x1: q.x + 0.8, y1: q.y + 0.8 }, `fill="#0c0d0e" stroke="#6b7075" stroke-width="0.12"`)).join('')
    pinFill = COLORS.headerPin
  } else if (fp.shape === 'terminal') {
    body = plain(COLORS.terminal, 0.4) + pins.map(q => circle(q, 1.7, `fill="${COLORS.screw}" ${EDGE}`)).join('')
    clear = 1.8
  } else if (fp.shape === 'jst-xh') {
    body = plain(COLORS.jstHousing, 0.4) + rect(grown(box, -0.7), `rx="0.2" fill="none" stroke="#a89f86" stroke-width="0.14"`)
  } else if (fp.shape === 'button') {
    body = plain(COLORS.buttonCover, 0.5) + circle(c, 1.75, `fill="${COLORS.black}"`)
    marked = true
  } else if (fp.shape === 'trimmer-3296w' || fp.shape === 'trimmer-3362p') {
    const screw = fp.shape === 'trimmer-3362p' ? c : local(lr.x + 1.5, lr.y + lr.h / 2)
    body = plain(COLORS.trimmer, 0.4) + circle(screw, 1.1, `fill="${COLORS.brass}" ${EDGE}`)
      + line({ x: screw.x - 0.7, y: screw.y + 0.7 }, { x: screw.x + 0.7, y: screw.y - 0.7 }, `stroke="${INK}" stroke-width="0.25"`)
    marked = fp.shape === 'trimmer-3362p'
  } else if (fp.shape === 'relay-g5v2' || fp.shape === 'relay-srd') {
    body = plain(fp.shape === 'relay-srd' ? COLORS.relaySrd : COLORS.relay, 0.6)
      + rect(grown(box, -1.2), `rx="0.3" fill="none" stroke="${COLORS.relayPrint}" stroke-opacity="0.6" stroke-width="0.15"`)
  } else if (fp.shape === 'module-nano' || fp.shape === 'module-pico' || fp.shape === 'module-esp01') {
    // A small board on its pins, half see-through: the copper under it still shows.
    const usb = (b: Box) => rect(b, `rx="0.3" fill="${COLORS.usbShell}" ${EDGE}`)
    const chip = (b: Box) => rect(b, `rx="0.2" fill="${COLORS.black}" fill-opacity="0.8"`)
    const mx = lr.x + lr.w / 2
    let top: string
    if (fp.shape === 'module-nano') {
      fill = '#1d4f9a'
      top = usb(localBox(mx - 3.9, lr.y + lr.h - 7.5, 7.8, 9)) + chip(localBox(mx - 3.5, lr.y + 11.5, 7, 7))
    } else if (fp.shape === 'module-pico') {
      fill = '#2a7a3c'
      top = usb(localBox(mx - 4, lr.y - 1.3, 8, 6)) + chip(localBox(mx - 3.5, lr.y + 20.5, 7, 7))
    } else {
      fill = COLORS.pcbEsp01
      top = [1.2, 2.6, 4, 5.4].map(y => rect(localBox(lr.x + 1.5, lr.y + y, lr.w - 3, 0.6), `fill="${COLORS.antenna}"`)).join('') + chip(localBox(mx - 2.5, lr.y + 9, 5, 5))
    }
    body = rect(box, `rx="0.6" fill="${fill}" fill-opacity="0.68" stroke="${fill}" stroke-width="0.25"`) + top
    pinFill = COLORS.headerPin
  } else {
    body = plain('#ffffff')
  }

  // Leads: round, pin 1 square (a module's first pin, as printed).
  const one = fp.mark === 'pin1' ? pp.pins.find(p => p.name === '1') ?? pp.pins[0] : undefined
  const pinSvg = pp.pins.map((p, i) => {
    const q = pins[i]!
    return p === one
      ? rect({ x0: q.x - 0.5, y0: q.y - 0.5, x1: q.x + 0.5, y1: q.y + 0.5 }, `fill="${pinFill}" stroke="${INK}" stroke-width="0.14"`)
      : circle(q, 0.5, `fill="${pinFill}" stroke="${INK}" stroke-width="0.14"`)
  }).join('')
  const tag = `data-part="${esc(part.ref)}" data-kind="${fp.shape}"`
  const keep = pins.map(q => ({ x0: q.x - clear, y0: q.y - clear, x1: q.x + clear, y1: q.y + clear }))
  return { pp, under, body: `<g ${tag}>${body}</g>`, pins: pinSvg, box, fill, round, marked, keep }
}

// ---- labels -----------------------------------------------------------------------------------

/** A part's value as a label: without what is said in brackets; '' when too long to sit on a board. */
function shortValue(value: string | undefined): string {
  const v = printable(beforeBracket(clip(value)))
  return [...v].length <= VALUE_LABEL_MAX ? v : ''
}

interface Label { box: Box, svg: string }

/**
 * Something a label should not sit on, by its bounding box. `k` says how bad covering it is (a
 * part's body or a cutout 1, a pin 2, a cut or a wire 3; another label counts 4). `over` marks
 * what is drawn over the parts (cuts, top-side wires), which a label inside a body minds too.
 * A wire's run is a line of half-width `r`, so a slanted wire is in the way only where it runs.
 */
interface Obstacle extends Box { k: number, over?: boolean, wire?: { a: Pt, b: Pt, r: number } }
const LABEL_K = 4
/**
 * The most obstacles weighed for one label. A part with more than this within reach of its label
 * is buried anyway, and the work for one label stays bounded whatever the board holds.
 */
const NEAR_MAX = 1000

/** How much of the line a–b lies inside `box` (Liang–Barsky), as a length. */
function lengthInside(a: Pt, b: Pt, box: Box): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  for (const [p, q] of [[-dx, a.x - box.x0], [dx, box.x1 - a.x], [-dy, a.y - box.y0], [dy, box.y1 - a.y]] as [number, number][]) {
    if (p === 0) {
      if (q < 0) return 0
    } else if (p < 0) {
      t0 = Math.max(t0, q / p)
    } else {
      t1 = Math.min(t1, q / p)
    }
    if (t0 >= t1) return 0
  }
  return (t1 - t0) * Math.hypot(dx, dy)
}

/** How much of `o` the box `b` covers, as an area times `o.k`; 0 when it is clear of it. */
function covered(o: Obstacle, b: Box): number {
  if (!hits(o, b)) return 0
  if (o.wire) return lengthInside(o.wire.a, o.wire.b, grown(b, o.wire.r)) * 2 * o.wire.r * o.k
  return (Math.min(o.x1, b.x1) - Math.max(o.x0, b.x0)) * (Math.min(o.y1, b.y1) - Math.max(o.y0, b.y0)) * o.k
}

type Lines = { ref?: string, value?: string }[]
interface Spot { lines: Lines, x: number, y: number, on: string | null }

/**
 * Labels for every part, largest body first. Each part tries its spots in order: inside the body
 * (clear of the part's own pins, the cuts and any wire laid over it), then beside it on each
 * side (clear of every body, pin, cut and top-side wire near it); the value only where there is
 * room. The first spot that covers nothing wins; when there is none, the spot that covers least
 * does. Each label is placed once and becomes an obstacle for the next.
 */
function placeLabels(parts: Drawn[], obstacles: Obstacle[], limit: Box, size: number, values: boolean): string {
  const cap = CAP_HEIGHT * size
  const lineH = size * 1.08
  const placed: Label[] = []
  const out: string[] = []

  const extent = (lines: Lines) => ({
    w: Math.max(...lines.map(l => textWidth([l.ref, l.value].filter(Boolean).join(' '), size))),
    h: cap + (lines.length - 1) * lineH
  })
  const draw = (d: Drawn, { lines, x: cx, y: cy, on }: Spot): Label => {
    const { w, h } = extent(lines)
    const dark = on !== null && isDark(on)
    const halo = `paint-order="stroke" stroke="${on ?? '#ffffff'}" stroke-opacity="${on ? 0.85 : 0.9}" stroke-width="${n(size * 0.24)}" stroke-linejoin="round"`
    const svg = lines.map((l, i) => {
      const y = cy - h / 2 + cap + i * lineH
      const value = l.value ? `<tspan fill="${dark ? '#dfe5e1' : '#3c4a42'}">${l.ref ? ' ' : ''}${esc(l.value)}</tspan>` : ''
      return `<text xml:space="preserve" x="${n(cx)}" y="${n(y)}" font-size="${n(size)}" text-anchor="middle" fill="${dark ? '#ffffff' : INK}" ${halo}>${esc(l.ref ?? '')}${value}</text>`
    }).join('')
    return { box: { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 }, svg: `<g data-label="${esc(d.pp.part.ref)}">${svg}</g>` }
  }

  const area = (d: Drawn) => (d.box.x1 - d.box.x0) * (d.box.y1 - d.box.y0)
  for (const d of [...parts].sort((a, b) => area(b) - area(a)).slice(0, MAX_LABELS)) {
    const ref = [...printable(d.pp.part.ref)].slice(0, REF_MAX).join('')
    if (!ref) continue
    const value = values ? shortValue(d.pp.part.value) : ''
    const c = { x: (d.box.x0 + d.box.x1) / 2, y: (d.box.y0 + d.box.y1) / 2 }
    const bw = d.box.x1 - d.box.x0
    const bh = d.box.y1 - d.box.y0
    // A round body holds a label in the box inscribed in its circle.
    const inner: Box = d.round
      ? { x0: c.x - bw * 0.42, y0: c.y - bh * 0.3, x1: c.x + bw * 0.42, y1: c.y + bh * 0.3 }
      : grown(d.box, -0.25)
    // Only what lies near the part can be in a label's way: one pass over the obstacles per part.
    const reach = grown(d.box, size * LABEL_REACH)
    const near = obstacles.filter(o => hits(o, reach)).slice(0, NEAR_MAX)
    // Inside its own body a label minds the part's pins, and what is drawn over the body.
    const over: Obstacle[] = [...d.keep.map(o => ({ ...o, k: 2 })), ...near.filter(o => o.over)]

    const state: { best: Spot | null, least: number } = { best: null, least: Infinity }
    /**
     * Weighs one spot: what its box (with `pad` of air round it) covers of `against` and of the
     * labels already placed. Gives up as soon as it is no better than the best so far. True when
     * it covers nothing.
     */
    const tryAt = (spot: Spot, against: Obstacle[], pad: number): boolean => {
      const { w, h } = extent(spot.lines)
      const b = grown({ x0: spot.x - w / 2, y0: spot.y - h / 2, x1: spot.x + w / 2, y1: spot.y + h / 2 }, pad)
      if (!inside(b, limit)) return false
      let bad = 0
      for (const o of against) {
        bad += covered(o, b)
        if (bad >= state.least) return false
      }
      for (const l of placed) {
        bad += covered({ ...grown(l.box, spot.on === null ? 0.2 : 0), k: LABEL_K }, b)
        if (bad >= state.least) return false
      }
      state.least = bad
      state.best = spot
      return bad === 0
    }

    /** Inside the body: the centre, then the spots clear of the part's own pins. */
    const within = (lines: Lines): boolean => {
      const { w, h } = extent(lines)
      if (w > inner.x1 - inner.x0 || h > inner.y1 - inner.y0) return false
      const dx = (inner.x1 - inner.x0 - w) / 2
      const dy = (inner.y1 - inner.y0 - h) / 2
      return ([[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0], [0, -0.5], [0, 0.5], [-0.5, 0], [0.5, 0]] as [number, number][])
        .some(([kx, ky]) => tryAt({ lines, x: c.x + kx * dx, y: c.y + ky * dy, on: d.fill }, over, 0))
    }
    /** Beside the body: along its long sides first. */
    const beside = (lines: Lines): boolean => {
      const { w } = extent(lines)
      const g = size * 0.28
      const above = { x: c.x, y: d.box.y0 - g - cap / 2 }
      const below = { x: c.x, y: d.box.y1 + g + cap / 2 }
      const right = { x: d.box.x1 + g + w / 2, y: c.y }
      const left = { x: d.box.x0 - g - w / 2, y: c.y }
      const spots = bw >= bh
        ? [above, below, right, left, { x: d.box.x0 + w / 2, y: above.y }, { x: d.box.x1 - w / 2, y: above.y }, { x: d.box.x0 + w / 2, y: below.y }, { x: d.box.x1 - w / 2, y: below.y }]
        : [right, left, above, below, { x: right.x, y: d.box.y0 + cap / 2 }, { x: right.x, y: d.box.y1 - cap / 2 }, { x: left.x, y: d.box.y0 + cap / 2 }, { x: left.x, y: d.box.y1 - cap / 2 }]
      return spots.some(s => tryAt({ lines, x: s.x, y: s.y, on: null }, near, size * 0.1))
    }

    const both: Lines | null = value ? [{ ref, value }] : null
    const alone: Lines = [{ ref }]
    // In order of preference. The first clear spot ends the search; else the best is the one that covers least.
    const tries: (() => boolean)[] = [
      ...(both && !d.marked ? [() => within([{ ref }, { value }]), () => within(both)] : []),
      ...(both ? [() => beside(both)] : []),
      ...(d.marked ? [() => beside(alone), () => within(alone)] : [() => within(alone), () => beside(alone)])
    ]
    tries.some(t => t())
    // No spot inside the frame at all: on the body's centre, as a last resort.
    const label = draw(d, state.best ?? { lines: alone, x: c.x, y: c.y, on: d.fill })
    placed.push(label)
    out.push(label.svg)
  }
  return out.join('')
}

// ---- the picture ------------------------------------------------------------------------------

export interface PreviewSize { width: number, height: number }

export interface PreviewOptions {
  /**
   * A short text drawn at the right end of the caption, after the board line: whoever serves the
   * picture may sign it (a site's address). Treated like any text: its first `MARK_MAX`
   * characters, only what the font holds, escaped. Nothing is drawn for an empty one.
   */
  mark?: string | null
}

/**
 * The board as a layout drawing, `width` × `height` px: copper of both sides seen from the parts
 * side, parts by kind, labels, a caption strip, and a parts list where the board leaves room.
 */
export function boardPreviewSvg(board: BoardFile, size: PreviewSize = { width: 1200, height: 630 }, options: PreviewOptions = {}): string {
  const b = board.board
  const p = b.pitchMm
  const pt = (h: Hole): Pt => holeMm(h, p)
  const at = (name: string): Pt => pt(parseHole(name))
  const breadboard = isBreadboard(b)
  const stripboard = isStripboard(b)

  // Every text of the board is read through `clip`: parts here, the name and the ids below.
  const boardParts = board.parts.slice(0, MAX_PREVIEW_PARTS).map(x => ({ ...x, ref: clip(x.ref), ...(x.value === undefined ? {} : { value: clip(x.value) }), ...(x.label === undefined ? {} : { label: clip(x.label) }) }))
  const parts: Drawn[] = []
  for (const part of boardParts) {
    try {
      parts.push(drawPart(placePart(part), p))
    } catch {
      // an unknown footprint or a bad hole name: the format reports it; the picture goes without
    }
  }

  // What the frame must hold: the board and every body (a terminal block may overhang the edge).
  const outline = boardOutline(b, 0.5)
  const edge: Box = outline.kind === 'circle'
    ? { x0: outline.cx - outline.r, y0: outline.cy - outline.r, x1: outline.cx + outline.r, y1: outline.cy + outline.r }
    : { x0: Math.min(...outline.points.map(q => q.x)), y0: Math.min(...outline.points.map(q => q.y)), x1: Math.max(...outline.points.map(q => q.x)), y1: Math.max(...outline.points.map(q => q.y)) }
  const ext = parts.reduce<Box>((e, d) => ({ x0: Math.min(e.x0, d.box.x0), y0: Math.min(e.y0, d.box.y0), x1: Math.max(e.x1, d.box.x1), y1: Math.max(e.y1, d.box.y1) }), { ...edge })
  const ew = ext.x1 - ext.x0
  const eh = ext.y1 - ext.y0

  const areaW = size.width - 2 * MARGIN
  const areaH = size.height - CAPTION - 2 * MARGIN
  const scale = Math.min(areaW / ew, areaH / eh, MAX_PX_PER_MM)

  // The parts list, when the board leaves room beside it and the list adds something: it
  // holds the parts that have a value (a bare reference is on the board already), and is
  // left out below LIST_MIN_ENTRIES of them. Without it the board is centred in the whole
  // picture and its labels carry the values.
  const listed = [...boardParts].sort((x, y) => byRef.compare(x.ref, y.ref))
    .map(x => ({ ref: printable(x.ref), value: printable(x.value ?? '') })).filter(x => x.ref && x.value)
  const spare = areaW - ew * scale - LIST_GAP
  let list = ''
  let listW = 0
  if (listed.length >= LIST_MIN_ENTRIES && spare >= LIST_MIN) {
    const perCol = Math.floor(areaH / LIST_LINE)
    const cols = listed.length > perCol && spare >= 2 * LIST_MIN + LIST_GAP / 2 ? 2 : 1
    const colW = Math.min((spare - (cols - 1) * (LIST_GAP / 2)) / cols, LIST_COLUMN)
    const room = cols * perCol
    // A reference takes at most half its column; the value gets the rest.
    const shown = (listed.length > room ? listed.slice(0, room - 1) : listed).map(x => ({ ...x, ref: fitText(x.ref, LIST_FONT, colW / 2) })).filter(x => x.ref)
    const refW = Math.max(...shown.map(x => textWidth(x.ref, LIST_FONT))) + 12
    const rows = shown.map(x => ({ ref: x.ref, value: fitText(x.value, LIST_FONT, colW - refW) }))
    const more = listed.length - shown.length
    const texts: { col: number, row: number, svg: (x: number, y: number) => string, w: number }[] = rows.map((x, i) => ({
      col: Math.floor(i / perCol), row: i % perCol, w: refW + textWidth(x.value, LIST_FONT),
      svg: (x0, y) => `<text x="${n(x0)}" y="${n(y)}" fill="${INK}">${esc(x.ref)}</text>`
        + (x.value ? `<text x="${n(x0 + refW)}" y="${n(y)}" fill="${MUTED}">${esc(x.value)}</text>` : '')
    }))
    if (more > 0) {
      const s = `+ ${more} more`
      texts.push({ col: cols - 1, row: perCol - 1, w: textWidth(s, LIST_FONT), svg: (x0, y) => `<text x="${n(x0)}" y="${n(y)}" fill="${MUTED}">${esc(s)}</text>` })
    }
    const widths = Array.from({ length: cols }, (_, k) => Math.max(0, ...texts.filter(t => t.col === k).map(t => t.w)))
    listW = widths.reduce((a, w) => a + w, 0) + (cols - 1) * (LIST_GAP / 2)
    const used = Math.min(perCol, Math.max(...texts.map(t => t.row + 1)))
    const x0 = (size.width - (ew * scale + LIST_GAP + listW)) / 2 + ew * scale + LIST_GAP
    const y0 = MARGIN + (areaH - used * LIST_LINE) / 2 + LIST_LINE * 0.5 + (CAP_HEIGHT * LIST_FONT) / 2
    const colX = widths.map((_, k) => x0 + widths.slice(0, k).reduce((a, w) => a + w + LIST_GAP / 2, 0))
    list = `<g data-list="parts" font-size="${LIST_FONT}">${texts.map(t => t.svg(colX[t.col]!, y0 + t.row * LIST_LINE)).join('')}</g>`
  }
  const groupW = ew * scale + (list ? LIST_GAP + listW : 0)
  const tx = (size.width - groupW) / 2 - ext.x0 * scale
  const ty = MARGIN + (areaH - eh * scale) / 2 - ext.y0 * scale
  /** The part of the frame labels may use, in board mm. */
  const limit: Box = { x0: (8 - tx) / scale, y0: (8 - ty) / scale, x1: ((list ? (size.width - groupW) / 2 + ew * scale + LIST_GAP / 2 : size.width - 8) - tx) / scale, y1: (size.height - CAPTION - 8 - ty) / scale }

  // ---- the board ----
  const o: string[] = []
  const openings = [
    ...each(b.cutouts ?? [], c => featurePath(cutoutShape(b, c))),
    ...each(b.mountingHoles ?? [], m => featurePath(mountingShapes(m).hole))
  ].join('')
  const outlinePath = outline.kind === 'circle' ? circlePath(outline.cx, outline.cy, outline.r) : `M${outline.points.map(q => `${n(q.x)} ${n(q.y)}`).join('L')}Z`
  const boardFill = breadboard ? '#f4f0e6' : '#e4efe7'
  const boardEdge = breadboard ? '#c9bfa6' : '#9fb5a6'
  o.push(`<path data-board="${breadboard ? 'breadboard' : stripboard ? 'stripboard' : 'perfboard'}" d="${outlinePath}${openings}" fill-rule="evenodd" fill="${boardFill}" stroke="${boardEdge}" stroke-width="0.3" stroke-linejoin="round"/>`)
  o.push(each(b.cutouts ?? [], c => `<path data-cutout="${c.kind}" d="${featurePath(cutoutShape(b, c))}" fill="none" stroke="${boardEdge}" stroke-width="0.3"/>`))
  o.push(each(b.mountingHoles ?? [], (m) => {
    const s = mountingShapes(m)
    const ring = m.clearanceMm && s.clearance.kind === 'circle'
      ? circle({ x: s.clearance.cx, y: s.clearance.cy }, s.clearance.r, `fill="none" stroke="#8b8f86" stroke-width="0.25" stroke-dasharray="0.8 0.5"`)
      : ''
    return `${ring}<path data-mounting-hole="${n(m.diameterMm)}" d="${featurePath(s.hole)}" fill="none" stroke="${MUTED}" stroke-width="0.35"/>`
  }))

  if (breadboard) {
    // The channel between the rows printed e and f, and a line beside each rail.
    const labels = b.rowLabels ?? []
    const re = labels.indexOf('e') + 1
    const rf = labels.indexOf('f') + 1
    if (re && rf && Math.abs(re - rf) >= 2) {
      const y0 = (Math.min(re, rf) - 1) * p + p * 0.75
      const y1 = (Math.max(re, rf) - 1) * p - p * 0.75
      o.push(rect({ x0: -p / 2, y0, x1: (b.cols - 0.5) * p, y1: Math.max(y1, y0 + p * 0.4) }, `data-channel="" fill="#e3dccb"`))
    }
    const sign = (row: number) => (labels[row - 1] === '+' || labels[row - 1] === '-' ? labels[row - 1] as '+' | '-' : null)
    o.push(each(b.strips ?? [], (s) => {
      const a = parseHole(s.from)
      const z = parseHole(s.to)
      const sg = sign(a.row)
      if (a.row !== z.row || !sg) return ''
      // Away from the other rail of its pair, else away from the board's middle.
      const partner = sign(a.row - 1) ? -1 : sign(a.row + 1) ? 1 : a.row <= b.rows / 2 ? 1 : -1
      const y = (a.row - 1 - partner * 0.6) * p
      return line({ x: (Math.min(a.col, z.col) - 1.5) * p, y }, { x: (Math.max(a.col, z.col) - 0.5) * p, y }, `data-rail="${sg}" stroke="${RAIL[sg]}" stroke-width="0.35"`)
    }))
  }

  // ---- seen through the board: strips, and the bottom side's copper ----
  const through: string[] = []
  const sw = p * (breadboard ? 0.56 : 0.84)
  through.push(each(stripSegments(b, board.cuts), (seg) => {
    const a = pt(seg.holes[0]!)
    const z = pt(seg.holes[seg.holes.length - 1]!)
    const band: Box = { x0: Math.min(a.x, z.x) - sw / 2, y0: Math.min(a.y, z.y) - sw / 2, x1: Math.max(a.x, z.x) + sw / 2, y1: Math.max(a.y, z.y) + sw / 2 }
    return rect(band, breadboard
      ? `data-strip="${esc(seg.id)}" rx="0.4" fill="${COPPER}" fill-opacity="0.16"`
      : `data-strip="${esc(seg.id)}" rx="0.3" fill="${STRIP_FILL}" stroke="${STRIP_EDGE}" stroke-width="0.12"`)
  }))
  const blob = (c: Pt, color: string, extra = '') => circle(c, 0.95, `fill="${color}"${extra}`)
  const trails = (side: Side) => each(board.trails.filter(t => t.side === side && t.points.length > 0), (t) => {
    const pts = t.points.map(at)
    const ends = [...new Map([t.points[0]!, t.points[t.points.length - 1]!, ...t.joints].map(h => [h, at(h)])).values()]
    const top = side === 'top'
    return `<g data-trail="${esc(clip(t.id))}" data-side="${side}"${top ? '' : ' opacity="0.7"'}>`
      + (top ? poly(pts, `fill="none" stroke="#5a3513" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"`) : '')
      + poly(pts, `fill="none" stroke="${COPPER}" stroke-width="0.95" stroke-linecap="round" stroke-linejoin="round"`)
      + ends.map(c => blob(c, COPPER, top ? ` stroke="#5a3513" stroke-width="0.15"` : '')).join('') + '</g>'
  })
  const bridges = (side: Side) => each(board.solderBridges.filter(x => x.side === side), x =>
    line(at(x.a), at(x.b), `data-bridge="${side}" stroke="#9aa3a8" stroke-width="1.7" stroke-linecap="round"${side === 'top' ? '' : ' stroke-opacity="0.7"'}`))
  const wires = (side: Side) => each(board.wires.filter(w => w.side === side), (w) => {
    const pts = w.points.map(at)
    const color = safeColor(w.color, INSULATED_FALLBACK)
    const top = side === 'top'
    const ends = [pts[0]!, pts[pts.length - 1]!]
    const bare = new Set(w.bareSegments)
    let run: string
    if (w.kind === 'flying') {
      run = line(ends[0]!, ends[1]!, `stroke="${color}" stroke-width="0.7" stroke-dasharray="1.6 0.8" stroke-linecap="round"`)
    } else if (top) {
      run = pts.slice(0, -1).map((a, i) => (bare.has(i)
        ? line(a, pts[i + 1]!, `stroke="#b0b8bc" stroke-width="0.6" stroke-linecap="round"`)
        : line(a, pts[i + 1]!, `stroke="${INK}" stroke-opacity="0.7" stroke-width="1.5" stroke-linecap="round"`) + line(a, pts[i + 1]!, `stroke="${color}" stroke-width="1.15" stroke-linecap="round"`))).join('')
    } else {
      // Under the board: dashed, in its own colour.
      run = poly(pts, `fill="none" stroke="${color}" stroke-width="0.9" stroke-dasharray="1.5 0.9" stroke-linejoin="round"`)
    }
    const dots = [...ends, ...(w.kind === 'laid' ? w.joints.map(at) : [])].map(c => circle(c, top ? 0.85 : 0.75, `fill="${color}" stroke="${top ? '#ffffff' : color}" stroke-width="0.22"`)).join('')
    return `<g data-wire="${esc(clip(w.id))}" data-side="${side}"${top ? '' : ' opacity="0.7"'}>${run}${dots}</g>`
  })
  const leadHole = new Map<string, Hole>()
  for (const d of parts) for (const pin of d.pp.pins) leadHole.set(`${d.pp.part.ref}.${pin.name}`, pin.hole)
  through.push(trails('bottom'), bridges('bottom'), each(board.legFolds, (f) => {
    const from = leadHole.get(f.lead)
    return from ? line(pt(from), at(f.to), `data-fold="${esc(clip(f.lead))}" stroke="#7c868c" stroke-opacity="0.75" stroke-width="0.7" stroke-linecap="round"`) : ''
  }), wires('bottom'))
  // A two-sided board's pads lie under the copper seen through it; the holes are drilled through both.
  const holes = existingHoles(b).map(pt)
  if (b.type === 'two-sided') o.push(`<g fill="#c4cfc8" stroke="#a6b5ab" stroke-width="0.12">${holes.map(c => circle(c, 0.85, '')).join('')}</g>`)
  o.push(`<g data-through="bottom">${through.join('')}</g>`)

  // ---- holes ----
  if (breadboard) o.push(`<g fill="#4a4a44">${holes.map(c => rect({ x0: c.x - 0.5, y0: c.y - 0.5, x1: c.x + 0.5, y1: c.y + 0.5 }, 'rx="0.12"')).join('')}</g>`)
  else o.push(`<g fill="${stripboard ? '#7a6a55' : '#6f7d75'}">${holes.map(c => circle(c, 0.45, '')).join('')}</g>`)
  o.push(each(b.blocked.flatMap(z => z.holes), (name) => {
    const c = at(name)
    return `<path data-blocked="${esc(name)}" d="M${n(c.x - 0.8)} ${n(c.y - 0.8)}L${n(c.x + 0.8)} ${n(c.y + 0.8)}M${n(c.x + 0.8)} ${n(c.y - 0.8)}L${n(c.x - 0.8)} ${n(c.y + 0.8)}" stroke="#c8321e" stroke-width="0.3" stroke-linecap="round"/>`
  }))

  // ---- the parts side ----
  o.push(trails('top'), bridges('top'))
  o.push(parts.map(d => d.under).join(''), parts.map(d => d.body).join(''), parts.map(d => d.pins).join(''))
  // Cuts over the parts: a cut under a chip is the one most often missed.
  const cuts = stripboard ? (board.cuts ?? []) : []
  const cutBoxes: Box[] = []
  o.push(each(cuts, (name) => {
    const c = at(name)
    const k = 0.46
    cutBoxes.push({ x0: c.x - 1.05, y0: c.y - 1.05, x1: c.x + 1.05, y1: c.y + 1.05 })
    return `<g data-cut="${esc(name)}">${circle(c, 0.95, `fill="#ffffff" stroke="${CUT}" stroke-width="0.34"`)}`
      + `<path d="M${n(c.x - k)} ${n(c.y - k)}L${n(c.x + k)} ${n(c.y + k)}M${n(c.x + k)} ${n(c.y - k)}L${n(c.x - k)} ${n(c.y + k)}" stroke="${CUT}" stroke-width="0.3" stroke-linecap="round"/></g>`
  }))
  o.push(wires('top'))

  // ---- labels ----
  const labelSize = Math.min(LABEL_MAX, Math.max(LABEL_MIN, p * scale * 0.5)) / scale
  const obstacles: Obstacle[] = cutBoxes.map(o => ({ ...o, k: 3, over: true }))
  for (const d of parts) obstacles.push(...d.keep.map(o => ({ ...o, k: 2 })), { ...d.box, k: 1 })
  // Top-side wires lie over everything: each run, and the dot at each end and joint.
  for (const w of board.wires) {
    if (w.side !== 'top') continue
    try {
      const pts = w.points.map(at)
      const flying = w.kind === 'flying'
      const run = flying ? [pts[0]!, pts[pts.length - 1]!] : pts
      const r = flying ? 0.45 : 0.8
      for (let i = 0; i + 1 < run.length; i++) {
        const [a, z] = [run[i]!, run[i + 1]!]
        obstacles.push({ x0: Math.min(a.x, z.x) - r, y0: Math.min(a.y, z.y) - r, x1: Math.max(a.x, z.x) + r, y1: Math.max(a.y, z.y) + r, k: 3, over: true, wire: { a, b: z, r } })
      }
      for (const c of [run[0]!, run[run.length - 1]!, ...(flying ? [] : w.joints.map(at))]) obstacles.push({ x0: c.x - 1, y0: c.y - 1, x1: c.x + 1, y1: c.y + 1, k: 3, over: true })
    } catch {
      // a bad hole name: the format reports it
    }
  }
  for (const c of b.cutouts ?? []) {
    try {
      obstacles.push({ ...featureBox(cutoutShape(b, c)), k: 1 })
    } catch {
      // a bad hole name: the format reports it
    }
  }
  // With the parts list beside the board the values are there: the board keeps the references.
  o.push(placeLabels(parts, obstacles, limit, labelSize, !list))

  // ---- the caption: the board's name on the left; on the right what it is, then the mark ----
  // When room runs out the name is cut first, down to a quarter of the strip; then the board line.
  // The mark takes half the strip at most. Without a mark the caption is laid out as it always was.
  const cy = size.height - CAPTION / 2
  const base = n(cy + (CAP_HEIGHT * CAPTION_SMALL) / 2)
  const room = size.width - 2 * MARGIN
  const mark = fitText([...printable(clip(options.mark ?? ''))].slice(0, MARK_MAX).join(''), CAPTION_SMALL, room / 2)
  const markW = mark ? textWidth(mark, CAPTION_SMALL) + MARK_GAP : 0
  const wholeName = printable(board.name)
  const wholeWhat = printable(boardSummary(board).boardLine)
  const nameFloor = wholeName ? Math.min(textWidth(wholeName, 30), room / 4) + 40 : 0
  const what = mark ? fitText(wholeWhat, CAPTION_SMALL, room - markW - nameFloor) : wholeWhat
  const whatW = textWidth(what, CAPTION_SMALL)
  const name = fitText(wholeName, 30, room - markW - whatW - 40)
  // The mark is quieter than the board line, and a thin rule keeps the two apart.
  const ruleX = size.width - MARGIN - markW + MARK_GAP / 2
  const caption = `<g data-caption=""><rect x="0" y="${size.height - CAPTION}" width="${size.width}" height="${CAPTION}" fill="${INK}"/>`
    + (name ? `<text x="${MARGIN}" y="${n(cy + (CAP_HEIGHT * 30) / 2)}" font-size="30" fill="#ffffff">${esc(name)}</text>` : '')
    + (what ? `<text x="${n(size.width - MARGIN - markW)}" y="${base}" font-size="${CAPTION_SMALL}" text-anchor="end" fill="#b9c7bf">${esc(what)}</text>` : '')
    + (mark
      ? (what ? `<line x1="${n(ruleX)}" y1="${n(cy - 11)}" x2="${n(ruleX)}" y2="${n(cy + 11)}" stroke="#ffffff" stroke-opacity="0.28" stroke-width="1.5"/>` : '')
      + `<text data-mark="" x="${size.width - MARGIN}" y="${base}" font-size="${CAPTION_SMALL}" text-anchor="end" fill="#ffffff" fill-opacity="0.7">${esc(mark)}</text>`
      : '')
    + '</g>'

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}" font-family="${FONT_FAMILY}" font-weight="600">`
    + `<rect width="${size.width}" height="${size.height}" fill="${PREVIEW_BACKGROUND}"/>`
    + `<g transform="translate(${n(tx)} ${n(ty)}) scale(${Math.round(scale * 1000) / 1000})">${o.join('')}</g>`
    + list + caption + '</svg>'
}
