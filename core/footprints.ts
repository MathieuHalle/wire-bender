import { holeMm, parseHole, type Hole } from './holes'
import type { Part, PinRole } from './schema'

/** The hole grid footprint bodies are laid out on (placePart uses it), mm. */
export const FOOTPRINT_PITCH_MM = 2.54
const PITCH = FOOTPRINT_PITCH_MM
/** Round component legs, mm (the 3D scene draws them at this diameter). */
export const LEG_DIAMETER_MM = 0.6
/** The metal tab plate: the back face of the body on the `tab` side, this thick, mm. */
export const TAB_PLATE_MM = 1.3
/** Bare metal closer than its radius plus this to a tab plate touches it, mm. */
export const TAB_CLEARANCE_MM = 0.2

export interface Footprint {
  id: string
  name: string
  /** Offsets in holes from pin 1, rotation 0. */
  pins: { name: string, dx: number, dy: number, role?: PinRole }[]
  /** Holes between `at` and `to`; pins are 'a' (at) and 'b' (to). */
  twoLead?: { minSpan: number, maxSpan: number }
  /**
   * Rotation 0, mm, relative to pin 1 centre; x right, y down. For twoLead parts
   * the rect is centred on the origin (the lead midpoint) with w along the lead axis.
   */
  body: { rect: { x: number, y: number, w: number, h: number }, heightMm: number, round?: boolean, side: 'top' }
  /** The 3D builder that draws it (core/scene3d/parts.ts); a family shares one. */
  shape: FootprintShape
  /**
   * `flat-b`: an LED's flat rim on lead b (the cathode). `minus-b`: an electrolytic's minus
   * stripe on lead b. `can-tab`: a metal can's locating tab, beside the first pin on the side
   * away from the second (TO-18: beside the emitter, away from the base).
   */
  mark?: 'pin1' | 'stripe-b' | 'flat' | 'tab' | 'flat-b' | 'minus-b' | 'can-tab'
  /** DIP family: rows 3 holes apart (0.3") or 6 (0.6"), and whether it sits in a socket. */
  dip?: { rows: 3 | 6, socket: boolean }
  /** Header and socket families: one row or two. */
  header?: { rows: 1 | 2 }
  /**
   * Which way the metal tab (or flat side) faces: a unit vector at rotation 0 in footprint
   * space (x right, y down). placePart flips and rotates it with the pins.
   */
  tab?: Dir
  /** The pin the metal tab is connected to (TO-220: its middle lead, the MOSFET's drain). */
  tabPin?: string
  /**
   * Off-grid parts: the real pin positions, mm from pin 1 at rotation 0 (x right, y down);
   * `pins` are those snapped to the nearest holes. See `pinFitMm`.
   */
  padsMm?: Record<string, { x: number, y: number }>
  /** A module (a small board on pins): plugged into female headers, or soldered on its own male pins. */
  module?: { socket: boolean }
  /**
   * Pins joined inside the part, by name: each list is one connection (a tact switch's `1`-`2`
   * and `3`-`4`, a module's grounds). A strip under two of them joins nothing new, so the check's
   * `pinsJoined` says nothing of it. The net rules do not read this: a net still has to reach
   * each pin it is given to.
   */
  joinedInside?: string[][]
}

/** True when the footprint joins these two pins inside the part (`joinedInside`). */
export function joinedInside(fp: Footprint, a: string, b: string): boolean {
  return a !== b && !!fp.joinedInside?.some(g => g.includes(a) && g.includes(b))
}

export type FootprintShape
  = | 'relay-g5v2' | 'to220' | 'dip' | 'terminal' | 'header' | 'socket' | 'polyfuse' | 'axial' | 'cap-disc'
    | 'led' | 'cap-elec' | 'to92' | 'button' | 'trimmer-3296w' | 'trimmer-3362p' | 'relay-srd' | 'jst-xh'
    | 'module-nano' | 'module-pico' | 'module-esp01' | 'crystal-hc49' | 'ldr' | 'to18'

/** An axis-aligned unit vector, x right, y down. */
export interface Dir { dx: number, dy: number }

export interface Rect { x: number, y: number, w: number, h: number }

export interface PlacedPart {
  part: Part
  fp: Footprint
  pins: { name: string, hole: Hole, net: string | null, role: PinRole }[]
  /** Holes under the body, excluding the part's own pins. */
  bodyHoles: Hole[]
  /** Board mm, after rotation/flip. */
  bodyRectMm: Rect
  /** The footprint's tab direction after flip and rotation, when it has one. */
  tab?: Dir
}

const p = (name: string, dx: number, dy: number) => ({ name, dx, dy })
/** Rect of size w x h centred on a pin box that spans bx x by holes. */
const centred = (bx: number, by: number, w: number, h: number): Rect => ({
  x: (bx * PITCH) / 2 - w / 2, y: (by * PITCH) / 2 - h / 2, w, h
})
const centredOrigin = (w: number, h: number): Rect => ({ x: -w / 2, y: -h / 2, w, h })

const range = (from: number, to: number, step = 1): number[] =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step)

/** Header and socket families' height above the board, mm. */
export const HEADER_HEIGHT_MM = 8.5
/** A DIP chip's height; in a turned-pin socket it stands this much higher. */
export const DIP_HEIGHT_MM = 4.5
export const DIP_SOCKET_LIFT_MM = 3
/** A DIP socket's frame reaches this far past the chip on each pin side, mm. */
export const DIP_SOCKET_RIM_MM = 1.27
export const HEADER_MAX = 40
export const DIP_PINS = { min: 4, max: 40, wideMin: 24 }
export const TERMINAL_POLES = { min: 2, max: 6 }

/**
 * A header (male, shape `header`) or a socket (female header, shape `socket`), `rows` x `n`.
 * One row: pins 1..n left to right. Two rows: odd pins on row 0 and even pins on row 1, pin 2
 * under pin 1 (the usual IDC numbering).
 */
function headerFp(kind: 'header' | 'socket', rows: 1 | 2, n: number): Footprint {
  const pins = rows === 1
    ? range(0, n - 1).map(i => p(String(i + 1), i, 0))
    : range(0, n - 1).flatMap(i => [p(String(2 * i + 1), i, 0), p(String(2 * i + 2), i, 1)])
  return {
    id: `${kind}-${rows}x${n}`,
    name: kind === 'header' ? `Header ${rows}x${n}` : `Socket ${rows}x${n} (female header)`,
    pins,
    body: { rect: { x: -PITCH / 2, y: -1.25, w: n * PITCH, h: rows * PITCH - 0.04 }, heightMm: HEADER_HEIGHT_MM, side: 'top' },
    shape: kind, mark: 'pin1', header: { rows }
  }
}

/**
 * A DIP chip of `n` pins: 1..n/2 down the left column, then back up the right one, the
 * columns 3 holes (0.3") or, `wide`, 6 holes (0.6") apart. In a `socket`, 3 mm higher.
 */
function dipFp(n: number, wide: boolean, socket: boolean): Footprint {
  const rows = wide ? 6 : 3
  const half = n / 2
  const pins = [
    ...range(0, half - 1).map(i => p(String(i + 1), 0, i)),
    ...range(0, half - 1).map(i => p(String(half + i + 1), rows, half - 1 - i))
  ]
  const id = `dip${n}${wide ? '-wide' : ''}${socket ? '-socket' : ''}`
  return {
    id, name: `DIP-${n}${wide ? ' (0.6")' : ''}${socket ? ' in a socket' : ''}`,
    pins,
    // A socket's frame reaches past the pins, DIP_SOCKET_RIM_MM wider than the chip each side.
    body: { rect: centred(rows, half - 1, rows * PITCH - 1.27 + (socket ? 2 * DIP_SOCKET_RIM_MM : 0), half * PITCH - 0.36), heightMm: DIP_HEIGHT_MM + (socket ? DIP_SOCKET_LIFT_MM : 0), side: 'top' },
    shape: 'dip', mark: 'pin1', dip: { rows, socket }
  }
}

/** A screw terminal block of `n` poles at 5.08 mm (2 holes). */
function terminalFp(n: number): Footprint {
  const w = n * 5.08
  return {
    id: `terminal-${n}p-508`, name: `Terminal block ${n}P 5.08`,
    pins: range(0, n - 1).map(i => p(String(i + 1), 2 * i, 0)),
    body: { rect: { x: (n - 1) * PITCH - w / 2, y: PITCH / 2 - 3.8, w, h: 7.6 }, heightMm: 10, side: 'top' },
    shape: 'terminal'
  }
}

/**
 * TO-220 pin-outs: the three leads as their datasheets number them, 1 to 3 left to right seen
 * from the front (the printed plastic face, the tab at the back) with the legs down. The tab is
 * joined to the middle lead in each. One footprint per pin-out, the same holes, body and tab:
 * `gds` power MOSFETs (IRF540), `igo` fixed positive regulators (78xx), `aoi` adjustable ones
 * (LM317), `bce` bipolar power transistors (TIP31, TIP120). Not the negative 79xx (GND, IN, OUT).
 */
export const TO220_PINOUTS: [string, string, string][] = [
  ['G', 'D', 'S'], ['IN', 'GND', 'OUT'], ['ADJ', 'OUT', 'IN'], ['B', 'C', 'E']
]
/** `to220-gds`, `to220-igo`, …: the leads' first letters. At rotation 0 lead 1 is pin 1, the tab toward +x. */
function to220Fp(names: [string, string, string]): Footprint {
  return {
    id: `to220-${names.map(n => n[0]!.toLowerCase()).join('')}`, name: `TO-220 (${names.join(' ')})`,
    pins: names.map((n, i) => p(n, 0, i)),
    // Straight-mounted: 4.5 thick over the pin line, the pins 2.5 from the tab (back) face.
    body: { rect: { x: 2.5 - 4.5, y: PITCH - 5, w: 4.5, h: 10.0 }, heightMm: 15.5, side: 'top' },
    shape: 'to220', mark: 'tab', tab: { dx: 1, dy: 0 }, tabPin: names[1]
  }
}

const SINGLES: Footprint[] = [
  {
    id: 'relay-g5v2', name: 'Relay G5V-2',
    pins: [p('1', 0, 0), p('16', 3, 0), p('4', 0, 3), p('13', 3, 3), p('6', 0, 5), p('11', 3, 5), p('8', 0, 7), p('9', 3, 7)],
    body: { rect: centred(3, 7, 10.1, 20.5), heightMm: 11.5, side: 'top' }, shape: 'relay-g5v2', mark: 'pin1'
  },
  ...TO220_PINOUTS.map(to220Fp),
  {
    id: 'polyfuse-radial', name: 'Polyfuse (radial)',
    pins: [p('a', 0, 0), p('b', 2, 0)], twoLead: { minSpan: 2, maxSpan: 2 },
    body: { rect: centredOrigin(7.0, 3.0), heightMm: 13, side: 'top' }, shape: 'polyfuse'
  },
  {
    id: 'axial', name: 'Axial (resistor, diode)',
    pins: [p('a', 0, 0), p('b', 3, 0)], twoLead: { minSpan: 3, maxSpan: 6 },
    body: { rect: centredOrigin(6.3, 2.5), heightMm: 2.5, side: 'top' }, shape: 'axial', mark: 'stripe-b'
  },
  {
    id: 'cap-disc', name: 'Disc capacitor',
    pins: [p('a', 0, 0), p('b', 1, 0)], twoLead: { minSpan: 1, maxSpan: 2 },
    body: { rect: centredOrigin(5.0, 2.5), heightMm: 8, side: 'top' }, shape: 'cap-disc'
  }
]

/** A round LED: `flange` is the rim's diameter, mm. 1 mm off the board on its legs. */
function ledFp(size: 3 | 5, flange: number, heightMm: number): Footprint {
  return {
    id: `led-${size}mm`, name: `LED ${size} mm`,
    pins: [p('a', 0, 0), p('b', 1, 0)], twoLead: { minSpan: 1, maxSpan: 1 },
    body: { rect: centredOrigin(flange, flange), heightMm, round: true, side: 'top' }, shape: 'led', mark: 'flat-b'
  }
}

/** Radial electrolytic can sizes, diameter x height mm, and their lead span in holes. */
export const CAP_ELEC_SIZES: { d: number, h: number, span: number }[] = [
  { d: 5, h: 11, span: 1 }, { d: 6.3, h: 11, span: 1 }, { d: 8, h: 12, span: 2 }, { d: 10, h: 16, span: 2 }, { d: 10, h: 20, span: 2 }
]
/** The rubber seal an electrolytic stands on, mm. */
export const CAP_ELEC_BASE_MM = 0.5

function capElecFp({ d, h, span }: { d: number, h: number, span: number }): Footprint {
  return {
    id: `cap-elec-${d}x${h}`, name: `Electrolytic capacitor ${d} x ${h} mm`,
    pins: [p('a', 0, 0), p('b', span, 0)], twoLead: { minSpan: span, maxSpan: span },
    body: { rect: centredOrigin(d, d), heightMm: h + CAP_ELEC_BASE_MM, round: true, side: 'top' }, shape: 'cap-elec', mark: 'minus-b'
  }
}

/**
 * TO-92: a D-shaped body 4.8 wide and 3.8 deep (flat face toward +y at rotation 0), on 3 mm of leg.
 * Seen from the flat face with the legs down, pin 1 is on the left (the usual numbering); what
 * each pin is differs by part, so the pins keep their numbers.
 */
export const TO92_LIFT_MM = 3
const TO92: Footprint = {
  id: 'to92', name: 'TO-92',
  pins: [p('1', 0, 0), p('2', 1, 0), p('3', 2, 0)],
  body: { rect: { x: PITCH - 2.4, y: -2.3, w: 4.8, h: 3.8 }, heightMm: TO92_LIFT_MM + 4.5, side: 'top' },
  shape: 'to92', mark: 'flat', tab: { dx: 0, dy: 1 }
}

/**
 * TO-18: a small metal can, its three leads a quarter turn apart on a 2.54 mm circle (JEDEC
 * TO-206AA). Seen from below, clockwise from the tab: emitter, base, collector; so from above
 * (as here) counter-clockwise: the tab, `E`, `B`, `C`. No two holes are that close, so the legs
 * are splayed to the same triangle twice the size: `E` and `C` two holes apart, `B` one row over
 * between them, each leg 1.27 mm out from where it leaves the can, the can centred between `E`
 * and `C`. The body is the can's 5.4 mm flange; it stands on 3 mm of leg.
 */
export const TO18_LIFT_MM = 3
export const TO18_PIN_CIRCLE_MM = 2.54
const TO18: Footprint = {
  id: 'to18-ebc', name: 'TO-18 metal can (E B C)',
  pins: [p('E', 0, 0), p('B', 1, 1), p('C', 2, 0)],
  body: { rect: { x: PITCH - 2.7, y: -2.7, w: 5.4, h: 5.4 }, heightMm: TO18_LIFT_MM + 5.3, round: true, side: 'top' },
  shape: 'to18', mark: 'can-tab',
  padsMm: { E: { x: 0, y: 0 }, B: { x: TO18_PIN_CIRCLE_MM / 2, y: TO18_PIN_CIRCLE_MM / 2 }, C: { x: TO18_PIN_CIRCLE_MM, y: 0 } }
}

/** A quartz crystal's leads in an HC-49 can, mm apart: 0.1 mm a lead off holes two apart. */
export const HC49_LEAD_SPACING_MM = 4.88
/**
 * A quartz crystal in an HC-49 can, 11.05 x 4.65 at its base, on the board: the tall HC-49/U
 * (13.5 mm) or the low-profile HC-49/S (3.5 mm). Two leads, either way round.
 */
function crystalFp(kind: 'u' | 's', heightMm: number): Footprint {
  return {
    id: `crystal-hc49${kind}`, name: `Crystal HC-49/${kind.toUpperCase()} (${kind === 'u' ? 'tall' : 'low profile'})`,
    pins: [p('a', 0, 0), p('b', 2, 0)], twoLead: { minSpan: 2, maxSpan: 2 },
    body: { rect: centredOrigin(11.05, 4.65), heightMm, side: 'top' }, shape: 'crystal-hc49',
    padsMm: { a: { x: 0, y: 0 }, b: { x: HC49_LEAD_SPACING_MM, y: 0 } }
  }
}

/** A light-dependent resistor's head stands this high on its legs, and is this thick, mm. */
export const LDR_LIFT_MM = 3
export const LDR_HEAD_MM = 2
/**
 * A 5 mm light-dependent resistor (GL55 series): a round head 5.1 across, its two leads 3.4 mm
 * apart, put one hole apart (0.43 mm a lead, so they are bent to fit). Either way round.
 */
const LDR: Footprint = {
  id: 'ldr-5mm', name: 'Light-dependent resistor 5 mm',
  pins: [p('a', 0, 0), p('b', 1, 0)], twoLead: { minSpan: 1, maxSpan: 1 },
  body: { rect: centredOrigin(5.1, 5.1), heightMm: LDR_LIFT_MM + LDR_HEAD_MM, round: true, side: 'top' }, shape: 'ldr',
  padsMm: { a: { x: 0, y: 0 }, b: { x: 3.4, y: 0 } }
}

/** 6 x 6 mm tact switch heights, mm. */
export const BUTTON_HEIGHTS = [4.3, 5, 7, 9.5, 13]
/** A 6 x 6 tact switch: `1`-`2` and `3`-`4` are joined inside; pressing joins the pairs. */
function buttonFp(heightMm: number): Footprint {
  return {
    id: `button-6x6-h${heightMm}`, name: `Tact switch 6 x 6, ${heightMm} mm`,
    pins: [p('1', 0, 0), p('2', 3, 0), p('3', 0, 2), p('4', 3, 2)],
    body: { rect: centred(3, 2, 6, 6), heightMm, side: 'top' }, shape: 'button',
    joinedInside: [['1', '2'], ['3', '4']]
  }
}

/**
 * Trimmers: pins `1`, `2` (the wiper) and `3` in a row 2.54 apart, the body centred over pin 2
 * along the row. 3296W as KiCad's Potentiometer_Bourns_3296W_Vertical; 3362P from the Bourns
 * 3362 datasheet ("all pins in-line on 2.54 center"; 6.60 x 6.99 x 4.88, the pin row 3.53 from
 * the front edge).
 */
const TRIMMERS: Footprint[] = [
  {
    id: 'trimmer-3296w', name: 'Trimmer 3296W (multi-turn, top adjust)',
    pins: [p('1', 0, 0), p('2', 1, 0), p('3', 2, 0)],
    body: { rect: { x: PITCH - 4.75, y: -2.4, w: 9.5, h: 4.8 }, heightMm: 10, side: 'top' }, shape: 'trimmer-3296w', mark: 'pin1'
  },
  {
    id: 'trimmer-3362p', name: 'Trimmer 3362P (single turn)',
    pins: [p('1', 0, 0), p('2', 1, 0), p('3', 2, 0)],
    body: { rect: { x: PITCH - 3.3, y: 3.53 - 6.99, w: 6.6, h: 6.99 }, heightMm: 4.88, side: 'top' }, shape: 'trimmer-3362p', mark: 'pin1'
  }
]

/**
 * Songle / Sanyou SRD (SRD-05VDC-SL-C and kin), pins numbered as KiCad's
 * Relay_SPDT_SANYOU_SRD_Series_Form_C: `1` COM, `2` and `5` the coil, `3` and `4` the two
 * contacts (which is NO and which NC is not given there: check it with a meter, or on the
 * diagram printed on the relay). Its pads are off the 2.54 grid; snapped to the nearest holes,
 * each is 1 to 1.5 mm out, so the legs are bent to fit. KiCad pad (mm from pad 1, y down) ->
 * hole offset: 1 (0, 0) -> (0, 0); 2 (1.95, 6.05) -> (1, 2); 3 (14.15, 6.05) -> (6, 2);
 * 4 (14.2, -6) -> (6, -2); 5 (1.95, -5.95) -> (1, -2).
 */
export const RELAY_SRD_PADS_MM: Record<string, { x: number, y: number }> = {
  1: { x: 0, y: 0 }, 2: { x: 1.95, y: 6.05 }, 3: { x: 14.15, y: 6.05 }, 4: { x: 14.2, y: -6 }, 5: { x: 1.95, y: -5.95 }
}
const RELAY_SRD: Footprint = {
  id: 'relay-srd', name: 'Relay SRD (Songle, bend to fit)',
  pins: [p('1', 0, 0), p('2', 1, 2), p('3', 6, 2), p('4', 6, -2), p('5', 1, -2)],
  // 19 x 15.5 x 15, placed as KiCad's fab outline (its long side from 1.0 mm behind pad 1).
  body: { rect: { x: -1.0, y: -7.75, w: 19, h: 15.5 }, heightMm: 15, side: 'top' }, shape: 'relay-srd', mark: 'pin1',
  padsMm: RELAY_SRD_PADS_MM
}

/** JST XH: 2.50 mm pitch, 2 to 8 pins (more drift too far off the 2.54 grid). */
export const JST_XH_PINS = { min: 2, max: 8 }
export const JST_XH_PITCH_MM = 2.5
export const JST_XH_HEIGHT_MM = 7
/**
 * A JST XH top-entry header (B<N>B-XH-A), pins snapped one hole apart: they drift 0.04 mm a
 * pitch, so centred on its holes the worst pin of an 8 is 0.14 mm out, which the holes take.
 * The housing is (N - 1) x 2.5 + 4.9 wide and 5.75 deep, 2.35 behind the pins and 3.4 in front
 * (KiCad's fab outline), centred on the snapped pins.
 */
function jstXhFp(n: number): Footprint {
  const w = (n - 1) * JST_XH_PITCH_MM + 4.9
  return {
    id: `jst-xh-${n}p`, name: `JST XH ${n}P (2.50)`,
    pins: range(0, n - 1).map(i => p(String(i + 1), i, 0)),
    body: { rect: { x: ((n - 1) * PITCH) / 2 - w / 2, y: -2.35, w, h: 5.75 }, heightMm: JST_XH_HEIGHT_MM, side: 'top' },
    shape: 'jst-xh', mark: 'pin1',
    padsMm: Object.fromEntries(range(0, n - 1).map(i => [String(i + 1), { x: i * JST_XH_PITCH_MM, y: 0 }]))
  }
}

/** A module's PCB sits on its male headers' plastic, this high; in female headers that much higher again. */
export const MODULE_SPACER_MM = 2.5
export const MODULE_PCB_MM = 1.6
export const MODULE_SOCKET_LIFT_MM = HEADER_HEIGHT_MM
/** The tallest thing on top of each module's PCB (its USB socket), mm. */
const MODULE_TOP_MM = { nano: 4.0, pico: 2.7, esp01: 1.0 }

/** Power and ground pins of a module, by name. */
const MODULE_PWR = /^(GND\d*|AGND|VIN|5V|3V3|VSYS|VBUS)$/

/**
 * A module with `left` pins down one column from pin 1 and `right` pins up the other,
 * `rows` holes across (counter-clockwise seen from the top, as a DIP). Its PCB, `w` x `l`,
 * is centred across the rows and reaches `before` mm past pin 1's end. Pin names are the
 * silkscreen's; a name printed twice gets its pin number (GND4, GND29).
 */
function moduleFp(id: string, name: string, shape: FootprintShape, left: string[], right: string[], rows: number,
  pcb: { w: number, l: number, before: number }, top: number, socket: boolean, joinedInside?: string[][]): Footprint {
  const n = left.length
  const pins = [
    ...left.map((nm, i) => ({ name: nm, dx: 0, dy: i })),
    ...right.map((nm, i) => ({ name: nm, dx: rows, dy: n - 1 - i }))
  ].map(pin => (MODULE_PWR.test(pin.name) ? { ...pin, role: 'pwr' as const } : pin))
  return {
    id: `${id}${socket ? '-socket' : ''}`, name: `${name}${socket ? ', in female headers' : ''}`,
    pins,
    body: {
      rect: { x: (rows * PITCH) / 2 - pcb.w / 2, y: -pcb.before, w: pcb.w, h: pcb.l },
      heightMm: (socket ? MODULE_SOCKET_LIFT_MM : 0) + MODULE_SPACER_MM + MODULE_PCB_MM + top, side: 'top'
    },
    shape, mark: 'pin1', module: { socket }, ...(joinedInside ? { joinedInside } : {})
  }
}

const range1 = (from: number, to: number, f: (i: number) => string) => range(from, to).map(f)
/**
 * Arduino Nano (KiCad's Arduino_Nano): pin 1 D1/TX, down to D12 (pin 15); D13 (16) beside it
 * at the USB end, up to VIN (30). Rows 0.6" apart; the PCB 18 x 43.2, the USB end 5.08 past
 * pin 15 and the other 2.54 past pin 1.
 */
const NANO = (socket: boolean) => moduleFp('module-nano', 'Arduino Nano', 'module-nano',
  ['D1/TX', 'D0/RX', 'RESET3', 'GND4', ...range1(2, 12, i => `D${i}`)],
  ['D13', '3V3', 'AREF', ...range1(0, 7, i => `A${i}`), '5V', 'RESET28', 'GND29', 'VIN'],
  6, { w: 18, l: 43.18, before: 2.54 }, MODULE_TOP_MM.nano, socket,
  // Each name printed twice is one connection on the module.
  [['GND4', 'GND29'], ['RESET3', 'RESET28']])
/**
 * Raspberry Pi Pico (its datasheet's pinout): pin 1 GP0 at the USB end, down to GP15 (20);
 * GP16 (21) beside it, up to VBUS (40). Rows 0.7" apart; the PCB 21 x 51, centred on the pins.
 */
const PICO_LEFT = ['GP0', 'GP1', 'GND3', 'GP2', 'GP3', 'GP4', 'GP5', 'GND8', 'GP6', 'GP7', 'GP8', 'GP9', 'GND13', 'GP10', 'GP11', 'GP12', 'GP13', 'GND18', 'GP14', 'GP15']
const PICO_RIGHT = ['GP16', 'GP17', 'GND23', 'GP18', 'GP19', 'GP20', 'GP21', 'GND28', 'GP22', 'RUN', 'GP26', 'GP27', 'AGND', 'GP28', 'ADC_VREF', '3V3', '3V3_EN', 'GND38', 'VSYS', 'VBUS']
const PICO = (socket: boolean) => moduleFp('module-pico', 'Raspberry Pi Pico', 'module-pico', PICO_LEFT, PICO_RIGHT,
  7, { w: 21, l: 51, before: (51 - 19 * PITCH) / 2 }, MODULE_TOP_MM.pico, socket,
  // The numbered grounds are one plane. AGND is left out: it is the analogue reference's own pin.
  [[...PICO_LEFT, ...PICO_RIGHT].filter(n => /^GND\d+$/.test(n))])

/** The 8-pin Wi-Fi module's PCB, mm: across its header, along to the antenna, and past its outer pin row. */
export const ESP01_PCB_MM = { w: 14.5, l: 24.75, edge: 1.5 }
/**
 * The common 8-pin Wi-Fi module (ESP-01): a 2 x 4 header at one end of a 14.5 x 24.75 PCB, the
 * antenna at the other. Seen from the top with the antenna toward the top (rotation 0): `GND`,
 * `GPIO2`, `GPIO0`, `RX` left to right on the row toward the antenna (the module's pins 1 to 4),
 * and under them, at the PCB's edge, `TX`, `CH_PD`, `RST`, `VCC` (5 to 8): `GND` is across from
 * `TX`. `CH_PD` is the enable pin (`EN` on newer boards). On its own pins, or in a 2 x 4 female
 * header.
 */
const ESP01 = (socket: boolean): Footprint => ({
  id: `module-esp01${socket ? '-socket' : ''}`, name: `Wi-Fi module 2 x 4 (ESP-01)${socket ? ', in a female header' : ''}`,
  pins: [
    ...['GND', 'GPIO2', 'GPIO0', 'RX'].map((n, i) => p(n, i, 0)),
    ...['TX', 'CH_PD', 'RST', 'VCC'].map((n, i) => p(n, i, 1))
  ].map(pin => (pin.name === 'GND' || pin.name === 'VCC' ? { ...pin, role: 'pwr' as const } : pin)),
  body: {
    rect: { x: (3 * PITCH) / 2 - ESP01_PCB_MM.w / 2, y: PITCH + ESP01_PCB_MM.edge - ESP01_PCB_MM.l, w: ESP01_PCB_MM.w, h: ESP01_PCB_MM.l },
    heightMm: (socket ? MODULE_SOCKET_LIFT_MM : 0) + MODULE_SPACER_MM + MODULE_PCB_MM + MODULE_TOP_MM.esp01, side: 'top'
  },
  shape: 'module-esp01', mark: 'pin1', module: { socket }
})

const FAMILIES: Footprint[] = [
  RELAY_SRD,
  TO92,
  TO18,
  crystalFp('u', 13.5),
  crystalFp('s', 3.5),
  LDR,
  ...BUTTON_HEIGHTS.map(buttonFp),
  ...TRIMMERS,
  ledFp(3, 3.8, 6.5),
  ledFp(5, 5.8, 9.6),
  ...CAP_ELEC_SIZES.map(capElecFp),
  ...([1, 2] as const).flatMap(rows => (['header', 'socket'] as const).flatMap(kind => range(1, HEADER_MAX).map(n => headerFp(kind, rows, n)))),
  ...range(DIP_PINS.min, DIP_PINS.max, 2).flatMap(n => [dipFp(n, false, false), dipFp(n, false, true)]),
  ...range(DIP_PINS.wideMin, DIP_PINS.max, 2).flatMap(n => [dipFp(n, true, false), dipFp(n, true, true)]),
  ...range(TERMINAL_POLES.min, TERMINAL_POLES.max).map(terminalFp),
  ...range(JST_XH_PINS.min, JST_XH_PINS.max).map(jstXhFp),
  ...[false, true].flatMap(socket => [NANO(socket), PICO(socket), ESP01(socket)])
]

export const FOOTPRINTS: Record<string, Footprint> = Object.fromEntries([...SINGLES, ...FAMILIES].map(fp => [fp.id, fp]))

/** Footprint ids closest to `id`: those that share its longest leading part, at most `n`. */
export function nearestFootprints(id: string, n = 6): string[] {
  const want = id.toLowerCase()
  const ids = Object.keys(FOOTPRINTS)
  const common = (a: string, b: string) => {
    let i = 0
    while (i < a.length && i < b.length && a[i] === b[i]) i++
    return i
  }
  const scored = ids.map(x => ({ x, c: common(want, x), sub: x.includes(want) || want.includes(x) }))
  const best = Math.max(...scored.map(s => s.c))
  const near = scored.filter(s => s.sub || (best >= 3 && s.c === best)).sort((a, b) => Number(b.sub) - Number(a.sub) || b.c - a.c || a.x.length - b.x.length)
  return near.slice(0, n).map(s => s.x)
}

/** A pin further than this from its hole (after centring the part) has to be bent to fit, mm. */
export const BEND_TO_FIT_MM = 0.3

/**
 * How far the worst pin of an off-grid part is from its hole, mm, with the part centred on
 * its holes (the mean offset taken out, as it sits once pushed in). 0 for a part on the grid.
 */
export function pinFitMm(fp: Footprint): number {
  const pads = fp.padsMm
  if (!pads) return 0
  const d = fp.pins.map((pin) => {
    const q = pads[pin.name] ?? { x: pin.dx * PITCH, y: pin.dy * PITCH }
    return { x: pin.dx * PITCH - q.x, y: pin.dy * PITCH - q.y }
  })
  const mx = d.reduce((s, v) => s + v.x, 0) / d.length
  const my = d.reduce((s, v) => s + v.y, 0) / d.length
  return Math.max(...d.map(v => Math.hypot(v.x - mx, v.y - my)))
}

/**
 * Standing axial parts are 7 mm tall and cover a circle over lead a: 2.7 mm for a diode
 * (1N4001), 2.5 mm for a 1/4 W resistor, so two standing resistors fit on neighbouring holes.
 */
const STANDING_DIODE_DIAMETER_MM = 2.7
const STANDING_RESISTOR_DIAMETER_MM = 2.5
const STANDING_HEIGHT_MM = 7

/** A diode, from its value or label ("1N4001", "D1N4148", "diode"). */
export function isDiodePart(part: Part): boolean {
  return /diode|1N\d{4}/i.test(`${part.value ?? ''} ${part.label ?? ''}`)
}

/**
 * The orientation mark a placed part carries: its footprint's, except that `axial` is shared by
 * resistors and diodes and only a diode has the stripe. A diode is one by its value or label
 * (`isDiodePart`) or by its ref (`D1`: a diode left unmarked is worse than a resistor marked).
 * Any other axial part has no mark: it goes either way.
 */
export function partMark(part: Part, fp: Footprint): Footprint['mark'] {
  if (fp.mark !== 'stripe-b') return fp.mark
  return isDiodePart(part) || /^D\d/.test(part.ref) ? fp.mark : undefined
}

/** Rotate clockwise seen from the top by `rot` degrees: (dx,dy) -> (-dy,dx) per 90 degrees. */
export function rotateOffset(dx: number, dy: number, rot: number): { dx: number, dy: number } {
  let x = dx
  let y = dy
  for (let i = 0; i < (((rot % 360) + 360) % 360) / 90; i++) [x, y] = [-y, x] as [number, number]
  return { dx: x + 0, dy: y + 0 } // + 0 normalises -0
}

function boxOf(corners: { x: number, y: number }[]): Rect {
  const xs = corners.map(c => c.x)
  const ys = corners.map(c => c.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/**
 * A two-lead part stood on end (`standing`). Round bodies (LEDs, electrolytics) already stand
 * upright over both leads, so `standing` means nothing for them and is ignored.
 */
export function isStanding(part: Part, fp: Footprint): boolean {
  return !!part.standing && !!fp.twoLead && !fp.body.round
}

export function bodyHeightMm(part: Part, fp: Footprint): number {
  return isStanding(part, fp) ? STANDING_HEIGHT_MM : fp.body.heightMm
}

export function placePart(part: Part): PlacedPart {
  const fp = FOOTPRINTS[part.footprint]
  if (!fp) throw new Error(`unknown footprint: ${part.footprint}`)
  const at = parseHole(part.at)
  const roleOf = (name: string, fpRole?: PinRole): PinRole => part.roles?.[name] ?? fpRole ?? 'passive'
  const mk = (name: string, hole: Hole, fpRole?: PinRole) => ({
    name, hole, net: part.pins[name] ?? null, role: roleOf(name, fpRole)
  })

  let pins: PlacedPart['pins']
  let local: Rect // mm, relative to the origin point `originMm`
  let originMm: { x: number, y: number }
  let angle = 0 // radians, for twoLead axis
  let tab: Dir | undefined

  if (fp.twoLead) {
    const a = at
    const b = part.to !== undefined ? parseHole(part.to) : { col: a.col + fp.twoLead.minSpan, row: a.row }
    pins = [mk('a', a, fp.pins[0]!.role), mk('b', b, fp.pins[1]!.role)]
    const am = holeMm(a, PITCH)
    const bm = holeMm(b, PITCH)
    if (isStanding(part, fp)) {
      const d = isDiodePart(part) ? STANDING_DIODE_DIAMETER_MM : STANDING_RESISTOR_DIAMETER_MM
      local = { x: -d / 2, y: -d / 2, w: d, h: d }
      originMm = am
    } else {
      angle = Math.atan2(bm.y - am.y, bm.x - am.x)
      local = fp.body.rect
      originMm = { x: (am.x + bm.x) / 2, y: (am.y + bm.y) / 2 }
    }
  } else {
    const sx = part.flip ? -1 : 1
    pins = fp.pins.map((pin) => {
      const r = rotateOffset(pin.dx * sx, pin.dy, part.rotation)
      return mk(pin.name, { col: at.col + r.dx, row: at.row + r.dy }, pin.role)
    })
    const rc = fp.body.rect
    const corners = [[rc.x, rc.y], [rc.x + rc.w, rc.y], [rc.x + rc.w, rc.y + rc.h], [rc.x, rc.y + rc.h]]
      .map(([cx, cy]) => {
        const r = rotateOffset(cx! * sx, cy!, part.rotation)
        return { x: r.dx, y: r.dy }
      })
    local = boxOf(corners)
    originMm = holeMm(at, PITCH)
    if (fp.tab) tab = rotateOffset(fp.tab.dx * sx, fp.tab.dy, part.rotation)
  }

  let bodyRectMm: Rect
  if (fp.twoLead && !isStanding(part, fp) && !fp.body.round) {
    const c = local
    const cs = [[c.x, c.y], [c.x + c.w, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]].map(([x, y]) => ({
      x: originMm.x + x! * Math.cos(angle) - y! * Math.sin(angle),
      y: originMm.y + x! * Math.sin(angle) + y! * Math.cos(angle)
    }))
    bodyRectMm = boxOf(cs)
  } else {
    bodyRectMm = { x: originMm.x + local.x, y: originMm.y + local.y, w: local.w, h: local.h }
  }

  const own = new Set(pins.map(x => `${x.hole.col},${x.hole.row}`))
  const m = 0.3
  const x0 = bodyRectMm.x + m
  const x1 = bodyRectMm.x + bodyRectMm.w - m
  const y0 = bodyRectMm.y + m
  const y1 = bodyRectMm.y + bodyRectMm.h - m
  const bodyHoles: Hole[] = []
  const c0 = Math.max(1, Math.floor(x0 / PITCH) + 1)
  const c1 = Math.ceil(x1 / PITCH) + 1
  const r0 = Math.max(1, Math.floor(y0 / PITCH) + 1)
  const r1 = Math.ceil(y1 / PITCH) + 1
  for (let row = r0; row <= r1; row++)
    for (let col = c0; col <= c1; col++) {
      const { x, y } = holeMm({ col, row }, PITCH)
      if (x > x0 && x < x1 && y > y0 && y < y1 && !own.has(`${col},${row}`)) bodyHoles.push({ col, row })
    }

  return { part, fp, pins, bodyHoles, bodyRectMm, ...(tab ? { tab } : {}) }
}

/**
 * Which way a metal can's locating tab points from the can's centre (mark `can-tab`): between
 * the first pin and the empty place opposite the second, 45 degrees from each. A unit vector in
 * the space the three points are given in.
 */
export function canTabDir(centre: { x: number, y: number }, first: { x: number, y: number }, second: { x: number, y: number }): { x: number, y: number } {
  const unit = (x: number, y: number) => {
    const len = Math.hypot(x, y) || 1
    return { x: x / len, y: y / len }
  }
  const a = unit(first.x - centre.x, first.y - centre.y)
  const b = unit(second.x - centre.x, second.y - centre.y)
  return unit(a.x - b.x, a.y - b.y)
}

/**
 * The metal tab plate in board mm: the back TAB_PLATE_MM of the body rect on the tab side,
 * or undefined for a footprint without a tab.
 */
export function tabPlateMm(pp: PlacedPart): Rect | undefined {
  const n = pp.tab
  if (!n || pp.fp.mark !== 'tab') return undefined
  const r = pp.bodyRectMm
  const t = TAB_PLATE_MM
  if (n.dx > 0) return { ...r, x: r.x + r.w - t, w: t }
  if (n.dx < 0) return { ...r, w: t }
  if (n.dy > 0) return { ...r, y: r.y + r.h - t, h: t }
  return { ...r, h: t }
}
