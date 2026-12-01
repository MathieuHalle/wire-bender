// The `wirebender/1` board format, short, for an assistant that writes a board through the API
// (`GET /api/format`, the `get_format` tool). The full page is docs/format/wirebender-1.md;
// tests/core/formatGuide.test.ts fails when this text misses a key or an enum value of the
// schema or a rule title of that page, and when the example stops being a clean board.
// Pure: no Node or DOM.
import { z } from 'zod'
import { ADVISORY } from './advisory'
import { boardFileSchema } from './schema'

/** A small complete board: a stripboard with a header, a resistor, an LED, one cut and one wire. */
export const FORMAT_EXAMPLE = {
  format: 'wirebender/1',
  name: 'LED on a stripboard',
  board: {
    cols: 12, rows: 4, pitchMm: 2.54, type: 'one-sided', blocked: [],
    strips: [{ from: 'A1', to: 'A12' }, { from: 'B1', to: 'B12' }, { from: 'C1', to: 'C12' }, { from: 'D1', to: 'D12' }]
  },
  netClasses: { supply: { color: '#d62839' }, ground: { color: '#111111' } },
  nets: { VCC: { class: 'supply' }, GND: { class: 'ground' }, LED_A: {} },
  rules: { keepAway: [], adjacency: [{ classes: ['supply', 'ground'], level: 'supply' }] },
  parts: [
    { ref: 'J1', footprint: 'header-1x2', at: 'A1', rotation: 90, label: 'Power in', pins: { 1: 'VCC', 2: 'GND' } },
    { ref: 'R1', footprint: 'axial', at: 'C3', to: 'C6', rotation: 0, value: '470R', pins: { a: 'VCC', b: 'LED_A' } },
    { ref: 'D1', footprint: 'led-5mm', at: 'C9', to: 'B9', rotation: 0, value: 'red', pins: { a: 'LED_A', b: 'GND' } }
  ],
  trails: [],
  wires: [{ id: 'W1', kind: 'laid', side: 'top', points: ['A2', 'C2'], color: 'red', bareSegments: [], joints: [] }],
  legFolds: [],
  solderBridges: [],
  cuts: ['C5']
} as const

/** What the example shows, line by line. */
const EXAMPLE_NOTES = [
  'J1 at A1 turned 90 degrees clockwise: pin 1 in A1, pin 2 in B1 (at rotation 0 pin 2 would be in A2). Strip A is VCC, strip B is GND.',
  'W1 takes VCC from strip A (A2) to strip C (C2): an insulated wire on the top, its ends through the holes and soldered to the strips.',
  'R1 lies along strip C from C3 to C6, so the strip is cut under it at C5: C1 to C4 stay VCC, C6 to C12 become LED_A.',
  'D1 stands across two strips: anode (a) in C9 on LED_A, cathode (b) in B9 on GND.',
  'VCC and GND have classes and an adjacency rule, so the check reports strip A beside strip B as a supply caution and the bench sheet lists a "must not beep" test for it.'
]

export const FORMAT_REFERENCE = `# The wirebender/1 board file (short reference)

A board is one JSON object. Every object is strict: a key not listed here is refused. Write every key marked required, also when it is an empty list.

## Coordinates

- A hole is a string: row letters then column number, \`B7\` = row B, column 7. Rows A to Z, then AA, AB. Columns from 1. \`A1\` is the top left hole seen from the top (the parts side); rows run down, columns run right.
- Every hole must be inside \`board.cols\` by \`board.rows\`.
- A side is \`"top"\` or \`"bottom"\`. Parts sit on the top. Lengths named \`...Mm\` are millimetres; everything else counts holes.

## Top level

| Key | Required | Value |
| --- | --- | --- |
| \`format\` | yes | \`"wirebender/1"\` |
| \`revision\` | no | integer, informational; ignored on a write (send \`baseRevision\` beside the board instead) |
| \`name\` | yes | string |
| \`board\` | yes | the board itself, below |
| \`netClasses\` | yes | \`{ "<class>": { "color"?: "#rrggbb" } }\`; may be \`{}\` |
| \`nets\` | yes | \`{ "<net>": { "class"?: "<class in netClasses>", "color"?: string } }\`; a net named by a pin and missing here is added |
| \`rules\` | yes | \`{ "keepAway": [...], "adjacency": [...] }\`, both required, may be empty |
| \`parts\` | yes | list of parts, below |
| \`trails\` | yes | list: bare copper wire laid along the pads and soldered at joints |
| \`wires\` | yes | list of wires, below |
| \`legFolds\` | yes | list of \`{ "lead": "R1.b", "to": hole }\`: a part's leg bent over on the bottom and soldered at \`to\` |
| \`solderBridges\` | yes | list of \`{ "side": "top" | "bottom", "a": hole, "b": hole }\`: a blob of solder joining two neighbouring pads |
| \`cuts\` | no | list of holes where a stripboard's strip is cut |
| \`bench\` | no | bench sheet settings; leave it out for the defaults (\`endLeadMm\` 5, \`bendAllowanceMm\` 1, \`spareMm\` 5, \`flyingSlackMm\` 10, \`roundToMm\` 5, \`paper\` \`"letter"\` or \`"a4"\`) |

## \`board\`

- \`cols\`, \`rows\`: integers from 1. \`pitchMm\`: 2.54 for ordinary boards. \`blocked\`: list of \`{ "holes": [hole, ...], "reason": string }\` (required, may be empty).
- \`type\`: \`"one-sided"\` (pads or strips on the bottom only), \`"two-sided"\` (pads on both sides) or \`"breadboard"\` (nothing soldered).
- \`strips\` (optional): the copper a stripboard or breadboard comes with, \`{ "from": hole, "to": hole, "skip"?: [hole, ...] }\` each along one row or one column, joining every hole between. A plain perfboard has none: each pad is alone and you join pads with trails, wires, leg folds and solder bridges. On a stripboard every lead in a strip's hole is connected to that strip: use \`cuts\` to split a strip.
- \`shape\` (optional): \`{ "kind": "round" }\`, \`{ "kind": "corners", "corners": { "topLeft"?: { "cut": "chamfer" | "notch", "holes": n }, "topRight"?, "bottomLeft"?, "bottomRight"? } }\` or \`{ "kind": "strips" }\` (only holes on a strip exist: a breadboard). Leave it out for a rectangle.
- \`cutouts\` (optional): \`{ "kind": "grid", "from": hole, "to": hole, "reason"? }\`, \`{ "kind": "rect", "x", "y", "widthMm", "heightMm", "reason"? }\` or \`{ "kind": "round", "x", "y", "diameterMm", "reason"? }\`; \`x\`, \`y\` are mm from the centre of A1.
- \`mountingHoles\` (optional): \`{ "x", "y", "diameterMm", "clearanceMm"? }\`.
- \`rowLabels\` (optional): display only, one printed name per row (a breadboard's \`+\`, \`-\`, \`a\`...). Holes are still named by the grid.

## \`parts\`

| Key | Required | Value |
| --- | --- | --- |
| \`ref\` | yes | \`R1\`, \`U1\`...: unique, no dot or space |
| \`footprint\` | yes | a footprint id from the parts list (\`list_parts\` / \`GET /api/parts\`); nothing else is accepted |
| \`at\` | yes | the hole of the first pin (a two-lead part: lead \`a\`) |
| \`to\` | two-lead parts | the hole of lead \`b\`, on the same row or column as \`at\`, within the footprint's span |
| \`rotation\` | yes | \`0\`, \`90\`, \`180\` or \`270\`: degrees clockwise seen from the top, about the \`at\` hole. Required also on a two-lead part (write 0), which ignores it |
| \`flip\` | no | \`true\` mirrors the part left-right before it is turned; ignored by a two-lead part |
| \`standing\` | no | a two-lead part stood on end over lead \`a\` |
| \`value\` | no | \`10k\`, \`100n\`, \`NE555\`, \`1N4148\` (a diode on the \`axial\` footprint is known by its value or label) |
| \`label\` | no | a short name: the bench sheet prints it as the part's name in place of the footprint's ("Power LED"), so do not put a remark here |
| \`pins\` | yes | every pin of the footprint by its exact name, each a net name or \`null\` for no net: \`{ "1": "GND", "2": null, ... }\`. A DIP's pins are numbers, not function names |
| \`roles\` | no | \`{ "<pin>": "in" | "out" | "pwr" | "oc" | "passive" }\`, for the check's output-against-output rule; default \`passive\` |

A pin is connected to whatever copper its hole touches (a strip, a trail or wire soldered there, a leg fold, a solder bridge). The net name on a pin is what you intend; the check compares the copper with it.

## \`wires\` and \`trails\`

- Wire: \`{ "id", "kind": "laid" | "flying", "side": "top" | "bottom", "points": [hole, hole, ...], "color"?, "bareSegments": [], "joints": [] }\`. All but \`color\` are required. The first and last point are the ends: they go through the holes and are soldered there. A \`laid\` wire runs along rows and columns (each step straight, corners as points); a \`flying\` wire goes through the air. \`bareSegments\`: indexes of stretches with the insulation stripped (0 is the first), normally \`[]\`. \`joints\`: holes along the wire where it is soldered to a pad, normally \`[]\`.
- Trail: \`{ "id", "side": "top" | "bottom", "points": [...], "joints": [...] }\`, all required: bare wire lying on the pads, connected only where a joint is listed. On a \`one-sided\` board trails are on the \`bottom\`.
- Wire and trail ids are unique together. A wire end may not share a hole with a part's lead: use the next hole on the same strip, or a joint.
- A stripboard link is a \`laid\` wire on the \`top\` between two strips.

## \`rules\`, classes and the supply check

- \`adjacency\`: \`{ "classes": ["<class>", "<class>"], "level": "supply" | "mcu" }\`. Without a rule, two different nets in neighbouring holes are reported as harmless. Give supply nets and ground a class each and add \`{ "classes": ["supply", "ground"], "level": "supply" }\`, or a short between them is never flagged and the bench sheet has no "must not beep" test. \`mcu\`: a short that could harm a microcontroller pin.
- \`keepAway\`: \`{ "a": "<class>", "b": "<class>", "holes": n }\`: warn when nets of the two classes come within n holes.
- Every class named by a net or a rule must be a key of \`netClasses\`.

## Rules the checker of the format enforces

- **Hole names.** Capital letters then a number from 1, no leading zero.
- **Holes in range.** Every hole lies inside the board; so does every pin of every part.
- **A round board has a hole.** A round board 1 hole wide and an even number long is refused.
- **\`corners\` names a cut.** \`{ "kind": "corners", "corners": {} }\` is refused.
- **Corner cuts leave every edge a hole.** Two cuts on one edge add up to fewer holes than the edge has.
- **Opposite corner cuts stay apart.** They may not overlap or meet.
- **Strips are straight and apart.** One row or one column each, no hole shared; \`skip\` holes lie between the ends; a breadboard and the \`strips\` shape need a strip.
- **Row labels.** One per row, never capital letters only.
- **Cuts are on strips.** Each cut is a strip hole the board has, listed once; a breadboard has none. A lead in a cut hole is soldered to nothing.
- **Strips stay on the shape.** On a round or cut board a strip's holes are all inside it.
- **Nothing soldered on a breadboard.** No trails, leg folds or solder bridges; wires on the top, no joints, no bare segments.
- **Cutouts stay inside.** A cutout may not reach the board's edge or touch another.
- **Holes under cutouts and mounting holes are missing.**
- **Holes outside the shape are missing.** Nothing may sit there (a check error).
- **Straight steps.** In a trail and a laid wire, neighbouring points share a row or a column.
- **Known footprints.** Only built-in footprint ids.
- **Unique refs and ids.** Part refs are unique; trail and wire ids are unique together.
- **No top pads on a one-sided board.** No top trail, no joint on a top wire.
- **Pins and nets.** Every pin is named, with a net or null; a pin name the footprint lacks is refused on a write; a net not in \`nets\` is added.
- **Integer ranges.** Stay well inside the safe integers.
- **Defaults.** \`revision\` and \`bench\` may be left out.

## What a write through the API also refuses

- **A pin name the footprint does not have**, in \`pins\` or \`roles\`: the message lists the footprint's real pin names.
- **A pin left out of \`pins\`**: name every pin, with null for one that connects to nothing.
- **A pin that lands outside the grid**: \`at\` is inside, but the rotation or the size puts another pin off the board.
- **A class that is not in \`netClasses\`**, named by a net or by a rule.

A refused write answers a list of messages, each naming the path (\`parts[2].pins\`) and what is allowed. ${ADVISORY}
`

type Json = { [key: string]: unknown }

/** A schema node's value in a few words: `string`, `integer`, `"top" | "bottom"`, `0 | 90 | 180 | 270`, `object`, `list`. */
function typeWords(node: Json): string {
  if ('const' in node) return JSON.stringify(node.const)
  if (Array.isArray(node.enum)) return node.enum.map(v => JSON.stringify(v)).join(' | ')
  const any = (node.anyOf ?? node.oneOf) as Json[] | undefined
  if (any) {
    const words = [...new Set(any.map(typeWords))]
    return words.every(w => w === 'object') ? 'object' : words.join(' | ')
  }
  if (node.type === 'array') return 'list'
  if (node.type === 'object') return node.properties ? 'object' : 'map'
  if (Array.isArray(node.type)) return node.type.join(' | ')
  return typeof node.type === 'string' ? node.type : 'any'
}

/** The variant of a union of objects, by its discriminating constant: ` (kind "grid")`. */
function variantOf(node: Json): string {
  for (const [k, v] of Object.entries((node.properties ?? {}) as Record<string, Json>)) if (typeof v.const === 'string') return ` (${k} ${JSON.stringify(v.const)})`
  return ''
}

function walk(node: Json, path: string, out: string[]): void {
  const any = (node.anyOf ?? node.oneOf) as Json[] | undefined
  if (any) {
    for (const v of any) if (v.type === 'object' || v.type === 'array') walk(v, v.properties ? `${path}${variantOf(v)}` : path, out)
    return
  }
  if (node.type === 'array') {
    if (node.items) walk(node.items as Json, `${path}[]`, out)
    return
  }
  if (node.type !== 'object') return
  const required = new Set((node.required ?? []) as string[])
  for (const [key, child] of Object.entries((node.properties ?? {}) as Record<string, Json>)) {
    const at = path ? `${path}.${key}` : key
    out.push(`${at}: ${typeWords(child)}, ${required.has(key) ? 'required' : 'optional'}`)
    walk(child, at, out)
  }
  // A map (nets, netClasses, a part's pins): any key, each value of one kind.
  if (node.additionalProperties && typeof node.additionalProperties === 'object') {
    const child = node.additionalProperties as Json
    out.push(`${path}.<name>: ${typeWords(child)}`)
    walk(child, `${path}.<name>`, out)
  }
}

let fields: string[] | undefined

/**
 * Every field of a board file, one line each, made from the schema itself (so it cannot fall
 * behind it): its path (`[]` an item of a list, `<name>` a key of a map, a union's variant in
 * brackets), its value, and whether it is required when writing.
 */
export function formatFields(): string[] {
  if (!fields) {
    fields = []
    walk(z.toJSONSchema(boardFileSchema, { io: 'input' }) as Json, '', fields)
  }
  return fields
}

/** The answer of `GET /api/format` (without the JSON Schema, which the route adds when asked). */
export function formatAnswer() {
  return {
    format: 'wirebender/1' as const,
    reference: FORMAT_REFERENCE,
    fields: formatFields(),
    example: FORMAT_EXAMPLE,
    exampleNotes: EXAMPLE_NOTES,
    advisory: ADVISORY
  }
}
