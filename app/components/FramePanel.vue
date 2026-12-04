<script setup lang="ts">
// The panel of a page drawn in the app's frame (app/layouts/dashboard.vue): a header (the
// page's navbar, with the button that opens the sidebar on a phone) and a body that scrolls.
// Every page in the dashboard layout is one of these, so every one ends with the site's
// footer (SiteFooter.vue: nothing in this app, an extending app's own): the last thing in the
// scrolling column, at the bottom of the window on a short page (`mt-auto`) and after the
// content on a long one. Never fixed over the page, never in the sidebar.
// The footer's wrapper undoes the body's padding, so a footer spans the panel; while the
// footer renders nothing the wrapper is empty and takes no room (`empty:hidden`).
defineProps<{ id: string }>()
</script>

<template>
  <UDashboardPanel :id="id">
    <template #header>
      <slot name="header" />
    </template>
    <template #body>
      <slot name="body" />
      <div
        data-frame-footer
        class="-mx-4 -mb-4 mt-auto empty:hidden sm:-mx-6 sm:-mb-6"
      >
        <SiteFooter />
      </div>
    </template>
  </UDashboardPanel>
</template>
