<script setup lang="ts">
import { RETURN_KEY, returnEntry, returnPath } from '~/utils/boardView'
import { needsLogin, signInError, suspendedContact } from '~/utils/nav'

// Public mode, signed out: the sign-in buttons. Signed in, or local mode, there is nothing
// to sign in to: on to the boards. A board page's stored return path stays for `/` to use.
definePageMeta({ layout: 'dashboard' })
useHead({ title: 'Sign in · WireBender' })

const route = useRoute()
const code = computed(() => typeof route.query.error === 'string' ? route.query.error : null)
const error = computed(() => signInError(code.value))

const { me, failed, load } = useMe()
// A suspended account is told how to reach whoever runs this server, if the server names an address.
const contact = computed(() => suspendedContact(code.value, me.value?.contactEmail))
onMounted(async () => {
  // Sent here by the server from a dashboard page (`?next=`): come back to it after signing in.
  const next = typeof route.query.next === 'string' ? route.query.next : null
  if (next) {
    try {
      const entry = returnEntry(next)
      if (returnPath(entry)) sessionStorage.setItem(RETURN_KEY, entry)
    } catch {
      // No storage (a private window): the user lands on the board list after signing in.
    }
  }
  const now = await load()
  if (now && !needsLogin(now)) await navigateTo('/', { replace: true })
})
</script>

<template>
  <FramePage
    id="login"
    name="Sign in"
  >
    <div class="flex flex-col gap-4">
      <h1 class="text-lg font-semibold">
        Sign in
      </h1>
      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="error"
      >
        <template
          v-if="contact"
          #description
        >
          {{ contact.text }}
          <a
            :href="contact.href"
            class="underline"
          >{{ contact.address }}</a>.
        </template>
      </UAlert>
      <p
        v-if="!me && failed"
        class="text-sm text-error"
      >
        Cannot reach the WireBender server.
      </p>
      <p
        v-else-if="!me || !needsLogin(me)"
        class="text-sm text-muted"
      >
        Loading…
      </p>
      <SignInButtons
        v-else
        :providers="me.providers"
      />
      <p
        v-if="me?.explore"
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
    </div>
  </FramePage>
</template>
