<script setup lang="ts">
// A browse page as a panel of the dashboard layout, like every page in it: the navbar (with
// the button that opens the sidebar on a phone) and the listing (ExploreView.vue).
</script>

<template>
  <UDashboardPanel id="explore">
    <template #header>
      <UDashboardNavbar title="Explore" />
    </template>
    <template #body>
      <ExploreView />
    </template>
  </UDashboardPanel>
</template>
