<script setup lang="ts">
import { RETURN_KEY, returnPath } from '~/utils/boardView'
import { homeStep, showsExplore, viewerNow } from '~/utils/nav'

// `/` sends a signed-in user (or local mode) on: back to the page a sign-in started from,
// else the boards. Signed out in public mode: a short intro with the sign-in buttons.
// In the app's frame like every page but the editor: a signed-in visitor only passes through
// (`Loading…`, in their own sidebar).
definePageMeta({ layout: 'dashboard' })
const { me, failed: meFailed, load: loadMe } = useMe()
const serverMode = useServerMode()
const serverViewer = useServerViewer()
const serverExplore = useServerExplore()
/**
 * Public mode, nobody signed in: the intro. Known from the first HTML: the frame stated who
 * the server drew the page for (app/layouts/dashboard.vue), so a guest and a crawler are sent
 * the intro itself, not `Loading…`. The sign-in buttons join it once `/api/me` names the providers.
 */
const signedOut = computed(() => (me.value?.mode ?? serverMode.value) === 'public' && viewerNow(me.value, serverViewer.value) === 'guest')
const explore = computed(() => showsExplore(me.value, serverExplore.value))

onMounted(async () => {
  const now = await loadMe()
  if (!now) return
  let stored: string | null = null
  try {
    stored = sessionStorage.getItem(RETURN_KEY)
  } catch {
    // No storage: go to the boards.
  }
  // Signed out, the stored return path stays: the sign-in that follows still needs it.
  const { to, clearStored } = homeStep(now, returnPath(stored))
  if (clearStored) {
    try {
      sessionStorage.removeItem(RETURN_KEY)
    } catch {
      // No storage: nothing to clear.
    }
  }
  if (to) await navigateTo(to, { replace: true })
})
</script>

<template>
  <FramePage id="home">
    <div>
      <p
        v-if="!me && meFailed"
        class="text-sm text-error"
      >
        Cannot reach the WireBender server.
      </p>
      <p
        v-else-if="!signedOut"
        class="text-sm text-muted"
      >
        Loading…
      </p>

      <section
        v-else
        class="flex w-full flex-col gap-4"
      >
        <h1 class="text-lg font-semibold">
          Lay out stripboard and perfboard circuits, check them, and share them.
        </h1>
        <p class="text-sm text-muted">
          Sign in to keep your boards here, edit them from any device, and share a link with
          others. Someone sent you a link? Open it: you don't need an account to look.
        </p>
        <SignInButtons
          v-if="me"
          :providers="me.providers"
        />
        <p
          v-if="explore"
          class="text-sm text-muted"
        >
          Just looking?
          <NuxtLink
            to="/explore"
            class="text-primary underline"
          >
            Explore boards people have shared
          </NuxtLink>
        </p>
      </section>
    </div>
  </FramePage>
</template>
