// The mode the server stated with the page it rendered (`local` or `public`), kept in the
// page's payload: known in the browser before, and whether or not, `/api/me` loads. Set on
// the server by app/plugins/serverMode.ts from what the access middleware left on the
// request; null only if no page of this server was rendered for this tab.
export type ServerMode = 'local' | 'public'

export function useServerMode() {
  return useState<ServerMode | null>('server-mode', () => null)
}
