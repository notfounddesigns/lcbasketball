import { TOTAL_FIELDS, type BoxScoreRow, type Game, type Player, type SeasonTotal, type StatEvent, type StatType } from '@/types'

// Full names, for notifications.
export const STAT_LABELS: Record<StatType, string> = {
  fg_made: '2PT Made',
  fg_miss: '2PT Missed',
  three_made: '3PT Made',
  three_miss: '3PT Missed',
  ft_made: 'Free Throw Made',
  ft_miss: 'Free Throw Missed',
  rebound_off: 'Offensive Rebound',
  rebound_def: 'Defensive Rebound',
  assist: 'Assist',
  steal: 'Steal',
  block: 'Block',
  turnover: 'Turnover',
  foul: 'Foul',
}

// Compact names, for tight spots like the Undo button.
export const STAT_SHORT_LABELS: Record<StatType, string> = {
  fg_made: '2PT ✓',
  fg_miss: '2PT ✗',
  three_made: '3PT ✓',
  three_miss: '3PT ✗',
  ft_made: 'FT ✓',
  ft_miss: 'FT ✗',
  rebound_off: 'OREB',
  rebound_def: 'DREB',
  assist: 'AST',
  steal: 'STL',
  block: 'BLK',
  turnover: 'TOV',
  foul: 'FOUL',
}

/** "#23 Jane Doe", or just the name when the player has no number. */
export function playerLabel(p: Pick<Player, 'name' | 'number'>): string {
  return p.number != null ? `#${p.number} ${p.name}` : p.name
}

/** Order by jersey number (unnumbered players last), then by name. */
export function compareByNumber(
  a: Pick<Player, 'name' | 'number'>,
  b: Pick<Player, 'name' | 'number'>,
): number {
  if (a.number != null && b.number != null && a.number !== b.number) return a.number - b.number
  if (a.number == null && b.number != null) return 1
  if (a.number != null && b.number == null) return -1
  return a.name.localeCompare(b.name)
}

export interface SeasonRow extends BoxScoreRow {
  gp: number
  ppg: number
  rpg: number
  apg: number
  fg_pct: number
  three_pct: number
  ft_pct: number
}

function emptyRow(p: Player): BoxScoreRow {
  return {
    player_id: p.id,
    name: p.name,
    number: p.number,
    pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0,
    oreb: 0, dreb: 0, reb: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0,
  }
}

export function buildBoxScore(roster: Player[], evts: StatEvent[]): BoxScoreRow[] {
  const rows = new Map<string, BoxScoreRow>()
  for (const p of roster) rows.set(p.id, emptyRow(p))

  for (const e of evts) {
    const row = rows.get(e.player_id)
    if (!row) continue
    switch (e.stat) {
      case 'fg_made': row.fgm++; row.fga++; row.pts += 2; break
      case 'fg_miss': row.fga++; break
      case 'three_made': row.tpm++; row.tpa++; row.fgm++; row.fga++; row.pts += 3; break
      case 'three_miss': row.tpa++; row.fga++; break
      case 'ft_made': row.ftm++; row.fta++; row.pts += 1; break
      case 'ft_miss': row.fta++; break
      case 'rebound_off': row.oreb++; row.reb++; break
      case 'rebound_def': row.dreb++; row.reb++; break
      case 'assist': row.ast++; break
      case 'steal': row.stl++; break
      case 'block': row.blk++; break
      case 'turnover': row.tov++; break
      case 'foul': row.pf++; break
    }
  }
  return [...rows.values()]
}

/**
 * Season rows from tracked events plus any imported season totals (games that
 * aren't in the app), which add to both the counts and GP.
 */
export function buildSeasonStats(roster: Player[], evts: StatEvent[], totals: SeasonTotal[] = []): SeasonRow[] {
  const base = buildBoxScore(roster, evts)
  // Count unique game_ids per player
  const gpMap = new Map<string, Set<string>>()
  for (const e of evts) {
    if (!gpMap.has(e.player_id)) gpMap.set(e.player_id, new Set())
    gpMap.get(e.player_id)!.add(e.game_id)
  }
  const totalsBy = new Map(totals.map((t) => [t.player_id, t]))
  for (const r of base) {
    const t = totalsBy.get(r.player_id)
    if (!t) continue
    for (const k of TOTAL_FIELDS) r[k] += t[k]
    r.pts += 2 * t.fgm + t.tpm + t.ftm
    r.reb += t.oreb + t.dreb
  }
  return base.map((r) => {
    const gp = (gpMap.get(r.player_id)?.size ?? 0) + (totalsBy.get(r.player_id)?.gp ?? 0)
    const div = gp || 1
    return {
      ...r,
      gp,
      ppg: Math.round((r.pts / div) * 10) / 10,
      rpg: Math.round((r.reb / div) * 10) / 10,
      apg: Math.round((r.ast / div) * 10) / 10,
      fg_pct: r.fga ? Math.round((r.fgm / r.fga) * 1000) / 10 : 0,
      three_pct: r.tpa ? Math.round((r.tpm / r.tpa) * 1000) / 10 : 0,
      ft_pct: r.fta ? Math.round((r.ftm / r.fta) * 1000) / 10 : 0,
    }
  })
}

/**
 * Team games for the season: tracked games, plus the most games any one
 * player has in imported season totals (the best estimate of how many
 * untracked games those totals cover).
 */
export function seasonGameCount(evts: Pick<StatEvent, 'game_id'>[], totals: Pick<SeasonTotal, 'gp'>[] = []): number {
  return new Set(evts.map((e) => e.game_id)).size + totals.reduce((m, t) => Math.max(m, t.gp), 0)
}

/**
 * Column order shared by the box-score export and the import template, so an
 * exported game can be re-imported as-is. FGM/FGA include threes; PTS and REB
 * are derived on import and only used as a cross-check.
 */
export const STATS_CSV_COLUMNS = [
  'Date', 'Opponent', 'No', 'Player', 'PTS', 'FGM', 'FGA', '3PM', '3PA', 'FTM', 'FTA',
  'OREB', 'DREB', 'REB', 'AST', 'STL', 'BLK', 'TOV', 'PF',
] as const

type CsvValue = string | number | null | undefined

function csvCell(v: CsvValue): string {
  const s = v == null ? '' : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: CsvValue[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\n')
}

/**
 * One line per player in the import template's columns. Pass `period` when the
 * rows cover a single period: a Period column is added after Opponent, so the
 * file re-imports into that period rather than as the whole game.
 */
export function boxScoreToCsv(
  rows: BoxScoreRow[],
  game: Pick<Game, 'opponent' | 'played_on'>,
  period?: number,
): string {
  const header: string[] = [...STATS_CSV_COLUMNS]
  if (period != null) header.splice(2, 0, 'Period')
  return toCsv([
    header,
    ...rows.map((r) => [
      game.played_on, game.opponent, ...(period != null ? [periodLabel(period)] : []),
      r.number, r.name, r.pts, r.fgm, r.fga, r.tpm, r.tpa,
      r.ftm, r.fta, r.oreb, r.dreb, r.reb, r.ast, r.stl, r.blk, r.tov, r.pf,
    ]),
  ])
}

export function seasonStatsToCsv(rows: SeasonRow[]): string {
  const header = [
    'No', 'Player', 'GP', 'PTS', 'PPG', 'FGM', 'FGA', 'FG%', '3PM', '3PA', '3P%',
    'FTM', 'FTA', 'FT%', 'OREB', 'DREB', 'REB', 'RPG', 'AST', 'APG', 'STL', 'BLK', 'TOV', 'PF',
  ]
  const lines = rows.map((r) =>
    [
      r.number ?? '', r.name, r.gp, r.pts, r.ppg, r.fgm, r.fga, r.fg_pct, r.tpm, r.tpa, r.three_pct,
      r.ftm, r.fta, r.ft_pct, r.oreb, r.dreb, r.reb, r.rpg, r.ast, r.apg, r.stl, r.blk, r.tov, r.pf,
    ]
      .map((v) => (typeof v === 'string' && v.includes(',') ? `"${v}"` : v))
      .join(','),
  )
  return [header.join(','), ...lines].join('\n')
}

export function downloadCsv(filename: string, csv: string) {
  // BOM so Excel opens non-ASCII names as UTF-8.
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/** Display label for a period number: 1–4 → Q1–Q4, 5 → OT, 6 → OT2, … */
export function periodLabel(period: number): string {
  if (period <= 4) return `Q${period}`
  return period === 5 ? 'OT' : `OT${period - 4}`
}

/** Sum a set of box-score rows into a single team line. */
export function teamTotals(rows: BoxScoreRow[]): BoxScoreRow {
  const total: BoxScoreRow = {
    player_id: 'team', name: 'Team', number: null,
    pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0,
    oreb: 0, dreb: 0, reb: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0,
  }
  const keys = ['pts', 'fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'oreb', 'dreb', 'reb', 'ast', 'stl', 'blk', 'tov', 'pf'] as const
  for (const r of rows) for (const k of keys) total[k] += r[k]
  return total
}

/** Percentage to one decimal, or '—' when there were no attempts. */
export function formatPct(made: number, attempts: number): string {
  return attempts ? `${Math.round((made / attempts) * 1000) / 10}%` : '—'
}
