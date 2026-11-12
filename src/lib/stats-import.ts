import type { Game, Player, StatEvent, StatType } from '@/types'
import { compareByNumber, STATS_CSV_COLUMNS, toCsv } from '@/lib/stats-utils'

// CSV box-score import. Each row is one player's totals for one game (or one
// period of a game, if a Period column is present). Totals are expanded into
// individual stat events so imported games behave like tracked ones.
//
// Everything here is pure: buildImportPlan validates the whole file and
// describes what would be written; useStats().importStats performs the writes.

/** Blank template: the shared column header plus one row per active player. */
export function statsTemplateCsv(roster: Player[]): string {
  const blanks = Array<string>(STATS_CSV_COLUMNS.length - 4).fill('')
  const rows = roster
    .filter((p) => p.active !== false && !p.scout_team)
    .sort(compareByNumber)
    .map((p) => ['', '', p.number, p.name, ...blanks])
  return toCsv([[...STATS_CSV_COLUMNS], ...rows])
}

// ---------- CSV parsing ----------

export interface CsvRow {
  line: number // 1-based line the row starts on, for error messages
  cells: string[]
}

/** RFC 4180-ish parser: quoted cells, escaped quotes, CRLF/LF, leading BOM. Blank rows dropped. */
export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let rowLine = 1
  const endRow = () => {
    cells.push(cell)
    if (cells.some((c) => c.trim() !== '')) rows.push({ line: rowLine, cells })
    cells = []
    cell = ''
  }
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else {
        if (ch === '\n') line++
        cell += ch
      }
    } else if (ch === '"') quoted = true
    else if (ch === ',') { cells.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      endRow()
      rowLine = ++line
    } else cell += ch
  }
  endRow()
  return rows
}

// ---------- column mapping ----------

const COUNT_FIELDS = [
  'pts', 'fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta',
  'oreb', 'dreb', 'reb', 'ast', 'stl', 'blk', 'tov', 'pf',
] as const
type CountField = (typeof COUNT_FIELDS)[number]
type Field = 'date' | 'opponent' | 'period' | 'number' | 'player' | CountField

// Header names are matched case-insensitively with punctuation stripped, so
// "3PM", "3pm" and "3-PM" all land on tpm.
const HEADER_ALIASES: Record<Field, string[]> = {
  date: ['date', 'playedon', 'gamedate'],
  opponent: ['opponent', 'opp', 'vs'],
  period: ['period', 'quarter', 'qtr'],
  number: ['no', 'number', 'num', 'jersey'],
  player: ['player', 'name', 'playername'],
  pts: ['pts', 'points'],
  fgm: ['fgm'],
  fga: ['fga'],
  tpm: ['3pm', '3fgm', '3ptm', 'tpm'],
  tpa: ['3pa', '3fga', '3pta', 'tpa'],
  ftm: ['ftm'],
  fta: ['fta'],
  oreb: ['oreb', 'offreb'],
  dreb: ['dreb', 'defreb'],
  reb: ['reb', 'trb', 'rebounds'],
  ast: ['ast', 'assists'],
  stl: ['stl', 'steals'],
  blk: ['blk', 'blocks'],
  tov: ['tov', 'to', 'turnovers'],
  pf: ['pf', 'fouls'],
}
const ALIAS_TO_FIELD = new Map<string, Field>(
  (Object.entries(HEADER_ALIASES) as [Field, string[]][]).flatMap(([f, names]) =>
    names.map((n) => [n, f] as [string, Field]),
  ),
)
const FIELD_LABEL: Record<CountField, string> = {
  pts: 'PTS', fgm: 'FGM', fga: 'FGA', tpm: '3PM', tpa: '3PA', ftm: 'FTM', fta: 'FTA',
  oreb: 'OREB', dreb: 'DREB', reb: 'REB', ast: 'AST', stl: 'STL', blk: 'BLK', tov: 'TOV', pf: 'PF',
}

// Guards against a typo (or a stray formula) expanding into millions of events.
const MAX_COUNT = 200
const MAX_PERIOD = 9 // Q1–Q4 + up to five overtimes (OT, OT2, … OT5)

function normHeader(h: string): string {
  const t = h.trim().toLowerCase()
  return t === '#' ? 'no' : t.replace(/[^a-z0-9]/g, '')
}

function normName(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function gameKey(playedOn: string, opponent: string): string {
  return `${playedOn}|${normName(opponent)}`
}

/** Key for a player the import will create; existing players are keyed `id:<uuid>`. */
export function newPlayerKey(name: string): string {
  return `new:${normName(name)}`
}

/** YYYY-MM-DD or M/D/YYYY (what Excel tends to save) → ISO date, or null. */
function parseDate(raw: string): string | null {
  let y: number, m: number, d: number
  let mt = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw)
  if (mt) {
    y = +mt[1]; m = +mt[2]; d = +mt[3]
  } else if ((mt = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(raw))) {
    m = +mt[1]; d = +mt[2]; y = +mt[3]
    if (y < 100) y += 2000
  } else return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** 1–4 / Q1–Q4, or OT, OT2, OT3… (the labels periodLabel writes) → period number. */
function parsePeriod(raw: string): number | null {
  const ot = /^ot(\d*)$/i.exec(raw)
  const n = ot ? 4 + (ot[1] ? Number(ot[1]) : 1) : Number(raw.replace(/^q/i, ''))
  return Number.isInteger(n) && n >= 1 && n <= MAX_PERIOD && !(ot && n < 5) ? n : null
}

// ---------- plan ----------

export interface ImportIssue {
  line: number // 0 = applies to the whole file
  message: string
}

export interface ImportEvent {
  playerKey: string
  stat: StatType
  period: number
}

export interface PlannedGame {
  key: string
  opponent: string
  played_on: string
  /** Set when the CSV game matches one already in the app (same date + opponent). */
  existingId: string | null
  /** An existing game that already has stats is left untouched, so re-importing never double-counts. */
  skipped: boolean
  playerKeys: Set<string>
  points: number
  events: ImportEvent[]
}

export interface NewPlayer {
  key: string
  name: string
  number: number | null
}

export interface ImportPlan {
  games: PlannedGame[]
  newPlayers: NewPlayer[]
  errors: ImportIssue[]
  warnings: ImportIssue[]
  /** Events that will be written (skipped games excluded). */
  eventCount: number
}

/**
 * Validate a CSV and describe the import. Any error blocks the whole import —
 * a half-imported file is harder to fix than a rejected one.
 */
export function buildImportPlan(
  text: string,
  roster: Player[],
  games: Game[],
  events: Pick<StatEvent, 'game_id'>[],
): ImportPlan {
  const plan: ImportPlan = { games: [], newPlayers: [], errors: [], warnings: [], eventCount: 0 }
  const rows = parseCsv(text)
  if (!rows.length) {
    plan.errors.push({ line: 0, message: 'The file is empty.' })
    return plan
  }

  const [header, ...body] = rows
  const col = new Map<Field, number>()
  header.cells.forEach((h, i) => {
    const field = ALIAS_TO_FIELD.get(normHeader(h))
    if (field && !col.has(field)) col.set(field, i)
  })
  const missing = [
    !col.has('date') && 'Date',
    !col.has('opponent') && 'Opponent',
    !col.has('player') && !col.has('number') && 'Player',
  ].filter(Boolean)
  if (missing.length) {
    plan.errors.push({
      line: header.line,
      message: `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Start from the template.`,
    })
    return plan
  }

  // Imports are always for our team: scouted opponents' players and scouting
  // reports are never matched.
  const ours = roster.filter((p) => !p.scout_team)
  const byName = new Map(ours.map((p) => [normName(p.name), p]))
  const byNumber = new Map<number, Player[]>()
  for (const p of ours) {
    if (p.number == null) continue
    byNumber.set(p.number, [...(byNumber.get(p.number) ?? []), p])
  }
  const existingGames = new Map(
    games.filter((g) => !g.is_scouting).map((g) => [gameKey(g.played_on, g.opponent), g]),
  )
  const gamesWithStats = new Set(events.map((e) => e.game_id))
  const planned = new Map<string, PlannedGame>()
  const newPlayers = new Map<string, NewPlayer>()
  const seenRows = new Map<string, number>() // game|player|period → first line

  for (const { line, cells } of body) {
    const get = (f: Field) => {
      const i = col.get(f)
      return i == null ? '' : (cells[i] ?? '').trim()
    }
    const errs: string[] = []

    const counts = {} as Record<CountField, number | null>
    for (const f of COUNT_FIELDS) {
      const raw = get(f)
      const n = Number(raw)
      counts[f] = null
      if (raw === '') continue
      if (!Number.isInteger(n) || n < 0) errs.push(`${FIELD_LABEL[f]} must be a whole number (got "${raw}")`)
      else if (n > MAX_COUNT) errs.push(`${FIELD_LABEL[f]} of ${n} looks like a typo`)
      else counts[f] = n
    }
    // A player who didn't play (or an untouched template row) is just skipped.
    if (!errs.length && COUNT_FIELDS.every((f) => !counts[f])) continue

    const dateRaw = get('date')
    const playedOn = parseDate(dateRaw)
    if (!dateRaw) errs.push('Date is required')
    else if (!playedOn) errs.push(`Date "${dateRaw}" isn't valid — use YYYY-MM-DD or M/D/YYYY`)

    const opponent = get('opponent').replace(/\s+/g, ' ')
    if (!opponent) errs.push('Opponent is required')

    let period = 1
    const periodRaw = get('period')
    if (periodRaw) {
      const p = parsePeriod(periodRaw)
      if (p == null) errs.push(`Period "${periodRaw}" must be 1–4, OT, OT2…`)
      else period = p
    }

    const name = get('player').replace(/\s+/g, ' ')
    const numberRaw = get('number').replace(/^#/, '')
    let number: number | null = null
    if (numberRaw) {
      const n = Number(numberRaw)
      if (!Number.isInteger(n) || n < 0) errs.push(`No "${numberRaw}" must be a whole number`)
      else number = n
    }
    if (!name && !numberRaw) errs.push('Player name or number is required')

    const c = (f: CountField) => counts[f] ?? 0
    const fgm = c('fgm'), fga = c('fga'), tpm = c('tpm'), tpa = c('tpa'), ftm = c('ftm'), fta = c('fta')
    const shotErrs = errs.length
    if (fgm > fga) errs.push(`FGM (${fgm}) is more than FGA (${fga})`)
    if (tpm > tpa) errs.push(`3PM (${tpm}) is more than 3PA (${tpa})`)
    if (ftm > fta) errs.push(`FTM (${ftm}) is more than FTA (${fta})`)
    if (tpm > fgm || tpa > fga) errs.push('FGM/FGA must include threes (3PM ≤ FGM, 3PA ≤ FGA)')
    else if (errs.length === shotErrs && fgm - tpm > fga - tpa) {
      errs.push('2-point makes (FGM − 3PM) exceed 2-point attempts (FGA − 3PA)')
    }

    const pts = 2 * fgm + tpm + ftm
    if (counts.pts != null && counts.pts !== pts) {
      errs.push(`PTS is ${counts.pts} but the shooting columns add up to ${pts}`)
    }

    // REB is a cross-check when the split is given, and fills in the split when it isn't.
    let oreb = c('oreb'), dreb = c('dreb')
    const reb = counts.reb
    if (reb != null) {
      if (counts.oreb == null && counts.dreb == null) {
        dreb = reb
        if (reb > 0) plan.warnings.push({ line, message: `No OREB/DREB split — ${reb} REB recorded as defensive` })
      } else if (counts.dreb == null) dreb = reb - oreb
      else if (counts.oreb == null) oreb = reb - dreb
      if (oreb < 0 || dreb < 0 || oreb + dreb !== reb) errs.push(`REB (${reb}) doesn't equal OREB + DREB`)
    }

    // Match by name; fall back to jersey number only when no name is given,
    // so a different spelling never silently lands on someone else's line.
    let playerKey: string | null = null
    if (name) {
      const p = byName.get(normName(name))
      if (p) playerKey = `id:${p.id}`
      else {
        playerKey = newPlayerKey(name)
        if (!newPlayers.has(playerKey)) newPlayers.set(playerKey, { key: playerKey, name, number })
      }
    } else if (number != null) {
      const matches = byNumber.get(number) ?? []
      if (matches.length === 1) playerKey = `id:${matches[0].id}`
      else if (!matches.length) errs.push(`No roster player wears #${number} — add their name`)
      else errs.push(`More than one roster player wears #${number} — add their name`)
    }

    if (errs.length || !playedOn || !playerKey) {
      for (const message of errs) plan.errors.push({ line, message })
      continue
    }

    const key = gameKey(playedOn, opponent)
    const dupKey = `${key}|${playerKey}|${period}`
    const firstLine = seenRows.get(dupKey)
    if (firstLine) {
      plan.errors.push({ line, message: `Same player, game and period as line ${firstLine}` })
      continue
    }
    seenRows.set(dupKey, line)

    let g = planned.get(key)
    if (!g) {
      const existing = existingGames.get(key)
      g = {
        key,
        opponent: existing?.opponent ?? opponent,
        played_on: playedOn,
        existingId: existing?.id ?? null,
        skipped: !!existing && gamesWithStats.has(existing.id),
        playerKeys: new Set(),
        points: 0,
        events: [],
      }
      planned.set(key, g)
    }
    g.playerKeys.add(playerKey)
    g.points += pts

    const add = (stat: StatType, n: number) => {
      for (let i = 0; i < n; i++) g!.events.push({ playerKey: playerKey!, stat, period })
    }
    add('fg_made', fgm - tpm)
    add('fg_miss', fga - tpa - (fgm - tpm))
    add('three_made', tpm)
    add('three_miss', tpa - tpm)
    add('ft_made', ftm)
    add('ft_miss', fta - ftm)
    add('rebound_off', oreb)
    add('rebound_def', dreb)
    add('assist', c('ast'))
    add('steal', c('stl'))
    add('block', c('blk'))
    add('turnover', c('tov'))
    add('foul', c('pf'))
  }

  plan.games = [...planned.values()].sort((a, b) => a.played_on.localeCompare(b.played_on))
  const toImport = plan.games.filter((g) => !g.skipped)
  const usedKeys = new Set(toImport.flatMap((g) => [...g.playerKeys]))
  plan.newPlayers = [...newPlayers.values()].filter((p) => usedKeys.has(p.key))
  plan.eventCount = toImport.reduce((n, g) => n + g.events.length, 0)
  if (!plan.errors.length && !plan.games.length) {
    plan.errors.push({ line: 0, message: 'No stats found — every row was blank or zero.' })
  }
  return plan
}
