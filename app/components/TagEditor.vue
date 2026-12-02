<script setup lang="ts">
// A board's tags, for its owner (the Board tab): the tags as chips with a remove button, a
// field to add one, and suggestions (GET /api/tags). Every add or remove sends the whole list
// (PUT /api/boards/:id/tags); the server holds the rule and answers with the list as it is.
// A reserved tag (`featured`) is the admin's: it shows, is sent back as read, and only an admin can take it off.
import { MAX_TAGS, TAG_RULE, cleanTag, isReservedTag } from '~core/tags'

const props = defineProps<{
  /** The board's id (the owner's key). */
  boardId: string
  /** The tags the board had when it was read. */
  tags: string[]
  /** The tab is on show: suggestions only load then. */
  active: boolean
}>()

interface Suggestion { tag: string, count: number }

// Who may take a reserved tag off again: the admin (the local user is one). The server decides either way.
const { me } = useMe()
const mayReserve = computed(() => me.value?.mode === 'local' || !!me.value?.user?.isAdmin)

const tags = ref<string[]>([...props.tags])
watch(() => [props.boardId, props.tags] as const, () => {
  tags.value = [...props.tags]
  error.value = null
})
const own = computed(() => tags.value.filter(t => !isReservedTag(t)))
const full = computed(() => own.value.length >= MAX_TAGS)

const typed = ref('')
const error = ref<string | null>(null)
const saving = ref(false)

async function save(next: string[]) {
  if (saving.value) return false
  saving.value = true
  try {
    const r = await $fetch<{ tags: string[] }>(`/api/boards/${encodeURIComponent(props.boardId)}/tags`, { method: 'PUT', body: { tags: next } })
    tags.value = r.tags
    error.value = null
    return true
  } catch (e) {
    error.value = errorsOf(e).join(' ')
    return false
  } finally {
    saving.value = false
  }
}

async function add(raw: string) {
  const tag = cleanTag(raw)
  if (tag === null) {
    if (raw.trim() !== '') error.value = `That is not a tag: ${TAG_RULE}.`
    return
  }
  if (tags.value.includes(tag)) {
    typed.value = ''
    return
  }
  if (full.value && !isReservedTag(tag)) {
    error.value = `A board has at most ${MAX_TAGS} tags. Remove one first.`
    return
  }
  if (await save([...tags.value, tag])) typed.value = ''
}
const remove = (tag: string) => save(tags.value.filter(t => t !== tag))

function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault()
    void add(typed.value)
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
const offered = computed(() => suggestions.value.filter(s => !tags.value.includes(s.tag)).slice(0, 8))
</script>

<template>
  <section class="flex flex-col gap-2">
    <label
      for="board-info-tag"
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
            :disabled="saving"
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
      id="board-info-tag"
      v-model="typed"
      :disabled="saving"
      :color="error ? 'error' : undefined"
      :placeholder="full ? `${MAX_TAGS} tags: remove one to add another` : 'Add a tag, then Enter'"
      maxlength="40"
      autocomplete="off"
      autocapitalize="none"
      @keydown="onKey"
    />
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
        :disabled="saving"
        @click="add(s.tag)"
      />
    </div>
    <p class="text-xs text-muted">
      Up to {{ MAX_TAGS }} words that say what the board is: fuzz, audio, power-supply. They show in your board list and on the board's public page.
    </p>
  </section>
</template>
