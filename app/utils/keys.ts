// The keyboard: which key picks which tool, and the line of keys under the 2D canvas. One table
// for both, so the line cannot name a key the handler (app/composables/useTools.ts) does not
// take, or leave one out. Pure.
import type { Tool } from './boardView'

/** The key that picks each tool, in the order of the Edit tab. */
export const TOOL_KEYS: Record<string, Tool> = { h: 'navigate', i: 'inspect', p: 'pencil', e: 'erase', j: 'joint', m: 'move', a: 'place', c: 'cut', b: 'block' }

/** What kind of board is open, as far as the tools mind. */
export interface BoardKind { breadboard?: boolean, stripboard?: boolean }

/** A breadboard has no solder: no Joint tool. Only a stripboard has strips to cut. */
export function toolOnBoard(tool: Tool, kind: BoardKind): boolean {
  if (tool === 'joint') return !kind.breadboard
  if (tool === 'cut') return !!kind.stripboard
  return true
}

/** The tool keys that work on this board, as the line shows them: `I P E J M A C B` (H is named apart). */
export function toolLetters(kind: BoardKind): string[] {
  return Object.entries(TOOL_KEYS).filter(([, t]) => t !== 'navigate' && toolOnBoard(t, kind)).map(([k]) => k.toUpperCase())
}

/**
 * The keys, under the 2D canvas. Someone who may only view gets the keys that look: pan, zoom,
 * the framings, 3D and the side panel. A breadboard is drawn from the top only: F has no bottom
 * to go to.
 */
export function keysLine(o: BoardKind & { viewOnly?: boolean }): string {
  const look = [
    'scroll: zoom',
    'drag, right-drag or Space+drag: pan',
    ...(o.breadboard ? ['0: fit the board'] : ['F: frame top/bottom', '0: fit both']),
    '+ −: zoom',
    '3: 3D view',
    '[: side panel'
  ]
  if (o.viewOnly) return look.join(' · ')
  return [
    'H: navigate (drag pans)',
    `${toolLetters(o).join(' ')}: tools`,
    'M then click: pick up, R ← →: rotate, Tab: bend, Esc: put back',
    'A: place, X: flip',
    'Ctrl/Cmd+Z: undo',
    'Esc: end trail',
    ...look
  ].join(' · ')
}
