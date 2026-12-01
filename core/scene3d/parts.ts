import { bodyHeightMm, canTabDir, isDiodePart, MODULE_PCB_MM, MODULE_SOCKET_LIFT_MM, MODULE_SPACER_MM, CAP_ELEC_BASE_MM, TO92_LIFT_MM, TO18_LIFT_MM, TO18_PIN_CIRCLE_MM, LDR_HEAD_MM, DIP_SOCKET_LIFT_MM, DIP_SOCKET_RIM_MM, FOOTPRINT_PITCH_MM, TAB_PLATE_MM, ESP01_PCB_MM, tabPlateMm, type PlacedPart, type Rect } from '../footprints'
import { holeMm } from '../holes'
import {
  BOARD_BOTTOM_Y, COLORS, LEG_DIAMETER_MM, LEG_END_Y, LEG_FOLD_Y, SOLDER_BASE_DIAMETER_MM, SOLDER_HEIGHT_MM
} from './dims'
import { dOutline, roundedRect, stadiumOutline } from './shapes'
import { BAND_COLORS, resistorBands } from './resistorBands'
import type { Prim, Tag, V3 } from './types'

const LEG_R = LEG_DIAMETER_MM / 2
/** DIP packages stand on their lead shoulders. */
const DIP_LIFT_MM = 0.5
/** Height of the flat DIP lead shoulders, and the flat lead section (width x thickness). */
const DIP_SHOULDER_Y = DIP_LIFT_MM + 1
const DIP_LEAD_W_MM = 0.5
const DIP_LEAD_T_MM = 0.25
const DIP_NOTCH_W_MM = 1.6
const DIP_NOTCH_D_MM = 0.8
/** Moulded or printed marks stand this far proud of the surface they sit on. */
const MARK_MM = 0.02
/** Pin-1 dots sit this far in from both edges at the body corner nearest pin 1. */
const PIN1_DOT_IN_MM = 1.2
const HEADER_BAR_MM = 2.5
const HEADER_CHAMFER_MM = 0.3
const HEADER_POST_MM = 0.64
const TO220_TAB_ABOVE_MM = 6
const TO220_HOLE_MM = 3.6
const SCREW_R_MM = 1.5
/** Terminal screw heads stand this far proud of the body top; their slots a mark above that. */
const SCREW_PROUD_MM = MARK_MM
/** Radial parts (polyfuse) stand on kinked leads. */
const RADIAL_LIFT_MM = 2
const STANDING_ARC_STEPS = 8
/** Where a standing lead b kinks out to a hole more than a pitch away. */
const STANDING_KINK_Y = 1
const STRIPE_MM = 0.8
/** The diode band stands this far proud of the body (under the 0.05 height tolerance on top). */
const STRIPE_PROUD_MM = 0.04
/** The square entry on top of a female header's pin. */
const SOCKET_ENTRY_MM = 1.0
/** An LED stands this high on its legs; its rim is this tall and this much wider than the body. */
const LED_LIFT_MM = 1
const LED_RIM_H_MM = 1
const LED_RIM_MM = 0.4
/** The flat on an LED rim (the cathode side) cuts this deep into the rim's circle. */
const LED_FLAT_MM = 0.5
/** Half the angle the minus stripe covers round an electrolytic's can, radians. */
const CAP_ELEC_STRIPE_RAD = 0.45
const DOME_STEPS = 8
/** TO-92 legs leave the body this far either side of the middle one (1.27 pitch), mm. */
const TO92_LEG_GAP_MM = 1.27
/** A relay G5V-2's dark base under its cover, and the cover's chamfered top. */
const RELAY_BASE_MM = 0.8
const RELAY_TOP_MM = 0.35
/** The TO-220 plastic's chamfered top edge; the notches at the tab's top corners. */
const TO220_CHAMFER_MM = 0.4
const TO220_NOTCH_MM = 1.0
/** A DIP's top edge chamfer, and its leads' wide shoulders (where they leave the body). */
const DIP_CHAMFER_MM = 0.3
const DIP_SHOULDER_W_MM = 1.2
/** A terminal block's top step: this tall, set back this far from the face away from the wires. */
const TERMINAL_STEP_MM = 1.5
const TERMINAL_STEP_BACK_MM = 1.0
/** A header post's pointed tip: this long, this wide. */
const HEADER_TIP_MM = 0.25
const HEADER_TIP_W_MM = 0.4
/** A resistor's end caps: this long at most, the body between them this much thinner. */
const RESISTOR_CAP_MM = 1.6
const RESISTOR_WAIST = 0.86
const BAND_MM = 0.45
/** A glass diode (1N4148, 1N914): the glass, read from the value. */
export const GLASS_DIODE = /4148|914|glass/i
/** A disc capacitor's legs leave its body at most this far either side of the middle. */
const DISC_LEG_GAP_MM = 1.27
/** A polyfuse's kinked leads: the kink's depth and where it sits under the body. */
const KINK_MM = 0.5
/** A tact switch's base is this tall (its metal cover included); the plunger stands above it. */
const BUTTON_BASE_MM = 3.5

/** The nearest axis-aligned unit vector to u. */
const axisOf = (u: XZ): XZ => Math.abs(u.x) >= Math.abs(u.z) ? { x: Math.sign(u.x) || 1, z: 0 } : { x: 0, z: Math.sign(u.z) }

/** A cylinder of radius r from y0, with a half-sphere dome reaching `top`. */
function domeProfile(r: number, y0: number, top: number): { r: number, y: number }[] {
  const shoulder = Math.max(y0, top - r)
  const dome = Array.from({ length: DOME_STEPS + 1 }, (_, i) => {
    const t = (Math.PI / 2) * (i / DOME_STEPS)
    return { r: r * Math.cos(t), y: shoulder + (top - shoulder) * Math.sin(t) }
  })
  dome[DOME_STEPS] = { r: 0, y: top }
  return [{ r: 0, y: y0 }, { r, y: y0 }, ...dome]
}

const LED_COLORS: [RegExp, string][] = [
  [/green/i, COLORS.ledGreen], [/blue/i, COLORS.ledBlue], [/yellow|amber/i, COLORS.ledYellow],
  [/white/i, COLORS.ledWhite], [/orange/i, COLORS.ledOrange], [/red/i, COLORS.ledRed]
]
/** An LED's colour from its value or label ("green", "LED blue 3mm"); red when neither says. */
export function ledColor(part: PlacedPart['part']): string {
  const text = `${part.value ?? ''} ${part.label ?? ''}`
  return LED_COLORS.find(([re]) => re.test(text))?.[1] ?? COLORS.ledRed
}

type Pin = PlacedPart['pins'][number]
interface XZ { x: number, z: number }

const pinXZ = (pin: Pin): XZ => {
  const m = holeMm(pin.hole, FOOTPRINT_PITCH_MM)
  return { x: m.x, z: m.y }
}

/** A box over a board-mm rect from y0 to y1. */
function rectBox(r: Rect, y0: number, y1: number, color: string, tag: Tag): Prim {
  return { kind: 'box', center: [r.x + r.w / 2, (y0 + y1) / 2, r.y + r.h / 2], size: [r.w, y1 - y0, r.h], color, tag }
}

/** Four boxes filling `outer` round the hole `inner` (inside it), from y0 to y1. */
function frameBoxes(outer: Rect, inner: Rect, y0: number, y1: number, color: string, tag: Tag): Prim[] {
  const right = outer.x + outer.w
  const bottom = outer.y + outer.h
  return [
    { x: outer.x, y: outer.y, w: outer.w, h: inner.y - outer.y },
    { x: outer.x, y: inner.y + inner.h, w: outer.w, h: bottom - inner.y - inner.h },
    { x: outer.x, y: inner.y, w: inner.x - outer.x, h: inner.h },
    { x: inner.x + inner.w, y: inner.y, w: right - inner.x - inner.w, h: inner.h }
  ].filter(q => q.w > 0 && q.h > 0).map(q => rectBox(q, y0, y1, color, tag))
}

/**
 * A box of length `len` along the horizontal unit axis u, thickness `t` across it, centred at c.
 * rotY uses the three.js convention: local +x maps to (cos, 0, -sin).
 */
function axisBox(c: XZ, u: XZ, len: number, t: number, y0: number, y1: number, color: string, tag: Tag): Prim {
  const center: V3 = [c.x, (y0 + y1) / 2, c.z]
  if (Math.abs(u.z) < 1e-9) return { kind: 'box', center, size: [len, y1 - y0, t], color, tag }
  if (Math.abs(u.x) < 1e-9) return { kind: 'box', center, size: [t, y1 - y0, len], color, tag }
  return { kind: 'box', center, size: [len, y1 - y0, t], rotY: Math.atan2(-u.z, u.x), color, tag }
}

/** Unit vector a -> b and the lead midpoint. */
function leadAxis(a: XZ, b: XZ): { u: XZ, mid: XZ } {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const len = Math.hypot(dx, dz) || 1
  return { u: { x: dx / len, z: dz / len }, mid: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } }
}

const isDiode = (pp: PlacedPart): boolean => isDiodePart(pp.part)

const centreOf = (r: Rect): XZ => ({ x: r.x + r.w / 2, z: r.y + r.h / 2 })

/** The axis-aligned unit normal from the pins' centroid toward the body rect's centre. */
function awayFromPins(r: Rect, pins: Pin[]): XZ {
  const pc = pins.map(pinXZ)
  const c = centreOf(r)
  const dx = c.x - pc.reduce((s, q) => s + q.x, 0) / pc.length
  const dz = c.z - pc.reduce((s, q) => s + q.z, 0) / pc.length
  return Math.abs(dx) > Math.abs(dz) ? { x: dx >= 0 ? 1 : -1, z: 0 } : { x: 0, z: dz >= 0 ? 1 : -1 }
}

/** Half the rect's extent along an axis-aligned unit vector. */
const halfAlong = (r: Rect, n: XZ): number => (Math.abs(n.x) * r.w + Math.abs(n.z) * r.h) / 2

/** A flat disc on a horizontal surface at y, MARK_MM thick. */
const disc = (c: XZ, y: number, radius: number, color: string, tag: Tag): Prim =>
  ({ kind: 'cylinder', a: [c.x, y, c.z], b: [c.x, y + MARK_MM, c.z], radius, color, tag })

/** The point `inset` mm in from both edges at the rect corner nearest `q`. */
function cornerNear(r: Rect, q: XZ, inset: number): XZ {
  const c = centreOf(r)
  return {
    x: q.x < c.x ? r.x + inset : r.x + r.w - inset,
    z: q.z < c.z ? r.y + inset : r.y + r.h - inset
  }
}

/** What sits on a module's PCB, in its own frame: `s` mm down the pin-1 column from pin 1, `t` mm across toward the other row. */
interface ModuleLook {
  pcb: string
  /** The USB socket, at the end of the PCB past pin 1 (`near`) or past the last pin of that column (`far`). */
  usb: { end: 'near' | 'far', w: number, d: number, h: number }
  /** Chips and the like: centre (s, t), size along s and across, height above the PCB, colour, metal. */
  parts: { s: number, t: number, ls: number, lt: number, h: number, color: string, metal?: boolean }[]
}
const MODULE_LOOKS: Record<'module-nano' | 'module-pico', ModuleLook> = {
  // Pins 0..35.56 down the column, the rows 15.24 apart; the USB end is past pin 15.
  'module-nano': {
    pcb: '#1d4f9a',
    usb: { end: 'far', w: 7.6, d: 9.2, h: 4.0 },
    parts: [
      { s: 15, t: 7.62, ls: 7, lt: 7, h: 1.2, color: '#1d1f21' }, // ATmega328P
      { s: 27.5, t: 7.62, ls: 10, lt: 5.3, h: 1.5, color: '#1d1f21' }, // the USB chip
      { s: 6, t: 7.62, ls: 3, lt: 6, h: 1.8, color: '#e8e8e8' }, // reset button
      { s: 3, t: 4, ls: 4.5, lt: 3.5, h: 1.4, color: '#1d1f21' }, // regulator
      ...[3.2, 5.2, 7.2, 9.2].map(t => ({ s: 21.5, t: t + 2.4, ls: 1.2, lt: 0.8, h: 0.6, color: '#f2f2e6' })) // LEDs
    ]
  },
  // Pins 0..48.26 down the column, the rows 17.78 apart; the USB end is past pin 1.
  'module-pico': {
    pcb: '#2a7a3c',
    usb: { end: 'near', w: 7.5, d: 5.6, h: 2.7 },
    parts: [
      { s: 24, t: 8.89, ls: 7, lt: 7, h: 0.9, color: '#1d1f21' }, // RP2040
      { s: 34, t: 8.89, ls: 5.3, lt: 6, h: 1.0, color: '#1d1f21' }, // flash
      { s: 30, t: 13, ls: 3.2, lt: 2.5, h: 0.8, color: '#c0c4c8', metal: true }, // crystal
      { s: 9, t: 4.5, ls: 4.5, lt: 3.5, h: 1.6, color: '#e8e8e8' }, // BOOTSEL
      { s: 6.5, t: 13.5, ls: 1.2, lt: 0.8, h: 0.6, color: '#3fd060' } // LED
    ]
  }
}

/**
 * Lead b of a standing axial: out of the top cap, a hairpin arc over the top, then down beside
 * the body. The down run is at most a pitch from the body axis; a farther hole gets a kink out
 * to it just above the board.
 */
function standingLeadB(a: XZ, b: XZ, h: number, endY: number): V3[] {
  const s = Math.hypot(b.x - a.x, b.z - a.z)
  const { u } = leadAxis(a, b)
  const d = Math.min(s, FOOTPRINT_PITCH_MM)
  const at = (t: number, y: number): V3 => [a.x + u.x * t, y, a.z + u.z * t]
  const pts: V3[] = []
  for (let i = 0; i <= STANDING_ARC_STEPS; i++) {
    const th = Math.PI * (1 - i / STANDING_ARC_STEPS)
    pts.push(at(d / 2 + (d / 2) * Math.cos(th), h + (d / 2) * Math.sin(th)))
  }
  pts[pts.length - 1] = at(d, h) // exact, so the down run is vertical
  if (d < s) pts.push(at(d, STANDING_KINK_Y), [b.x, STANDING_KINK_Y, b.z])
  pts.push([b.x, endY, b.z])
  return pts
}

/**
 * Body prims, legs and the solder joint under each leg for one placed part. `groupNets`
 * gives a lead's connectivity-group nets (`ref.pin`) for the leg and joint tags. Leads in
 * `folded` (`ref.pin`, from legFolds) end on the bottom surface, where their fold tube lies,
 * instead of in a cut stub below the board.
 */
export function partPrims(
  pp: PlacedPart, groupNets?: (lead: string) => string[] | undefined, folded: ReadonlySet<string> = new Set()
): Prim[] {
  const { part, fp, pins, bodyRectMm: r } = pp
  // Every body's highest point is this height (the bench sheet's height column), within the
  // 0.02 marks and screw heads on top.
  const h = bodyHeightMm(part, fp)
  const body: Tag = { kind: 'part', id: part.ref, label: part.label ?? part.ref }
  const netsOf = (pin: Pin) => {
    const nets = groupNets?.(`${part.ref}.${pin.name}`)
    return nets ? { nets } : {}
  }
  const legTag = (pin: Pin): Tag => ({ kind: 'leg', id: `${part.ref}.${pin.name}`, net: pin.net, ...netsOf(pin), label: `${part.ref} pin ${pin.name}` })
  /** Where a leg ends under the board: cut below it, or on the surface when folded. */
  const legEnd = (pin: Pin) => (folded.has(`${part.ref}.${pin.name}`) ? LEG_FOLD_Y : LEG_END_Y)
  const out: Prim[] = []
  /** Pin name -> leg top y for straight legs; tubes go in `out` directly. */
  const straight = new Map<string, number>()

  const two = fp.twoLead ? { a: pinXZ(pins[0]!), b: pinXZ(pins[1]!) } : null
  const axis = two ? leadAxis(two.a, two.b) : null
  const allStraight = (top: number) => pins.forEach(p => straight.set(p.name, top))
  const pinNamed = (name: string) => pinXZ(pins.find(p => p.name === name) ?? pins[0]!)
  const c = centreOf(r)

  switch (fp.shape) {
    case 'relay-g5v2': {
      // A dark base, the cover with rounded upright edges, its top chamfered, a printed label
      // and the pin-1 dot on top.
      const inset = (k: number): Rect => ({ x: r.x + k, y: r.y + k, w: r.w - 2 * k, h: r.h - 2 * k })
      out.push(rectBox(r, 0, RELAY_BASE_MM, COLORS.relayBase, body))
      out.push({ kind: 'extrude', outline: roundedRect(inset(0.15), 0.8), y0: RELAY_BASE_MM, y1: h - RELAY_TOP_MM, color: COLORS.relay, tag: body })
      out.push({ kind: 'extrude', outline: roundedRect(inset(0.15 + RELAY_TOP_MM), 0.6), y0: h - RELAY_TOP_MM, y1: h, color: COLORS.relay, tag: body })
      out.push(rectBox(inset(2.6), h, h + MARK_MM, COLORS.relayPrint, body))
      out.push(disc(cornerNear(r, pinNamed('1'), PIN1_DOT_IN_MM), h, 0.6, COLORS.markLight, body))
      allStraight(0)
      break
    }
    case 'to220': {
      // Straight-mounted on its legs (the owner's choice): the body stands over the pins and
      // the tab plate (core's tabPlateMm) is its back face on the tab side, reaching the full
      // height. The footprint always has a tab, so the plate is defined.
      const n: XZ = { x: pp.tab!.dx, z: pp.tab!.dy }
      const tab = tabPlateMm(pp)!
      const y0 = 0
      const top = h
      // The plastic is the rest of the rect, in front of the plate.
      const front: Rect = n.x !== 0
        ? { ...r, x: n.x > 0 ? r.x : r.x + tab.w, w: r.w - tab.w }
        : { ...r, y: n.z > 0 ? r.y : r.y + tab.h, h: r.h - tab.h }
      // The plastic's top edge is chamfered: the full block, then a narrower cap (not on the plate side).
      const plastic = top - TO220_TAB_ABOVE_MM
      const k = TO220_CHAMFER_MM
      const cap: Rect = n.x !== 0
        ? { x: front.x + (n.x > 0 ? k : 0), y: front.y + k, w: front.w - k, h: front.h - 2 * k }
        : { x: front.x + k, y: front.y + (n.z > 0 ? k : 0), w: front.w - 2 * k, h: front.h - k }
      out.push(rectBox(front, y0, plastic - k, COLORS.black, body))
      out.push(rectBox(cap, plastic - k, plastic, COLORS.black, body))
      out.push({ ...rectBox(tab, y0, top, COLORS.tab, body), metal: true })
      // The notches at the tab's top corners, dark through the plate.
      const along: XZ = { x: -n.z, z: n.x }
      const half = halfAlong(tab, along) - TO220_NOTCH_MM / 2
      const tc = centreOf(tab)
      for (const sgn of [-1, 1]) {
        const q = { x: tc.x + along.x * sgn * half, z: tc.z + along.z * sgn * half }
        out.push(axisBox(q, along, TO220_NOTCH_MM, TAB_PLATE_MM + 2 * MARK_MM, top - 1.4, top - 0.4, COLORS.tabHole, body))
      }
      // The mounting hole: a dark disc through the plate, centred on the part above the body.
      const hc = centreOf(tab)
      const hy = top - TO220_TAB_ABOVE_MM / 2
      const e = TAB_PLATE_MM / 2 + MARK_MM
      out.push({
        kind: 'cylinder', radius: TO220_HOLE_MM / 2, color: COLORS.tabHole, tag: body,
        a: [hc.x - n.x * e, hy, hc.z - n.z * e], b: [hc.x + n.x * e, hy, hc.z + n.z * e]
      })
      allStraight(y0)
      break
    }
    case 'dip': {
      // In a socket the chip stands on the socket's top; the socket's body rect covers the pins.
      const base = fp.dip?.socket ? DIP_SOCKET_LIFT_MM : 0
      const p1 = pinNamed('1')
      const pn = pinNamed(String(pins.length))
      // Pin 1 and pin N face each other across the rows.
      const acrossX = Math.abs(pn.x - p1.x) > Math.abs(pn.z - p1.z)
      const chip: Rect = !fp.dip?.socket
        ? r
        : acrossX
          ? { ...r, x: r.x + DIP_SOCKET_RIM_MM, w: r.w - 2 * DIP_SOCKET_RIM_MM }
          : { ...r, y: r.y + DIP_SOCKET_RIM_MM, h: r.h - 2 * DIP_SOCKET_RIM_MM }
      if (fp.dip?.socket) {
        // A turned-pin socket: a frame round an open middle, a gold ring at every pin.
        const open = acrossX
          ? { x: chip.x + 1.6, y: r.y + 1, w: chip.w - 3.2, h: r.h - 2 }
          : { x: r.x + 1, y: chip.y + 1.6, w: r.w - 2, h: chip.h - 3.2 }
        out.push(rectBox(r, 0, base - 0.6, COLORS.socket, body))
        out.push(...frameBoxes(r, open, base - 0.6, base, COLORS.socket, body))
        for (const pin of pins) {
          const q = pinXZ(pin)
          out.push({ kind: 'cylinder', a: [q.x, base - 0.6, q.z], b: [q.x, base + MARK_MM, q.z], radius: 0.75, color: COLORS.headerPin, metal: true, tag: body })
        }
      }
      // On its 0.5 lead shoulders; the box is 0.5 shorter so the top is at the footprint height.
      const y0 = base + DIP_LIFT_MM
      const y1 = h
      const cc = centreOf(chip)
      const k = DIP_CHAMFER_MM
      out.push(rectBox(chip, y0, y1 - k, COLORS.black, body))
      out.push(rectBox({ x: chip.x + k, y: chip.y + k, w: chip.w - 2 * k, h: chip.h - 2 * k }, y1 - k, y1, COLORS.black, body))
      // The notch on the pin-1 end (the end with pins 1 and N) and the pin-1 dot.
      const end = leadAxis(cc, { x: (p1.x + pn.x) / 2, z: (p1.z + pn.z) / 2 }).u
      const v = Math.abs(end.x) > Math.abs(end.z) ? { x: Math.sign(end.x), z: 0 } : { x: 0, z: Math.sign(end.z) }
      const nd = halfAlong(chip, v) - DIP_NOTCH_D_MM / 2
      out.push(axisBox({ x: cc.x + v.x * nd, z: cc.z + v.z * nd }, { x: -v.z, z: v.x }, DIP_NOTCH_W_MM, DIP_NOTCH_D_MM, y1, y1 + MARK_MM, COLORS.markDark, body))
      out.push(disc(cornerNear(chip, p1, PIN1_DOT_IN_MM), y1, 0.45, COLORS.markDark, body))
      // Flat leads: out of the body side at shoulder height, then down into the hole (or the socket).
      for (const pin of pins) {
        const q = pinXZ(pin)
        const n = Math.abs(q.x - cc.x) > chip.w / 2
          ? { x: Math.sign(q.x - cc.x), z: 0 }
          : { x: 0, z: Math.sign(q.z - cc.z) }
        const inner = halfAlong(chip, n) - 0.3 // starts inside the body
        const outer = Math.abs(n.x) * Math.abs(q.x - cc.x) + Math.abs(n.z) * Math.abs(q.z - cc.z) + DIP_LEAD_T_MM / 2
        const mid = (inner + outer) / 2
        const across = n.x !== 0 ? { x: cc.x + n.x * mid, z: q.z } : { x: q.x, z: cc.z + n.z * mid }
        const tag = legTag(pin)
        const sh = base + DIP_SHOULDER_Y
        out.push({ ...axisBox(across, n, outer - inner, DIP_LEAD_W_MM, sh - DIP_LEAD_T_MM / 2, sh + DIP_LEAD_T_MM / 2, COLORS.leg, tag), metal: true })
        // Down the outside: the wide shoulder, then the narrow pin into the hole.
        const neck = base + DIP_SHOULDER_Y - 0.6
        out.push({ ...axisBox(q, n, DIP_LEAD_T_MM, DIP_SHOULDER_W_MM, neck, sh + DIP_LEAD_T_MM / 2, COLORS.leg, tag), metal: true })
        out.push({ ...axisBox(q, n, DIP_LEAD_T_MM, DIP_LEAD_W_MM, base, neck, COLORS.leg, tag), metal: true })
      }
      allStraight(0)
      break
    }
    case 'terminal': {
      // The wire side is the long face the pins are nearer.
      const w = awayFromPins(r, pins)
      w.x = -w.x
      w.z = -w.z
      // The block, its top stepped down along the back (the face away from the wires).
      const back = TERMINAL_STEP_BACK_MM
      const upper: Rect = w.x !== 0
        ? { ...r, x: w.x > 0 ? r.x + back : r.x, w: r.w - back }
        : { ...r, y: w.z > 0 ? r.y + back : r.y, h: r.h - back }
      out.push(rectBox(r, 0, h - TERMINAL_STEP_MM, COLORS.terminal, body))
      out.push(rectBox(upper, h - TERMINAL_STEP_MM, h, COLORS.terminal, body))
      const along = { x: -w.z, z: w.x }
      const face = halfAlong(r, w) - 0.14 // 0.3 deep, 0.02 proud of the face
      for (const pin of pins) {
        const q = pinXZ(pin)
        // The screw head is flush with the top (it sits in its well) and its slot a mark above.
        out.push({ kind: 'cylinder', a: [q.x, h - 0.4, q.z], b: [q.x, h + SCREW_PROUD_MM, q.z], radius: SCREW_R_MM, color: COLORS.screw, metal: true, tag: body })
        out.push(axisBox(q, along, 2.4, 0.5, h - 0.1, h + SCREW_PROUD_MM + MARK_MM, COLORS.slot, body))
        const e = w.x !== 0 ? { x: c.x + w.x * face, z: q.z } : { x: q.x, z: c.z + w.z * face }
        out.push(axisBox(e, along, 3.2, 0.32, 1.2, 4.6, COLORS.wireEntry, body))
      }
      allStraight(0)
      break
    }
    case 'socket': {
      // A female header: a tall black body with its top edges chamfered and a square entry
      // over every pin; the pin's tail under it is the leg.
      const k = HEADER_CHAMFER_MM
      out.push(rectBox(r, 0, h - k, COLORS.black, body))
      out.push(rectBox({ x: r.x + k, y: r.y + k, w: r.w - 2 * k, h: r.h - 2 * k }, h - k, h, COLORS.black, body))
      for (const pin of pins) {
        const q = pinXZ(pin)
        out.push({ kind: 'box', center: [q.x, h + MARK_MM / 2, q.z], size: [SOCKET_ENTRY_MM, MARK_MM, SOCKET_ENTRY_MM], color: COLORS.slot, tag: body })
        out.push({ kind: 'cylinder', a: [q.x, 0, q.z], b: [q.x, legEnd(pin), q.z], radius: HEADER_POST_MM / 2, color: COLORS.headerPin, metal: true, tag: legTag(pin) })
      }
      const p1 = pinNamed('1')
      const next = pins.find(p => p.name === (fp.header?.rows === 2 ? '3' : '2'))
      if (next) {
        const u = leadAxis(pinXZ(next), p1).u
        const d = SOCKET_ENTRY_MM / 2 + 0.35
        out.push(axisBox({ x: p1.x + u.x * d, z: p1.z + u.z * d }, u, 0.25, 0.9, h, h + MARK_MM, COLORS.markLight, body))
      }
      break
    }
    case 'header': {
      // A bar with its top edges chamfered: the full bar, then a narrower cap.
      const k = HEADER_CHAMFER_MM
      out.push(rectBox(r, 0, HEADER_BAR_MM - k, COLORS.black, body))
      out.push(rectBox({ x: r.x + k, y: r.y + k, w: r.w - 2 * k, h: r.h - 2 * k }, HEADER_BAR_MM - k, HEADER_BAR_MM, COLORS.black, body))
      for (const pin of pins) {
        const q = pinXZ(pin)
        // The post, and its pointed tip (a narrower block).
        const tip = h - HEADER_TIP_MM
        out.push({
          kind: 'box', center: [q.x, (HEADER_BAR_MM + tip) / 2, q.z], size: [HEADER_POST_MM, tip - HEADER_BAR_MM, HEADER_POST_MM],
          color: COLORS.headerPin, metal: true, tag: body
        })
        out.push({
          kind: 'box', center: [q.x, (tip + h) / 2, q.z], size: [HEADER_TIP_W_MM, HEADER_TIP_MM, HEADER_TIP_W_MM],
          color: COLORS.headerPin, metal: true, tag: body
        })
        // The post's tail under the bar is the leg, in gold.
        out.push({ kind: 'cylinder', a: [q.x, 0, q.z], b: [q.x, legEnd(pin), q.z], radius: HEADER_POST_MM / 2, color: COLORS.headerPin, metal: true, tag: legTag(pin) })
      }
      // A stepped triangle on the bar, outboard of pin 1 along its row, pointing at it (none
      // on a header of one column).
      const p1 = pinNamed('1')
      const next = pins.find(p => p.name === (fp.header?.rows === 2 ? '3' : '2'))
      if (next) {
        const u = leadAxis(pinXZ(next), p1).u
        const steps = [0.4, 0.9, 1.4]
        steps.forEach((wd, i) => {
          const d = HEADER_POST_MM / 2 + 0.15 + i * 0.2
          out.push(axisBox({ x: p1.x + u.x * d, z: p1.z + u.z * d }, u, 0.2, wd, HEADER_BAR_MM, HEADER_BAR_MM + MARK_MM, COLORS.markLight, body))
        })
      }
      break
    }
    case 'polyfuse': {
      // Standing radial: a flat plate across the two leads, its edges rounded (a pill seen
      // face on), on kinked leads.
      const { u, mid } = axis!
      const L = fp.body.rect.w
      const t = fp.body.rect.h
      const k = t / 2
      const lo = RADIAL_LIFT_MM + k
      const hi = h - k
      out.push(axisBox(mid, u, L - t, t, lo, hi, COLORS.polyfuse, body))
      const along = (d: number): XZ => ({ x: mid.x + u.x * d, z: mid.z + u.z * d })
      for (const sgn of [-1, 1]) {
        const e = along(sgn * (L / 2 - k))
        out.push({ kind: 'cylinder', a: [e.x, lo, e.z], b: [e.x, hi, e.z], radius: k, color: COLORS.polyfuse, tag: body })
      }
      const ea = along(-(L / 2 - k))
      const eb = along(L / 2 - k)
      for (const y of [lo, hi])
        out.push({ kind: 'cylinder', a: [ea.x, y, ea.z], b: [eb.x, y, eb.z], radius: k, color: COLORS.polyfuse, tag: body })
      // Each lead jogs out across the plate and back just under it: the kink that holds it up.
      const nrm: XZ = { x: -u.z, z: u.x }
      for (const pin of pins) {
        const q = pinXZ(pin)
        out.push({
          kind: 'tube', radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pin),
          points: [[q.x, lo, q.z], [q.x, RADIAL_LIFT_MM - 0.2, q.z], [q.x + nrm.x * KINK_MM, RADIAL_LIFT_MM - 0.8, q.z + nrm.z * KINK_MM], [q.x, RADIAL_LIFT_MM - 1.4, q.z], [q.x, legEnd(pin), q.z]]
        })
      }
      break
    }
    case 'cap-disc': {
      // A disc standing on edge, its face containing the lead axis.
      const R = fp.body.rect.w / 2
      const t = fp.body.rect.h
      const cy = h - R
      const n = { x: -axis!.u.z, z: axis!.u.x }
      const m = axis!.mid
      // Dipped: a thin full-size disc and a fatter, smaller one make the rounded rim; the
      // dip runs down round the leads at the bottom.
      const across = (y: number, w: number, radius: number, at: XZ = m): Prim => ({
        kind: 'cylinder', radius, color: COLORS.capDisc, tag: body,
        a: [at.x - n.x * w / 2, y, at.z - n.z * w / 2], b: [at.x + n.x * w / 2, y, at.z + n.z * w / 2]
      })
      out.push(across(cy, t * 0.6, R), across(cy, t, R - 0.35))
      // The legs leave the bottom at most DISC_LEG_GAP_MM from the middle, each from a drop of
      // the dip; a wider hole gets a kink out to it.
      for (const pin of pins) {
        const q = pinXZ(pin)
        const off = (q.x - m.x) * axis!.u.x + (q.z - m.z) * axis!.u.z
        const out1 = Math.sign(off) * Math.min(Math.abs(off), DISC_LEG_GAP_MM)
        const exitY = cy - Math.sqrt(Math.max(0, R * R - out1 * out1)) + 0.35
        const e = { x: m.x + axis!.u.x * out1, z: m.z + axis!.u.z * out1 }
        out.push(across(exitY, t * 0.7, 0.7, e))
        if (Math.abs(off) - DISC_LEG_GAP_MM < 1e-6) {
          straight.set(pin.name, exitY)
          continue
        }
        const kinkY = Math.min(exitY - 0.3, 2.2)
        out.push({
          kind: 'tube', radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pin),
          points: [[e.x, exitY, e.z], [e.x, kinkY, e.z], [q.x, kinkY - 0.9, q.z], [q.x, legEnd(pin), q.z]]
        })
      }
      break
    }
    case 'led': {
      // On 1 mm of leg: a rim with a flat on the cathode (b) side, then the body and its dome.
      const { u, mid } = axis!
      const Rf = fp.body.rect.w / 2
      const Rb = Rf - LED_RIM_MM
      const rimTop = LED_LIFT_MM + LED_RIM_H_MM
      const color = ledColor(part)
      out.push({ kind: 'extrude', outline: dOutline(mid, Rf, u, Rf - LED_FLAT_MM), y0: LED_LIFT_MM, y1: rimTop, color, tag: body })
      out.push({ kind: 'lathe', axis: mid, profile: domeProfile(Rb, rimTop - 0.1, h), color, tag: body })
      allStraight(LED_LIFT_MM)
      break
    }
    case 'cap-elec': {
      // A can on its rubber seal, the top rim rolled in, a light minus stripe on the b side.
      const { u, mid } = axis!
      const R = fp.body.rect.w / 2
      const y0 = CAP_ELEC_BASE_MM
      out.push({ kind: 'lathe', axis: mid, profile: [{ r: 0, y: 0 }, { r: R - 0.4, y: 0 }, { r: R - 0.4, y: y0 }, { r: 0, y: y0 }], color: COLORS.rubber, tag: body })
      out.push({
        kind: 'lathe', axis: mid, color: COLORS.capElec, tag: body,
        profile: [{ r: 0, y: y0 }, { r: R, y: y0 }, { r: R, y: h - 0.6 }, { r: R - 0.25, y: h - 0.15 }, { r: R - 0.5, y: h }, { r: R - 0.7, y: h - 0.08 }, { r: 0, y: h - 0.08 }]
      })
      const a0 = Math.atan2(u.z, u.x)
      const band = (r: number, from: number, to: number, steps = 10) =>
        Array.from({ length: steps + 1 }, (_, i) => {
          const t = from + (to - from) * (i / steps)
          return { x: mid.x + r * Math.cos(t), z: mid.z + r * Math.sin(t) }
        })
      const w = CAP_ELEC_STRIPE_RAD
      out.push({
        kind: 'extrude', color: COLORS.capElecStripe, tag: body, y0: y0 + 0.6, y1: h - 0.9,
        outline: [...band(R + STRIPE_PROUD_MM, a0 - w, a0 + w), ...band(R - 0.05, a0 + w, a0 - w)]
      })
      allStraight(0)
      break
    }
    case 'to92': {
      // A D-shaped body on 3 mm of leg, its flat face toward the tab direction. The legs leave
      // the body 1.27 apart and splay out to the 2.54 holes.
      const n: XZ = { x: pp.tab!.dx, z: pp.tab!.dy }
      const along: XZ = { x: -n.z, z: n.x }
      const R = halfAlong(r, along)
      const flatAt = halfAlong(r, n) * 2 - R
      const cc = { x: c.x + n.x * (R - flatAt) / 2, z: c.z + n.z * (R - flatAt) / 2 }
      out.push({ kind: 'extrude', outline: dOutline(cc, R, n, flatAt), y0: TO92_LIFT_MM, y1: h, color: COLORS.black, tag: body })
      // The printed face: a light patch on the flat.
      const face = { x: cc.x + n.x * (flatAt + MARK_MM / 2), z: cc.z + n.z * (flatAt + MARK_MM / 2) }
      out.push(axisBox(face, along, R * 1.1, MARK_MM, TO92_LIFT_MM + 1.4, h - 1, COLORS.print, body))
      const mid = pinNamed('2')
      for (const pin of pins) {
        const q = pinXZ(pin)
        const off = (q.x - mid.x) * along.x + (q.z - mid.z) * along.z
        if (Math.abs(off) < 1e-6) {
          straight.set(pin.name, TO92_LIFT_MM)
          continue
        }
        const top: V3 = [mid.x + along.x * Math.sign(off) * TO92_LEG_GAP_MM, TO92_LIFT_MM, mid.z + along.z * Math.sign(off) * TO92_LEG_GAP_MM]
        out.push({ kind: 'tube', radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pin), points: [top, [top[0], TO92_LIFT_MM - 0.6, top[2]], [q.x, 1.2, q.z], [q.x, legEnd(pin), q.z]] })
      }
      break
    }
    case 'relay-srd': {
      // The blue case with rounded upright edges, a printed label on top and a pin-1 dot.
      out.push({ kind: 'extrude', outline: roundedRect(r, 1.2), y0: 0, y1: h, color: COLORS.relaySrd, tag: body })
      const label = { x: r.x + 2, y: r.y + 2, w: r.w - 4, h: r.h - 4 }
      out.push(rectBox(label, h, h + MARK_MM, COLORS.print, body))
      out.push(disc(cornerNear(r, pinNamed('1'), PIN1_DOT_IN_MM), h, 0.6, COLORS.markLight, body))
      allStraight(0)
      break
    }
    case 'jst-xh': {
      // An ivory shroud: a floor, four walls round the open top, the pins standing in it,
      // and the key slot in the middle of the front wall (the side the pins are nearer the back of).
      const floor = 1.2
      const wall = 0.7
      const inner: Rect = { x: r.x + wall, y: r.y + wall, w: r.w - 2 * wall, h: r.h - 2 * wall }
      out.push(rectBox(r, 0, floor, COLORS.jstHousing, body))
      out.push(...frameBoxes(r, inner, floor, h, COLORS.jstHousing, body))
      // The front is the long side farther from the pins.
      const f = awayFromPins(r, pins)
      const along: XZ = { x: -f.z, z: f.x }
      const fw = halfAlong(r, f) - wall / 2
      out.push(axisBox({ x: c.x + f.x * fw, z: c.z + f.z * fw }, along, 1.6, wall + 2 * MARK_MM, h - 2.5, h + MARK_MM, COLORS.slot, body))
      for (const pin of pins) {
        const q = pinXZ(pin)
        out.push({ kind: 'box', center: [q.x, (floor + h - 1) / 2, q.z], size: [HEADER_POST_MM, h - 1 - floor, HEADER_POST_MM], color: COLORS.leg, metal: true, tag: body })
        out.push({ kind: 'cylinder', a: [q.x, 0, q.z], b: [q.x, legEnd(pin), q.z], radius: HEADER_POST_MM / 2, color: COLORS.leg, metal: true, tag: legTag(pin) })
      }
      // Pin 1: a moulded triangle on the back wall's top, over pin 1.
      const p1 = pinNamed('1')
      const bw = halfAlong(r, f) - wall / 2
      out.push(axisBox({ x: p1.x * Math.abs(f.z) + (c.x - f.x * bw) * Math.abs(f.x), z: p1.z * Math.abs(f.x) + (c.z - f.z * bw) * Math.abs(f.z) }, along, 0.6, 0.4, h, h + MARK_MM, COLORS.markDark, body))
      break
    }
    case 'module-nano':
    case 'module-pico': {
      // A small board on pins: its header plastic (and the female headers it plugs into), the
      // PCB, the posts through it with their solder, the USB socket at its end and its chips.
      const look = MODULE_LOOKS[fp.shape]
      const n = pins.length / 2
      const p1 = pinXZ(pins[0]!)
      const down = leadAxis(p1, pinXZ(pins[n - 1]!)).u
      const across = leadAxis(p1, pinXZ(pins[2 * n - 1]!)).u
      const colLen = (n - 1) * FOOTPRINT_PITCH_MM
      const rowGap = Math.hypot(pinXZ(pins[2 * n - 1]!).x - p1.x, pinXZ(pins[2 * n - 1]!).z - p1.z)
      /** A rect in the module's frame, s0..s1 down the column and t0..t1 across, as a board rect. */
      const local = (s0: number, s1: number, t0: number, t1: number): Rect => {
        const pts = [[s0, t0], [s1, t1]].map(([sv, tv]) => ({ x: p1.x + down.x * sv! + across.x * tv!, z: p1.z + down.z * sv! + across.z * tv! }))
        const x = Math.min(pts[0]!.x, pts[1]!.x)
        const y = Math.min(pts[0]!.z, pts[1]!.z)
        return { x, y, w: Math.abs(pts[1]!.x - pts[0]!.x), h: Math.abs(pts[1]!.z - pts[0]!.z) }
      }
      const lift = fp.module?.socket ? MODULE_SOCKET_LIFT_MM : 0
      const pcb0 = lift + MODULE_SPACER_MM
      const pcb1 = pcb0 + MODULE_PCB_MM
      const half = FOOTPRINT_PITCH_MM / 2
      for (const t of [0, rowGap]) {
        if (lift) out.push(rectBox(local(-half, colLen + half, t - half, t + half), 0, lift, COLORS.socket, body))
        out.push(rectBox(local(-half, colLen + half, t - 1.25, t + 1.25), lift, pcb0, COLORS.black, body))
      }
      out.push(rectBox(r, pcb0, pcb1, look.pcb, body))
      for (const pin of pins) {
        const q = pinXZ(pin)
        out.push({ kind: 'box', center: [q.x, (lift + pcb1 + 0.6) / 2, q.z], size: [HEADER_POST_MM, pcb1 + 0.6 - lift, HEADER_POST_MM], color: COLORS.headerPin, metal: true, tag: body })
        out.push({ kind: 'cylinder', a: [q.x, pcb1, q.z], b: [q.x, pcb1 + 0.15, q.z], radius: 0.85, color: COLORS.solder, metal: true, tag: body })
      }
      // The PCB in the module frame: s from its pin-1 end to the other, centred across the rows.
      const sOf = (k: number) => (r.x + r.w / 2 - p1.x) * down.x + (r.y + r.h / 2 - p1.z) * down.z + k * (Math.abs(down.x) * r.w + Math.abs(down.z) * r.h) / 2
      const sNear = sOf(-1)
      const sFar = sOf(1)
      const u = look.usb
      const [us0, us1] = u.end === 'near' ? [sNear, sNear + u.d] : [sFar - u.d, sFar]
      out.push({ ...rectBox(local(us0, us1, rowGap / 2 - u.w / 2, rowGap / 2 + u.w / 2), pcb1, h, COLORS.usbShell, body), metal: true })
      for (const c of look.parts)
        out.push({ ...rectBox(local(c.s - c.ls / 2, c.s + c.ls / 2, c.t - c.lt / 2, c.t + c.lt / 2), pcb1, pcb1 + c.h, c.color, body), ...(c.metal ? { metal: true } : {}) })
      // Pin 1: a square pad (the others are round), its corners showing round the solder.
      out.push(rectBox(local(-0.85, 0.85, -0.85, 0.85), pcb1, pcb1 + MARK_MM, COLORS.markLight, body))
      allStraight(0)
      break
    }
    case 'module-esp01': {
      // The 8-pin Wi-Fi module: a 2 x 4 header (and the female header it plugs into) under one
      // end of the PCB, two chips, and the printed antenna zig-zagging at the other end.
      const p1 = pinXZ(pins[0]!)
      const right = leadAxis(p1, pinXZ(pins[3]!)).u
      const down = leadAxis(p1, pinXZ(pins[4]!)).u
      /** A rect in the module's frame: s mm along the pin rows from pin 1, t mm toward the PCB's edge (the antenna is at -t). */
      const local = (s0: number, s1: number, t0: number, t1: number): Rect => {
        const pts = [[s0, t0], [s1, t1]].map(([sv, tv]) => ({ x: p1.x + right.x * sv! + down.x * tv!, z: p1.z + right.z * sv! + down.z * tv! }))
        return { x: Math.min(pts[0]!.x, pts[1]!.x), y: Math.min(pts[0]!.z, pts[1]!.z), w: Math.abs(pts[1]!.x - pts[0]!.x), h: Math.abs(pts[1]!.z - pts[0]!.z) }
      }
      const P = FOOTPRINT_PITCH_MM
      const lift = fp.module?.socket ? MODULE_SOCKET_LIFT_MM : 0
      const pcb0 = lift + MODULE_SPACER_MM
      const pcb1 = pcb0 + MODULE_PCB_MM
      if (lift) out.push(rectBox(local(-P / 2, 3.5 * P, -P / 2, 1.5 * P), 0, lift, COLORS.socket, body))
      out.push(rectBox(local(-P / 2, 3.5 * P, -1.25, P + 1.25), lift, pcb0, COLORS.black, body))
      out.push(rectBox(r, pcb0, pcb1, COLORS.pcbEsp01, body))
      for (const pin of pins) {
        const q = pinXZ(pin)
        out.push({ kind: 'box', center: [q.x, (lift + pcb1 + 0.6) / 2, q.z], size: [HEADER_POST_MM, pcb1 + 0.6 - lift, HEADER_POST_MM], color: COLORS.headerPin, metal: true, tag: body })
        out.push({ kind: 'cylinder', a: [q.x, pcb1, q.z], b: [q.x, pcb1 + 0.15, q.z], radius: 0.85, color: COLORS.solder, metal: true, tag: body })
      }
      // The flash chip (the tallest thing on it) and the Wi-Fi chip, side by side past the header.
      const mid = 1.5 * P
      out.push(rectBox(local(mid - 6.2, mid - 1.0, -9.2, -3.6), pcb1, h, COLORS.black, body))
      out.push(rectBox(local(mid + 0.6, mid + 5.6, -8.9, -3.9), pcb1, pcb1 + 0.85, COLORS.black, body))
      out.push({ ...rectBox(local(mid - 1.6, mid + 1.6, -12.6, -10.4), pcb1, pcb1 + 0.7, COLORS.can, body), metal: true })
      // The antenna: a trace running back and forth across the far end.
      const far = P + ESP01_PCB_MM.edge - ESP01_PCB_MM.l
      const [s0, s1] = [mid - ESP01_PCB_MM.w / 2 + 1, mid + ESP01_PCB_MM.w / 2 - 1]
      const runs = [0.8, 2.3, 3.8, 5.3].map(d => far + d)
      runs.forEach((t, i) => {
        out.push({ ...rectBox(local(s0, s1, t - 0.25, t + 0.25), pcb1, pcb1 + MARK_MM, COLORS.antenna, body), metal: true })
        const end = i % 2 ? s0 : s1 - 0.5
        if (i < runs.length - 1) out.push({ ...rectBox(local(end, end + 0.5, t, runs[i + 1]!), pcb1, pcb1 + MARK_MM, COLORS.antenna, body), metal: true })
      })
      // Pin 1 (GND): a square pad, its corners showing round the solder.
      out.push(rectBox(local(-0.85, 0.85, -0.85, 0.85), pcb1, pcb1 + MARK_MM, COLORS.markLight, body))
      allStraight(0)
      break
    }
    case 'crystal-hc49': {
      // A metal can with rounded ends on its wider base, lying along the lead axis; the top
      // edge is rounded off and the frequency is stamped on top. Its leads are 4.88 apart,
      // 0.1 mm from each hole: drawn straight.
      const { u, mid } = axis!
      const L = fp.body.rect.w
      const W = fp.body.rect.h
      const base = 0.5
      const can = (grow: number, y0: number, y1: number): Prim =>
        ({ kind: 'extrude', outline: stadiumOutline(mid, u, L + grow, W + grow), y0, y1, color: COLORS.can, metal: true, tag: body })
      out.push(can(0, 0, base), can(-0.9, base, h - 0.3), can(-1.5, h - 0.3, h))
      out.push(axisBox(mid, u, L * 0.45, 0.9, h, h + MARK_MM, COLORS.markDark, body))
      allStraight(0)
      break
    }
    case 'ldr': {
      // A round ceramic head on 3 mm of leg, the light-sensitive track zig-zagging across its
      // face. The leads leave it 3.4 apart and are bent in to holes 2.54 apart.
      const { u, mid } = axis!
      const R = fp.body.rect.w / 2
      const y0 = h - LDR_HEAD_MM
      out.push({ kind: 'lathe', axis: mid, color: COLORS.ldr, tag: body, profile: [{ r: 0, y: y0 }, { r: R - 0.3, y: y0 }, { r: R, y: y0 + 0.3 }, { r: R, y: h - 0.3 }, { r: R - 0.2, y: h }, { r: 0, y: h }] })
      const nrm: XZ = { x: -u.z, z: u.x }
      for (let k = -2; k <= 2; k++) {
        const d = k * 0.75
        const len = 2 * Math.sqrt((R - 0.7) ** 2 - d * d)
        out.push(axisBox({ x: mid.x + u.x * d, z: mid.z + u.z * d }, nrm, len, 0.3, h, h + MARK_MM, COLORS.ldrTrack, body))
      }
      for (const pin of pins) {
        const q = pinXZ(pin)
        const sgn = Math.sign((q.x - mid.x) * u.x + (q.z - mid.z) * u.z) || 1
        const e = { x: mid.x + u.x * sgn * 1.7, z: mid.z + u.z * sgn * 1.7 }
        out.push({ kind: 'tube', radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pin), points: [[e.x, y0, e.z], [e.x, y0 - 0.8, e.z], [q.x, 1.0, q.z], [q.x, legEnd(pin), q.z]] })
      }
      break
    }
    case 'to18': {
      // A metal can on its wider flange, on 3 mm of leg, the locating tab sticking out of the
      // flange beside the first pin (the emitter) on the side away from the second (the base).
      // The legs leave the can on its 2.54 mm pin circle and splay out to the holes.
      const toward = (q: XZ): XZ => leadAxis(c, q).u
      const flat = (q: XZ) => ({ x: q.x, y: q.z })
      const td = canTabDir(flat(c), flat(pinXZ(pins[0]!)), flat(pinXZ(pins[1]!)))
      const t: XZ = { x: td.x, z: td.y }
      const R = r.w / 2
      const Rc = R - 0.35
      const y0 = TO18_LIFT_MM
      const rim = y0 + 0.4
      out.push({
        kind: 'lathe', axis: c, color: COLORS.can, metal: true, tag: body,
        profile: [{ r: 0, y: y0 }, { r: R, y: y0 }, { r: R, y: rim }, { r: Rc, y: rim }, { r: Rc, y: h - 0.4 }, { r: Rc - 0.4, y: h }, { r: 0, y: h }]
      })
      out.push({ ...axisBox({ x: c.x + t.x * (R + 0.3), z: c.z + t.z * (R + 0.3) }, t, 1.0, 0.9, y0, rim, COLORS.can, body), metal: true })
      for (const pin of pins) {
        const q = pinXZ(pin)
        const d = toward(q)
        const top: V3 = [c.x + d.x * TO18_PIN_CIRCLE_MM / 2, y0, c.z + d.z * TO18_PIN_CIRCLE_MM / 2]
        out.push({ kind: 'tube', radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pin), points: [top, [top[0], y0 - 0.6, top[2]], [q.x, 1.2, q.z], [q.x, legEnd(pin), q.z]] })
      }
      break
    }
    case 'button': {
      // A 6 x 6 tact switch: a black base under a metal cover, four corner studs, the plunger.
      const base = Math.min(BUTTON_BASE_MM, h - 0.8)
      out.push(rectBox(r, 0, base - 0.3, COLORS.black, body))
      out.push({ ...rectBox({ x: r.x + 0.2, y: r.y + 0.2, w: r.w - 0.4, h: r.h - 0.4 }, base - 0.3, base, COLORS.buttonCover, body), metal: true })
      for (const [sx, sz] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const q = { x: r.x + 0.75 + sx * (r.w - 1.5), z: r.y + 0.75 + sz * (r.h - 1.5) }
        out.push({ kind: 'cylinder', a: [q.x, base, q.z], b: [q.x, base + 0.3, q.z], radius: 0.45, color: COLORS.black, tag: body })
      }
      out.push({ kind: 'lathe', axis: c, color: COLORS.black, tag: body, profile: [{ r: 0, y: base }, { r: 1.75, y: base }, { r: 1.75, y: h - 0.2 }, { r: 1.55, y: h }, { r: 0, y: h }] })
      allStraight(0)
      break
    }
    case 'trimmer-3296w': {
      // A blue multi-turn box; the brass adjusting screw stands on the top at the pin-1 end.
      const p1 = pinNamed('1')
      const u = leadAxis(c, p1).u
      out.push(rectBox(r, 0, h - 0.5, COLORS.trimmer, body))
      const s = { x: c.x + u.x * (halfAlong(r, axisOf(u)) - 1.6), z: c.z + u.z * (halfAlong(r, axisOf(u)) - 1.6) }
      out.push({ kind: 'lathe', axis: s, color: COLORS.brass, metal: true, tag: body, profile: [{ r: 0, y: h - 1.2 }, { r: 1.15, y: h - 1.2 }, { r: 1.15, y: h - 0.1 }, { r: 1.0, y: h }, { r: 0, y: h }] })
      out.push(axisBox(s, axisOf(u), 1.8, 0.35, h - 0.1, h + MARK_MM, COLORS.slot, body))
      allStraight(0)
      break
    }
    case 'trimmer-3362p': {
      // A blue square body with a white dial on top, slotted to turn.
      const top = h - 0.9
      out.push(rectBox(r, 0, top, COLORS.trimmer, body))
      const R = Math.min(r.w, r.h) / 2 - 0.6
      out.push({ kind: 'lathe', axis: c, color: COLORS.dial, tag: body, profile: [{ r: 0, y: top }, { r: R, y: top }, { r: R, y: h }, { r: 0, y: h }] })
      out.push(axisBox(c, { x: 1, z: 0 }, R * 1.4, 0.4, h - 0.1, h + MARK_MM, COLORS.slot, body))
      out.push(axisBox(c, { x: 0, z: 1 }, R * 1.4, 0.4, h - 0.1, h + MARK_MM, COLORS.slot, body))
      allStraight(0)
      break
    }
    case 'axial': {
      const diode = isDiode(pp)
      const R = fp.body.rect.h / 2
      const color = diode ? COLORS.diode : COLORS.resistor
      const { a, b } = two!
      if (part.standing) {
        // Vertical over lead a, as wide as the 2D body circle; lead b runs up beside it and over the top.
        const Rs = pp.bodyRectMm.w / 2
        out.push({ kind: 'cylinder', a: [a.x, 0, a.z], b: [a.x, h, a.z], radius: Rs, color, tag: body })
        if (diode)
          out.push({ kind: 'cylinder', a: [a.x, h - STRIPE_MM - 0.4, a.z], b: [a.x, h - 0.4, a.z], radius: Rs + STRIPE_PROUD_MM, color: COLORS.diodeStripe, tag: body })
        straight.set('a', 0)
        out.push({ kind: 'tube', radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pins[1]!), points: standingLeadB(a, b, h, legEnd(pins[1]!)) })
      } else {
        // Lying on the board along the lead axis; leads bend down at the holes.
        const { u, mid } = axis!
        const L = fp.body.rect.w
        const ea: V3 = [mid.x - u.x * L / 2, R, mid.z - u.z * L / 2]
        const eb: V3 = [mid.x + u.x * L / 2, R, mid.z + u.z * L / 2]
        const at = (d: number): V3 => [mid.x + u.x * d, R, mid.z + u.z * d]
        /** A slice of the body along the axis, from d0 to d1 mm from the middle. */
        const slice = (d0: number, d1: number, radius: number, c: string): Prim => ({ kind: 'cylinder', a: at(d0), b: at(d1), radius, color: c, tag: body })
        if (!diode) {
          // End caps, the thinner middle, and the colour bands from the value (plain without one).
          const cap = Math.min(RESISTOR_CAP_MM, L / 4)
          const waist = R * RESISTOR_WAIST
          out.push(slice(-L / 2, -L / 2 + cap, R, color), slice(-L / 2 + cap, L / 2 - cap, waist, color), slice(L / 2 - cap, L / 2, R, color))
          const bands = resistorBands(part.value)
          if (bands) {
            // The digits and multiplier from the lead-a end (the first on its cap), the tolerance near lead b.
            const step = BAND_MM * 1.7
            const ds = bands.length === 1 ? [0] : [...bands.slice(0, -1).map((_, i) => -L / 2 + cap * 0.6 + i * step), L / 2 - cap * 0.6]
            bands.forEach((c, i) => {
              const d = ds[i]!
              const onCap = Math.abs(d) + BAND_MM / 2 > L / 2 - cap
              out.push(slice(d - BAND_MM / 2, d + BAND_MM / 2, (onCap ? R : waist) + STRIPE_PROUD_MM, BAND_COLORS[c]))
            })
          }
        } else {
          out.push({ kind: 'cylinder', a: ea, b: eb, radius: R, color: GLASS_DIODE.test(`${part.value ?? ''} ${part.label ?? ''}`) ? COLORS.diodeGlass : color, tag: body })
        }
        if (diode) {
          // The cathode band, at the lead-b end (mark stripe-b).
          const off = L / 2 - 0.4 - STRIPE_MM / 2
          const s = { x: mid.x + u.x * off, z: mid.z + u.z * off }
          out.push({
            kind: 'cylinder', radius: R + STRIPE_PROUD_MM, color: COLORS.diodeStripe, tag: body,
            a: [s.x - u.x * STRIPE_MM / 2, R, s.z - u.z * STRIPE_MM / 2], b: [s.x + u.x * STRIPE_MM / 2, R, s.z + u.z * STRIPE_MM / 2]
          })
        }
        const bent = (pin: Pin, end: V3, q: XZ): Prim => ({
          kind: 'tube', radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pin),
          points: [end, [q.x, R, q.z], [q.x, legEnd(pin), q.z]]
        })
        out.push(bent(pins[0]!, ea, a), bent(pins[1]!, eb, b))
      }
      break
    }
    default:
      // A footprint without a dedicated shape: its body box.
      out.push(rectBox(r, 0, h, COLORS.black, body))
      allStraight(0)
  }

  for (const pin of pins) {
    const top = straight.get(pin.name)
    const q = pinXZ(pin)
    if (top !== undefined)
      out.push({ kind: 'cylinder', a: [q.x, top, q.z], b: [q.x, legEnd(pin), q.z], radius: LEG_R, color: COLORS.leg, metal: true, tag: legTag(pin) })
    out.push({
      kind: 'cone', base: [q.x, BOARD_BOTTOM_Y, q.z], up: -1, radius: SOLDER_BASE_DIAMETER_MM / 2, height: SOLDER_HEIGHT_MM,
      color: COLORS.solder, metal: true,
      tag: { kind: 'joint', id: `${part.ref}.${pin.name}`, net: pin.net, ...netsOf(pin), label: `${part.ref} pin ${pin.name} joint`, owners: ['part'] }
    })
  }
  return out
}
