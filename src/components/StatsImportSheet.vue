<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useStats } from '@/composables/useStats'
import { useToast } from '@/composables/useToast'
import { buildImportPlan, statsTemplateCsv } from '@/lib/stats-import'
import { downloadCsv, playerLabel } from '@/lib/stats-utils'
import { ArrowDownTrayIcon, DocumentArrowUpIcon } from '@heroicons/vue/24/outline'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const { players, games, allEvents, error, importStats } = useStats()
const { toast } = useToast()

const MAX_ISSUES_SHOWN = 15

const fileName = ref<string | null>(null)
const csvText = ref<string | null>(null)
const importing = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

// Recomputed if the roster or games change while the sheet is open.
const plan = computed(() =>
  csvText.value == null ? null : buildImportPlan(csvText.value, players.value, games.value, allEvents.value),
)
const importable = computed(() => plan.value?.games.filter((g) => !g.skipped) ?? [])
const canImport = computed(
  () => !!plan.value && !plan.value.errors.length && importable.value.length > 0 && !importing.value,
)

function reset() {
  fileName.value = null
  csvText.value = null
  if (fileInput.value) fileInput.value.value = ''
}

watch(() => props.open, (open) => { if (!open) reset() })

function downloadTemplate() {
  downloadCsv('stats-import-template.csv', statsTemplateCsv(players.value))
}

async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  fileName.value = file.name
  csvText.value = await file.text()
}

function issueLabel(i: { line: number; message: string }) {
  return i.line ? `Line ${i.line}: ${i.message}` : i.message
}

async function onImport() {
  if (!plan.value || !canImport.value) return
  importing.value = true
  try {
    const res = await importStats(plan.value)
    if (!res) {
      toast('Import failed', 'error')
      return
    }
    const parts = [`${res.games} game${res.games === 1 ? '' : 's'}`, `${res.events} stats`]
    if (res.players) parts.push(`${res.players} new player${res.players === 1 ? '' : 's'}`)
    toast(`Imported ${parts.join(', ')}`, 'success', 4000)
    emit('close')
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition-opacity duration-300 ease-out"
      enter-from-class="opacity-0"
      leave-active-class="transition-opacity duration-200 ease-in"
      leave-to-class="opacity-0"
    >
      <div v-if="open" class="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" @click="emit('close')" />
    </Transition>
    <Transition
      enter-active-class="transition-transform duration-300 ease-out"
      enter-from-class="-translate-y-full"
      leave-active-class="transition-transform duration-200 ease-in"
      leave-to-class="-translate-y-full"
    >
      <div
        v-if="open"
        class="fixed inset-x-0 top-0 z-50 max-h-[90dvh] w-full overflow-y-auto rounded-b-3xl border-b border-ink-700 bg-ink-900 px-4 pb-8 pt-4 shadow-2xl lg:mx-auto lg:mt-10 lg:w-1/2"
      >
        <div class="mb-4 flex items-center justify-between">
          <h2 class="font-stencil text-lg font-bold">Import Stats</h2>
          <button class="btn-ghost py-1 text-sm" @click="emit('close')">Cancel</button>
        </div>

        <div class="flex flex-col gap-4 text-sm">
          <!-- Step 1: template -->
          <div class="card p-3">
            <p class="label">1. Fill in the template</p>
            <p class="mb-3 text-xs leading-relaxed text-ink-500">
              One row per player per game, with <strong class="text-chalk">Date</strong> and
              <strong class="text-chalk">Opponent</strong> on every row. FGM/FGA include threes.
              PTS and REB are optional checks. Rows with no stats are skipped, and players not
              on the roster are added. Box-score exports use this format too.
            </p>
            <button class="btn-ghost text-xs" @click="downloadTemplate">
              <ArrowDownTrayIcon class="h-4 w-4" />Download template
            </button>
          </div>

          <!-- Step 2: file -->
          <div class="card p-3">
            <p class="label">2. Choose the CSV</p>
            <label class="btn-ghost cursor-pointer text-xs">
              <DocumentArrowUpIcon class="h-4 w-4" />
              <span class="truncate">{{ fileName ?? 'Choose file…' }}</span>
              <input ref="fileInput" type="file" accept=".csv,text/csv" class="sr-only" @change="onFile" />
            </label>
          </div>

          <!-- Preview -->
          <template v-if="plan">
            <div
              v-if="plan.errors.length"
              class="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300"
            >
              <p class="mb-1 font-semibold">Fix these and choose the file again — nothing has been imported.</p>
              <ul class="list-disc space-y-0.5 pl-4">
                <li v-for="(e, i) in plan.errors.slice(0, MAX_ISSUES_SHOWN)" :key="i">{{ issueLabel(e) }}</li>
              </ul>
              <p v-if="plan.errors.length > MAX_ISSUES_SHOWN" class="mt-1">
                …and {{ plan.errors.length - MAX_ISSUES_SHOWN }} more.
              </p>
            </div>

            <template v-else>
              <div
                v-if="plan.warnings.length"
                class="rounded-xl border border-yellow-500/30 bg-yellow-500/10 p-3 text-xs text-yellow-300"
              >
                <ul class="list-disc space-y-0.5 pl-4">
                  <li v-for="(w, i) in plan.warnings.slice(0, MAX_ISSUES_SHOWN)" :key="i">{{ issueLabel(w) }}</li>
                </ul>
                <p v-if="plan.warnings.length > MAX_ISSUES_SHOWN" class="mt-1">
                  …and {{ plan.warnings.length - MAX_ISSUES_SHOWN }} more.
                </p>
              </div>

              <div class="card p-3">
                <p class="label">3. Review</p>
                <ul class="space-y-1.5">
                  <li v-for="g in plan.games" :key="g.key" class="flex items-center gap-2 text-xs">
                    <span class="grow" :class="g.skipped ? 'text-ink-500 line-through' : ''">
                      <span class="font-semibold">vs {{ g.opponent }}</span>
                      <span class="text-ink-500"> · {{ g.played_on }}</span>
                    </span>
                    <span class="font-mono text-ink-500">
                      {{ g.playerKeys.size }} players · {{ g.points }} pts
                    </span>
                    <span
                      class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                      :class="g.skipped
                        ? 'bg-ink-700 text-ink-500'
                        : g.existingId ? 'bg-away/20 text-chalk' : 'bg-home/20 text-home'"
                    >{{ g.skipped ? 'Has stats — skipped' : g.existingId ? 'Existing game' : 'New game' }}</span>
                  </li>
                </ul>
                <p v-if="plan.games.some((g) => g.skipped)" class="mt-2 text-xs text-ink-500">
                  Skipped games already have recorded stats. To re-import one, delete it first.
                </p>
                <p v-if="plan.newPlayers.length" class="mt-2 text-xs text-ink-500">
                  Adds to roster:
                  <span class="text-chalk">{{ plan.newPlayers.map(playerLabel).join(', ') }}</span>
                </p>
              </div>
            </template>
          </template>

          <p v-if="error" class="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {{ error }}
          </p>

          <button class="btn-primary py-3 text-sm font-semibold" :disabled="!canImport" @click="onImport">
            {{ importing
              ? 'Importing…'
              : importable.length
                ? `Import ${importable.length} game${importable.length === 1 ? '' : 's'}`
                : 'Import' }}
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
