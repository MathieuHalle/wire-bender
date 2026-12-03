<script setup lang="ts">
// `/explore`: the public browse page (app/components/ExplorePage.vue). No sign-in: it is drawn
// in the app's frame for everyone, with a guest's sidebar for a guest (app/layouts/dashboard.vue).
definePageMeta({ layout: 'dashboard' })
</script>

<template>
  <ExplorePage />
</template>
