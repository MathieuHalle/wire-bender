// What the Pencil draws, said in words: the Edit tab's help under the tools, and the line under
// the canvas (before the first click and while drawing). It follows `pencilClick` in core/edit.ts:
// a breadboard gets jumpers; a side with pads gets a bare trail; the parts side of a one-sided
// board (a stripboard, a one-sided perfboard) has no pads and gets a wire link. Pure.
import type { BoardFile } from '~core/schema'
import type { Drawing } from '~core/edit'
import { isStripboard } from '~core/strips'

export type PencilBoard = 'breadboard' | 'stripboard' | 'one-sided' | 'two-sided'

export function pencilBoard(b: BoardFile['board']): PencilBoard {
  if (b.type === 'breadboard') return 'breadboard'
  if (isStripboard(b)) return 'stripboard'
  return b.type
}

const HOW = 'Click a hole to start, then holes along a row or a column; click the last hole again or press Esc to end.'

/** The Edit tab's help while the Pencil is picked: one line per thing it can draw on this board, then how. */
export function pencilHelp(kind: PencilBoard): { lines: string[], how: string } {
  switch (kind) {
    case 'breadboard':
      return { lines: ['Draws a jumper: a wire whose two ends plug into holes.'], how: HOW }
    case 'stripboard':
      return {
        lines: [
          'Top (parts side): a wire link. An insulated wire from one strip to another, its ends through two free holes and soldered to the strips underneath.',
          'Bottom (solder side): a bare trail soldered across the strips. Less usual: it joins every strip it is soldered to.'
        ],
        how: HOW
      }
    case 'one-sided':
      return {
        lines: [
          'Top (parts side): a wire link. An insulated wire, its ends through two free holes and soldered underneath. This board has no pads on the top, so no trail goes there.',
          'Bottom (solder side): a bare trail, soldered at its joints.'
        ],
        how: HOW
      }
    default:
      return { lines: ['Draws a bare trail on the side you click, top or bottom: this board has pads on both.'], how: HOW }
  }
}

/** The line under the canvas while the Pencil is picked and nothing is being drawn yet. */
export function pencilLine(kind: PencilBoard): string {
  switch (kind) {
    case 'breadboard': return 'Jumper: click a hole to start a jumper'
    case 'stripboard': return 'Pencil: on the top a click starts a wire link (ends through the holes, soldered to the strips); on the bottom, a bare trail across the strips'
    case 'one-sided': return 'Pencil: on the top a click starts a wire link (ends through the holes, soldered underneath); on the bottom, a bare trail'
    default: return 'Pencil: a click starts a bare trail on the side you click'
  }
}

/** The line under the canvas while drawing. A wire has no id until its second hole. */
export function drawingLine(kind: PencilBoard, d: Drawing): string {
  const end = 'click the last hole again or press Esc to end'
  if (!d.jumper) return `Drawing ${d.trailId} on ${d.side}: ${end}`
  if (kind === 'breadboard') return `Drawing jumper ${d.trailId}: ${end}`
  return d.start
    ? `Drawing a wire link from ${d.start} on top: click the hole where its other end goes (same row or column)`
    : `Drawing wire link ${d.trailId} on top: click another hole to add a corner; ${end}`
}
