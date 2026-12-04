<script setup lang="ts">
// A stripboard's cuts on the bottom side, drawn again over the part labels: the bare patch and
// its scraped ring, then the hole as every hole is drawn. `board/Holes.vue` draws the same under
// everything; this copy is what keeps a cut readable under a chip, whose ghost label would lie
// over it (the bottom view is for the copper, the cuts and the joints).
import { parseHole } from '~core/holes'
import type { BoardFile } from '~core/schema'
import type { Geo } from '~/utils/boardView'

const props = defineProps<{ board: BoardFile, geo: Geo }>()

const cuts = computed(() => (props.board.cuts ?? []).map(n => ({ n, ...props.geo.pt(parseHole(n)) })))
</script>

<template>
  <g
    v-if="cuts.length"
    pointer-events="none"
  >
    <template
      v-for="c in cuts"
      :key="c.n"
    >
      <circle
        :cx="c.x"
        :cy="c.y"
        r="1.05"
        fill="#dde8e0"
        stroke="#8a5a2b"
        stroke-width="0.18"
      />
      <circle
        :cx="c.x"
        :cy="c.y"
        r="0.85"
        fill="#c4cfc8"
        stroke="#a6b5ab"
        stroke-width="0.12"
      />
      <circle
        :cx="c.x"
        :cy="c.y"
        r="0.45"
        fill="#6f7d75"
      />
    </template>
  </g>
</template>
