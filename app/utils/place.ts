// The Place tool's copy: the part the picker chose, built where the pointer is, as addPart
// would place it. Pure, so the copy, its red state and the click all come from one call.
import { CATALOGUE_BY_ID } from '~core/catalogue'
import { FOOTPRINTS } from '~core/footprints'
import { holeName, type Hole } from '~core/holes'
import type { MoveResult, Turns } from '~core/move'
import { addPart, leadBToward, newPart, nextRef } from '~core/placeParts'
import type { BoardFile, Part } from '~core/schema'

/** What the picker chose: a catalogue entry and one of its sizes. */
export interface PlaceChoice { entry: string, footprint: string }

/** The Place tool's state while a choice is made: where the pointer is, how the part is turned, and a two-lead part's first lead once set. */
export interface Placing {
  target: Hole | null
  turns: Turns
  flip: boolean
  /** A two-lead part: lead a, set by the first click; lead b then follows the pointer. */
  leadA: Hole | null
}

export const PLACING_START: Placing = { target: null, turns: 0, flip: false, leadA: null }

/** A quarter turn's direction on the board: 0 right, 1 down, 2 left, 3 up (as rotateOffset turns). */
const DIRS: { dc: number, dr: number }[] = [{ dc: 1, dr: 0 }, { dc: 0, dr: 1 }, { dc: -1, dr: 0 }, { dc: 0, dr: -1 }]

const nameless = (h: Hole) => h.col < 1 || h.row < 1

/** The result of placing, and the ref the new part gets. */
export interface PlacePreview { result: MoveResult, ref: string, part: Part | null }

/**
 * The part the choice makes at the target, and addPart's verdict. Null with no choice or no
 * target. A lead past the top or left edge has no hole name: the board comes back unchanged
 * and the reason says so (nothing to draw).
 */
export function placePreview(board: BoardFile, choice: PlaceChoice | null, s: Placing): PlacePreview | null {
  if (!choice || !s.target) return null
  const entry = CATALOGUE_BY_ID[choice.entry]
  const fp = FOOTPRINTS[choice.footprint]
  if (!entry || !fp) return null
  const ref = nextRef(board, entry.prefix)
  const base = { ref, footprint: fp.id, ...(entry.value ? { value: entry.value } : {}) }
  let part: Part
  if (fp.twoLead) {
    const a = s.leadA ?? s.target
    const d = DIRS[s.turns]!
    const b = s.leadA
      ? leadBToward(a, s.target, fp.twoLead)
      : { col: a.col + d.dc * fp.twoLead.minSpan, row: a.row + d.dr * fp.twoLead.minSpan }
    if (nameless(b)) return { result: { board, reason: `${ref} would be off the board.` }, ref, part: null }
    part = newPart({ ...base, at: holeName(a), to: holeName(b), rotation: 0 })
  } else {
    part = newPart({ ...base, at: holeName(s.target), rotation: (s.turns * 90) as Part['rotation'], ...(s.flip ? { flip: true } : {}) })
  }
  return { result: addPart(board, part), ref, part }
}

/** The line under the canvas in the Place tool. A two-lead part says which of its two clicks is next. */
export function placeHint(choice: PlaceChoice | null, s: Placing, preview: PlacePreview | null, twoLead: boolean): string {
  if (!choice) return 'Place: pick a part in the Edit tab'
  const name = FOOTPRINTS[choice.footprint]?.name ?? choice.footprint
  if (preview?.result.reason) return s.leadA ? `${preview.result.reason} · Esc to go back to lead a` : preview.result.reason
  // The copy is put away (the pointer is off the top side), or not out yet.
  if (!s.target) return `Place ${name}: ${twoLead ? 'pick the hole for lead a on the top side' : 'pick a hole on the top side'}`
  const ref = preview?.ref ?? ''
  if (twoLead) {
    return s.leadA
      ? `Placing ${ref} (${name}): lead a is at ${holeName(s.leadA)}, click the hole for lead b to place (click 2 of 2), Esc to go back to lead a`
      : `Placing ${ref} (${name}): click the hole for lead a (click 1 of 2, lead b comes next), R to turn`
  }
  return `Placing ${ref} (${name}): click to place, R to rotate, X to flip`
}

/**
 * The picker's help under the chosen part: what placing it takes. A part with a fixed shape goes
 * down with one click; a two-lead part (a resistor, an LED, a capacitor) takes one click per
 * lead. On a touch screen (`coarse`) the copy does not follow a pointer: the first tap on a hole
 * puts the copy there and the second, on the same hole, sets it down.
 */
export function placeHelp(twoLead: boolean, coarse = false): string {
  if (twoLead) {
    return coarse
      ? 'Two leads, one after the other, on the top side: tap the hole for lead a, then tap it again (or "Lead a here"); then the same for lead b. Nothing is placed until lead b is set.'
      : 'Two clicks on the top side: the hole for lead a, then the hole for lead b. Nothing is placed until the second click; Esc goes back to lead a.'
  }
  return coarse
    ? 'Tap a hole on the top side to put the copy there, then tap it again (or "Place") to place it.'
    : 'Move the pointer over the top side and click a hole to place it. R turns it, X flips it.'
}

/** Said when a two-lead part with only lead a set is given up (another tool, Esc, another part): nothing was placed. */
export function abandonedNote(ref: string, leadA: Hole, how: 'tool' | 'esc' | 'choice'): string {
  const why = `${ref} was not placed: lead a was set at ${holeName(leadA)}, lead b never was`
  return how === 'esc' ? `${why}. Click the hole for lead a to start again.` : `${why}. A two-lead part takes two clicks.`
}
