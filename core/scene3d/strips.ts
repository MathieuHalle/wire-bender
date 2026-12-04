// Strips in the 3D scene: a stripboard's copper bands on the bottom, and a breadboard's print on
// its top (the channel, the red and blue rail lines). Pure: no Node, DOM or three.js.
import { parseHole } from '../holes'
import type { BoardFile } from '../schema'
import { stripSegments } from '../strips'
import { BOARD_BOTTOM_Y, COLORS, COPPER_THICKNESS_MM } from './dims'
import type { Prim, Tag, XZ } from './types'

const BOARD_TAG: Tag = { kind: 'board', id: 'board' }
/** Print and stripes sit this far over the top surface, so they don't z-fight with it. */
const PRINT_Y = 0.02

/** Copper bands under a stripboard's holes, on the bottom: one per piece of strip between cuts. */
export function stripBandPrims(board: BoardFile): Prim[] {
  if (board.board.type === 'breadboard') return []
  const p = board.board.pitchMm
  const w = p * 0.84
  return stripSegments(board.board, board.cuts).map((s) => {
    const a = s.holes[0]!
    const b = s.holes[s.holes.length - 1]!
    const x0 = (Math.min(a.col, b.col) - 1) * p
    const x1 = (Math.max(a.col, b.col) - 1) * p
    const z0 = (Math.min(a.row, b.row) - 1) * p
    const z1 = (Math.max(a.row, b.row) - 1) * p
    return {
      kind: 'box', center: [(x0 + x1) / 2, BOARD_BOTTOM_Y - COPPER_THICKNESS_MM / 2, (z0 + z1) / 2],
      size: [x1 - x0 + w, COPPER_THICKNESS_MM, z1 - z0 + w], color: COLORS.copper, metal: true,
      tag: { kind: 'board', id: 'board', label: `strip ${s.id.replace('-', '–')}` }
    } satisfies Prim
  })
}

/**
 * The holes in a stripboard's copper bands (`Scene3D.stripHoles`): every drilled hole of every
 * piece of strip (so none at a cut, at a `skip` hole or under an opening), less the ones a
 * solder joint under the board sits on (`prims`: the scene's cones facing down). None on a
 * breadboard (its strips are clips inside it, not drawn) or a board without strips.
 */
export function stripHolePositions(board: BoardFile, prims: Prim[]): XZ[] {
  if (board.board.type === 'breadboard' || !board.board.strips?.length) return []
  const p = board.board.pitchMm
  const key = (x: number, z: number) => `${x.toFixed(3)},${z.toFixed(3)}`
  const soldered = new Set<string>()
  for (const q of prims) if (q.kind === 'cone' && q.up === -1) soldered.add(key(q.base[0], q.base[2]))
  const out: XZ[] = []
  for (const s of stripSegments(board.board, board.cuts))
    for (const h of s.holes) {
      const at = { x: (h.col - 1) * p, z: (h.row - 1) * p }
      if (!soldered.has(key(at.x, at.z))) out.push(at)
    }
  return out
}

/** A breadboard's print: the channel between rows `e` and `f`, and a line beside each rail. */
export function breadboardPrims(board: BoardFile): Prim[] {
  if (board.board.type !== 'breadboard') return []
  const { pitchMm: p, cols, rowLabels = [] } = board.board
  const out: Prim[] = []
  const x0 = -p / 2
  const x1 = (cols - 1) * p + p / 2
  const re = rowLabels.indexOf('e') + 1
  const rf = rowLabels.indexOf('f') + 1
  if (re && rf && Math.abs(re - rf) >= 2) {
    const z0 = (Math.min(re, rf) - 1) * p + p * 0.75
    const z1 = (Math.max(re, rf) - 1) * p - p * 0.75
    out.push({ kind: 'box', center: [(x0 + x1) / 2, PRINT_Y / 2, (z0 + z1) / 2], size: [x1 - x0, PRINT_Y, Math.max(z1 - z0, p * 0.4)], color: COLORS.channel, tag: BOARD_TAG })
  }
  const sign = (row: number) => (rowLabels[row - 1] === '+' || rowLabels[row - 1] === '-' ? rowLabels[row - 1] : null)
  for (const s of board.board.strips ?? []) {
    const a = parseHole(s.from)
    const b = parseHole(s.to)
    const sg = sign(a.row)
    if (a.row !== b.row || !sg) continue
    const away = sign(a.row - 1) ? 1 : sign(a.row + 1) ? -1 : a.row <= board.board.rows / 2 ? -1 : 1
    const z = (a.row - 1 + away * 0.6) * p
    const xa = (Math.min(a.col, b.col) - 1) * p - p / 2
    const xb = (Math.max(a.col, b.col) - 1) * p + p / 2
    out.push({
      kind: 'box', center: [(xa + xb) / 2, PRINT_Y, z], size: [xb - xa, PRINT_Y, 0.3],
      color: sg === '+' ? COLORS.railPlus : COLORS.railMinus, tag: BOARD_TAG
    })
  }
  return out
}
