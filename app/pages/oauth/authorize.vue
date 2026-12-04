<script setup lang="ts">
import { CONNECTION_CAN, CONNECTION_CANNOT, consentPath, requestQuery } from '~/utils/consent'
import { needsLogin } from '~/utils/nav'

// The consent page (spec 2026-11-29): an assistant (Claude, ChatGPT…) sent the person here to
// approve a connection. The server decides everything (GET /api/oauth/request, POST
// /api/oauth/consent); this page shows who is asking and sends the answer. Signed out, the
// sign-in buttons come first, and the sign-in returns here.
definePageMeta({ layout: 'dashboard' })
useHead({ title: 'Connect an assistant · WireBender' })

interface Asked { client: { name: string, from: string | null }, redirectHost: string }

const route = useRoute()
const request = requestQuery(route.query)
const { me, failed, load } = useMe()

const asked = ref<Asked | null>(null)
const error = ref<string | null>(null)
const busy = ref<'connect' | 'cancel' | null>(null)
/** The host the browser is being sent back to, once the answer is in. */
const leaving = ref<string | null>(null)

function message(e: unknown): string {
  const data = (e as { data?: { errors?: unknown, error?: unknown } }).data
  return Array.isArray(data?.errors) ? data.errors.map(String).join(' ') : typeof data?.error === 'string' ? data.error : 'Cannot reach the WireBender server.'
}

function leave(to: string) {
  try {
    leaving.value = new URL(to).host
  } catch {
    leaving.value = ''
  }
  window.location.assign(to)
}

onMounted(async () => {
  const now = await load()
  if (!now || now.mode === 'local' || needsLogin(now)) return
  try {
    const r = await $fetch<Asked | { redirect: string }>('/api/oauth/request', { query: request })
    if ('redirect' in r) leave(r.redirect)
    else asked.value = r
  } catch (e) {
    error.value = message(e)
  }
})

async function answer(approve: boolean) {
  error.value = null
  busy.value = approve ? 'connect' : 'cancel'
  try {
    const r = await $fetch<{ redirect: string }>('/api/oauth/consent', { method: 'POST', body: { query: request, approve } })
    leave(r.redirect)
  } catch (e) {
    error.value = message(e)
    busy.value = null
  }
}
</script>

<template>
  <FramePage
    id="oauth-authorize"
    name="Connect an assistant"
  >
    <div class="flex flex-col gap-4">
      <h1 class="text-lg font-semibold">
        Connect an assistant
      </h1>

      <p
        v-if="!me && failed"
        class="text-sm text-error"
      >
        Cannot reach the WireBender server.
      </p>
      <p
        v-else-if="!me"
        class="text-sm text-muted"
      >
        Loading…
      </p>

      <p
        v-else-if="me.mode === 'local'"
        class="text-sm"
      >
        This WireBender runs on your own computer and has no sign-in, so there is nothing to approve here.
        An assistant on this computer can use <code>/mcp</code> directly.
      </p>

      <template v-else-if="needsLogin(me)">
        <p class="text-sm">
          An assistant is asking to work on your WireBender boards. Sign in to see which one, and to say yes or no.
        </p>
        <SignInButtons
          :providers="me.providers"
          :return-to="consentPath(request)"
        />
      </template>

      <p
        v-else-if="leaving !== null"
        class="text-sm text-muted"
      >
        Sending you back to {{ leaving || 'the assistant' }}…
      </p>

      <template v-else-if="asked">
        <p class="text-sm">
          <strong>{{ asked.client.name }}</strong>
          <template v-if="asked.client.from">
            ({{ asked.client.from }})
          </template>
          wants to work on your boards as <strong>{{ me.user?.name }}</strong>.
        </p>
        <p class="text-sm text-muted">
          The name is the assistant's own. After your answer you are sent back to
          <strong class="text-default">{{ asked.redirectHost }}</strong>: connect only if that is the assistant you came from.
        </p>
        <div class="text-sm">
          <p class="font-medium">
            It can:
          </p>
          <ul class="list-disc space-y-1 pl-5">
            <li
              v-for="line in CONNECTION_CAN"
              :key="line"
            >
              {{ line }}
            </li>
          </ul>
        </div>
        <div class="text-sm">
          <p class="font-medium">
            It cannot:
          </p>
          <ul class="list-disc space-y-1 pl-5">
            <li
              v-for="line in CONNECTION_CANNOT"
              :key="line"
            >
              {{ line }}
            </li>
          </ul>
        </div>
        <p class="text-sm text-muted">
          Its changes show in each board's history under its name, and you can undo them. Disconnect it at any time in
          Settings › Connections.
        </p>
        <div class="flex gap-2">
          <UButton
            label="Connect"
            :loading="busy === 'connect'"
            :disabled="busy !== null"
            @click="answer(true)"
          />
          <UButton
            label="Cancel"
            color="neutral"
            variant="outline"
            :loading="busy === 'cancel'"
            :disabled="busy !== null"
            @click="answer(false)"
          />
        </div>
      </template>

      <p
        v-else-if="!error"
        class="text-sm text-muted"
      >
        Loading…
      </p>

      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="error"
      />
    </div>
  </FramePage>
</template>
