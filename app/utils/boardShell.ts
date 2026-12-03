// What the board page (app/pages/b/[id].vue) shows around the board, decided from what is known
// of the asker: nothing of the editor until the board's role is read, a plain page for a board
// that is not there, and for someone who may only view, no editing things. Pure.
import type { PanelTab } from './sidePanel'

/**
 * - `missing`, `no-access`: a plain page, a sentence and a link away. Never the editor's frame.
 * - `password`: the link's password prompt.
 * - `loading`: the role is not read yet. The server's summary of a shared board shows; no tools,
 *   no buttons (they would be the owner's, and the asker may be anyone).
 * - `board`: the role is known; `shellTabs` and the page's `viewOnly` decide the rest.
 */
export type Shell = 'missing' | 'no-access' | 'password' | 'loading' | 'board'

export interface ShellFacts {
  /** The live board's answers (useLiveBoard). */
  missing: boolean
  noAccess: boolean
  needsPassword: boolean
  /** GET /api/boards/:key has answered with the role. */
  hasMeta: boolean
  /** What the server said with the page (shared/boardPage.ts), if it rendered it: `missing` is known before any script runs. */
  serverKind: 'shared' | 'locked' | 'named' | 'missing' | null
}

export function boardShell(f: ShellFacts): Shell {
  if (f.noAccess) return 'no-access'
  if (f.missing) return 'missing'
  if (f.needsPassword) return 'password'
  if (f.hasMeta) return 'board'
  // The server answered 404 with this page: say so at once, not after a "Loading board…".
  return f.serverKind === 'missing' ? 'missing' : 'loading'
}

/** The plain pages: no board, so nothing of the editor. */
export const isPlain = (s: Shell): boolean => s === 'missing' || s === 'no-access'

/**
 * Side panel tabs left off the rail. Sharing is the owner's (in public mode). Edit is tools,
 * undo and the part card's fields: not for the view role (an edit link keeps it).
 */
export function hiddenTabs(o: { canShare: boolean, viewOnly: boolean }): PanelTab[] {
  return [...(o.canShare ? [] : ['sharing' as const]), ...(o.viewOnly ? ['edit' as const] : [])]
}
