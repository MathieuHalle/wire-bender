<script setup lang="ts">
// A board's tags, for its owner (the Board tab): the tags as chips with a remove button, a
// field to add one, and suggestions (GET /api/tags).
//
// The editor reads the tags itself (GET /api/boards/:id/tags) and is handed none: until that
// read answers it shows "Loading", not an empty list, and nothing can be added. Every add or
// remove sends the whole list with the list it was made from (PUT .../tags `{ tags, base }`);
// the server refuses (409) when its list is another one, and the change is redone on that.
// The state and both rules are in utils/tagEditor.ts.
// A reserved tag (`featured`) is the admin's: it shows, is sent back as read, and only an admin can take it off.
import { MAX_TAGS, TAG_RULE, cleanTag, isReservedTag } from '~core/tags'
import { createTagEditor, fieldAfterAdd, tagFieldEnabled, type TagWrite } from '~/utils/tagEditor'

const props = defineProps<{
  /** The board's id (the owner's key). */
  boardId: string
  /** The tab is on show: suggestions only load then, and the tags are read again. */
  active: boolean
}>()

interface Suggestion { tag: string, count: number }
const FIELD_ID = 'board-info-tag'

// Who may take a reserved tag off again: the admin (the local user is one). The server decides either way.
const { me } = useMe()
const mayReserve = computed(() => me.value?.mode === 'local' || !!me.value?.user?.isAdmin)

const url = (board: string) => `/api/boards/${encodeURIComponent(board)}/tags`
const { state, saving, error, open, load, change } = createTagEditor({
  read: async board => (await $fetch<{ tags: string[] }>(url(board))).tags,
  async write(board, tags, base): Promise<TagWrite> {
    try {
      return { ok: true, tags: (await $fetch<{ tags: string[] }>(url(board), { method: 'PUT', body: { tags, base } })).tags }
    } catch (e) {
      const { statusCode, data } = e as { statusCode?: number, data?: { tags?: unknown } }
      if (statusCode === 409 && Array.isArray(data?.tags)) return { ok: false, conflict: data.tags.map(String) }
      return { ok: false, message: errorsOf(e).join(' ') }
    }
  }
})
// Another board: the editor starts over for it (the old board's late answers are ignored).
// The tab coming on show: read the tags again (another tab or an assistant may have changed them).
watch(() => props.boardId, id => void open(id))
watch(() => props.active, (active) => {
  if (active) void load()
})
onMounted(() => void open(props.boardId))

/** The tags, once known. Empty while they are not: nothing reads this as "no tags" without checking `known`. */
const known = computed(() => state.value.kind === 'known')
const tags = computed(() => (state.value.kind === 'known' ? state.value.tags : []))
const own = computed(() => tags.value.filter(t => !isReservedTag(t)))
const full = computed(() => own.value.length >= MAX_TAGS)

const typed = ref('')

/**
 * The field keeps the focus after every add and remove. It is never disabled while a change
 * is saved: a disabled field loses the focus to the page, and the next letters typed were
 * the editor's tool keys (browser tests of 3 and 4 December 2026).
 */
const focusField = () => nextTick(() => document.getElementById(FIELD_ID)?.focus())

/**
 * Adds what was typed (or a suggestion). The field is emptied at once so the next tag can be
 * typed while this one is saved; a change made during a save waits its turn (utils/tagEditor.ts),
 * and an add that does not go through comes back into the field, with the reason under it.
 */
async function add(raw: string, fromField: boolean) {
  if (!known.value) return
  const tag = cleanTag(raw)
  if (tag === null) {
    if (raw.trim() !== '') error.value = `That is not a tag: ${TAG_RULE}.`
    return
  }
  if (fromField) typed.value = ''
  void focusField()
  const ok = await change({ add: tag })
  if (fromField) typed.value = fieldAfterAdd(typed.value, raw, ok)
}
async function remove(tag: string) {
  void focusField()
  await change({ remove: tag })
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault()
    void add(typed.value, true)
  } else if (e.key === 'Backspace' && typed.value === '' && own.value.length > 0 && !saving.value) {
    void remove(own.value[own.value.length - 1]!)
  }
}

// Suggestions for what is typed so far, asked a moment after the last key.
const suggestions = ref<Suggestion[]>([])
let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0
async function suggest() {
  const n = ++seq
  try {
    const r = await $fetch<{ tags: Suggestion[] }>('/api/tags', { query: { prefix: typed.value } })
    if (n === seq) suggestions.value = r.tags
  } catch {
    if (n === seq) suggestions.value = []
  }
}
watch(() => [props.active, typed.value] as const, ([active]) => {
  clearTimeout(timer)
  if (active) timer = setTimeout(() => void suggest(), 200)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(timer))
// Never offered before the board's tags are known: a tag the board has would be offered as one to add.
const offered = computed(() => (known.value ? suggestions.value.filter(s => !tags.value.includes(s.tag)).slice(0, 8) : []))

const placeholder = computed(() => {
  if (state.value.kind === 'loading') return 'Loading the tags…'
  if (state.value.kind === 'failed') return 'The tags could not be loaded'
  return full.value ? `${MAX_TAGS} tags: remove one to add another` : 'Add a tag, then Enter'
})
</script>

<template>
  <section class="flex flex-col gap-2">
    <label
      :for="FIELD_ID"
      class="text-xs font-medium text-muted"
    >Tags</label>
    <ul
      v-if="tags.length"
      class="flex flex-wrap gap-1"
      aria-label="This board's tags"
    >
      <li
        v-for="t in tags"
        :key="t"
      >
        <UBadge
          :color="isReservedTag(t) ? 'primary' : 'neutral'"
          variant="subtle"
          :icon="isReservedTag(t) ? 'i-lucide-star' : undefined"
          class="gap-1"
        >
          {{ t }}
          <button
            v-if="!isReservedTag(t) || mayReserve"
            type="button"
            class="rounded-sm text-muted hover:text-default"
            :aria-label="`Remove the tag ${t}`"
            @click="remove(t)"
          >
            <UIcon
              name="i-lucide-x"
              class="size-3"
            />
          </button>
        </UBadge>
      </li>
    </ul>
    <UInput
      :id="FIELD_ID"
      v-model="typed"
      :disabled="!tagFieldEnabled(state)"
      :loading="state.kind === 'loading'"
      :color="error ? 'error' : undefined"
      :placeholder="placeholder"
      maxlength="40"
      autocomplete="off"
      autocapitalize="none"
      @keydown="onKey"
    />
    <p
      v-if="state.kind === 'loading'"
      class="text-xs text-muted"
      role="status"
    >
      Loading this board's tags…
    </p>
    <div
      v-else-if="state.kind === 'failed'"
      class="flex flex-wrap items-center gap-2 text-xs text-error"
      role="alert"
    >
      <span>Could not load this board's tags, so they cannot be changed yet.</span>
      <UButton
        size="xs"
        color="neutral"
        variant="soft"
        icon="i-lucide-refresh-cw"
        label="Try again"
        @click="load()"
      />
    </div>
    <p
      v-if="error"
      class="text-xs text-error"
      role="alert"
    >
      {{ error }}
    </p>
    <div
      v-if="offered.length && !full"
      class="flex flex-wrap gap-1"
      aria-label="Suggested tags"
    >
      <UButton
        v-for="s in offered"
        :key="s.tag"
        size="xs"
        color="neutral"
        variant="soft"
        icon="i-lucide-plus"
        :label="s.tag"
        :title="s.count ? `${s.count} public ${s.count === 1 ? 'board' : 'boards'}` : undefined"
        @click="add(s.tag, false)"
      />
    </div>
    <p class="text-xs text-muted">
      Up to {{ MAX_TAGS }} words that say what the board is: fuzz, audio, power-supply. They show in your board list and on the board's public page.
    </p>
  </section>
</template>
