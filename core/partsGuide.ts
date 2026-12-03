// The parts library as an assistant needs it (`GET /api/parts`, the `list_parts` tool): what
// can be placed, each footprint's pins in order, where they land for each rotation, what the
// body covers and how much room it needs. Built over FOOTPRINTS and CATALOGUE with placePart
// itself, so it cannot say anything the placement code does not do. Pure: no Node or DOM.
import { CATALOGUE, CATEGORIES, type CatalogueEntry, type Category } from './catalogue'
import { BEND_TO_FIT_MM, FOOTPRINT_PITCH_MM, FOOTPRINTS, nearestFootprints, pinFitMm, placePart, type Footprint } from './footprints'
import { EDGE_OVERHANG_TOLERANCE_MM } from './check/placement'
import { holeName } from './holes'
import type { Part } from './schema'

/** How rotation, flip and offsets work, in the words every answer carries. */
export const PLACEMENT_RULES = [
  'Holes are named row letter + column number (B7). Offsets are "dx,dy" in holes from the part\'s `at` hole, seen from the top: dx toward higher column numbers, dy toward later row letters.',
  'A part with more than two pins is placed by `at` (the hole of its first pin) and `rotation` (0, 90, 180 or 270): degrees clockwise seen from the top, turning about the `at` hole. `flip: true` mirrors it left-right (dx becomes -dx) before it is turned.',
  'A two-lead part is placed by `at` (lead a) and `to` (lead b), on one row or one column, `span` holes apart. Its `rotation` must still be written (use 0) and is ignored, as is `flip`. Its `under` lists the holes its body covers besides its own two, as dx,dy from `at` for a part lying along a row toward higher columns at its shortest span (along a column, swap dx and dy): a round LED or capacitor also covers the holes beside it.',
  '`pins` in a board file must name every pin of the footprint, each with its net name or null for a pin that connects to nothing.',
  '`room` is how many columns (left, right) and rows (up, down) the board must have beyond `at` for the pins and the body to stay on it. `under` are the holes the body covers: no other part\'s lead and no wire end may be there.'
]

/** What a family is for and what to watch, by catalogue entry id. */
const FAMILY: Record<string, { ids: string, pins: string, notes?: string[] }> = {
  'resistor': {
    ids: 'axial', pins: 'a, b (no polarity)',
    notes: ['Lying down, its leads are 3 to 6 holes apart. `standing: true` stands it on end over lead a, for leads closer together.', 'Write the resistance in `value` (10k, 470R).']
  },
  'diode': {
    ids: 'axial', pins: 'a anode, b cathode (the end with the stripe)',
    notes: ['A diode shares the `axial` footprint with the resistor: its `value` or `label` must say what it is (1N4148, 1N4007, "diode"), and the bench sheet then marks the cathode at b.']
  },
  'cap-disc': { ids: 'cap-disc', pins: 'a, b (no polarity)', notes: ['A ceramic or film capacitor, leads 1 or 2 holes apart.'] },
  'cap-elec': {
    ids: 'cap-elec-5x11, cap-elec-6.3x11, cap-elec-8x12, cap-elec-10x16, cap-elec-10x20 (diameter x height, mm)', pins: 'a plus, b minus (the stripe on the can)',
    notes: ['Polarised: a is plus. The 5 and 6.3 mm cans have leads 1 hole apart, the 8 and 10 mm ones 2.']
  },
  'polyfuse': { ids: 'polyfuse-radial', pins: 'a, b (no polarity)' },
  'trimmer': { ids: 'trimmer-3362p (single turn), trimmer-3296w (multi-turn)', pins: '1, 2, 3 in a row; 2 is the wiper' },
  'crystal': { ids: 'crystal-hc49s (low), crystal-hc49u (tall)', pins: 'a, b (no polarity), 2 holes apart' },
  'ldr': { ids: 'ldr-5mm', pins: 'a, b (no polarity), 1 hole apart' },
  'led': {
    ids: 'led-3mm, led-5mm', pins: 'a anode (plus, the longer leg), b cathode (the flat side of the rim)',
    notes: ['Polarised: current flows from a to b. Leads 1 hole apart. It needs a series resistor.']
  },
  'to92': {
    ids: 'to92', pins: '1, 2, 3 in a row',
    notes: ['The pins keep their numbers: seen from the flat face with the legs down, 1 is on the left. What each pin is depends on the part (2N3904: E B C; BC547: C B E; 78L05: OUT GND IN): map each number to its net from the datasheet.']
  },
  'to220': {
    ids: 'to220-gds (G D S, power MOSFET), to220-bce (B C E, bipolar power transistor)', pins: 'named by function, in lead order seen from the printed face',
    notes: ['The metal tab is joined to the middle lead; nothing bare may touch it.']
  },
  'regulator-to220': {
    ids: 'to220-igo (IN GND OUT: 78xx), to220-aoi (ADJ OUT IN: LM317)', pins: 'named by function, in lead order seen from the printed face',
    notes: ['The metal tab is joined to the middle lead. A negative 79xx is GND IN OUT: not these ids.']
  },
  'to18': { ids: 'to18-ebc', pins: 'E, B, C on a triangle of holes', notes: ['The legs are bent out to fit the holes.'] },
  'dip': {
    ids: 'dipN (N even, 4 to 40)', pins: '1 to N: 1 to N/2 down one side, the rest back up the other, 3 holes across',
    notes: ['Pins are numbers, never function names: write "8", not "VCC". On a stripboard, cut every strip between the two rows of pins.']
  },
  'dip-wide': { ids: 'dipN-wide (N even, 24 to 40)', pins: '1 to N, the two sides 6 holes across', notes: ['Pins are numbers, never function names.'] },
  'dip-socket': {
    ids: 'dipN-socket (N even, 4 to 40)', pins: '1 to N, as dipN',
    notes: ['The chip in a socket: the same holes as dipN, 3 mm higher. Pins are numbers, never function names. On a stripboard, cut every strip between the two rows of pins.']
  },
  'dip-wide-socket': { ids: 'dipN-wide-socket (N even, 24 to 40)', pins: '1 to N, as dipN-wide', notes: ['Pins are numbers, never function names.'] },
  'header-1': { ids: 'header-1xN (N 1 to 40)', pins: '1 to N in a row' },
  'header-2': { ids: 'header-2xN (N 1 to 40)', pins: '1 to 2N: odd pins on the first row, even pins on the second, 2 beside 1' },
  'socket-1': { ids: 'socket-1xN (N 1 to 40)', pins: '1 to N in a row' },
  'socket-2': { ids: 'socket-2xN (N 1 to 40)', pins: '1 to 2N, as header-2xN' },
  'terminal-508': {
    ids: 'terminal-Np-508 (N 2 to 6)', pins: '1 to N, 2 holes (5.08 mm) apart',
    notes: ['The wire openings are on the long side the pins are nearer: toward the row above at rotation 0. Turn it so they face the board\'s edge.']
  },
  'jst-xh': { ids: 'jst-xh-Np (N 2 to 8)', pins: '1 to N in a row, 1 hole apart' },
  'button-6x6': {
    ids: 'button-6x6-hH (H 4.3, 5, 7, 9.5 or 13: the height in mm)', pins: '1, 2, 3, 4',
    notes: ['1 and 2 are joined inside, and so are 3 and 4; pressing joins the two pairs. The net check does not follow the inside joins: give 1 and 2 the same net only if the board also joins them, or leave one of each pair null (a strip under such a pair is not reported).']
  },
  'nano': {
    ids: 'module-nano, module-nano-socket', pins: '30 pins named as printed (D1/TX, D0/RX, RESET3, GND4, D2 to D12; D13, 3V3, AREF, A0 to A7, 5V, RESET28, GND29, VIN)',
    notes: ['GND4 and GND29 are joined on the module (RESET3 and RESET28 too), but the net check does not follow that: wire both to GND, or set one to null.']
  },
  'pico': {
    ids: 'module-pico, module-pico-socket', pins: '40 pins named as its pinout (GP0 to GP28, GND3, GND8, ..., VSYS, VBUS)',
    notes: ['The grounds are joined on the module, but the net check does not follow that: wire each one you name GND, or set the others to null.']
  },
  'wifi-esp01': { ids: 'module-esp01, module-esp01-socket', pins: 'GND, GPIO2, GPIO0, RX, TX, CH_PD, RST, VCC (2 x 4)', notes: ['A 3.3 V part.'] },
  'relay': {
    ids: 'relay-g5v2 (DPDT), relay-srd (SPDT, legs bent to fit)', pins: 'relay-g5v2: 1, 16, 4, 13, 6, 11, 8, 9; relay-srd: 1 COM, 2 and 5 the coil, 3 and 4 the contacts',
    notes: ['Which contact is normally open is not given: check with a meter.']
  }
}

const MARK: Record<NonNullable<Footprint['mark']>, string> = {
  'pin1': 'Pin 1 is marked on the part: put it in the `at` hole.',
  'stripe-b': 'A diode\'s stripe is at lead b (the cathode); a resistor goes either way.',
  'flat': 'The flat face marks its direction (toward the next row at rotation 0).',
  'tab': 'The metal tab faces the next column at rotation 0.',
  'flat-b': 'Polarised: the flat side of the rim is at lead b (the cathode).',
  'minus-b': 'Polarised: the minus stripe is at lead b.',
  'can-tab': 'The can\'s tab is beside the first pin.'
}

export interface PartFamily {
  family: string
  category: Category
  refPrefix: string
  footprints: string
  pins: string
  notes?: string[]
  /** With a search: the footprint ids of this family that matched (the first few). */
  matched?: string[]
}

export interface Room { left: number, right: number, up: number, down: number }

export interface FootprintGuide {
  id: string
  name: string
  families: string[]
  category: Category
  refPrefix: string
  /** The value a new part of this kind starts with, when the footprint alone does not say what it is. */
  suggestedValue?: string
  /** In order. */
  pinNames: string[]
  /** Pins that are power pins by default (role `pwr`). */
  powerPins?: string[]
  twoLead?: {
    /** Holes between `at` and `to`. */
    span: { min: number, max: number }
    bodyMm: { along: number, across: number, round: boolean }
    /** Rows (or columns) the body needs free on each side of the leads' line, and past each lead at the shortest span. */
    room: { beside: number, pastLeads: number }
    /** The holes under the body besides its own two: `dx,dy` from `at`, lying along a row at the shortest span. */
    under: string
  }
  /** Not for a two-lead part. `pins` is `name:dx,dy` for each pin; `under` the hole offsets under the body. */
  rotations?: Record<'0' | '90' | '180' | '270', { pins: string, under: { dx: [number, number], dy: [number, number] } | null, room: Room }>
  heightMm: number
  notes: string[]
  /** A part as it is written in a board file, and the holes its pins land in. */
  example: { part: Part, holes: string }
}

const ORIGIN = { col: 200, row: 200 }
const P = FOOTPRINT_PITCH_MM

/** Whole holes needed to hold `mm` of body past a pin line, given the half pitch of board and the tolerance. */
const holesFor = (mm: number): number => Math.max(0, Math.ceil((mm - P / 2 - EDGE_OVERHANG_TOLERANCE_MM) / P - 1e-9))

function entriesOf(id: string): CatalogueEntry[] {
  return CATALOGUE.filter(e => e.sizes.some(s => s.footprint === id))
}

/** Everything about one footprint; null for an id that is not one. */
export function footprintGuide(id: string): FootprintGuide | null {
  if (!Object.hasOwn(FOOTPRINTS, id)) return null
  const fp = FOOTPRINTS[id]!
  const entries = entriesOf(id)
  const first = entries[0]
  const pinNames = fp.pins.map(p => p.name)
  const powerPins = fp.pins.filter(p => p.role === 'pwr').map(p => p.name)
  const notes = [
    ...entries.flatMap(e => FAMILY[e.id]?.notes ?? []),
    ...(fp.mark ? [MARK[fp.mark]] : fp.twoLead ? ['It goes either way round.'] : []),
    ...(pinFitMm(fp) > BEND_TO_FIT_MM ? [`Its pins are off the hole grid: the legs are bent to fit (up to ${Math.round(pinFitMm(fp) * 10) / 10} mm).`] : []),
    ...(fp.tabPin ? [`The metal tab is connected to pin ${fp.tabPin}.`] : [])
  ]
  const base = {
    id, name: fp.name, families: entries.map(e => e.name), category: first?.category ?? 'Passives', refPrefix: first?.prefix ?? 'X',
    ...(first?.value !== undefined && entries.length === 1 ? { suggestedValue: first.value } : {}),
    pinNames, ...(powerPins.length ? { powerPins } : {}),
    heightMm: fp.body.heightMm
  }
  const ref = `${base.refPrefix}1`
  const pins = Object.fromEntries(pinNames.map(n => [n, null]))
  const holesOf = (part: Part) => placePart(part).pins.map(p => `${p.name}:${holeName(p.hole)}`).join(' ')

  if (fp.twoLead) {
    const { minSpan, maxSpan } = fp.twoLead
    const r = fp.body.rect
    const part: Part = { ref, footprint: id, at: 'C3', to: holeName({ col: 3 + minSpan, row: 3 }), rotation: 0, pins }
    const far = placePart({ ...part, at: holeName(ORIGIN), to: holeName({ col: ORIGIN.col + minSpan, row: ORIGIN.row }) })
    return {
      ...base,
      twoLead: {
        span: { min: minSpan, max: maxSpan },
        bodyMm: { along: r.w, across: r.h, round: !!fp.body.round },
        room: { beside: holesFor(r.h / 2), pastLeads: holesFor(r.w / 2 - (minSpan * P) / 2) },
        under: far.bodyHoles.map(h => `${h.col - ORIGIN.col},${h.row - ORIGIN.row}`).join(' ')
      },
      notes, example: { part, holes: holesOf(part) }
    }
  }

  const rotations = {} as NonNullable<FootprintGuide['rotations']>
  for (const rotation of [0, 90, 180, 270] as const) {
    const pp = placePart({ ref, footprint: id, at: holeName(ORIGIN), rotation, pins })
    const off = pp.pins.map(p => ({ name: p.name, dx: p.hole.col - ORIGIN.col, dy: p.hole.row - ORIGIN.row }))
    const b = pp.bodyRectMm
    const ox = (ORIGIN.col - 1) * P
    const oy = (ORIGIN.row - 1) * P
    const covered = [...pp.bodyHoles, ...pp.pins.map(p => p.hole).filter((h) => {
      const x = (h.col - 1) * P
      const y = (h.row - 1) * P
      return x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h
    })].map(h => ({ dx: h.col - ORIGIN.col, dy: h.row - ORIGIN.row }))
    const span = (vs: number[]): [number, number] => [Math.min(...vs), Math.max(...vs)]
    rotations[String(rotation) as '0'] = {
      pins: off.map(o => `${o.name}:${o.dx},${o.dy}`).join(' '),
      under: covered.length ? { dx: span(covered.map(c => c.dx)), dy: span(covered.map(c => c.dy)) } : null,
      room: {
        left: Math.max(0, ...off.map(o => -o.dx), holesFor(ox - b.x)),
        right: Math.max(0, ...off.map(o => o.dx), holesFor(b.x + b.w - ox)),
        up: Math.max(0, ...off.map(o => -o.dy), holesFor(oy - b.y)),
        down: Math.max(0, ...off.map(o => o.dy), holesFor(b.y + b.h - oy))
      }
    }
  }
  const room = rotations['0'].room
  const part: Part = { ref, footprint: id, at: holeName({ col: room.left + 3, row: room.up + 3 }), rotation: 0, pins }
  return { ...base, rotations, notes, example: { part, holes: holesOf(part) } }
}

function familyOf(e: CatalogueEntry, matched?: string[]): PartFamily {
  const f = FAMILY[e.id]
  return {
    family: e.name, category: e.category, refPrefix: e.prefix,
    footprints: f?.ids ?? e.sizes.map(s => s.footprint).join(', '),
    pins: f?.pins ?? '',
    ...(f?.notes ? { notes: f.notes } : {}),
    ...(matched ? { matched } : {})
  }
}

/** Catalogue entry ids that have no words here: for the test that keeps the two in step. */
export function familiesWithoutGuide(): string[] {
  return CATALOGUE.filter(e => !FAMILY[e.id]).map(e => e.id)
}

const tokens = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)

/**
 * A search word matches a token it equals, or (a word of 3 letters or more) one it starts. A
 * number matches a token it equals or that is it with letters after (`2` finds `2p`, `5` finds
 * `5mm`), among `counts` only: the pin count, the footprint id's parts and the family's keywords, so
 * that `2 pin` does not find every `2 x N` header.
 */
const hit = (word: string, toks: Set<string>, counts: Set<string>): boolean => {
  if (/^\d/.test(word) && /^[\d.]+$/.test(word)) {
    for (const t of counts) if (t === word || (t.startsWith(word) && /^[a-z]+$/.test(t.slice(word.length)))) return true
    return false
  }
  if (toks.has(word)) return true
  if (word.length < 3 || !/^[a-z]/.test(word)) return false
  for (const t of toks) if (t.startsWith(word)) return true
  return false
}

/** Up to this many matching footprints come back in full; more come back as families. */
export const FULL_DETAIL_LIMIT = 4
const MATCHED_SHOWN = 8

export interface PartsQuery { search?: string, category?: string, footprint?: string }
export type PartsAnswer
  = | { ok: true, rules: string[], parts?: FootprintGuide[], families?: PartFamily[], categories: readonly string[], hint: string }
    | { ok: false, status: 404 | 422, error: string }

/** The answer of `GET /api/parts`. */
export function partsAnswer(q: PartsQuery): PartsAnswer {
  if (q.footprint !== undefined && q.footprint !== '') {
    const g = footprintGuide(q.footprint)
    if (g) return { ok: true, rules: PLACEMENT_RULES, parts: [g], categories: CATEGORIES, hint: 'Write the part as in `example`, with your own ref, holes and nets.' }
    const near = nearestFootprints(q.footprint)
    return { ok: false, status: 404, error: `footprint: unknown "${q.footprint}"${near.length ? `; nearest ids: ${near.join(', ')}` : ''}. Search without \`footprint\` to list the families.` }
  }
  let category: Category | undefined
  if (q.category !== undefined && q.category !== '') {
    category = CATEGORIES.find(c => c.toLowerCase() === q.category!.toLowerCase())
    if (!category) return { ok: false, status: 422, error: `category: must be one of ${CATEGORIES.join(', ')}` }
  }
  const entries = CATALOGUE.filter(e => !category || e.category === category)
  const words = tokens(q.search ?? '').map(w => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
  if (!words.length) {
    return {
      ok: true, rules: PLACEMENT_RULES, families: entries.map(e => familyOf(e)), categories: CATEGORIES,
      hint: 'Ask again with `footprint` set to one id (dip8, axial, led-5mm, header-1x2) for its pins, offsets for each rotation and the room it needs; or with `search` (words such as "8 pin dip", "resistor", "7805").'
    }
  }
  // The exact id as the whole search.
  const whole = (q.search ?? '').trim().toLowerCase()
  if (Object.hasOwn(FOOTPRINTS, whole)) return partsAnswer({ footprint: whole })

  const matchedIds: string[] = []
  const byEntry = new Map<CatalogueEntry, string[]>()
  for (const e of entries) {
    const shared = tokens([e.name, e.category, e.prefix, e.value ?? '', e.keywords ?? ''].join(' '))
    for (const s of e.sizes) {
      const counts = new Set([...tokens(`${e.value ?? ''} ${e.keywords ?? ''} ${s.footprint}`), String(FOOTPRINTS[s.footprint]?.pins.length ?? '')])
      const toks = new Set([...shared, ...counts, 'pin', 'pins', 'lead', 'leads', ...tokens(`${s.label} ${FOOTPRINTS[s.footprint]?.name ?? ''}`)])
      if (!words.every(w => hit(w, toks, counts))) continue
      byEntry.set(e, [...(byEntry.get(e) ?? []), s.footprint])
      if (!matchedIds.includes(s.footprint)) matchedIds.push(s.footprint)
    }
  }
  if (!matchedIds.length) {
    return {
      ok: true, rules: PLACEMENT_RULES, families: [], categories: CATEGORIES,
      hint: `Nothing matches "${q.search}". Search by what the part is (resistor, capacitor, led, diode, transistor, regulator, dip, header, terminal, button, relay, nano), or ask with no search for every family.`
    }
  }
  if (matchedIds.length <= FULL_DETAIL_LIMIT) {
    return {
      ok: true, rules: PLACEMENT_RULES, parts: matchedIds.map(id => footprintGuide(id)!), categories: CATEGORIES,
      hint: 'Write each part as in its `example`, with your own ref, holes and nets.'
    }
  }
  return {
    ok: true, rules: PLACEMENT_RULES,
    families: [...byEntry].map(([e, ids]) => familyOf(e, ids.length > MATCHED_SHOWN ? [...ids.slice(0, MATCHED_SHOWN), `and ${ids.length - MATCHED_SHOWN} more`] : ids)),
    categories: CATEGORIES,
    hint: `${matchedIds.length} footprints match: too many to give in full. Ask again with \`footprint\` set to one id for its pins, offsets for each rotation and the room it needs.`
  }
}
