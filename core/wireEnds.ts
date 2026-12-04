// Where a wire may go on a soldered board: one rule for the Pencil (`core/edit.ts`) and the Move
// tool (`core/move.ts`), and it is the check's own: the tools refuse exactly what the check
// calls an error for the wire. "Two in one hole": a hole takes one leg or one wire end. And
// "under a body" of a part that sits flat on the board (a terminal block, a relay, a header):
// there is no room for a wire under it.
//
// Everything else about where a link ends or runs is the check's to report, never a tool's to
// refuse: an end in a cut hole (`onCut`, a warning), a wire under a part that stands clear of
// the board (`underBody`, a warning: a chip, a part on two leads), a link that joins nothing new
// (`idleLink`), an end soldered to nothing (`looseEnd`).
//
// A breadboard's jumpers are not held to this by the tools (as before); the check says it there.
import type { BoardFile } from './schema'
import { holeKey, holeName, parseHole, type Hole } from './holes'
import { placePart, type Footprint } from './footprints'
import { stripIndex } from './strips'

/**
 * A part an insulated wire can pass under, or end under: a DIP chip (in a socket, or one could
 * be put under it) and a part on two leads (raised on them). Every other body sits flat on the
 * board. The check's `underBody` is a warning under these and an error under the rest.
 */
export const standsClear = (fp: Footprint): boolean => !!fp.dip || !!fp.twoLead

/** The part that sits flat on the board over `hole` (its ref); null when none does. */
export function flatBodyOver(board: BoardFile, hole: Hole): string | null {
  const k = holeKey(hole)
  for (const p of board.parts) {
    const pp = placePart(p)
    if (!standsClear(pp.fp) && pp.bodyHoles.some(x => holeKey(x) === k)) return p.ref
  }
  return null
}

/** Why no wire may lie or end at `hole`: a part sits flat on the board over it. Null on a breadboard. */
export function underFlatBody(board: BoardFile, hole: Hole): string | null {
  if (board.board.type === 'breadboard') return null
  const ref = flatBodyOver(board, hole)
  return ref ? `Hole ${holeName(hole)} is under ${ref}, which sits flat on the board: a wire has no room there. Go round ${ref}.` : null
}

/**
 * Why no end of wire `own` (null: a wire not on the board yet) may go in `hole`: it holds a
 * part's leg, or the end of another wire. Null when it may, and always on a breadboard.
 */
export function wireEndRefusal(board: BoardFile, hole: Hole, own: string | null): string | null {
  if (board.board.type === 'breadboard') return null
  const name = holeName(hole)
  const k = holeKey(hole)
  const beside = stripIndex(board.board).size
    ? 'use another hole on the same strip'
    : 'use a free hole next to it and join the two with a trail on the bottom'
  for (const p of board.parts) {
    const pin = placePart(p).pins.find(x => holeKey(x.hole) === k)
    if (pin) return `Hole ${name} holds ${p.ref}.${pin.name}: a wire end needs a hole of its own (${beside}).`
  }
  const other = board.wires.find((w) => {
    if (w.id === own) return false
    return [w.points[0]!, w.points[w.points.length - 1]!].some(n => holeKey(parseHole(n)) === k)
  })
  return other ? `Hole ${name} holds an end of wire ${other.id}: a wire end needs a hole of its own (${beside}).` : null
}
