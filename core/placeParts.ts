// The Place tool's edits and the part card's: add a part from the library, delete one, change
// its ref, value or label. A placement is refused for what a move is refused for
// (`placementReason` in ./move), so the Place copy and the Move copy turn red alike.
import { FOOTPRINTS } from './footprints'
import { parseHole, type Hole } from './holes'
import { placementReason, type MoveResult } from './move'
import type { BoardFile, Part } from './schema'

export type PartEdit = { ok: true, board: BoardFile } | { ok: false, reason: string }

const fail = (reason: string): PartEdit => ({ ok: false, reason })

/** Refs are `<letters><number>`; the lowest number not used with this prefix ("R1, R2, R4" → "R3"). */
export function nextRef(board: BoardFile, prefix: string): string {
  const used = new Set(board.parts.map(p => p.ref))
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`
}

/** A ref the format and leg folds (`<ref>.<pin>`) can carry: non-empty, no dot, no spaces. */
function refProblem(ref: string): string | null {
  if (!ref.trim()) return 'A part needs a ref.'
  if (/[.\s]/.test(ref)) return `A ref can't contain a dot or a space ("${ref}").`
  return null
}

/** The part as Place makes it: every footprint pin unassigned (null), unless `part.pins` says otherwise. */
export function newPart(part: Omit<Part, 'pins'> & { pins?: Part['pins'] }): Part {
  const fp = FOOTPRINTS[part.footprint]
  const pins: Part['pins'] = Object.fromEntries((fp?.pins ?? []).map(p => [p.name, null]))
  return { ...part, pins: { ...pins, ...part.pins } }
}

/** Lead b's hole: `to`, or the footprint's shortest span along the row. */
function leadB(part: Part, a: Hole, minSpan: number): Hole {
  return part.to !== undefined ? parseHole(part.to) : { col: a.col + minSpan, row: a.row }
}

/**
 * The board with `part` added. As a move's result: `board` is the board with the part on it
 * (the copy drawn), `reason` says why it can't be placed there; apply only when it is null.
 * A part with a hole that has no name (left of column 1, above row A) can't be written: the
 * board comes back unchanged with the reason.
 */
export function addPart(board: BoardFile, part: Part): MoveResult {
  const fp = FOOTPRINTS[part.footprint]
  if (!fp) return { board, reason: `No footprint "${part.footprint}".` }
  const bad = refProblem(part.ref)
  if (bad) return { board, reason: bad }
  if (board.parts.some(p => p.ref === part.ref)) return { board, reason: `There is already a ${part.ref}.` }
  const a = parseHole(part.at)
  if (fp.twoLead) {
    const b = leadB(part, a, fp.twoLead.minSpan)
    if (a.col !== b.col && a.row !== b.row) return { board, reason: `${part.ref}'s leads must be on one row or one column.` }
    const span = Math.abs(b.col - a.col) + Math.abs(b.row - a.row)
    const { minSpan, maxSpan } = fp.twoLead
    if (span < minSpan || span > maxSpan) {
      const range = minSpan === maxSpan ? `${minSpan}` : `${minSpan} to ${maxSpan}`
      return { board, reason: `${fp.name} leads are ${range} holes apart.` }
    }
  }
  const next: BoardFile = { ...board, parts: [...board.parts, part] }
  return { board: next, reason: placementReason(next, part.ref, new Set()) }
}

/** The board without the part and its leg folds. The wiring at its holes stays. */
export function deletePart(board: BoardFile, ref: string): PartEdit {
  if (!board.parts.some(p => p.ref === ref)) return fail(`No part ${ref}.`)
  const prefix = `${ref}.`
  return {
    ok: true,
    board: {
      ...board,
      parts: board.parts.filter(p => p.ref !== ref),
      legFolds: board.legFolds.filter(f => !f.lead.startsWith(prefix))
    }
  }
}

export interface PartFields { ref?: string, value?: string, label?: string }

/**
 * The board with the part's ref, value or label changed. A new ref must be free; the part's
 * leg folds follow it. An empty value or label (after trimming) removes it. Nothing changed:
 * the same board object, so no undo step.
 */
export function editPart(board: BoardFile, ref: string, fields: PartFields): PartEdit {
  const idx = board.parts.findIndex(p => p.ref === ref)
  if (idx < 0) return fail(`No part ${ref}.`)
  const old = board.parts[idx]!
  const newRef = fields.ref !== undefined ? fields.ref.trim() : ref
  if (newRef !== ref) {
    const bad = refProblem(newRef)
    if (bad) return fail(bad)
    if (board.parts.some(p => p.ref === newRef)) return fail(`There is already a ${newRef}.`)
  }
  const { value, label, ...rest } = old
  /** The field's new text, trimmed: undefined (left out of the part) when empty. */
  const set = (now: string | undefined, typed: string | undefined) => (typed === undefined ? now : typed.trim() || undefined)
  const v = set(value, fields.value)
  const l = set(label, fields.label)
  const part: Part = { ...rest, ref: newRef, ...(v !== undefined ? { value: v } : {}), ...(l !== undefined ? { label: l } : {}) }
  if (part.ref === old.ref && part.value === old.value && part.label === old.label) return { ok: true, board }
  const prefix = `${ref}.`
  return {
    ok: true,
    board: {
      ...board,
      parts: board.parts.map((p, i) => (i === idx ? part : p)),
      legFolds: newRef === ref
        ? board.legFolds
        : board.legFolds.map(f => (f.lead.startsWith(prefix) ? { ...f, lead: `${newRef}.${f.lead.slice(prefix.length)}` } : f))
    }
  }
}

/**
 * Lead b of a two-lead part being placed: from `a` toward `pointer`, along the row or column it
 * is nearer, clamped to the span. It may be a hole with no name (past the top or left edge).
 */
export function leadBToward(a: Hole, pointer: Hole, span: { minSpan: number, maxSpan: number }): Hole {
  const dc = pointer.col - a.col
  const dr = pointer.row - a.row
  const alongRow = Math.abs(dc) >= Math.abs(dr)
  const d = alongRow ? dc : dr
  const sign = d < 0 ? -1 : 1
  const n = Math.min(span.maxSpan, Math.max(span.minSpan, Math.abs(d)))
  return alongRow ? { col: a.col + sign * n, row: a.row } : { col: a.col, row: a.row + sign * n }
}
