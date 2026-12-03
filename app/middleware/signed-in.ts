import { dashboardPage } from '#shared/dashboard'
import { RETURN_KEY, returnEntry } from '~/utils/boardView'
import { WAIT, dashboardStep } from '~/utils/nav'

// Dashboard pages need a sign-in in public mode. The server decides for a page load: it
// never renders one of these pages for a browser with no session (server/middleware/access.ts).
// This is the same rule (shared/dashboard.ts) for a link followed inside the app, which never
// reaches the server as a page: remember where to come back to, then /login. `me` is waited
// for before anything is decided. If it cannot be loaded: public mode counts as signed out;
// local mode (the mode the server stated with the page, app/plugins/serverMode.ts) stays on
// the page, since it has no sign-in. Client only; never applied to /b/*.
async function checkSignedIn(path: string, rendered: boolean) {
  const me = await useMe().load()
  const to = dashboardStep(path, me, { failed: !me, mode: useServerMode().value, rendered })
  if (!to || to === WAIT) return
  if (to.startsWith('/login')) {
    try {
      // The page's normal path: `/Boards/` comes back as `/boards`.
      sessionStorage.setItem(RETURN_KEY, returnEntry(dashboardPage(path) ?? path))
    } catch {
      // No storage (a private window): the user lands on the board list after signing in.
    }
  }
  return navigateTo(to, { replace: true })
}

export default defineNuxtRouteMiddleware((to) => {
  if (import.meta.server) return
  const nuxtApp = useNuxtApp()
  // Loading `me` before hydration would make the client render differ from the server's:
  // wait until the page is hydrated, then check. The server let this request in already.
  if (nuxtApp.isHydrating && nuxtApp.payload.serverRendered) {
    const path = to.path
    onNuxtReady(() => void checkSignedIn(path, true))
    return
  }
  return checkSignedIn(to.path, false)
})
