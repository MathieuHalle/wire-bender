<script lang="ts">
// The footer under every page drawn in the app's frame (FramePanel.vue puts it at the end of
// the page's scrolling column). This app has none: it renders nothing. An app that extends
// this one as a Nuxt layer supplies its own by defining a component of the same name,
// `app/components/SiteFooter.vue`: its file wins over this one (README, "The frame and its
// footer"). The footer must be the same for every visitor: plain links, nothing about who asks.
export default defineComponent({
  name: 'SiteFooter',
  render: () => null
})
</script>
