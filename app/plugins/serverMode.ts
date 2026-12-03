// Puts what the server states with every page it renders in the page's payload
// (app/composables/useServerMode.ts): its mode and whether it has the public browse page.
// Only what is the same for everyone who asks: a page that is public (`/`, the sign-in page,
// a board's page, an extending app's pages) must stay byte for byte the same for a guest and
// a signed-in person. Who a page was drawn for is stated by the dashboard layout alone
// (app/layouts/dashboard.vue), on the pages that leave with private cache headers.
export default defineNuxtPlugin(() => {
  if (!import.meta.server) return
  const context = useRequestEvent()?.context
  const mode = context?.mode
  if (mode !== 'local' && mode !== 'public') return
  useServerMode().value = mode
  if (typeof context?.exploreOn === 'boolean') useServerExplore().value = context.exploreOn
})
