<script setup lang="ts">
import { mcpAddHttp, mcpUrl } from '~/utils/apiExamples'

// "Connect your AI" (spec 2026-11-29): the address an assistant takes as a custom connector,
// the steps for Claude, and the assistants connected so far, each with Disconnect.
const props = defineProps<{ origin: string }>()

interface ConnectionRow { id: string, name: string, client: string, createdAt: number, lastUsedAt: number | null }

const { me } = useMe()
const local = computed(() => me.value?.mode === 'local')
const url = computed(() => mcpUrl(props.origin))

const { data: connections, refresh } = useFetch<ConnectionRow[]>('/api/connections', { server: false })
const confirming = ref<string | null>(null)
const error = ref<string | null>(null)
const toast = useToast()

async function copy() {
  try {
    await navigator.clipboard.writeText(url.value)
    toast.add({ title: 'Copied', color: 'success' })
  } catch {
    toast.add({ title: 'Could not copy. Select the address and copy it by hand.', color: 'error' })
  }
}

async function disconnect(id: string) {
  error.value = null
  try {
    await $fetch(`/api/connections/${encodeURIComponent(id)}`, { method: 'DELETE' })
    confirming.value = null
    await refresh()
  } catch (e) {
    const data = (e as { data?: { error?: unknown } }).data
    error.value = typeof data?.error === 'string' ? data.error : (e as Error).message
  }
}

const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <section
    id="connect"
    class="scroll-mt-4 space-y-3"
  >
    <h2 class="text-base font-semibold">
      Connect your AI
    </h2>
    <p class="text-sm text-muted">
      Claude, ChatGPT and other assistants can list, read, change and check your boards. Nothing to install: give the assistant this address.
    </p>
    <div class="flex gap-2">
      <UInput
        :model-value="url"
        readonly
        class="flex-1"
        aria-label="Connector address"
        @focus="($event.target as HTMLInputElement).select()"
      />
      <UButton
        label="Copy"
        variant="soft"
        @click="copy"
      />
    </div>

    <template v-if="local">
      <p class="text-sm">
        This WireBender runs on your own computer. An assistant on this computer can use the address without signing in;
        one on the web (claude.ai, ChatGPT) cannot reach it. For Claude Code:
      </p>
      <pre class="overflow-x-auto rounded-md bg-elevated p-3 text-xs">{{ mcpAddHttp(origin) }}</pre>
    </template>
    <template v-else>
      <ol class="list-decimal space-y-1 pl-5 text-sm">
        <li>In Claude, open <strong>Settings › Connectors</strong> and choose <strong>Add custom connector</strong>.</li>
        <li>Name it WireBender and paste the address above.</li>
        <li>Choose <strong>Connect</strong>. Claude opens this site: sign in, then choose <strong>Connect</strong>.</li>
        <li>In a chat, ask Claude to list your boards.</li>
      </ol>
      <p class="text-sm text-muted">
        Other assistants that take a remote MCP server want the same address. The assistant acts as you, with a token's limits
        (<NuxtLink
          to="/settings/connections#api"
          class="underline"
        >what a token cannot do</NuxtLink>), and its changes carry its name in each board's history.
        Its check results are advisory only. Check the board with a meter before powering it.
      </p>

      <h3 class="pt-2 text-sm font-medium">
        Connected assistants
      </h3>
      <p
        v-if="error"
        class="text-sm text-error"
        role="alert"
      >
        {{ error }}
      </p>
      <p
        v-if="connections && !connections.length"
        class="text-sm text-muted"
      >
        None yet.
      </p>
      <ul
        v-if="connections?.length"
        class="divide-y divide-default"
      >
        <li
          v-for="c in connections"
          :key="c.id"
          class="flex items-center justify-between gap-3 py-2"
        >
          <div class="min-w-0 text-sm">
            <p class="truncate font-medium">
              {{ c.name }}
              <span
                v-if="c.client"
                class="font-normal text-muted"
              >({{ c.client }})</span>
            </p>
            <p class="text-xs text-muted">
              Connected {{ when(c.createdAt) }} · Last used {{ c.lastUsedAt ? when(c.lastUsedAt) : 'never' }}
            </p>
          </div>
          <div
            v-if="confirming === c.id"
            class="flex shrink-0 items-center gap-1"
          >
            <UButton
              label="Disconnect"
              size="xs"
              color="error"
              @click="disconnect(c.id)"
            />
            <UButton
              label="Keep"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="confirming = null"
            />
          </div>
          <UButton
            v-else
            label="Disconnect"
            size="xs"
            color="neutral"
            variant="outline"
            @click="confirming = c.id"
          />
        </li>
      </ul>
    </template>
  </section>
</template>
