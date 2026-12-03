// The mode the server stated with the page it rendered (`local` or `public`), kept in the
// page's payload: known in the browser before, and whether or not, `/api/me` loads. Set on
// the server by app/plugins/serverMode.ts from what the access middleware left on the
// request; null only if no page of this server was rendered for this tab.
import type { Viewer } from '#shared/dashboard'

export type ServerMode = 'local' | 'public'

export function useServerMode() {
  return useState<ServerMode | null>('server-mode', () => null)
}

/**
 * Who the server drew the page for (shared/dashboard.ts `statedViewer`), from the session it
 * read before rendering: the sidebar in the first HTML is that person's or a guest's, and
 * the browser hydrates the same one before `/api/me` loads. Null only if no page of this
 * server was rendered for this tab.
 */
export function useServerViewer() {
  return useState<Viewer | null>('server-viewer', () => null)
}

/** Whether the server has the public browse page, as it stated with the page it rendered; null when unknown. */
export function useServerExplore() {
  return useState<boolean | null>('server-explore', () => null)
}
