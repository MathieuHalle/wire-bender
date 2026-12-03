// Puts what the server states with every page it renders in the page's payload
// (app/composables/useServerMode.ts): its mode, who it drew the page for (an account, a
// guest, the local user) and whether it has the public browse page.
import { statedViewer } from '#shared/dashboard'

export default defineNuxtPlugin(() => {
  if (!import.meta.server) return
  const context = useRequestEvent()?.context
  const mode = context?.mode
  if (mode !== 'local' && mode !== 'public') return
  useServerMode().value = mode
  useServerViewer().value = statedViewer(mode, context?.who as { kind: string, token?: unknown } | undefined)
  if (typeof context?.exploreOn === 'boolean') useServerExplore().value = context.exploreOn
})
