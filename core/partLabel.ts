// A part's label on a drawing of the board: its reference, and its value where there is room.
// The rules the preview picture (export/previewSvg.ts) and the 2D editor share: which values are
// short enough to sit on a board, and the order of the layouts tried inside a body. The preview
// measures with its font's own widths and also looks beside the body; the editor estimates and
// stays inside (a live canvas has trails and wires around every part). Pure.

/** A value longer than this is left to the parts list (the preview) or the part's card (the editor). */
export const VALUE_LABEL_MAX = 10

/** A value without what it says in brackets: `10k (pull-up)` is `10k`. */
export function beforeBracket(value: string): string {
  const bracket = value.indexOf('(')
  return (bracket < 0 ? value : value.slice(0, bracket)).trim()
}

/** A part's value as a label: without its brackets; '' when there is none or it is too long. */
export function labelValue(value: string | undefined): string {
  const v = beforeBracket(value ?? '')
  return [...v].length <= VALUE_LABEL_MAX ? v : ''
}

/** One line of a label: the reference, the value, or both side by side. */
export interface LabelLine { ref?: string, value?: string }

export const lineText = (l: LabelLine): string => [l.ref, l.value].filter(Boolean).join(' ')

/** The width of a character of the editor's label text, in em: an estimate, on the wide side (semi-bold sans). */
export const LABEL_CHAR_EM = 0.62
/** The height of a line, in em. */
export const LABEL_LINE_EM = 1.1
/** The smallest text a value is shrunk to, in drawing mm: below it the value is left out. */
export const LABEL_MIN_FONT = 0.8
/** How far the text may shrink to make the value fit. */
const SHRINK = [1, 0.85, 0.7]

/** The box a label inside a body may fill: inscribed in a round body, a little inside a rectangle (as the preview does). */
export function labelRoom(body: { w: number, h: number }, round: boolean): { w: number, h: number } {
  return round ? { w: body.w * 0.84, h: body.h * 0.6 } : { w: body.w - 0.5, h: body.h - 0.5 }
}

/**
 * The label drawn on a part in the 2D editor. The reference always, at `font`. The value with it
 * when it fits inside the body's `room`: under the reference first, then beside it, each at the
 * full size and then shrunk, never under `LABEL_MIN_FONT`. A small part keeps its reference alone.
 */
export function fitPartLabel(
  part: { ref: string, value?: string }, room: { w: number, h: number }, font: number
): { lines: LabelLine[], font: number } {
  const alone = { lines: [{ ref: part.ref }], font }
  const value = labelValue(part.value)
  if (!value) return alone
  const layouts: LabelLine[][] = [[{ ref: part.ref }, { value }], [{ ref: part.ref, value }]]
  for (const lines of layouts)
    for (const k of SHRINK) {
      const f = font * k
      if (f < LABEL_MIN_FONT) break
      const w = Math.max(...lines.map(l => [...lineText(l)].length)) * LABEL_CHAR_EM * f
      const h = lines.length * LABEL_LINE_EM * f
      if (w <= room.w && h <= room.h) return { lines, font: f }
    }
  return alone
}
