<script setup lang="ts">
// The app's frame: every page but the board editor is drawn in it (the board lists and the
// settings, the public browse pages, the start page, sign-in, setup, pairing, the error page,
// and the pages of an app that extends this one). A collapsible sidebar and, signed in, the
// search. What the sidebar holds is decided by who is looking (app/utils/nav.ts
// `sidebarNav`): a signed-in person's sections, or a guest's public entries and a sign-in
// link. An app that extends this one adds entries in its app config (`wirebender.nav`,
// app/app.config.ts) and a footer under every page (app/components/SiteFooter.vue, drawn by
// each page's panel: FramePanel.vue).
import type { NavigationMenuItem } from '@nuxt/ui'
import { frameCacheHeaders, statedViewer } from '#shared/dashboard'
import { menuUser, showsExplore, sidebarNav, viewerNow, type SidebarEntry } from '~/utils/nav'

const { me, load } = useMe()
// Client only: a server-side /api/me has no session cookie and would hydrate as signed out.
// Until it is loaded the sidebar is the one the server drew: it stated who it drew it for.
onMounted(() => void load())
const route = useRoute()
const serverMode = useServerMode()
const serverViewer = useServerViewer()
const serverExplore = useServerExplore()
const appConfig = useAppConfig()
// Who the server draws this page for goes into the payload here and nowhere else: only pages
// in this layout differ by viewer. And here, for the same reason, the page is given the cache
// headers of a page that differs by viewer (shared/dashboard.ts `frameCacheHeaders`):
// `Vary: Cookie`, and `private`. It is the layout's own rule, not a list of addresses: any page
// drawn in the frame leaves with them, an extending app's pages included, and a page outside
// the frame (the board editor) is not touched.
if (import.meta.server) {
  const context = useRequestEvent()?.context
  const mode = context?.mode
  serverViewer.value = mode === 'local' || mode === 'public' ? statedViewer(mode, context?.who as { kind: string, token?: unknown } | undefined) : 'guest'
  const cacheControl = useResponseHeader('cache-control')
  const vary = useResponseHeader('vary')
  const headers = frameCacheHeaders(serverViewer.value, vary.value)
  cacheControl.value = headers.cacheControl
  vary.value = headers.vary
}

const viewer = computed(() => viewerNow(me.value, serverViewer.value))
// The sidebar's width and collapsed state are remembered in a cookie, for a person of this
// server only: a guest's or a crawler's page sets no cookie (`persistent` below).
const nav = computed(() => sidebarNav({
  viewer: viewer.value,
  mode: me.value?.mode ?? serverMode.value,
  explore: showsExplore(me.value, serverExplore.value),
  path: route.fullPath,
  extra: (appConfig as { wirebender?: { nav?: unknown } }).wirebender?.nav
}))

/** An entry as the menu takes it. One that opens elsewhere: a new tab, without a way back to this window. */
function item(e: SidebarEntry): NavigationMenuItem {
  return {
    label: e.label,
    icon: e.icon,
    to: e.to,
    ...(e.active !== undefined ? { active: e.active } : {}),
    ...(e.external ? { target: '_blank', rel: 'noopener' } : {}),
    ...(e.children ? { defaultOpen: true, type: 'trigger' as const, children: e.children.map(item) } : {})
  }
}
const links = computed(() => nav.value.main.map(item))
const foot = computed(() => nav.value.foot.map(item))
</script>

<template>
  <UDashboardGroup
    unit="rem"
    :persistent="viewer !== 'guest'"
    :data-viewer="viewer"
  >
    <UDashboardSidebar
      id="default"
      collapsible
      resizable
      class="bg-elevated/25"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          to="/"
          class="flex items-center gap-2"
        >
          <img
            src="/icon.svg"
            alt=""
            class="size-6 shrink-0"
          >
          <span
            v-if="!collapsed"
            class="font-semibold"
          >WireBender</span>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <UDashboardSearchButton
          v-if="nav.search"
          :collapsed="collapsed"
          class="bg-transparent ring-default"
        />
        <UNavigationMenu
          :collapsed="collapsed"
          :items="links"
          orientation="vertical"
          tooltip
          popover
        >
          <template #item-label="{ item: entry }">
            {{ entry.label }}<span
              v-if="entry.target === '_blank'"
              class="sr-only"
            > (opens in a new tab)</span>
          </template>
        </UNavigationMenu>
      </template>

      <template #footer="{ collapsed }">
        <div class="flex w-full flex-col gap-1">
          <UNavigationMenu
            :collapsed="collapsed"
            :items="foot"
            orientation="vertical"
            tooltip
          >
            <template #item-label="{ item: entry }">
              {{ entry.label }}<span
                v-if="entry.target === '_blank'"
                class="sr-only"
              > (opens in a new tab)</span>
            </template>
          </UNavigationMenu>
          <AccountMenu
            v-if="me && (nav.control === 'account' || nav.control === 'local')"
            :user="menuUser(me)"
            :collapsed="collapsed"
            block
          />
          <UButton
            v-else-if="nav.control === 'sign-in'"
            :to="nav.signIn"
            color="neutral"
            variant="ghost"
            icon="i-lucide-log-in"
            :label="collapsed ? undefined : 'Sign in'"
            :square="collapsed"
            aria-label="Sign in"
            block
            class="justify-start"
          />
        </div>
      </template>
    </UDashboardSidebar>

    <DashboardSearch v-if="nav.search" />

    <slot />
  </UDashboardGroup>
</template>
