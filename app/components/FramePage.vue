<script setup lang="ts">
// A small page in the app's frame: the sign-in page, setup, pairing, the start page, signing
// out, the account's last pages, the error page. A card in the middle of the panel; the
// sidebar is the layout's, the footer the panel's (FramePanel.vue).
// `name` shows in the navbar as plain text, not a heading: the page's one `<h1>` is its own.
defineProps<{ id: string, name?: string }>()
</script>

<template>
  <FramePanel :id="id">
    <template #header>
      <UDashboardNavbar>
        <template
          v-if="name"
          #leading
        >
          <span class="font-semibold text-highlighted">{{ name }}</span>
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <div class="flex flex-1 items-center justify-center">
        <UCard class="w-full max-w-md">
          <slot />
        </UCard>
      </div>
    </template>
  </FramePanel>
</template>
