// Puts what the server states with every page it renders in the page's payload
// (app/composables/useServerMode.ts): its mode and whether it has the public browse page.
// Only what is the same for everyone who asks: a page outside the app's frame (a board's
// page) must stay byte for byte the same for a guest and a signed-in person. Who a page was
// drawn for is stated by the dashboard layout alone (app/layouts/dashboard.vue), which also
// gives the page the private cache headers of a page that differs by viewer.
export default defineNuxtPlugin(() => {
  if (!import.meta.server) return
  const context = useRequestEvent()?.context
  const mode = context?.mode
  if (mode !== 'local' && mode !== 'public') return
  useServerMode().value = mode
  if (typeof context?.exploreOn === 'boolean') useServerExplore().value = context.exploreOn
})
