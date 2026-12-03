<script setup lang="ts">
// `/explore/tag/<tag>`: the boards with one tag (app/components/ExplorePage.vue). No sign-in:
// the app's frame for everyone, with a guest's sidebar for a guest (app/layouts/dashboard.vue).
definePageMeta({ layout: 'dashboard' })
</script>

<template>
  <ExplorePage />
</template>
