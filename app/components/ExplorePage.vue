<script setup lang="ts">
// A browse page as a panel of the dashboard layout, like every page in it (FramePanel.vue):
// the navbar (with the button that opens the sidebar on a phone), the listing
// (ExploreView.vue), and the site's footer under it.
// The navbar's name is plain text, not a heading: the page has one `<h1>`, the listing's own
// ("Explore boards", "Boards tagged …", "Page not found"), which is the page's subject for a
// search engine. And it is there only on a server that has the browse page: the 404 of a
// server without it (local mode always) names nothing that does not exist there.
import { showsExplore } from '~/utils/nav'

const { me } = useMe()
const serverExplore = useServerExplore()
const named = computed(() => showsExplore(me.value, serverExplore.value))
</script>

<template>
  <FramePanel id="explore">
    <template #header>
      <UDashboardNavbar>
        <template
          v-if="named"
          #leading
        >
          <span class="font-semibold text-highlighted">Explore</span>
        </template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <ExploreView />
    </template>
  </FramePanel>
</template>
