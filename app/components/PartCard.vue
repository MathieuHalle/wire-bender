<script setup lang="ts">
// The part selected in Inspect, at the top of the Edit tab: its ref, value and label (each
// saved on Enter or on leaving the field, one edit each) and Delete. Off while editing is.
import { FOOTPRINTS } from '~core/footprints'
import type { Part } from '~core/schema'
import type { PartFields } from '~core/placeParts'

const props = defineProps<{
  part: Part
  /** No edits (3D, not live, view only): the fields show, read-only. */
  locked?: boolean
  lockedTitle?: string
}>()
const emit = defineEmits<{
  /** Returns through `done`: false when refused, so the field shows the part's value again. */
  edit: [fields: PartFields, done: (ok: boolean) => void]
  delete: []
  close: []
}>()

const FIELDS = [
  { key: 'ref', label: 'Ref', placeholder: '' },
  { key: 'value', label: 'Value', placeholder: '10k, 1N4148, NE555…' },
  { key: 'label', label: 'Label', placeholder: 'pull-up, power LED…' }
] as const
type Key = (typeof FIELDS)[number]['key']

const draft = reactive<Record<Key, string>>({ ref: '', value: '', label: '' })
const fromPart = () => {
  draft.ref = props.part.ref
  draft.value = props.part.value ?? ''
  draft.label = props.part.label ?? ''
}
// A remote change (or our own edit landing) shows the part as it is now.
watch(() => props.part, fromPart, { immediate: true })

const fp = computed(() => FOOTPRINTS[props.part.footprint])
const unassigned = computed(() => Object.values(props.part.pins).filter(n => n === null).length)

function save(key: Key) {
  const now = key === 'ref' ? props.part.ref : props.part[key] ?? ''
  if (draft[key].trim() === now) return
  emit('edit', { [key]: draft[key] }, ok => ok || fromPart())
}
</script>

<template>
  <section
    class="space-y-2 rounded border border-default p-2"
    aria-label="Selected part"
  >
    <div class="flex items-center justify-between gap-2">
      <h2 class="text-lg font-medium">
        {{ part.ref }}
      </h2>
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-x"
        aria-label="Close"
        title="Close (Esc)"
        @click="emit('close')"
      />
    </div>
    <p class="text-xs text-muted">
      {{ fp?.name ?? part.footprint }} · {{ Object.keys(part.pins).length }} pins<template v-if="unassigned">
        ({{ unassigned }} not on a net)
      </template>
    </p>
    <label
      v-for="f in FIELDS"
      :key="f.key"
      class="block text-xs"
    >
      <span class="text-muted">{{ f.label }}</span>
      <UInput
        v-model="draft[f.key]"
        size="xs"
        class="w-full"
        :placeholder="f.placeholder"
        :disabled="locked"
        :title="locked ? lockedTitle : undefined"
        @keydown.enter="save(f.key)"
        @keydown.esc="fromPart()"
        @blur="save(f.key)"
      />
    </label>
    <UButton
      size="xs"
      color="error"
      variant="outline"
      icon="i-lucide-trash-2"
      label="Delete"
      :disabled="locked"
      :title="locked ? lockedTitle : 'Delete (Del)'"
      @click="emit('delete')"
    />
  </section>
</template>
