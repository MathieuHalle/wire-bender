<script setup lang="ts">
// The public browse page (`/explore`) and a tag's page (`/explore/tag/<tag>`): featured
// boards, then recent ones, as cards. Rendered on the server from what the server decided for
// this request (server/middleware/explore.ts), so it reads the same without JavaScript; inside
// the app (a filter, the next page) it asks GET /api/explore for the same data.
//
// A card shows what the board's own public page shows. Nothing here says a board works: the
// footer carries the advisory line.
import { BOARD_KINDS, type BoardKind } from '~core/boardSummary'
import { PREVIEW_HEIGHT, PREVIEW_WIDTH } from '#shared/boardPage'
import { EXPLORE_TITLE, KIND_LABEL, exploreHead, explorePath, reportHref, tagTitle, type ExploreCard, type ExploreData } from '#shared/explore'

const route = useRoute()
const one = (v: unknown): string | undefined => {
  const x: unknown = Array.isArray(v) ? v[0] : v
  return typeof x === 'string' && x !== '' ? x : undefined
}
const query = computed(() => ({ tag: one(route.params.tag), type: one(route.query.type), page: one(route.query.page) }))

/** After an admin's change: ask the server again, past the browser's kept copy. */
let fresh = false
const { data, refresh } = await useAsyncData<ExploreData>(
  () => `explore:${route.fullPath}`,
  async () => {
    if (import.meta.server) return (useRequestEvent()?.context.explore as ExploreData | undefined) ?? { kind: 'missing' }
    try {
      return await $fetch<ExploreData>('/api/explore', { query: query.value, cache: fresh ? 'reload' : 'default' })
    } catch {
      return { kind: 'missing' }
    }
  }
)
const page = computed(() => (data.value?.kind === 'page' ? data.value : null))
useHead(() => exploreHead(data.value ?? null))

const { me, load: loadMe } = useMe()
// Client only: who is signed in is per browser.
onMounted(() => void loadMe())
const isAdmin = computed(() => !!me.value?.user?.isAdmin)

const heading = computed(() => (page.value?.tag ? tagTitle(page.value.tag) : EXPLORE_TITLE))
const TYPES: { type: BoardKind | null, label: string }[] = [{ type: null, label: 'All' }, ...BOARD_KINDS.map(k => ({ type: k, label: KIND_LABEL[k] }))]
/** The sections: "Featured" only when there is one to show; a tag's page is one list without a heading. */
const groups = computed(() => {
  const p = page.value
  if (!p) return []
  return [...(p.featured.length > 0 ? [{ title: 'Featured', cards: p.featured }] : []), { title: p.tag ? '' : 'Recent', cards: p.boards }]
})
const parts = (n: number) => `${n} ${n === 1 ? 'part' : 'parts'}`

const nothing = computed(() => {
  const p = page.value
  if (!p || p.boards.length > 0) return null
  const what = p.type ? `${KIND_LABEL[p.type].toLowerCase()}s` : 'boards'
  if (p.tag) return `No ${what} tagged ${p.tag} yet.`
  if (p.featured.length > 0) return `No other ${what} yet.`
  return p.type
    ? `No ${what} to show yet.`
    : 'No boards to show yet. A board appears here a day after its last change, once anyone with its link can view it and it has at least one part.'
})

// The admin's two switches on a card (PATCH /api/admin/boards/:key, by the card's link id).
const toast = useToast()
const busy = ref<string | null>(null)
async function adminChange(c: ExploreCard, body: { hidden?: boolean, tags?: string[] }, done: string) {
  if (busy.value) return
  busy.value = c.path
  try {
    await $fetch(`/api/admin/boards/${c.path.slice('/b/'.length)}`, { method: 'PATCH', body })
    toast.add({ title: done, color: 'success', icon: 'i-lucide-check' })
    fresh = true
    await refresh()
  } catch (e) {
    toast.add({ title: errorsOf(e).join(' '), color: 'error', icon: 'i-lucide-ban' })
  } finally {
    fresh = false
    busy.value = null
  }
}
</script>

<template>
  <div class="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-6 p-4">
    <header class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <NuxtLink
        to="/"
        class="flex items-center gap-2"
      >
        <img
          src="/icon.svg"
          alt=""
          width="24"
          height="24"
        >
        <span class="font-semibold">WireBender</span>
      </NuxtLink>
      <NuxtLink
        v-if="page"
        to="/explore"
        class="text-sm font-medium hover:underline"
      >
        Explore
      </NuxtLink>
      <UButton
        class="ml-auto"
        size="xs"
        variant="outline"
        to="/"
        :label="me?.user ? 'My boards' : 'Sign in'"
      />
    </header>

    <main
      v-if="page"
      class="flex flex-1 flex-col gap-6"
    >
      <div class="flex flex-col gap-2">
        <h1 class="text-2xl font-semibold">
          {{ heading }}
        </h1>
        <p class="max-w-3xl text-muted">
          <template v-if="page.tag">
            Perfboard, stripboard and breadboard layouts tagged {{ page.tag }}, newest first.
            <NuxtLink
              to="/explore"
              class="underline"
            >
              All boards
            </NuxtLink>
          </template>
          <template v-else>
            Perfboard, stripboard and breadboard layouts shared by the people who built them. Open one to see both sides, its parts list and its bench sheet.
          </template>
        </p>
      </div>

      <nav
        class="flex flex-col gap-2 text-sm"
        aria-label="Filters"
      >
        <ul class="flex flex-wrap items-center gap-1">
          <li class="mr-1 text-muted">
            Board type
          </li>
          <li
            v-for="t in TYPES"
            :key="t.label"
          >
            <NuxtLink
              :to="explorePath({ tag: page.tag, type: t.type })"
              class="rounded-full border px-3 py-1"
              :class="page.type === t.type ? 'border-primary bg-primary/10 font-medium' : 'border-default hover:bg-elevated'"
              :aria-current="page.type === t.type ? 'true' : undefined"
              rel="nofollow"
            >
              {{ t.label }}
            </NuxtLink>
          </li>
        </ul>
        <ul
          v-if="page.tags.length"
          class="flex flex-wrap items-center gap-1"
        >
          <li class="mr-1 text-muted">
            Tags
          </li>
          <li
            v-for="t in page.tags"
            :key="t.tag"
          >
            <NuxtLink
              :to="explorePath({ tag: t.tag })"
              class="rounded-full border px-3 py-1"
              :class="page.tag === t.tag ? 'border-primary bg-primary/10 font-medium' : 'border-default hover:bg-elevated'"
              :aria-current="page.tag === t.tag ? 'page' : undefined"
            >
              {{ t.tag }} <span class="text-muted">{{ t.count }}</span>
            </NuxtLink>
          </li>
        </ul>
      </nav>

      <section
        v-for="group in groups"
        :key="group.title"
        class="flex flex-col gap-3"
      >
        <h2
          v-if="group.title"
          class="text-lg font-semibold"
        >
          {{ group.title }}
        </h2>
        <p
          v-if="group.cards.length === 0 && nothing"
          class="text-muted"
        >
          {{ nothing }}
        </p>
        <ul class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <li
            v-for="c in group.cards"
            :key="c.path"
            class="flex flex-col overflow-hidden rounded-lg border border-default"
          >
            <NuxtLink
              :to="c.path"
              class="block bg-elevated"
              tabindex="-1"
              aria-hidden="true"
            >
              <img
                :src="c.image"
                :alt="`${c.name}: layout drawing`"
                :width="PREVIEW_WIDTH"
                :height="PREVIEW_HEIGHT"
                loading="lazy"
                decoding="async"
                class="h-auto w-full"
              >
            </NuxtLink>
            <div class="flex flex-1 flex-col gap-1 p-3">
              <h3 class="font-medium">
                <NuxtLink
                  :to="c.path"
                  class="hover:underline"
                >
                  {{ c.name }}
                </NuxtLink>
              </h3>
              <p class="text-sm text-muted">
                {{ c.boardLine }}
              </p>
              <p class="text-sm text-muted">
                {{ parts(c.partCount) }}
              </p>
              <ul
                v-if="c.tags.length"
                class="mt-1 flex flex-wrap gap-1"
                aria-label="Tags"
              >
                <li
                  v-for="t in c.tags"
                  :key="t"
                >
                  <NuxtLink
                    :to="explorePath({ tag: t })"
                    class="rounded-full bg-elevated px-2 py-0.5 text-xs hover:underline"
                  >
                    {{ t }}
                  </NuxtLink>
                </li>
              </ul>
              <div class="mt-auto flex flex-wrap items-center gap-2 pt-2 text-xs">
                <a
                  v-if="page.report"
                  :href="reportHref(page.report, `${page.base}${c.path}`)"
                  class="text-muted underline"
                  rel="nofollow"
                >Report this board</a>
                <template v-if="isAdmin">
                  <UButton
                    size="xs"
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-star"
                    :label="c.featured ? 'Unfeature' : 'Feature'"
                    :loading="busy === c.path"
                    @click="adminChange(c, { tags: c.featured ? [] : ['featured'] }, c.featured ? `${c.name} is no longer featured` : `${c.name} is featured`)"
                  />
                  <UButton
                    size="xs"
                    color="error"
                    variant="outline"
                    icon="i-lucide-eye-off"
                    label="Hide"
                    title="Take this board out of every public listing. Its own page and link keep working. Undo it in Settings › Server Admin."
                    :loading="busy === c.path"
                    @click="adminChange(c, { hidden: true }, `${c.name} is hidden from the listings`)"
                  />
                </template>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <nav
        v-if="page.page > 1 || page.next"
        class="flex items-center gap-3 text-sm"
        aria-label="Pages"
      >
        <NuxtLink
          v-if="page.page > 1"
          :to="explorePath({ tag: page.tag, type: page.type, page: page.page - 1 })"
          class="underline"
          rel="prev"
        >
          Newer boards
        </NuxtLink>
        <span class="text-muted">Page {{ page.page }}</span>
        <NuxtLink
          v-if="page.next"
          :to="explorePath({ tag: page.tag, type: page.type, page: page.page + 1 })"
          class="underline"
          rel="next"
        >
          Older boards
        </NuxtLink>
      </nav>
    </main>

    <main
      v-else
      class="flex flex-1 flex-col items-start gap-3"
    >
      <h1 class="text-2xl font-semibold">
        Page not found
      </h1>
      <p class="text-muted">
        There is nothing at this address.
      </p>
      <UButton
        to="/"
        variant="soft"
        label="Open WireBender"
      />
    </main>

    <footer class="border-t border-default pt-3 text-xs text-muted">
      Boards are shared by their makers as they drew them. WireBender's checks are advisory only. Check the board with a meter before powering it.
    </footer>
  </div>
</template>
