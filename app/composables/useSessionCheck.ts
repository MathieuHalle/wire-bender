// Reads who is signed in again while a page is open, and leaves the page when the session it
// had is over (app/utils/nav.ts: sessionOverTarget): the sign-in page, with the suspended
// message when that is why. Used when the window comes back into view and when an open board
// is taken away (app/plugins/sessionEnd.client.ts, app/pages/b/[id].vue).
import { sessionOverTarget } from '~/utils/nav'

export function useSessionCheck() {
  const { me, load } = useMe()
  const router = useRouter()

  /** Resolves to true when the page is being left. Nothing is read in local mode or signed out. */
  async function recheck(): Promise<boolean> {
    const before = me.value
    if (before?.mode !== 'public' || !before.user) return false
    const to = sessionOverTarget(before, await load(true), router.currentRoute.value.path)
    if (!to) return false
    await navigateTo(to, { replace: true })
    return true
  }

  return { recheck }
}
