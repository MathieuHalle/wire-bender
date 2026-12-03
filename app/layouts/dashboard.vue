<script setup lang="ts">
// The shell of every dashboard page: a collapsible sidebar (boards, settings, help, account) and search.
import type { NavigationMenuItem } from '@nuxt/ui'
import { BOARD_LIST_LINKS, accountControl, boardLists, menuUser, type BoardList } from '~/utils/nav'

const { me, load } = useMe()
// Client only: a server-side /api/me has no session cookie and would hydrate as signed out.
onMounted(() => void load())
// The foot of the sidebar, from the server's stated mode; nothing while `me` is not known.
const control = computed(() => accountControl(me.value))

const links = computed<NavigationMenuItem[]>(() => [
  {
    label: 'Boards',
    icon: 'i-lucide-layout-grid',
    to: '/boards',
    defaultOpen: true,
    type: 'trigger',
    children: (me.value ? boardLists(me.value) : ['mine'] as BoardList[]).map(k => BOARD_LIST_LINKS[k])
  },
  // The public browse page, on a server that has it (WIREBENDER_EXPLORE).
  ...(me.value?.explore ? [{ label: 'Explore', icon: 'i-lucide-compass', to: '/explore' }] : []),
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' }
])

const help: NavigationMenuItem[] = [{
  label: 'Help & docs',
  icon: 'i-lucide-circle-help',
  to: 'https://github.com/WireBenderNetOrg/wire-bender#readme',
  target: '_blank'
}]
</script>

<template>
  <UDashboardGroup unit="rem">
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
          :collapsed="collapsed"
          class="bg-transparent ring-default"
        />
        <UNavigationMenu
          :collapsed="collapsed"
          :items="links"
          orientation="vertical"
          tooltip
          popover
        />
      </template>

      <template #footer="{ collapsed }">
        <div class="flex w-full flex-col gap-1">
          <UNavigationMenu
            :collapsed="collapsed"
            :items="help"
            orientation="vertical"
            tooltip
          />
          <AccountMenu
            v-if="me && (control === 'account' || control === 'local')"
            :user="menuUser(me)"
            :collapsed="collapsed"
            block
          />
          <UButton
            v-else-if="control === 'sign-in'"
            to="/login"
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

    <DashboardSearch />

    <slot />
  </UDashboardGroup>
</template>
