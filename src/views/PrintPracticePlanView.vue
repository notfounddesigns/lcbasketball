<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { usePracticePlan } from '@/composables/usePracticePlan'
import { blockRanges, blockTitle, formatDuration, formatPlanDate, formatTimeWindow, totalMinutes } from '@/lib/practice-utils'
import { diagramPhases } from '@/lib/diagram-utils'
import CourtCanvas from '@/components/CourtCanvas.vue'
import PrintToolbar from '@/components/PrintToolbar.vue'
import { printPage } from '@/lib/native'

const route = useRoute()
const { plans, fetchPlans } = usePracticePlan()

const plan = computed(() => plans.value.find((p) => p.id === route.params.id) ?? null)
const items = computed(() => plan.value?.items ?? [])
const ranges = computed(() => blockRanges(items.value, plan.value?.start_time))
const timeWindow = computed(() => formatTimeWindow(plan.value?.start_time ?? null, plan.value?.end_time ?? null))

// One row per time block, with the attached drill flattened into its phases so
// the sheet prints every phase of the play, not just the first. Built once here
// rather than in the template so each CourtCanvas keeps a stable diagram prop.
const rows = computed(() =>
  items.value.map((item, index) => ({
    item,
    range: ranges.value[index],
    title: blockTitle(item, index),
    phases: item.play ? diagramPhases(item.play.diagram) : [],
  })),
)

const ready = ref(false)

let printTimer: ReturnType<typeof setTimeout> | undefined

onMounted(async () => {
  if (!plans.value.length) await fetchPlans()
  ready.value = true
  // Nothing to print for a missing practice plan — show "not found" instead of
  // sending the loading screen to the printer.
  if (!plan.value) return
  // Wait for Teleport + CourtCanvas to mount into <body> before printing
  await nextTick()
  printTimer = setTimeout(() => void printPage(), 400)
})

onBeforeUnmount(() => clearTimeout(printTimer))
</script>

<template>
  <div v-if="!ready" class="flex h-screen items-center justify-center text-ink-500">
    Loading…
  </div>
  <div v-else-if="!plan" class="flex h-screen flex-col items-center justify-center gap-3 text-ink-500">
    <p>This practice plan couldn't be found.</p>
    <RouterLink to="/practice" class="btn-ghost text-sm">Back</RouterLink>
  </div>

  <!-- Teleport to <body> so the print CSS selector works — see PrintPlayView. -->
  <Teleport v-else to="body">
    <div class="print-sheet bg-white text-black">
      <PrintToolbar back-to="/practice" />
      <!-- Page 1: Quick View — the whole session at a glance, no diagrams -->
      <div class="print-page">
        <blockquote v-if="plan.quote" class="mb-4 text-center">
          <p class="text-base font-semibold italic leading-snug">&ldquo;{{ plan.quote }}&rdquo;</p>
          <footer v-if="plan.quote_author" class="mt-1 text-xs uppercase tracking-wide text-gray-500">&mdash; {{ plan.quote_author }}</footer>
        </blockquote>
        <header class="flex flex-col mb-5 border-b-2 border-black pb-3">
          <img src="/LCLogo.png" alt="LC Basketball" class="mx-auto mb-3 w-1/6" />
          <div class="flex items-baseline justify-between gap-4 text-sm font-semibold text-gray-600">
            <p class="uppercase tracking-wide">
              {{ formatPlanDate(plan.planned_for, { weekday: 'long', month: 'long' }) }}
              <span v-if="plan.name" class="block normal-case text-black">{{ plan.name }}</span>
              <span v-if="timeWindow" class="block normal-case">{{ timeWindow }}</span>
            </p>
            <span class="shrink-0">
              {{ items.length }} block{{ items.length === 1 ? '' : 's' }} · {{ formatDuration(totalMinutes(items)) }}
            </span>
          </div>
        </header>

        <div v-if="plan.notes" class="mb-5 rounded border border-gray-300 p-4">
          <p class="mb-1 text-xs font-bold uppercase tracking-wide text-gray-500">Session notes</p>
          <p class="whitespace-pre-wrap text-sm leading-relaxed">{{ plan.notes }}</p>
        </div>

        <table v-if="items.length" class="w-full border-collapse text-sm">
          <thead>
            <tr class="border-b border-gray-400 text-left text-xs uppercase tracking-wide text-gray-500">
              <th class="w-28 py-2 pr-2 font-bold">Time</th>
              <th class="w-20 py-2 pr-2 font-bold">Duration</th>
              <th class="py-2 font-bold">Block</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.item.id + '-quick'" class="break-inside-avoid border-b border-gray-200">
              <td class="py-2 pr-2 font-mono text-xs text-gray-600">{{ row.range.start }}–{{ row.range.end }}</td>
              <td class="py-2 pr-2 font-bold">{{ formatDuration(row.item.duration_min) }}</td>
              <td class="py-2 font-semibold">{{ row.title }}</td>
            </tr>
          </tbody>
        </table>

        <p v-else class="py-6 text-center text-sm text-gray-500">No time blocks in this plan.</p>
      </div>

      <!-- Detail pages: every block with its notes and drill diagrams -->
      <div class="print-page">
        <!-- <blockquote v-if="plan.quote" class="mb-4 text-center">
          <p class="text-base font-semibold italic leading-snug">&ldquo;{{ plan.quote }}&rdquo;</p>
          <footer v-if="plan.quote_author" class="mt-1 text-xs uppercase tracking-wide text-gray-500">&mdash; {{ plan.quote_author }}</footer>
        </blockquote> -->
        <header class="flex flex-col mb-5 border-b-2 border-black pb-3">
          <img src="/LCLogo.png" alt="LC Basketball" class="mx-auto mb-3 w-1/6" />
          <div class="flex items-baseline justify-between">
            <p class="mt-1 text-sm font-semibold uppercase tracking-wide text-gray-600">
              {{ formatPlanDate(plan.planned_for, { weekday: 'long', month: 'long' }) }}
              <span v-if="plan.name" class="block normal-case text-black">{{ plan.name }}</span>
              <span v-if="timeWindow" class="block normal-case">{{ timeWindow }}</span>
            </p>
            <span class="text-sm font-semibold text-gray-600">
              {{ items.length }} block{{ items.length === 1 ? '' : 's' }} · {{ formatDuration(totalMinutes(items)) }}
            </span>
          </div>
        </header>

        <div v-if="plan.notes" class="mb-5 rounded border border-gray-300 p-4">
          <p class="mb-1 text-xs font-bold uppercase tracking-wide text-gray-500">Session notes</p>
          <p class="whitespace-pre-wrap text-sm leading-relaxed">{{ plan.notes }}</p>
        </div>

        <table class="w-full border-collapse text-sm">
          <thead>
            <tr class="border-b border-gray-400 text-left text-xs uppercase tracking-wide text-gray-500">
              <th class="w-24 py-2 pr-2 font-bold">Time</th>
              <th class="w-14 py-2 pr-2 font-bold">Min</th>
              <th class="py-2 font-bold">Block</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.item.id" class="break-inside-avoid border-b border-gray-200 align-top">
              <td class="py-3 pr-2 font-mono text-xs text-gray-600">{{ row.range.start }}–{{ row.range.end }}</td>
              <td class="py-3 pr-2 font-bold">{{ row.item.duration_min }}</td>
              <td class="py-3">
                <p class="font-semibold">{{ row.title }}</p>
                <p v-if="row.item.play" class="text-xs uppercase tracking-wide text-gray-500">Drill: {{ row.item.play.name }}</p>
                <p v-if="row.item.notes" class="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{{ row.item.notes }}</p>
                <div v-if="row.item.play" class="mt-4 rounded p-1">
                  <header class="mb-4 flex items-baseline justify-between gap-3 border-b-2 border-black pb-3">
                    <h2 class="text-2xl font-extrabold tracking-tight">{{ row.item.play.name }}</h2>
                    <span v-if="row.phases.length > 1" class="shrink-0 text-sm font-semibold text-gray-600">
                      {{ row.phases.length }} phases
                    </span>
                  </header>

                  <!-- Multi-phase drills print as a grid so the whole sequence is on the sheet -->
                  <div :class="row.phases.length > 1 ? 'grid grid-cols-2 gap-4' : 'mx-auto w-1/2 max-w-lg'">
                    <figure v-for="(phase, p) in row.phases" :key="p" class="break-inside-avoid">
                      <figcaption
                        v-if="row.phases.length > 1"
                        class="mb-1 text-xs font-bold uppercase tracking-wide text-gray-500"
                      >
                        Phase {{ p + 1 }}
                      </figcaption>
                      <div class="court-diagram">
                        <CourtCanvas
                          :model-value="phase"
                          :editable="false"
                          :total-phases="row.phases.length"
                          auto-height
                        />
                      </div>
                    </figure>
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <p v-if="!items.length" class="py-6 text-center text-sm text-gray-500">No time blocks in this plan.</p>
      </div>
    </div>
  </Teleport>
</template>

<style>
/* ── PRINT ── */
@media print {
  /* Hide everything except the teleported print-sheet (direct body child).
     Keyed on the sheet being in the DOM: these global styles stay loaded after
     leaving the route and must not blank other pages' printouts. */
  body:has(> .print-sheet) > *:not(.print-sheet) { display: none !important; }
  html:has(.print-sheet), body:has(> .print-sheet) { background: white !important; overflow: visible !important; }
  .print-sheet { display: block !important; }
  .print-page {
    page-break-after: always;
    break-after: page;
    padding: 1.5rem;
  }
  .print-page:last-child {
    page-break-after: avoid;
    break-after: avoid;
  }
}

/* ── SCREEN (print preview) ── */
@media screen {
  .print-sheet {
    position: fixed;
    inset: 0;
    z-index: 9999;
    overflow-y: auto;
    padding: 2rem;
  }
  .print-page {
    max-width: 720px;
    margin: 0 auto 4rem;
  }
}
</style>
