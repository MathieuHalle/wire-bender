// The title over each side of the board on the 2D canvas, and a short one for a frame too narrow
// for it (browser test, 2026-12-02: "Bottom (solder side, mirrored lef…" at 768 px). Pure.
import type { Mirror } from '~core/sideView'
import type { Side } from '~core/schema'

export function sideTitle(side: Side, bottomMirror: Mirror): { title: string, short: string } {
  if (side === 'top') return { title: 'Top (parts side)', short: 'Top' }
  if (bottomMirror === 'none') return { title: 'Bottom (solder side, seen through the board)', short: 'Bottom, seen through' }
  const way = bottomMirror === 'tb' ? 'top↔bottom' : 'left↔right'
  return { title: `Bottom (solder side, mirrored ${way}: seen from below)`, short: `Bottom, mirrored ${way}` }
}
