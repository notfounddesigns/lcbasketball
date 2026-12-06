import { ref } from 'vue'
import { supabase, isSupabaseConfigured } from '@/lib/supabase'
import type { Game, Player, SeasonTotal, StatEvent, StatType, SubEvent } from '@/types'
import { useAccess } from '@/composables/useAccess'
import { gameKey, newPlayerKey, type ImportPlan } from '@/lib/stats-import'

export interface ImportResult {
  games: number
  players: number
  events: number
  /** Players whose season totals were written. */
  totals: number
}

const { teamScope, teamColumns, migrated, currentTeamId } = useAccess()

// Module-level singletons — state is shared across all component instances.
// Intentional for a single-coach app; revisit if multi-user context is ever needed.
// Our roster. Scouted opponents' players share the table (so their stat and
// shot events keep foreign keys) but are kept apart in scoutPlayers, so the
// roster, season totals and play editor never see them.
const players = ref<Player[]>([])
const scoutPlayers = ref<Player[]>([])
const games = ref<Game[]>([])
const events = ref<StatEvent[]>([])
const allEvents = ref<StatEvent[]>([])
const subEvents = ref<SubEvent[]>([])
// Imported multi-game totals for the current team (games not in the app).
const seasonTotals = ref<SeasonTotal[]>([])
const loading = ref(false)
const error = ref<string | null>(null)

export function useStats() {
  async function fetchPlayers() {
    if (!isSupabaseConfigured) {
      error.value = 'Supabase not configured — see README.'
      return
    }
    const scope = await teamScope()
    if (scope.skip) {
      players.value = []
      scoutPlayers.value = []
      return
    }
    const order = <T extends { order: (c: string, o: object) => T }>(q: T) =>
      q.order('number', { ascending: true, nullsFirst: false }).order('name', { ascending: true })

    if (!scope.teamId) {
      // Before the roles migration: one shared roster.
      const { data, error: err } = await order(supabase.from('players').select('*'))
      if (err) {
        error.value = err.message
        return
      }
      const all = (data ?? []) as Player[]
      players.value = all.filter((p) => !p.scout_team)
      scoutPlayers.value = all.filter((p) => !!p.scout_team)
      return
    }
    // The team's roster (a player can be on several teams), plus the
    // opponents' players this team has scouted.
    const [roster, scouted] = await Promise.all([
      order(supabase.from('players').select('*, team_players!inner(team_id)').eq('team_players.team_id', scope.teamId)),
      order(supabase.from('players').select('*').eq('scout_for_team', scope.teamId)),
    ])
    if (roster.error || scouted.error) {
      error.value = (roster.error ?? scouted.error)!.message
      return
    }
    players.value = ((roster.data ?? []) as (Player & { team_players?: unknown })[])
      .map(({ team_players: _tp, ...p }) => p as Player)
      .filter((p) => !p.scout_team)
    scoutPlayers.value = (scouted.data ?? []) as Player[]
  }

  async function fetchGames() {
    if (!isSupabaseConfigured) {
      error.value = 'Supabase not configured — see README.'
      return
    }
    const scope = await teamScope()
    if (scope.skip) {
      games.value = []
      return
    }
    let query = supabase.from('games').select('*')
    if (scope.teamId) query = query.eq('team_id', scope.teamId)
    const { data, error: err } = await query.order('played_on', { ascending: false })
    if (err) error.value = err.message
    else games.value = (data ?? []) as Game[]
  }

  // Each game switch bumps these, so a slow response for the game the coach
  // just left can't overwrite (or be added to) the one they opened.
  let eventsReq = 0
  let subsReq = 0

  async function fetchEvents(gameId: string) {
    const req = ++eventsReq
    events.value = []
    loading.value = true
    const { data, error: err } = await supabase
      .from('stat_events')
      .select('*')
      .eq('game_id', gameId)
      .order('created_at', { ascending: true })
    if (req !== eventsReq) return
    if (err) error.value = err.message
    else events.value = (data ?? []) as StatEvent[]
    loading.value = false
  }

  async function addPlayer(p: Omit<Player, 'id'>): Promise<Player | null> {
    const teamId = migrated.value ? currentTeamId.value : null
    // A scouted opponent's player belongs to the team that scouted them; one
    // of ours joins the current team's roster.
    const row = p.scout_team && teamId ? { ...p, scout_for_team: teamId } : p
    const { data, error: err } = await supabase.from('players').insert(row).select().single()
    if (err) {
      error.value = err.message
      return null
    }
    if (teamId && !p.scout_team) {
      const { error: linkErr } = await supabase
        .from('team_players')
        .insert({ team_id: teamId, player_id: (data as Player).id })
      if (linkErr) error.value = linkErr.message
    }
    await fetchPlayers()
    return data as Player
  }

  async function updatePlayer(id: string, patch: Partial<Omit<Player, 'id'>>): Promise<Player | null> {
    const { data, error: err } = await supabase.from('players').update(patch).eq('id', id).select().single()
    if (err) { error.value = err.message; return null }
    await fetchPlayers()
    return data as Player
  }


  async function createGame(g: Omit<Game, 'id' | 'created_at'>): Promise<Game | null> {
    // Never persist a blank opponent — it renders as an empty card in the games list.
    const opponent = g.opponent?.trim()
    if (!opponent) {
      error.value = 'Opponent name is required.'
      return null
    }
    g = { ...g, opponent }
    const { data, error: err } = await supabase.from('games').insert({ ...g, ...teamColumns() }).select().single()
    if (err) {
      error.value = err.message
      return null
    }
    games.value = [data as Game, ...games.value]
    return data as Game
  }

  async function updateGame(id: string, patch: Partial<Omit<Game, 'id' | 'created_at'>>): Promise<Game | null> {
    const { data, error: err } = await supabase.from('games').update(patch).eq('id', id).select().single()
    if (err) { error.value = err.message; return null }
    games.value = games.value.map((g) => (g.id === id ? (data as Game) : g))
    return data as Game
  }

  async function deleteGame(id: string): Promise<boolean> {
    const { error: err } = await supabase.from('games').delete().eq('id', id)
    if (err) { error.value = err.message; return false }
    games.value = games.value.filter((g) => g.id !== id)
    allEvents.value = allEvents.value.filter((e) => e.game_id !== id)
    return true
  }

  // Supabase caps a single response (1,000 rows by default), so a season's
  // worth of stat events has to be read page by page or the newest games
  // silently drop out of the season totals.
  async function fetchAllEvents() {
    if (!isSupabaseConfigured) return
    const scope = await teamScope()
    if (scope.skip) {
      allEvents.value = []
      return
    }
    const PAGE = 1000
    const rows: StatEvent[] = []
    for (let from = 0; ; from += PAGE) {
      // The current team's games only (inner join on games.team_id).
      let query = scope.teamId
        ? supabase.from('stat_events').select('*, games!inner(team_id)').eq('games.team_id', scope.teamId)
        : supabase.from('stat_events').select('*')
      const { data, error: err } = await query
        .order('created_at', { ascending: true })
        .order('id', { ascending: true }) // tie-break so pages never overlap or skip
        .range(from, from + PAGE - 1)
      if (err) {
        error.value = err.message
        return
      }
      rows.push(...((data ?? []) as StatEvent[]))
      if (!data || data.length < PAGE) break
    }
    allEvents.value = rows
  }

  // Season totals live in their own table (added by a later migration). Until
  // it exists the select fails; season stats then just come from tracked games.
  async function fetchSeasonTotals() {
    if (!isSupabaseConfigured) return
    const scope = await teamScope()
    if (scope.skip || !scope.teamId) {
      seasonTotals.value = []
      return
    }
    const { data, error: err } = await supabase.from('season_totals').select('*').eq('team_id', scope.teamId)
    seasonTotals.value = err ? [] : ((data ?? []) as SeasonTotal[])
  }

  /** Remove every imported season total for the current team. */
  async function clearSeasonTotals(): Promise<boolean> {
    const scope = await teamScope()
    if (!scope.teamId) return false
    const { error: err } = await supabase.from('season_totals').delete().eq('team_id', scope.teamId)
    if (err) { error.value = err.message; return false }
    seasonTotals.value = []
    return true
  }

  // Append-only: record one stat event (the audit trail). Undo deletes the last.
  async function recordStat(
    gameId: string,
    playerId: string,
    stat: StatType,
    period = 1,
  ): Promise<StatEvent | null> {
    const { data, error: err } = await supabase
      .from('stat_events')
      .insert({ game_id: gameId, player_id: playerId, stat, period })
      .select()
      .single()
    if (err) {
      error.value = err.message
      return null
    }
    events.value = [...events.value, data as StatEvent]
    allEvents.value = [...allEvents.value, data as StatEvent]
    return data as StatEvent
  }

  async function fetchSubEvents(gameId: string) {
    const req = ++subsReq
    subEvents.value = []
    if (!isSupabaseConfigured) return
    const { data, error: err } = await supabase
      .from('sub_events')
      .select('*')
      .eq('game_id', gameId)
      .order('created_at', { ascending: true })
    if (req !== subsReq) return
    if (err) error.value = err.message
    else subEvents.value = (data ?? []) as SubEvent[]
  }

  async function recordSub(
    gameId: string,
    playerIdIn: string,
    playerIdOut: string,
    period = 1,
  ): Promise<boolean> {
    const { data, error: err } = await supabase
      .from('sub_events')
      .insert({ game_id: gameId, player_id_in: playerIdIn, player_id_out: playerIdOut, period })
      .select()
      .single()
    if (err) { error.value = err.message; return false }
    subEvents.value = [...subEvents.value, data as SubEvent]
    return true
  }

  async function deleteSub(id: string): Promise<boolean> {
    const { error: err } = await supabase.from('sub_events').delete().eq('id', id)
    if (err) { error.value = err.message; return false }
    subEvents.value = subEvents.value.filter((s) => s.id !== id)
    return true
  }

  // Returns the deleted event so callers can undo paired records (e.g. the
  // shot_event that a shooting stat was recorded alongside).
  async function undoLastFor(playerId: string): Promise<StatEvent | null> {
    const playerEvents = events.value.filter((e) => e.player_id === playerId)
    const last = playerEvents[playerEvents.length - 1]
    if (!last) return null
    const { error: err } = await supabase.from('stat_events').delete().eq('id', last.id)
    if (err) {
      error.value = err.message
      return null
    }
    events.value = events.value.filter((e) => e.id !== last.id)
    allEvents.value = allEvents.value.filter((e) => e.id !== last.id)
    return last
  }

  // Delete one specific stat event (e.g. the stat paired with a shot marker
  // removed from the shot chart).
  async function deleteStatEvent(id: string): Promise<boolean> {
    const { error: err } = await supabase.from('stat_events').delete().eq('id', id)
    if (err) { error.value = err.message; return false }
    events.value = events.value.filter((e) => e.id !== id)
    allEvents.value = allEvents.value.filter((e) => e.id !== id)
    return true
  }

  /**
   * Write a validated CSV import for the current team: create missing players
   * (linked to the team's roster) and games, then the expanded stat events and
   * any season totals (replacing those players' earlier totals).
   * Supabase has no client-side transactions, so a failure partway leaves what
   * was already written; the error says how far it got.
   */
  async function importStats(plan: ImportPlan): Promise<ImportResult | null> {
    const todo = plan.games.filter((g) => !g.skipped)
    if (plan.errors.length || (!todo.length && !plan.totals.length)) return null
    error.value = null
    try {
      const scope = await teamScope()
      if (scope.skip) throw new Error('pick a team first')
      if (plan.totals.length && !scope.teamId) throw new Error('season totals need the teams migration')

      const newIds = new Map<string, string>()
      if (plan.newPlayers.length) {
        const { data, error: err } = await supabase
          .from('players')
          .insert(plan.newPlayers.map((p) => ({ name: p.name, number: p.number, position: null, active: true })))
          .select()
        if (err) throw new Error(err.message)
        const created = data as Player[]
        for (const p of created) newIds.set(newPlayerKey(p.name), p.id)
        if (scope.teamId) {
          const { error: linkErr } = await supabase
            .from('team_players')
            .insert(created.map((p) => ({ team_id: scope.teamId, player_id: p.id })))
          if (linkErr) throw new Error(linkErr.message)
        }
      }

      const gameIds = new Map<string, string>()
      for (const g of todo) if (g.existingId) gameIds.set(g.key, g.existingId)
      const toCreate = todo.filter((g) => !g.existingId)
      if (toCreate.length) {
        const { data, error: err } = await supabase
          .from('games')
          .insert(toCreate.map((g) => ({
            opponent: g.opponent, played_on: g.played_on, location: null, notes: null, ...teamColumns(),
          })))
          .select()
        if (err) throw new Error(err.message)
        for (const g of data as Game[]) gameIds.set(gameKey(g.played_on, g.opponent), g.id)
      }

      const playerId = (key: string) => (key.startsWith('id:') ? key.slice(3) : newIds.get(key))
      const rows = todo.flatMap((g) =>
        g.events.map((e) => ({
          game_id: gameIds.get(g.key),
          player_id: playerId(e.playerKey),
          stat: e.stat,
          period: e.period,
        })),
      )
      if (rows.some((r) => !r.game_id || !r.player_id)) throw new Error('could not match created players or games')

      // Totals first: an upsert is safe to repeat, so a failure in the event
      // writes below can be retried without double-counting these.
      if (plan.totals.length) {
        const totalRows = plan.totals.map((t) => ({
          team_id: scope.teamId,
          player_id: playerId(t.playerKey),
          gp: t.gp,
          ...t.counts,
          updated_at: new Date().toISOString(),
        }))
        if (totalRows.some((r) => !r.player_id)) throw new Error('could not match created players')
        const { error: err } = await supabase
          .from('season_totals')
          .upsert(totalRows, { onConflict: 'team_id,player_id' })
        if (err) throw new Error(`${err.message} (season totals not saved)`)
      }

      const CHUNK = 500
      for (let i = 0; i < rows.length; i += CHUNK) {
        const { error: err } = await supabase.from('stat_events').insert(rows.slice(i, i + CHUNK))
        if (err) {
          throw new Error(
            `${err.message} (${i} of ${rows.length} stats saved — delete the imported games and try again)`,
          )
        }
      }
      return { games: todo.length, players: plan.newPlayers.length, events: rows.length, totals: plan.totals.length }
    } catch (e) {
      error.value = `Import failed: ${(e as Error).message}`
      return null
    } finally {
      await Promise.all([fetchPlayers(), fetchGames(), fetchAllEvents(), fetchSeasonTotals()])
    }
  }

  return {
    importStats,
    seasonTotals,
    fetchSeasonTotals,
    clearSeasonTotals,
    players,
    scoutPlayers,
    games,
    events,
    allEvents,
    subEvents,
    loading,
    error,
    fetchPlayers,
    fetchGames,
    fetchEvents,
    fetchAllEvents,
    fetchSubEvents,
    recordSub,
    deleteSub,
    addPlayer,
    updatePlayer,
    createGame,
    updateGame,
    deleteGame,
    recordStat,
    undoLastFor,
    deleteStatEvent,
  }
}
