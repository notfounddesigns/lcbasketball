<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useStats } from '@/composables/useStats'
import { useToast } from '@/composables/useToast'
import { useConfirm } from '@/composables/useConfirm'
import { buildImportPlan, statsTemplateCsv } from '@/lib/stats-import'
import { compareByNumber, downloadCsv, playerLabel } from '@/lib/stats-utils'
import { ArrowDownTrayIcon, DocumentArrowUpIcon } from '@heroicons/vue/24/outline'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const { players, games, allEvents, seasonTotals, error, importStats, clearSeasonTotals } = useStats()
const { toast } = useToast()
const { confirm } = useConfirm()

const MAX_ISSUES_SHOWN = 15

const fileName = ref<string | null>(null)
const csvText = ref<string | null>(null)
const importing = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

// The coach's picks for CSV names that aren't on the roster, by the name's
// import key: a roster player's id, or null to add a new player.
const choices = ref<Record<string, string | null>>({})
const rosterOptions = computed(() => players.value.filter((p) => !p.scout_team).sort(compareByNumber))

// Recomputed if the roster or games change while the sheet is open.
const plan = computed(() =>
  csvText.value == null
    ? null
    : buildImportPlan(
        csvText.value, players.value, games.value, allEvents.value, seasonTotals.value, choices.value,
      ),
)
const importable = computed(() => plan.value?.games.filter((g) => !g.skipped) ?? [])
const totalsCount = computed(() => plan.value?.totals.length ?? 0)
const canImport = computed(
  () =>
    !!plan.value && !plan.value.errors.length && (importable.value.length > 0 || totalsCount.value > 0)
    && !importing.value,
)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const importLabel = computed(() => {
  const parts = []
  if (importable.value.length) parts.push(plural(importable.value.length, 'game'))
  if (totalsCount.value) parts.push(`season totals for ${plural(totalsCount.value, 'player')}`)
  return parts.length ? `Import ${parts.join(' + ')}` : 'Import'
})

// Names for the season-totals preview: roster players by id, new ones by name.
function totalPlayerName(key: string) {
  if (key.startsWith('id:')) {
    const p = players.value.find((x) => x.id === key.slice(3))
    return p ? playerLabel(p) : 'Unknown'
  }
  const p = plan.value?.newPlayers.find((x) => x.key === key)
  return p ? playerLabel(p) : key
}

async function onClearTotals() {
  const ok = await confirm({
    title: 'Clear season totals',
    message: `Remove the imported season totals for ${plural(seasonTotals.value.length, 'player')}? Tracked and imported games are not affected.`,
    confirmText: 'Clear',
    tone: 'danger',
  })
  if (ok && (await clearSeasonTotals())) toast('Season totals cleared')
}

function reset() {
  fileName.value = null
  csvText.value = null
  choices.value = {}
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
  choices.value = {}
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
    const parts = []
    if (res.games) parts.push(plural(res.games, 'game'), `${res.events} stats`)
    if (res.totals) parts.push(`season totals for ${plural(res.totals, 'player')}`)
    if (res.players) parts.push(plural(res.players, 'new player'))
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
            <p class="mb-2 text-xs leading-relaxed text-ink-500">
              <strong class="text-chalk">Single games:</strong> one row per player per game, with
              <strong class="text-chalk">Date</strong> and <strong class="text-chalk">Opponent</strong>
              filled in. Leave GP blank. Box-score exports use this format too.
            </p>
            <p class="mb-2 text-xs leading-relaxed text-ink-500">
              <strong class="text-chalk">Several games at once:</strong> leave Date and Opponent blank
              and fill in <strong class="text-chalk">GP</strong> with each player's totals over those
              games. These count toward season stats only, not toward any game. Only use them for games
              not tracked in the app. Re-importing a player's totals replaces the earlier ones.
            </p>
            <p class="mb-3 text-xs leading-relaxed text-ink-500">
              FGM/FGA include threes. PTS and REB are optional checks. Rows with no stats are skipped,
              and names not on the roster can be matched to a player or added as new.
            </p>
            <button class="btn-ghost text-xs" @click="downloadTemplate">
              <ArrowDownTrayIcon class="h-4 w-4" />Download template
            </button>
            <p v-if="seasonTotals.length" class="mt-3 flex items-center gap-2 text-xs text-ink-500">
              <span class="grow">Season totals imported for {{ plural(seasonTotals.length, 'player') }}.</span>
              <button class="btn-ghost py-1 text-xs" @click="onClearTotals">Clear</button>
            </p>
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
                <ul v-if="plan.games.length" class="space-y-1.5">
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
                <template v-if="plan.totals.length">
                  <p class="mb-1.5 text-xs font-semibold" :class="plan.games.length ? 'mt-3' : ''">
                    Season totals <span class="font-normal text-ink-500">· not tied to a game</span>
                  </p>
                  <ul class="space-y-1.5">
                    <li v-for="t in plan.totals" :key="t.playerKey" class="flex items-center gap-2 text-xs">
                      <span class="grow font-semibold">{{ totalPlayerName(t.playerKey) }}</span>
                      <span class="font-mono text-ink-500">{{ t.gp }} GP · {{ t.points }} pts</span>
                      <span
                        class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                        :class="t.replaces ? 'bg-away/20 text-chalk' : 'bg-home/20 text-home'"
                      >{{ t.replaces ? 'Replaces' : 'New' }}</span>
                    </li>
                  </ul>
                </template>
                <template v-if="plan.unmatched.length">
                  <p class="mb-1 mt-3 text-xs font-semibold">Names not on the roster</p>
                  <p class="mb-1.5 text-xs text-ink-500">
                    Check each one: pick the roster player it belongs to, or add a new player.
                  </p>
                  <ul class="space-y-1.5">
                    <li v-for="u in plan.unmatched" :key="u.key" class="flex items-center gap-2 text-xs">
                      <span class="grow font-semibold">{{ playerLabel(u) }}</span>
                      <select
                        class="input w-1/2 py-1 text-xs"
                        :class="u.playerId ? '' : 'text-home'"
                        :aria-label="`Roster player for ${u.name}`"
                        :value="u.playerId ?? ''"
                        @change="choices = { ...choices, [u.key]: ($event.target as HTMLSelectElement).value || null }"
                      >
                        <option value="">Add as new player</option>
                        <option v-for="p in rosterOptions" :key="p.id" :value="p.id">{{ playerLabel(p) }}</option>
                      </select>
                    </li>
                  </ul>
                </template>
              </div>
            </template>
          </template>

          <p v-if="error" class="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {{ error }}
          </p>

          <button class="btn-primary py-3 text-sm font-semibold" :disabled="!canImport" @click="onImport">
            {{ importing ? 'Importing…' : importLabel }}
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
