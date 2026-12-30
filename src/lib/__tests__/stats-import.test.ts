import { describe, expect, it } from 'vitest'
import type { Game, Player, StatEvent } from '@/types'
import { buildImportPlan, parseCsv, statsTemplateCsv } from '@/lib/stats-import'
import { boxScoreToCsv, buildBoxScore } from '@/lib/stats-utils'

const roster: Player[] = [
  { id: 'p1', name: 'Jane Doe', number: 23, position: null, active: true },
  { id: 'p2', name: 'Sam Lee', number: 5, position: null, active: true },
  { id: 'p3', name: 'Old Timer', number: 1, position: null, active: false },
  { id: 's1', name: 'Scout Guy', number: 9, position: null, active: true, scout_team: 'Hatton' },
]
const westMorgan: Game = {
  id: 'g1', opponent: 'West Morgan', played_on: '2026-11-01', location: null, notes: null, created_at: '',
}
const HEADER = 'Date,Opponent,No,Player,PTS,FGM,FGA,3PM,3PA,FTM,FTA,OREB,DREB,REB,AST,STL,BLK,TOV,PF'

/** Rebuild the box score an import would produce, as if the events were saved. */
function importedBox(csv: string) {
  const plan = buildImportPlan(csv, roster, [], [])
  const events: StatEvent[] = plan.games.flatMap((g) =>
    g.events.map((e, i) => ({
      id: `${g.key}-${i}`, game_id: g.key, player_id: e.playerKey.replace(/^id:/, ''),
      stat: e.stat, period: e.period, created_at: '',
    })),
  )
  return { plan, box: buildBoxScore(roster, events) }
}

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, CRLF, a BOM and blank lines', () => {
    const rows = parseCsv('﻿a,"b\n""c""",d\r\n\r\ne,f')
    expect(rows).toEqual([
      { line: 1, cells: ['a', 'b\n"c"', 'd'] },
      { line: 4, cells: ['e', 'f'] },
    ])
  })
})

describe('statsTemplateCsv', () => {
  it('lists active players of our own roster, in number order, with a GP column', () => {
    expect(statsTemplateCsv(roster).split('\n')).toEqual([
      HEADER.replace('Opponent,', 'Opponent,GP,'),
      ',,,5,Sam Lee,,,,,,,,,,,,,,,',
      ',,,23,Jane Doe,,,,,,,,,,,,,,,',
    ])
  })
})

describe('buildImportPlan: season totals', () => {
  const TOTALS_HEADER = HEADER.replace('Opponent,', 'Opponent,GP,')

  it('reads rows with no Date or Opponent as season totals, not games', () => {
    const csv = [
      TOTALS_HEADER,
      ',,12,23,Jane Doe,150,60,130,10,40,20,30,15,45,60,30,10,2,20,15',
      '2026-11-05,Hatton,,5,Sam Lee,2,1,1,,,,,,,,,,,,',
    ].join('\n')
    const plan = buildImportPlan(csv, roster, [], [])
    expect(plan.errors).toEqual([])
    expect(plan.games).toHaveLength(1)
    expect(plan.games[0].playerKeys).toEqual(new Set(['id:p2']))
    expect(plan.totals).toEqual([{
      playerKey: 'id:p1', gp: 12, points: 150, replaces: false,
      counts: { fgm: 60, fga: 130, tpm: 10, tpa: 40, ftm: 20, fta: 30, oreb: 15, dreb: 45, ast: 30, stl: 10, blk: 2, tov: 20, pf: 15 },
    }])
  })

  it('accepts a totals-only file without Date/Opponent columns, adding new players', () => {
    const plan = buildImportPlan('GP,Player,FGM,FGA\n8,New Kid,10,25', roster, [], [])
    expect(plan.errors).toEqual([])
    expect(plan.totals[0]).toMatchObject({ playerKey: 'new:new kid', gp: 8, points: 20 })
    expect(plan.newPlayers.map((p) => p.name)).toEqual(['New Kid'])
  })

  it('flags totals that replace earlier ones', () => {
    const plan = buildImportPlan('GP,Player,FTM,FTA\n3,Jane Doe,4,6', roster, [], [], [{ player_id: 'p1' }])
    expect(plan.totals[0].replaces).toBe(true)
  })

  it('scales the typo guard by games played', () => {
    expect(buildImportPlan('GP,Player,FTM,FTA\n2,Jane Doe,250,300', roster, [], []).errors).toEqual([])
    expect(buildImportPlan('GP,Player,FTM,FTA\n1,Jane Doe,250,300', roster, [], []).errors).toHaveLength(2)
  })

  it('reports totals-row problems', () => {
    const csv = [
      'Date,Opponent,GP,Period,Player,FTM,FTA',
      ',,,,Jane Doe,1,1', // GP missing
      ',,0,,Sam Lee,1,1', // GP < 1
      ',,3,Q1,New A,1,1', // Period on totals
      '2026-11-05,Hatton,4,,New B,1,1', // GP > 1 on a game row
      ',,5,,New C,1,1',
      ',,5,,new c,1,1', // duplicate totals
    ].join('\n')
    const plan = buildImportPlan(csv, roster, [], [])
    expect(plan.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 7])
    expect(plan.errors[4].message).toBe("Same player's season totals as line 6")
  })
})

describe('buildImportPlan', () => {
  it('expands totals into events that rebuild the same box score', () => {
    const csv = `${HEADER}\n11/5/2026,"Hatton, AL",23,jane doe,15,6,12,1,4,2,3,1,4,5,3,1,0,2,1`
    const { plan, box } = importedBox(csv)
    expect(plan.errors).toEqual([])
    expect(plan.games).toHaveLength(1)
    expect(plan.games[0]).toMatchObject({ played_on: '2026-11-05', opponent: 'Hatton, AL', existingId: null, points: 15 })
    expect(box.find((r) => r.player_id === 'p1')).toMatchObject({
      pts: 15, fgm: 6, fga: 12, tpm: 1, tpa: 4, ftm: 2, fta: 3,
      oreb: 1, dreb: 4, reb: 5, ast: 3, stl: 1, blk: 0, tov: 2, pf: 1,
    })
  })

  it('re-imports a box-score export unchanged, skipping players with no stats', () => {
    const { box } = importedBox(`${HEADER}\n2026-11-05,Hatton,23,Jane Doe,,3,5,1,2,1,2,,2,,,,,,`)
    const csv = boxScoreToCsv(box, { opponent: 'Hatton', played_on: '2026-11-05' })
    const again = importedBox(csv)
    expect(again.plan.errors).toEqual([])
    expect(again.plan.games[0].playerKeys).toEqual(new Set(['id:p1']))
    expect(again.box).toEqual(box)
  })

  it('reads a Period column, including later overtimes', () => {
    const csv = 'Date,Opponent,Period,Player,FTM,FTA\n2026-11-05,Hatton,Q2,Jane Doe,1,1\n2026-11-05,Hatton,OT2,Jane Doe,1,2'
    const plan = buildImportPlan(csv, roster, [], [])
    expect(plan.errors).toEqual([])
    expect(new Set(plan.games[0].events.map((e) => e.period))).toEqual(new Set([2, 6]))
  })

  it('adds unknown names as new players and matches by number only without a name', () => {
    const csv = `${HEADER}\n2026-11-05,Hatton,,New Kid,2,1,1,,,,,,,,,,,,\n2026-11-05,Hatton,5,,2,1,1,,,,,,,,,,,,`
    const plan = buildImportPlan(csv, roster, [], [])
    expect(plan.errors).toEqual([])
    expect(plan.newPlayers).toEqual([{ key: 'new:new kid', name: 'New Kid', number: null }])
    expect(plan.games[0].playerKeys).toEqual(new Set(['new:new kid', 'id:p2']))
  })

  it('never matches scouted players', () => {
    const plan = buildImportPlan(`${HEADER}\n2026-11-05,Hatton,,Scout Guy,2,1,1,,,,,,,,,,,,`, roster, [], [])
    expect(plan.newPlayers.map((p) => p.name)).toEqual(['Scout Guy'])
  })

  it('records REB without a split as defensive, with a warning', () => {
    const plan = buildImportPlan('Date,Opponent,Player,REB\n2026-11-05,Hatton,Jane Doe,3', roster, [], [])
    expect(plan.errors).toEqual([])
    expect(plan.warnings).toHaveLength(1)
    expect(plan.games[0].events.map((e) => e.stat)).toEqual(['rebound_def', 'rebound_def', 'rebound_def'])
  })

  it('fills an existing empty game and skips one that already has stats', () => {
    const csv = `${HEADER}\n2026-11-01,west morgan,,Jane Doe,2,1,1,,,,,,,,,,,,`
    const empty = buildImportPlan(csv, roster, [westMorgan], [])
    expect(empty.games[0]).toMatchObject({ existingId: 'g1', skipped: false, opponent: 'West Morgan' })
    expect(empty.eventCount).toBe(1)

    const tracked = buildImportPlan(csv, roster, [westMorgan], [{ game_id: 'g1' }])
    expect(tracked.games[0].skipped).toBe(true)
    expect(tracked.eventCount).toBe(0)
  })

  it('does not match a scouting report with the same date and opponent', () => {
    const csv = `${HEADER}\n2026-11-01,West Morgan,,Jane Doe,2,1,1,,,,,,,,,,,,`
    const plan = buildImportPlan(csv, roster, [{ ...westMorgan, is_scouting: true }], [{ game_id: 'g1' }])
    expect(plan.games[0]).toMatchObject({ existingId: null, skipped: false })
  })

  it('reports every problem with its line number', () => {
    const csv = [
      'Date,Opponent,Player,FGM,FGA,3PM,3PA,PTS,No',
      '2026-13-01,X,A,5,3,0,0,10,',
      '2026-11-01,,B,1,1,0,0,,',
      '2026-11-01,X,C,5,6,0,3,,',
      ',,,,,,,,99', // no stats: skipped, not an error
      '2026-11-01,X,,1,1,,,,',
      '2026-11-01,X,D,1,1,0,0,5,',
      '2026-11-01,X,E,1,1,,,,',
      '2026-11-01,X,e,1,1,,,,',
    ].join('\n')
    const plan = buildImportPlan(csv, roster, [], [])
    expect(plan.errors.map((e) => e.line)).toEqual([2, 2, 3, 4, 6, 7, 9])
    expect(plan.errors[1].message).toBe('FGM (5) is more than FGA (3)')
    expect(plan.errors[6].message).toBe('Same player, game and period as line 8')
  })

  it('rejects a file without the required columns', () => {
    expect(buildImportPlan('Name,Pts\nA,1', roster, [], []).errors).toEqual([
      { line: 1, message: 'Missing columns: Date, Opponent (or GP, for season totals). Start from the template.' },
    ])
    expect(buildImportPlan('Date,Player,Pts\n2026-11-05,A,1', roster, [], []).errors[0].message)
      .toBe('Missing column: Opponent (or GP, for season totals). Start from the template.')
    expect(buildImportPlan(HEADER, roster, [], []).errors[0].message).toMatch(/No stats found/)
  })
})

describe('buildImportPlan: names that are not an exact roster match', () => {
  const team: Player[] = [
    { id: 'aj', name: 'AJ', number: 0, position: null, active: true },
    { id: 'marco', name: 'Marco', number: null, position: null, active: true },
    { id: 'bryce', name: 'Bryce', number: null, position: null, active: true },
    { id: 'sam1', name: 'Sam', number: 5, position: null, active: true },
    { id: 'sam2', name: 'Sam', number: 6, position: null, active: true },
  ]
  const row = (no: string, name: string) => `2026-12-08,Cullman,${no},${name},2,1,1,,,,,,,,,,,,`
  const plan = (rows: string[], choices?: Record<string, string | null>) =>
    buildImportPlan([HEADER, ...rows].join('\n'), team, [], [], [], choices)

  it('sends a fuller or shorter name to the one roster player it fits', () => {
    const p = plan([row('0', 'AJ Rivers'), row('1', 'Marco Stone')])
    expect(p.errors).toEqual([])
    expect(p.newPlayers).toEqual([])
    expect(p.unmatched.map((u) => [u.name, u.playerId])).toEqual([['AJ Rivers', 'aj'], ['Marco Stone', 'marco']])
    expect([...p.games[0].playerKeys]).toEqual(['id:aj', 'id:marco'])
  })

  it('adds a new player when the numbers disagree, the spelling differs or several fit', () => {
    const p = plan([row('9', 'AJ Rivers'), row('12', 'Brice Harlow'), row('', 'Sam Lee')])
    expect(p.newPlayers.map((n) => n.name)).toEqual(['AJ Rivers', 'Brice Harlow', 'Sam Lee'])
    expect(p.unmatched.every((u) => u.suggestedId === null)).toBe(true)
  })

  it('uses the jersey number to pick between players with the same name', () => {
    expect(plan([row('6', 'Sam Lee')]).unmatched[0].playerId).toBe('sam2')
  })

  it('lets the coach override the suggestion either way', () => {
    const p = plan([row('0', 'AJ Rivers'), row('12', 'Brice Harlow')], {
      'new:aj rivers': null,
      'new:brice harlow': 'bryce',
    })
    expect(p.newPlayers.map((n) => n.name)).toEqual(['AJ Rivers'])
    expect([...p.games[0].playerKeys]).toEqual(['new:aj rivers', 'id:bryce'])
  })

  it('rejects two CSV names that land on the same player in one game', () => {
    const p = plan([row('0', 'AJ'), row('0', 'AJ Rivers')])
    expect(p.errors).toEqual([{ line: 3, message: 'Same player, game and period as line 2' }])
  })
})
