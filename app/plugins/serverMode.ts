// Puts the server's mode in the payload of every page it renders (app/composables/useServerMode.ts).
export default defineNuxtPlugin(() => {
  if (!import.meta.server) return
  const mode = useRequestEvent()?.context.mode
  if (mode === 'local' || mode === 'public') useServerMode().value = mode
})
