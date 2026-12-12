<script setup lang="ts">
import { computed, ref } from 'vue'
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import CourtCanvas from '@/components/CourtCanvas.vue'
import type { Diagram } from '@/types'

// Boards are added to the right, at most three to a row, then wrap below.
const MAX_PER_ROW = 3

interface Board { id: number; diagram: Diagram }

let nextId = 0
function newBoard(): Board {
  return { id: nextId++, diagram: { courtType: 'half', elements: [] } }
}

const boards = ref<Board[]>([newBoard()])
const canvasRefs = ref<(InstanceType<typeof CourtCanvas> | null)[]>([])

const single = computed(() => boards.value.length === 1)
const columns = computed(() => Math.min(boards.value.length, MAX_PER_ROW))

function addBoard() {
  boards.value.push(newBoard())
}

// Removes the last board; asks first if something has been drawn on it.
function removeBoard() {
  if (boards.value.length <= 1) return
  const last = boards.value[boards.value.length - 1]
  if (last.diagram.elements.length && !confirm('Remove this whiteboard and its drawing?')) return
  boards.value.pop()
}

function exportBoard(i: number) {
  const name = single.value ? 'whiteboard.png' : `whiteboard-${i + 1}.png`
  canvasRefs.value[i]?.exportPng(name)
}
</script>

<template>
  <div class="pt-4">
    <div
      class="grid gap-4"
      :style="{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }"
    >
      <CourtCanvas
        v-for="(b, i) in boards"
        :key="b.id"
        :ref="(el) => (canvasRefs[i] = el as InstanceType<typeof CourtCanvas> | null)"
        v-model="b.diagram"
        :total-phases="1"
        tool="pen"
        editable
        :auto-height="!single"
        @export-png="exportBoard(i)"
      >
        <template v-if="i === boards.length - 1" #corner>
          <div class="flex gap-2">
            <button
              class="tb-btn shadow-lg"
              title="Remove whiteboard"
              aria-label="Remove whiteboard"
              :disabled="single"
              @click="removeBoard"
            >
              <font-awesome-icon icon="fa-solid fa-minus" class="h-5 w-5" />
            </button>
            <button class="tb-btn shadow-lg" title="Add whiteboard" aria-label="Add whiteboard" @click="addBoard">
              <font-awesome-icon icon="fa-solid fa-plus" class="h-5 w-5" />
            </button>
          </div>
        </template>
      </CourtCanvas>
    </div>
  </div>
</template>
