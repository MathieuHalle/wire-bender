<script setup lang="ts">
// My boards. Navbar: the board count against the limit (when the server sets one), Import
// (a .wirebender.json or .zip) and New board. A notice says when no more boards can be made.
import { boardsLabel, limitNotice } from '~/utils/limits'

definePageMeta({ layout: 'dashboard', middleware: 'signed-in' })

const { me, load: loadMe } = useMe()
const count = computed(() => boardsLabel(me.value?.limits))
const notice = computed(() => limitNotice(me.value?.limits, me.value?.user?.isPremium ?? false))
// The count as it is now: a board made on another page is not in the `me` loaded earlier.
onMounted(() => {
  if (me.value?.mode === 'public') void loadMe(true)
})
const creating = ref(false)
const importErrors = ref<{ file: string, errors: string[] } | null>(null)
function onImportFailed(error: { file: string, errors: string[] }) {
  importErrors.value = error
  // A refusal for a limit: show where the account stands now.
  void loadMe(true)
}
</script>

<template>
  <UDashboardPanel id="boards">
    <template #header>
      <UDashboardNavbar title="My boards">
        <template
          v-if="me"
          #right
        >
          <span
            v-if="count"
            class="text-sm text-muted"
          >
            {{ count }}
          </span>
          <BoardImportButton
            @start="importErrors = null"
            @failed="onImportFailed"
          />
          <UButton
            icon="i-lucide-plus"
            label="New board"
            @click="creating = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UAlert
        v-if="notice"
        color="warning"
        variant="subtle"
        icon="i-lucide-gauge"
        :title="notice.title"
        :description="notice.description"
      />
      <UAlert
        v-if="importErrors"
        color="error"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="`${importErrors.file} was not imported`"
        close
        @update:open="importErrors = null"
      >
        <template #description>
          <ul class="max-h-[40dvh] overflow-y-auto font-mono text-xs">
            <li
              v-for="e in importErrors.errors"
              :key="e"
            >
              {{ e }}
            </li>
          </ul>
        </template>
      </UAlert>
      <BoardList list="mine" />
      <NewBoardModal v-model:open="creating" />
    </template>
  </UDashboardPanel>
</template>
