<script setup lang="ts">
// The Server Admin tab (spec §3): every account, with its premium and admin flags and
// Suspend/Unsuspend. The last admin can't drop their own flag (the server says so, R13).
// Below the accounts: one board, named by its link or id, with the switch that hides it from
// every public listing and the one that features it (GET/PATCH /api/admin/boards/:key).
// Otherwise the admin sees how many boards an account has, never the boards. For anyone
// but the admin the API answers 404, and so does this tab. Local mode has no accounts: it goes to Account.
import type { Provider } from '~/composables/useMe'
import { saveZip } from '~/utils/download'

useHead({ title: 'Server Admin · WireBender' })

interface Account {
  id: string
  name: string
  /** The name the account shows the public, if it chose one. */
  displayName: string | null
  avatar: string | null
  providers: Provider[]
  boards: number
  createdAt: number
  isPremium: boolean
  isAdmin: boolean
  suspendedAt: number | null
  deletedAt: number | null
}

const LABEL: Record<Provider, string> = { github: 'GitHub', google: 'Google' }

const { me } = useMe()

// Loaded on the client only (who is asking is per browser), and only in public mode: local
// mode leaves this tab before asking.
const { data: accounts, error, status, execute } = useFetch<Account[]>('/api/admin/users', { server: false, immediate: false })

watch(me, (m) => {
  if (m?.mode === 'local') void navigateTo('/settings/account', { replace: true })
  else if (m && status.value === 'idle') void execute()
}, { immediate: true })
const notFound = computed(() => error.value?.statusCode === 404)

const busy = ref<string | null>(null)
const toast = useToast()

const exporting = ref(false)
async function downloadEvery() {
  exporting.value = true
  const refused = await saveZip('/api/admin/export', 'wirebender-server.zip')
  exporting.value = false
  toast.add(refused
    ? { title: refused, color: 'error', icon: 'i-lucide-ban' }
    : { title: 'Download started', color: 'success', icon: 'i-lucide-check' })
}

const day = (t: number) => new Date(t).toLocaleDateString(undefined, { dateStyle: 'medium' })

async function change(a: Account, body: { premium?: boolean, suspended?: boolean, admin?: boolean, displayName?: null }) {
  busy.value = a.id
  try {
    const updated = await $fetch<Account>(`/api/admin/users/${encodeURIComponent(a.id)}`, { method: 'PATCH', body })
    if (accounts.value) accounts.value = accounts.value.map(x => x.id === updated.id ? updated : x)
  } catch (e) {
    toast.add({ title: 'Not changed', description: errorsOf(e).join(' '), color: 'error' })
  } finally {
    busy.value = null
  }
}

// One board: its hidden switch and its `featured` tag.
interface AdminBoard { key: string, name: string, hidden: boolean, tags: string[] }
const boardInput = ref('')
const board = ref<AdminBoard | null>(null)
const boardError = ref<string | null>(null)
const boardBusy = ref(false)
/** The key in what was pasted: the last path segment of a board link (`…/b/<key>`), or the id itself. */
function keyOf(pasted: string): string {
  const text = pasted.trim()
  const m = /\/b\/([^/?#\s]+)/.exec(text)
  return m ? decodeURIComponent(m[1]!) : text
}
async function findBoard() {
  const key = keyOf(boardInput.value)
  if (key === '' || boardBusy.value) return
  boardBusy.value = true
  try {
    board.value = await $fetch<AdminBoard>(`/api/admin/boards/${encodeURIComponent(key)}`)
    boardError.value = null
  } catch (e) {
    board.value = null
    boardError.value = (e as { statusCode?: number }).statusCode === 404 ? 'No board has this link or id.' : errorsOf(e).join(' ')
  } finally {
    boardBusy.value = false
  }
}
async function changeBoard(body: { hidden?: boolean, tags?: string[] }) {
  if (!board.value || boardBusy.value) return
  boardBusy.value = true
  try {
    board.value = await $fetch<AdminBoard>(`/api/admin/boards/${encodeURIComponent(board.value.key)}`, { method: 'PATCH', body })
  } catch (e) {
    toast.add({ title: 'Not changed', description: errorsOf(e).join(' '), color: 'error' })
  } finally {
    boardBusy.value = false
  }
}
</script>

<template>
  <div
    v-if="me && me.mode !== 'local'"
    class="flex max-w-5xl flex-col gap-5"
  >
    <header class="flex items-center gap-3">
      <h2 class="text-base font-semibold">
        {{ notFound ? 'Page not found' : 'Accounts' }}
      </h2>
      <UButton
        v-if="accounts"
        class="ml-auto"
        icon="i-lucide-download"
        label="Download every board"
        variant="outline"
        :loading="exporting"
        @click="downloadEvery"
      />
    </header>

    <template v-if="notFound">
      <p class="text-sm text-muted">
        There is nothing at this address.
      </p>
      <UButton
        to="/"
        label="Back to boards"
        variant="soft"
        class="self-start"
      />
    </template>

    <p
      v-else-if="error"
      class="text-sm text-error"
      role="alert"
    >
      The accounts could not be loaded. Reload the page to try again.
    </p>

    <p
      v-else-if="status === 'pending' || !accounts"
      class="text-sm text-muted"
    >
      Loading…
    </p>

    <p
      v-else-if="accounts.length === 0"
      class="text-sm text-muted"
    >
      No accounts yet.
    </p>

    <div
      v-else
      class="overflow-x-auto rounded-md border border-default"
    >
      <table class="w-full text-sm">
        <thead class="bg-elevated text-left text-muted">
          <tr>
            <th class="px-3 py-2 font-medium">
              Account
            </th>
            <th class="px-3 py-2 font-medium">
              Boards
            </th>
            <th class="px-3 py-2 font-medium">
              Since
            </th>
            <th class="px-3 py-2 font-medium">
              Premium
            </th>
            <th class="px-3 py-2 font-medium">
              Admin
            </th>
            <th class="px-3 py-2 font-medium">
              Status
            </th>
            <th class="px-3 py-2">
              <span class="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="a in accounts"
            :key="a.id"
            class="border-t border-default"
          >
            <td class="px-3 py-2">
              <div class="flex items-center gap-2">
                <UAvatar
                  :src="safeAvatar(a.avatar)"
                  :alt="a.name"
                  size="sm"
                />
                <div class="min-w-0">
                  <p class="truncate font-medium">
                    {{ a.name }}
                    <span
                      v-if="a.id === me?.user?.id"
                      class="text-muted"
                    >(you)</span>
                  </p>
                  <p
                    v-if="a.displayName"
                    class="flex items-center gap-1 text-xs"
                    title="The public display name: what visitors of this account's boards see"
                  >
                    <span class="truncate">Shown as: {{ a.displayName }}</span>
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      label="Clear"
                      title="Remove this public display name. The person can choose another."
                      :disabled="busy === a.id"
                      @click="change(a, { displayName: null })"
                    />
                  </p>
                  <p class="text-xs text-muted">
                    {{ a.providers.map(p => LABEL[p]).join(', ') || 'no sign-in' }}
                  </p>
                </div>
              </div>
            </td>
            <td class="px-3 py-2 tabular-nums">
              {{ a.boards }}
            </td>
            <td class="px-3 py-2 whitespace-nowrap">
              {{ day(a.createdAt) }}
            </td>
            <td class="px-3 py-2">
              <USwitch
                :model-value="a.isPremium"
                :disabled="busy === a.id"
                :aria-label="`Premium for ${a.name}`"
                @update:model-value="(v: boolean) => change(a, { premium: v })"
              />
            </td>
            <td class="px-3 py-2">
              <USwitch
                :model-value="a.isAdmin"
                :disabled="busy === a.id"
                :aria-label="`Admin for ${a.name}`"
                @update:model-value="(v: boolean) => change(a, { admin: v })"
              />
            </td>
            <td class="px-3 py-2">
              <div class="flex flex-wrap gap-1">
                <UBadge
                  v-if="a.suspendedAt"
                  :label="`Suspended ${day(a.suspendedAt)}`"
                  color="error"
                  variant="subtle"
                />
                <UBadge
                  v-if="a.deletedAt"
                  :label="`Deleted ${day(a.deletedAt)}`"
                  color="neutral"
                  variant="subtle"
                />
                <span
                  v-if="!a.suspendedAt && !a.deletedAt"
                  class="text-muted"
                >Active</span>
              </div>
            </td>
            <td class="px-3 py-2 text-right">
              <UButton
                v-if="a.id !== me?.user?.id"
                :label="a.suspendedAt ? 'Unsuspend' : 'Suspend'"
                :color="a.suspendedAt ? 'neutral' : 'error'"
                variant="outline"
                size="sm"
                :loading="busy === a.id"
                @click="change(a, { suspended: !a.suspendedAt })"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <section
      v-if="accounts"
      class="flex max-w-2xl flex-col gap-3"
    >
      <h2 class="text-base font-semibold">
        A board in the public listings
      </h2>
      <p class="text-sm text-muted">
        Paste a board's link or id to hide it from every public listing (the browse page, tag pages, the sitemap) or to feature it. A hidden board's own page and link keep working, and its owner is not told.
      </p>
      <form
        class="flex gap-2"
        @submit.prevent="findBoard"
      >
        <UInput
          v-model="boardInput"
          class="w-full font-mono"
          placeholder="https://…/b/… or a board id"
          aria-label="A board's link or id"
          autocomplete="off"
        />
        <UButton
          type="submit"
          label="Find"
          variant="outline"
          :loading="boardBusy && !board"
          :disabled="boardInput.trim() === ''"
        />
      </form>
      <p
        v-if="boardError"
        class="text-sm text-error"
        role="alert"
      >
        {{ boardError }}
      </p>
      <div
        v-if="board"
        class="flex flex-col gap-3 rounded-md border border-default p-3 text-sm"
      >
        <p class="font-medium">
          {{ board.name }}
          <span
            v-if="board.tags.length"
            class="font-normal text-muted"
          >· {{ board.tags.join(', ') }}</span>
        </p>
        <USwitch
          :model-value="board.hidden"
          :disabled="boardBusy"
          label="Hidden from public listings"
          description="Out of the browse page, tag pages, tag counts and the sitemap."
          @update:model-value="(v: boolean) => changeBoard({ hidden: v })"
        />
        <USwitch
          :model-value="board.tags.includes('featured')"
          :disabled="boardBusy"
          label="Featured"
          description="Carries the tag “featured”: shown first on the browse page, once it is listable."
          @update:model-value="(v: boolean) => changeBoard({ tags: v ? ['featured'] : [] })"
        />
      </div>
    </section>
  </div>
</template>
