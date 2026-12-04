<script setup lang="ts">
// The app's own error page, in place of the framework's: an address that is no page (404),
// or a page that could not be rendered (500). The status in plain words and a link to the
// start page; never a stack trace or a server message. A board that is not there has its own
// page (app/pages/b/[id].vue) and the API answers JSON: neither comes here.
//
// Drawn in the app's frame like every page but the editor (an error page is outside the
// layouts unless it names one: `<NuxtLayout name="dashboard">`). The sidebar is that of who
// asks: the server reads who that is for this render too (server/middleware/access.ts), and
// the layout sends the cache headers of a page that differs by viewer. If the frame itself is
// what failed, this page fails with it and the framework's plain error page is sent instead.
//
// An app that extends this one as a Nuxt layer keeps this page, or replaces it with its own
// `app/error.vue`. The button is a plain page load of `/`, whatever that app serves there.
import type { NuxtError } from '#app'
import { errorPageText, errorPageTitle } from '~/utils/errorPage'

const props = defineProps<{ error: NuxtError }>()

const status = computed(() => props.error?.statusCode)
const text = computed(() => errorPageText(status.value))
useHead({ title: () => errorPageTitle(status.value) })
</script>

<template>
  <UApp>
    <NuxtLayout name="dashboard">
      <FramePage id="error">
        <div class="flex flex-col gap-4">
          <h1 class="text-lg font-semibold">
            {{ text.heading }}
          </h1>
          <p class="text-sm text-muted">
            {{ text.detail }}
          </p>
          <p
            v-if="status"
            class="text-xs text-dimmed"
          >
            Error {{ status }}
          </p>
          <p>
            <UButton
              to="/"
              external
              label="Go to the start page"
            />
          </p>
        </div>
      </FramePage>
    </NuxtLayout>
  </UApp>
</template>
