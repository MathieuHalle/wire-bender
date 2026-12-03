<script setup lang="ts">
// The Place tool's picker, in the Edit tab: search the library, pick a part and its size.
// The last five parts placed come first (this browser only: a convenience, not board state).
import { CATALOGUE_BY_ID, CATEGORIES, searchCatalogue, type CatalogueEntry } from '~core/catalogue'
import { FOOTPRINTS } from '~core/footprints'
import { placeHelp, type PlaceChoice } from '~/utils/place'

const props = defineProps<{
  /** The last choice set down: it goes to the front of the recent list. */
  lastPlaced?: PlaceChoice | null
}>()
const choice = defineModel<PlaceChoice | null>({ required: true })

const RECENT_KEY = 'wirebender.recentParts'
const RECENT_MAX = 5
const query = ref('')
const recent = ref<PlaceChoice[]>([])

onMounted(() => {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    if (Array.isArray(raw)) recent.value = raw.filter(isChoice).slice(0, RECENT_MAX)
  } catch {
    // No storage (private window, blocked): no recent list.
  }
})

/** A stored choice the catalogue still offers. */
function isChoice(c: unknown): c is PlaceChoice {
  const x = c as PlaceChoice | null
  return !!x && typeof x === 'object' && !!CATALOGUE_BY_ID[x.entry]?.sizes.some(s => s.footprint === x.footprint)
}

watch(() => props.lastPlaced, (c) => {
  if (!c) return
  recent.value = [c, ...recent.value.filter(r => r.entry !== c.entry || r.footprint !== c.footprint)].slice(0, RECENT_MAX)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent.value))
  } catch {
    // Storage full or blocked: the list lives until the page closes.
  }
})

const groups = computed(() => {
  const found = searchCatalogue(query.value)
  return CATEGORIES.map(c => ({ category: c, entries: found.filter(e => e.category === c) })).filter(g => g.entries.length)
})

const entry = computed<CatalogueEntry | null>(() => (choice.value ? CATALOGUE_BY_ID[choice.value.entry] ?? null : null))
const sizeItems = computed(() => entry.value?.sizes.map(s => ({ label: s.label, value: s.footprint })) ?? [])
const footprint = computed({
  get: () => choice.value?.footprint,
  set: (f) => {
    if (choice.value && f) choice.value = { ...choice.value, footprint: f }
  }
})

function pick(e: CatalogueEntry) {
  choice.value = { entry: e.id, footprint: e.defaultFootprint }
}

const recentLabel = (c: PlaceChoice) => {
  const e = CATALOGUE_BY_ID[c.entry]!
  const s = e.sizes.find(x => x.footprint === c.footprint)!
  return e.sizes.length > 1 ? `${e.name}, ${s.label}` : e.name
}
/** A touch screen: the copy follows no pointer, so placing takes a tap to aim and a tap to set down. */
const coarse = ref(false)
onMounted(() => {
  coarse.value = window.matchMedia?.('(pointer: coarse)').matches ?? false
})
/** What placing the chosen part takes: one click, or one per lead. */
const help = computed(() => placeHelp(!!(choice.value && FOOTPRINTS[choice.value.footprint]?.twoLead), coarse.value))

const isPicked = (c: PlaceChoice) => choice.value?.entry === c.entry && choice.value?.footprint === c.footprint
</script>

<template>
  <div class="mt-2 space-y-2">
    <UInput
      v-model="query"
      size="xs"
      class="w-full"
      icon="i-lucide-search"
      placeholder="Search parts (dip 8, header 2x5, relay…)"
      aria-label="Search parts"
    />
    <div
      v-if="entry"
      class="space-y-1 rounded border border-default p-2"
    >
      <p class="text-xs font-medium">
        {{ entry.name }} <span class="text-muted">({{ entry.prefix }})</span>
      </p>
      <USelect
        v-if="sizeItems.length > 1"
        v-model="footprint"
        :items="sizeItems"
        size="xs"
        class="w-full"
        aria-label="Size"
      />
      <p class="text-xs text-muted">
        {{ help }}
      </p>
    </div>
    <div
      v-if="recent.length && !query"
      class="space-y-1"
    >
      <h3 class="text-xs text-muted">
        Recent
      </h3>
      <div class="flex flex-wrap gap-1">
        <UButton
          v-for="c in recent"
          :key="`${c.entry}:${c.footprint}`"
          size="xs"
          :variant="isPicked(c) ? 'solid' : 'outline'"
          :label="recentLabel(c)"
          @click="choice = { ...c }"
        />
      </div>
    </div>
    <div
      class="max-h-72 space-y-2 overflow-y-auto"
      role="listbox"
      aria-label="Parts"
    >
      <section
        v-for="g in groups"
        :key="g.category"
      >
        <h3 class="text-xs text-muted">
          {{ g.category }}
        </h3>
        <button
          v-for="e in g.entries"
          :key="e.id"
          type="button"
          role="option"
          :aria-selected="choice?.entry === e.id"
          class="block w-full rounded px-2 py-0.5 text-left text-xs hover:bg-elevated"
          :class="choice?.entry === e.id ? 'bg-elevated font-medium' : ''"
          @click="pick(e)"
        >
          {{ e.name }}
        </button>
      </section>
      <p
        v-if="!groups.length"
        class="text-xs text-muted"
      >
        No part matches “{{ query }}”.
      </p>
    </div>
  </div>
</template>
