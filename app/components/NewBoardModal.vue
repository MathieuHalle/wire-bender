<script setup lang="ts">
// The "New board" dialog: name, a preset or Custom (size and copper sides), then the new board's page opens.
import { COPPER_ITEMS, newBoardBody, presetNote, PRESET_ITEMS, SHAPE_ITEMS, shownSize, type Copper, type NewBoardDraft, type ShapeChoice } from '~/utils/newBoard'
import type { BoardSides } from '~core/boardPresets'
import { browserPaper } from '~/utils/paper'

const open = defineModel<boolean>('open', { default: false })

const fresh = (): NewBoardDraft => ({ name: '', preset: 'custom', cols: 30, rows: 20, type: 'one-sided', shape: 'rect', cornerHoles: 2 })
const draft = ref<NewBoardDraft>(fresh())
/** A preset's size shows read-only; Custom shows (and edits) the draft's own. */
const size = computed(() => shownSize(draft.value))
/** A preset not yet checked against a real board says so, under the menu. */
const note = computed(() => presetNote(draft.value))
const createErrors = ref<string[]>([])
const { me, load: loadMe } = useMe()
const SIDES = [
  { label: 'One-sided', value: 'one-sided' },
  { label: 'Two-sided', value: 'two-sided' }
]
/** A breadboard preset shows its kind (fixed): Custom makes soldered boards only. */
const sides = computed(() => (size.value.type === 'breadboard' ? [...SIDES, { label: 'Breadboard (solderless)', value: 'breadboard' }] : SIDES))
// A fresh form each time it opens.
watch(open, (o) => {
  if (!o) return
  draft.value = fresh()
  createErrors.value = []
})
async function create() {
  try {
    const { id } = await $fetch<{ id: string }>('/api/boards', { method: 'POST', body: newBoardBody(draft.value, browserPaper()) })
    open.value = false
    await navigateTo(`/b/${id}`)
  } catch (e) {
    createErrors.value = errorsOf(e)
    // A refusal for a limit: the page behind shows where the account stands now.
    if (me.value?.mode === 'public') void loadMe(true)
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="New board"
  >
    <template #body>
      <form
        id="new-board"
        class="space-y-3"
        @submit.prevent="create"
      >
        <UFormField
          label="Name"
          required
        >
          <UInput
            v-model="draft.name"
            class="w-full"
            autofocus
          />
        </UFormField>
        <UFormField label="Board">
          <USelect
            v-model="draft.preset"
            :items="PRESET_ITEMS"
            class="w-full"
          />
          <p
            v-if="note"
            class="mt-1 text-xs text-muted"
          >
            {{ note }}
          </p>
        </UFormField>
        <div class="flex gap-3">
          <UFormField label="Columns">
            <UInputNumber
              :model-value="size.cols"
              :disabled="size.fixed"
              :min="1"
              @update:model-value="(v: number | null) => (draft.cols = v)"
            />
          </UFormField>
          <UFormField label="Rows">
            <UInputNumber
              :model-value="size.rows"
              :disabled="size.fixed"
              :min="1"
              @update:model-value="(v: number | null) => (draft.rows = v)"
            />
          </UFormField>
        </div>
        <URadioGroup
          :model-value="size.type"
          :disabled="size.fixed"
          legend="Copper"
          orientation="horizontal"
          :items="sides"
          @update:model-value="(v: string) => (draft.type = v as BoardSides)"
        />
        <URadioGroup
          v-if="size.type !== 'breadboard'"
          :model-value="size.copper"
          :disabled="size.fixed"
          legend="Holes"
          orientation="horizontal"
          :items="COPPER_ITEMS"
          @update:model-value="(v: string) => (draft.copper = v as Copper)"
        />
        <div class="flex gap-3">
          <UFormField
            label="Shape"
            class="flex-1"
          >
            <USelect
              :model-value="size.shape"
              :items="SHAPE_ITEMS"
              :disabled="size.fixed"
              class="w-full"
              @update:model-value="(v: ShapeChoice) => (draft.shape = v)"
            />
          </UFormField>
          <UFormField
            v-if="size.shape === 'chamfer' || size.shape === 'notch'"
            label="Corner size (holes)"
          >
            <UInputNumber
              :model-value="draft.cornerHoles"
              :disabled="size.fixed"
              :min="1"
              @update:model-value="(v: number | null) => (draft.cornerHoles = v)"
            />
          </UFormField>
        </div>
        <ul
          v-if="createErrors.length"
          class="font-mono text-xs text-error"
        >
          <li
            v-for="e in createErrors"
            :key="e"
          >
            {{ e }}
          </li>
        </ul>
      </form>
    </template>
    <template #footer>
      <UButton
        variant="ghost"
        label="Cancel"
        @click="open = false"
      />
      <UButton
        type="submit"
        form="new-board"
        label="Create"
      />
    </template>
  </UModal>
</template>
