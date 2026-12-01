// What an API write must get right beyond `parseBoard` (spec 2026-12-01 connector friction):
// details the reader accepts in silence and then drops, which is how an assistant loses a
// connection without knowing. `parseBoard` itself stays as lenient as it was, so a board
// stored before these rules still opens, edits live, restores and imports from a bundle.
// Pure: no Node or DOM.
import { FOOTPRINTS, placePart } from './footprints'
import type { BoardFile } from './schema'

export interface WriteProblem {
  /** Stable for one detail of one part or net, whatever its index: a stored board's problems are told from new ones by it. */
  key: string
  /** As a `parseBoard` error: the path, then what is wrong and what is allowed. */
  message: string
}

const list = (names: string[]): string => names.join(', ')

/**
 * The problems of a board that parses: a pin name (in `pins` or `roles`) its footprint does not
 * have, a footprint pin left out of `pins`, a pin that lands outside the hole grid, and a net
 * class (on a net or in a rule) that `netClasses` does not hold.
 */
export function writeProblems(board: BoardFile): WriteProblem[] {
  const out: WriteProblem[] = []
  const { cols, rows } = board.board
  board.parts.forEach((part, i) => {
    const fp = FOOTPRINTS[part.footprint]
    if (!fp) return // parseBoard refuses it
    const who = `${part.ref} (${part.footprint})`
    const id = `${part.ref}|${part.footprint}`
    const names = fp.pins.map(p => p.name)
    for (const name of Object.keys(part.pins)) {
      if (names.includes(name)) continue
      out.push({ key: `pin|${id}|${name}`, message: `parts[${i}].pins: "${name}" is not a pin of ${who}. Its pins are ${list(names)}.` })
    }
    const missing = names.filter(n => !Object.hasOwn(part.pins, n))
    if (missing.length)
      out.push({
        key: `missing|${id}|${missing.join(',')}`,
        message: `parts[${i}].pins: ${who} leaves out ${missing.length === 1 ? 'pin' : 'pins'} ${list(missing)}. Name every pin; use null for a pin that connects to nothing.`
      })
    for (const name of Object.keys(part.roles ?? {})) {
      if (names.includes(name)) continue
      out.push({ key: `role|${id}|${name}`, message: `parts[${i}].roles: "${name}" is not a pin of ${who}. Its pins are ${list(names)}.` })
    }
    const where = fp.twoLead ? `at ${part.at}` : `at ${part.at}, rotation ${part.rotation}${part.flip ? ', flipped' : ''}`
    for (const pin of placePart(part).pins) {
      const { col, row } = pin.hole
      if (col >= 1 && col <= cols && row >= 1 && row <= rows) continue
      const off = col < 1 || col > cols ? `column ${col}` : `row ${row}`
      out.push({
        key: `off|${id}|${pin.name}|${part.at}|${part.to ?? ''}|${part.rotation}|${part.flip ? 1 : 0}`,
        message: `parts[${i}]: pin ${pin.name} of ${part.ref} (${part.footprint} ${where}) lands on ${off}, outside the ${cols} x ${rows} board (columns 1 to ${cols}, rows 1 to ${rows}).`
      })
    }
  })
  const classes = Object.keys(board.netClasses)
  const known = classes.length ? `netClasses has ${list(classes)}` : 'netClasses is empty: add the class there'
  for (const [net, v] of Object.entries(board.nets)) {
    if (v.class === undefined || Object.hasOwn(board.netClasses, v.class)) continue
    out.push({ key: `netClass|${net}|${v.class}`, message: `nets.${net}.class: "${v.class}" is not in netClasses (${known}).` })
  }
  const ruleClass = (path: string, kind: string, cls: string) => {
    if (Object.hasOwn(board.netClasses, cls)) return
    out.push({ key: `ruleClass|${kind}|${cls}`, message: `${path}: "${cls}" is not in netClasses (${known}).` })
  }
  board.rules.keepAway.forEach((r, i) => {
    ruleClass(`rules.keepAway[${i}].a`, 'keepAway', r.a)
    ruleClass(`rules.keepAway[${i}].b`, 'keepAway', r.b)
  })
  board.rules.adjacency.forEach((r, i) => r.classes.forEach((c, j) => ruleClass(`rules.adjacency[${i}].classes[${j}]`, 'adjacency', c)))
  return out
}

/**
 * A write over a stored board: the problems the write introduces (`refused`), and those the
 * stored board already has (`kept`), which are let through so nobody is locked out of a board
 * made before the rules. `before` is absent for a new board: every problem is refused.
 */
export function judgeWrite(next: BoardFile, before?: BoardFile): { refused: string[], kept: string[] } {
  const problems = writeProblems(next)
  if (!problems.length) return { refused: [], kept: [] }
  const had = new Set(before ? writeProblems(before).map(p => p.key) : [])
  return {
    refused: problems.filter(p => !had.has(p.key)).map(p => p.message),
    kept: problems.filter(p => had.has(p.key)).map(p => p.message)
  }
}
