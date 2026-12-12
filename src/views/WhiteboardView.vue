<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import CourtCanvas from '@/components/CourtCanvas.vue'
import type { Diagram } from '@/types'

// Boards are added to the right and wrap below once a row is full. How many
// fit in a row follows Tailwind's breakpoints: one on phones (< sm), two on
// tablets (sm–lg), three on laptops and up (>= lg).
const MAX_PER_ROW = 3
function useMatch(query: string) {
  const mq = window.matchMedia(query)
  const matches = ref(mq.matches)
  const onChange = (e: MediaQueryListEvent) => (matches.value = e.matches)
  mq.addEventListener('change', onChange)
  onBeforeUnmount(() => mq.removeEventListener('change', onChange))
  return matches
}
const isTabletUp = useMatch('(min-width: 640px)')
const isLaptopUp = useMatch('(min-width: 1024px)')
const perRow = computed(() => (isLaptopUp.value ? MAX_PER_ROW : isTabletUp.value ? 2 : 1))

// The tab bar's height changes with the iOS home-indicator inset and the
// config banner, so it is measured rather than assumed.
const navHeight = ref(0)
const BAR_CLEAR = 64 // px: the controls (44) plus the gaps around them
let navObs: ResizeObserver | null = null
onMounted(() => {
  const nav = document.querySelector<HTMLElement>('nav.fixed')
  if (!nav) return
  navHeight.value = nav.offsetHeight
  navObs = new ResizeObserver(() => (navHeight.value = nav.offsetHeight))
  navObs.observe(nav)
})
onBeforeUnmount(() => navObs?.disconnect())

interface Board { id: number; diagram: Diagram }

let nextId = 0
function newBoard(): Board {
  return { id: nextId++, diagram: { courtType: 'half', elements: [] } }
}

const boards = ref<Board[]>([newBoard()])
const canvasRefs = ref<(InstanceType<typeof CourtCanvas> | null)[]>([])

const single = computed(() => boards.value.length === 1)
const columns = computed(() => Math.min(boards.value.length, perRow.value))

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

// ---------- snapshot of every board ----------
// Boards are laid out in the picture as they are on screen (one, two or
// three per row depending on screen width), on the page's black background.
const SNAP_SCALE = 2
const SNAP_GAP = 16 // css px between boards and around the edge

const snapshot = ref<{ url: string; blob: Blob; file: File } | null>(null)
const snapping = ref(false)

async function composeBoards(): Promise<Blob | null> {
  const parts = await Promise.all(
    boards.value.map((_, i) => canvasRefs.value[i]?.renderCanvas(SNAP_SCALE) ?? null),
  )
  const imgs = parts.filter((c): c is HTMLCanvasElement => !!c)
  if (!imgs.length) return null

  const gap = SNAP_GAP * SNAP_SCALE
  const per = perRow.value
  const cols = Math.min(imgs.length, per)
  const cellW = Math.max(...imgs.map((c) => c.width))
  const rows: HTMLCanvasElement[][] = []
  for (let i = 0; i < imgs.length; i += per) rows.push(imgs.slice(i, i + per))
  const rowH = rows.map((r) => Math.max(...r.map((c) => c.height)))

  const out = document.createElement('canvas')
  out.width = cols * cellW + (cols + 1) * gap
  out.height = rowH.reduce((a, b) => a + b, 0) + (rows.length + 1) * gap
  const ctx = out.getContext('2d')!
  ctx.fillStyle = '#000000' // ink-900
  ctx.fillRect(0, 0, out.width, out.height)

  let y = gap
  rows.forEach((row, r) => {
    row.forEach((c, col) => {
      const x = gap + col * (cellW + gap) + (cellW - c.width) / 2
      ctx.drawImage(c, x, y + (rowH[r] - c.height) / 2)
    })
    y += rowH[r] + gap
  })
  return new Promise((resolve) => out.toBlob(resolve, 'image/png'))
}

async function takeSnapshot() {
  if (snapping.value) return
  snapping.value = true
  try {
    const blob = await composeBoards()
    if (!blob) {
      window.alert('Could not capture the whiteboards.')
      return
    }
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
    const file = new File([blob], `whiteboard-${stamp}.png`, { type: 'image/png' })
    closeSnapshot()
    snapshot.value = { url: URL.createObjectURL(blob), blob, file }
  } finally {
    snapping.value = false
  }
}

// The share sheet is what offers "Save Image" (to Photos) on iOS and Android.
// It needs a fresh tap, which is why the picture is shown first and saved from
// its own button. Without share support the picture downloads instead.
const canShareFile = computed(() => {
  const f = snapshot.value?.file
  return !!f && typeof navigator.canShare === 'function' && navigator.canShare({ files: [f] })
})

async function saveSnapshot() {
  const snap = snapshot.value
  if (!snap) return
  if (canShareFile.value) {
    try {
      await navigator.share({ files: [snap.file], title: 'Whiteboard' })
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') window.alert('Could not open the share sheet.')
    }
    return
  }
  const a = document.createElement('a')
  a.href = snap.url
  a.download = snap.file.name
  a.click()
}

function closeSnapshot() {
  if (snapshot.value) URL.revokeObjectURL(snapshot.value.url)
  snapshot.value = null
}
onBeforeUnmount(closeSnapshot)

function exportBoard(i: number) {
  const name = single.value ? 'whiteboard.png' : `whiteboard-${i + 1}.png`
  canvasRefs.value[i]?.exportPng(name)
}
</script>

<template>
  <div class="pt-4">
    <div
      class="grid gap-4"
      :style="{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        // room to scroll the last row clear of the tab bar and the controls
        paddingBottom: single ? undefined : `${navHeight + BAR_CLEAR}px`,
      }"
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
      />
    </div>

    <!-- One set of board controls for the whole page, pinned bottom-left just
         above the tab bar (opposite each court's tools button). -->
    <div class="pointer-events-none fixed inset-x-0 z-[25]" :style="{ bottom: `${navHeight + 12}px` }">
      <div class="mx-auto max-w-screen-xl px-4">
        <div class="pointer-events-auto inline-flex gap-2 pl-3">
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
          <button
            class="tb-btn shadow-lg"
            title="Save all whiteboards as a picture"
            aria-label="Save all whiteboards as a picture"
            :disabled="snapping"
            @click="takeSnapshot"
          >
            <font-awesome-icon icon="fa-solid fa-camera" class="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>

    <!-- snapshot preview + save -->
    <div
      v-if="snapshot"
      class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/85 p-4 backdrop-blur"
      role="dialog"
      aria-modal="true"
      aria-label="Whiteboard picture"
      @click.self="closeSnapshot"
    >
      <img
        :src="snapshot.url"
        alt="All whiteboards"
        class="max-h-[70vh] max-w-full rounded-lg border border-ink-700 object-contain shadow-2xl"
      />
      <p class="text-center text-xs text-ink-400">
        {{ canShareFile ? 'Tap Save, then choose “Save Image” to add it to Photos.' : 'Or press and hold the picture to save it.' }}
      </p>
      <div class="flex gap-3">
        <button class="btn-ghost" @click="closeSnapshot">
          Close
        </button>
        <button class="btn-primary" @click="saveSnapshot">
          <font-awesome-icon :icon="canShareFile ? 'fa-solid fa-share-from-square' : 'fa-solid fa-download'" class="h-4 w-4" />
          {{ canShareFile ? 'Save to Photos' : 'Download' }}
        </button>
      </div>
    </div>
  </div>
</template>
