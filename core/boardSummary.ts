// A board in words, for its page's title, description and parts list (what a link preview, a
// search engine or a reader without JavaScript gets). It says what the board is made of and
// never that it works: no finding, no "ok".
import { FOOTPRINTS, isDiodePart, type FootprintShape } from './footprints'
import type { BoardFile, Part } from './schema'
import { isStripboard } from './strips'

export interface PartKindCount { kind: string, count: number, text: string }

export interface BoardSummary {
  name: string
  /** `Two-sided perfboard, 24 × 18 holes (61 × 46 mm)`. */
  boardLine: string
  /** The kinds of parts, most common first (ties: by name). */
  kinds: PartKindCount[]
  /** One line per part, by ref: `R1: resistor, 10k (pull-up)`. */
  parts: string[]
  /** One or two sentences: the board, its parts, its copper. */
  description: string
}

/** Singular and plural of each kind of part, by the footprint's shape. */
const KINDS: Record<FootprintShape, [string, string]> = {
  'axial': ['resistor', 'resistors'],
  'cap-disc': ['capacitor', 'capacitors'],
  'cap-elec': ['electrolytic capacitor', 'electrolytic capacitors'],
  'polyfuse': ['polyfuse', 'polyfuses'],
  'trimmer-3296w': ['trimmer', 'trimmers'],
  'trimmer-3362p': ['trimmer', 'trimmers'],
  'led': ['LED', 'LEDs'],
  'to92': ['TO-92 part', 'TO-92 parts'],
  'to220': ['TO-220 part', 'TO-220 parts'],
  'dip': ['DIP chip', 'DIP chips'],
  'header': ['pin header', 'pin headers'],
  'socket': ['female header', 'female headers'],
  'terminal': ['screw terminal', 'screw terminals'],
  'jst-xh': ['JST XH connector', 'JST XH connectors'],
  'button': ['tact switch', 'tact switches'],
  'relay-g5v2': ['relay', 'relays'],
  'relay-srd': ['relay', 'relays'],
  'module-nano': ['Arduino Nano', 'Arduino Nanos'],
  'module-pico': ['Raspberry Pi Pico', 'Raspberry Pi Picos'],
  'module-esp01': ['Wi-Fi module', 'Wi-Fi modules'],
  'crystal-hc49': ['crystal', 'crystals'],
  'ldr': ['light-dependent resistor', 'light-dependent resistors'],
  'to18': ['TO-18 transistor', 'TO-18 transistors']
}
/** Footprints whose pin names say more than their shape does. */
const KINDS_BY_ID: Record<string, [string, string]> = {
  'to220-igo': ['voltage regulator', 'voltage regulators'],
  'to220-aoi': ['voltage regulator', 'voltage regulators']
}
const DIODE: [string, string] = ['diode', 'diodes']
const OTHER: [string, string] = ['part', 'parts']

/** Kinds named in the description; the rest are counted as "other parts". */
export const SUMMARY_KINDS = 6

function kindOf(part: Part): [string, string] {
  const shape = FOOTPRINTS[part.footprint]?.shape
  if (!shape) return OTHER
  return KINDS_BY_ID[part.footprint] ?? (shape === 'axial' && isDiodePart(part) ? DIODE : KINDS[shape])
}

const count = (n: number, [one, many]: [string, string]): string => `${n} ${n === 1 ? one : many}`

/** `a`, `a and b`, `a, b and c`. */
function list(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

export const BOARD_KINDS = ['perfboard', 'stripboard', 'breadboard'] as const
/** What a board is, for a listing's filter: derived from the board, never typed by anyone. */
export type BoardKind = typeof BOARD_KINDS[number]

export function boardKind(b: BoardFile['board']): BoardKind {
  return b.type === 'breadboard' ? 'breadboard' : isStripboard(b) ? 'stripboard' : 'perfboard'
}

/** `Two-sided perfboard, 24 × 18 holes (61 × 46 mm)`. */
export function boardLine(b: BoardFile['board']): string {
  const kind = boardKind(b)
  const type = kind === 'breadboard'
    ? 'Breadboard'
    : kind === 'stripboard' ? 'Stripboard' : b.type === 'two-sided' ? 'Two-sided perfboard' : 'One-sided perfboard'
  return `${type}, ${b.cols} × ${b.rows} holes (${Math.round(b.cols * b.pitchMm)} × ${Math.round(b.rows * b.pitchMm)} mm)`
}

const byRef = new Intl.Collator('en', { numeric: true })

export function boardSummary(board: BoardFile): BoardSummary {
  const counts = new Map<string, { kind: [string, string], count: number }>()
  for (const p of board.parts) {
    const kind = kindOf(p)
    const c = counts.get(kind[0]) ?? { kind, count: 0 }
    c.count++
    counts.set(kind[0], c)
  }
  const kinds = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.kind[0].localeCompare(b.kind[0]))
    .map(c => ({ kind: c.kind[0], count: c.count, text: count(c.count, c.kind) }))

  const parts = [...board.parts]
    .sort((a, b) => byRef.compare(a.ref, b.ref))
    .map(p => `${p.ref}: ${kindOf(p)[0]}${p.value ? `, ${p.value}` : ''}${p.label ? ` (${p.label})` : ''}`)

  const line = boardLine(board.board)
  const n = board.parts.length
  const named = kinds.slice(0, SUMMARY_KINDS)
  const rest = n - named.reduce((sum, k) => sum + k.count, 0)
  const partsText = n === 0
    ? 'no parts yet'
    : `with ${count(n, OTHER)}: ${list([...named.map(k => k.text), ...(rest > 0 ? [`${rest} more`] : [])])}`
  const copper = [
    ...(board.trails.length ? [count(board.trails.length, ['copper trail', 'copper trails'])] : []),
    ...(board.wires.length ? [count(board.wires.length, ['wire', 'wires'])] : [])
  ]
  const description = `${line}, ${partsText}.${copper.length ? ` ${list(copper)}.` : ''} Planned with WireBender.`
  return { name: board.name, boardLine: line, kinds, parts, description }
}
