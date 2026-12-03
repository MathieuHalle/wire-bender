// A page already open when its session ends (the account was suspended, or signed out in
// another tab) must not go on showing its buttons. Two things tell it:
// - any API call it makes: a 401 that names the reason, or "Sign in first." on a dashboard
//   page, sends it to the sign-in page (with the suspended message when that is why);
// - the window coming back into view: who is signed in is read again.
// The rules are pure (app/utils/nav.ts: apiRefusalTarget, sessionOverTarget).
import { apiRefusalTarget } from '~/utils/nav'

/** `me` is read again at most this often when the window comes back into view. */
const RECHECK_MS = 30_000

export default defineNuxtPlugin(() => {
  const { me, load } = useMe()
  const router = useRouter()
  const { recheck } = useSessionCheck()
  let leaving = false

  async function leave(to: string) {
    if (leaving) return
    leaving = true
    try {
      // The sign-in page reads `me`: it must not find the user this tab remembered.
      await load(true)
      await navigateTo(to, { replace: true })
    } finally {
      leaving = false
    }
  }

  globalThis.$fetch = globalThis.$fetch.create({
    onResponseError({ response }) {
      if (me.value?.mode === 'local') return
      const to = apiRefusalTarget(response.status, response._data, router.currentRoute.value.path)
      if (to) void leave(to)
    }
  }) as typeof globalThis.$fetch

  let checked = Date.now()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - checked < RECHECK_MS) return
    checked = Date.now()
    void recheck()
  })
})
