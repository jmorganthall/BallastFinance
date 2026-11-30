/**
 * DVC on Find (D72, proposed): the rental price from Disney's points charts
 * at the household's rate a point, the availability hint from kept DVC API
 * answers, both Predicted, and the weekly pull's plan.
 */

import { describe, expect, it } from 'vitest'
import {
  DVC_CATALOGUE_RESORT_IDS,
  DVC_CODE_RESORT,
  DVC_MONTH_WIDE_NIGHTS,
  DVC_PULL_MAX_REQUESTS,
  DVC_PULL_MONTH_GAP_MS,
  DVC_PULL_WEEK_GAP_MS,
  DVC_QUERY_MAX_NIGHTS,
  DVC_RESORTS,
  catalogueResortOfDvcCode,
  dvcAvailabilityHint,
  dvcOpenWords,
  dvcOptionHint,
  dvcMonthTestQuery,
  dvcPullBlocks,
  dvcPullPlan,
  dvcPullPlanWords,
  dvcRentalEstimate,
  dvcRentalWords,
  isDvcResortCode,
  parseDvcAvailability,
  parseDvcPullRun,
  pointsIndex,
  type DvcKeptAnswer,
  type NightPoints,
  addDays,
  toDayNumber,
} from '@/domain'

const BLT = 'wdw-bay-lake-tower'

const night = (date: string, points: number[]): NightPoints => ({ resortId: BLT, night: date, points, chartYear: 2027, kind: 'dvc' })

describe('which catalogue resort a DVC code means', () => {
  it('maps every Walt Disney World code to a catalogue DVC resort, written out', () => {
    for (const [code, id] of Object.entries(DVC_CODE_RESORT)) {
      expect(isDvcResortCode(code)).toBe(true)
      expect(DVC_RESORTS[code]!.orlando).toBe(true)
      expect(DVC_CATALOGUE_RESORT_IDS).toContain(id)
    }
    const orlando = Object.entries(DVC_RESORTS).filter(([, r]) => r.orlando).map(([code]) => code)
    expect(Object.keys(DVC_CODE_RESORT).sort()).toEqual(orlando.sort())
    // One code each: no two codes mean one catalogue resort, and every listed resort has a code.
    expect(new Set(Object.values(DVC_CODE_RESORT)).size).toBe(DVC_CATALOGUE_RESORT_IDS.length)
  })

  it('skips a code with no Find resort, and one it does not know, never guessing', () => {
    expect(catalogueResortOfDvcCode('AKV2')).toBe('wdw-animal-kingdom-kidani')
    expect(catalogueResortOfDvcCode('AULV')).toBeNull()
    expect(catalogueResortOfDvcCode('HILTN')).toBeNull()
    expect(catalogueResortOfDvcCode('XYZ')).toBeNull()
    expect(catalogueResortOfDvcCode('toString')).toBeNull()
  })
})

describe('the DVC rental price', () => {
  const index = pointsIndex([night('2027-06-01', [14, 20]), night('2027-06-02', [14, 20]), night('2027-06-04', [18, 25])], [])

  it('sums column 0 over the resort nights and prices it at the rate a point, Predicted', () => {
    const e = dvcRentalEstimate(['2027-06-01', '2027-06-02'], BLT, index, 2_200)
    expect(e).toEqual({ points: 28, column: 0, ratePerPointCents: 2_200, cents: 61_600, nights: 2, certainty: 'predicted' })
    expect(dvcRentalWords(e!)).toBe('DVC rental about $616, Predicted')
  })

  it('shows nothing when any night has no chart points, or the resort has no chart', () => {
    expect(dvcRentalEstimate(['2027-06-01', '2027-06-03'], BLT, index, 2_200)).toBeNull()
    expect(dvcRentalEstimate(['2027-06-01'], 'wdw-riviera', index, 2_200)).toBeNull()
    expect(dvcRentalEstimate([], BLT, index, 2_200)).toBeNull()
  })
})

describe('the availability hint', () => {
  const read = (rows: Record<string, { level: string; code: string }>) =>
    parseDvcAvailability({
      data: Object.fromEntries(Object.entries(rows).map(([sku, r]) => [sku, { availabilityLevel: r.level, pointCost: 20, rentalCost: { standard: 480, resortCode: r.code } }])),
    })
  const stay = (firstNight: string, lastNight: string, nights: number, checkOut: string) => ({ firstNight, lastNight, nights, checkOut })
  const older: DvcKeptAnswer = {
    pulledOn: '2026-11-20',
    stay: stay('2027-06-01', '2027-06-07', 7, '2027-06-08'),
    read: read({ 'BLT-STU-SV': { level: 'high', code: 'BLT' }, 'BLT-1BR-SV': { level: 'high', code: 'BLT' } }),
  }
  const newer: DvcKeptAnswer = {
    pulledOn: '2026-11-29',
    stay: stay('2027-06-03', '2027-06-09', 7, '2027-06-10'),
    read: read({
      'BLT-STU-SV': { level: 'partial', code: 'BLT' },
      'BLT-1BR-SV': { level: 'none', code: 'BLT' },
      'BLT-2BR-SV': { level: 'none', code: 'BLT' },
      'AKV2-STU-SV': { level: 'high', code: 'AKV2' },
    }),
  }
  const nights = ['2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05']

  it('reads the newest answer covering at least half the nights, Predicted, with when it was pulled', () => {
    const h = dvcAvailabilityHint(nights, BLT, [older, newer])!
    // newer asked seven nights, two of them after the window, so its partial studio is not counted open.
    expect(h).toEqual({ rooms: 3, open: 0, partial: 1, partialCounted: false, nightsCovered: 3, nights: 5, askedNights: 7, asOf: '2026-11-29', certainty: 'predicted' })
    expect(dvcOpenWords(h)).toBe('DVC rooms: 0 of 3 open for 3 of these 5 nights, 1 more free only some nights of the 7 asked, as of Nov 29, Predicted')
  })

  it('counts a partial room open only when the answer asked no nights outside the window', () => {
    const week = ['2027-06-03', '2027-06-04', '2027-06-05', '2027-06-06', '2027-06-07', '2027-06-08', '2027-06-09']
    const same = dvcAvailabilityHint(week, BLT, [newer])!
    expect(same).toMatchObject({ open: 1, partial: 1, partialCounted: true, askedNights: 7 })
    expect(dvcOpenWords(same)).toBe('DVC rooms: 1 of 3 open for these nights, as of Nov 29, Predicted')
    // A month asked, a week wanted: one level for 31 nights cannot say this week is open.
    const month: DvcKeptAnswer = {
      pulledOn: '2026-11-30',
      stay: stay('2027-06-01', '2027-07-01', 31, '2027-07-02'),
      read: read({ 'BLT-STU-SV': { level: 'partial', code: 'BLT' }, 'BLT-1BR-SV': { level: 'partial', code: 'BLT' }, 'BLT-2BR-SV': { level: 'high', code: 'BLT' } }),
    }
    const fromMonth = dvcAvailabilityHint(week, BLT, [month, newer])!
    expect(fromMonth).toMatchObject({ rooms: 3, open: 1, partial: 2, partialCounted: false, askedNights: 31, asOf: '2026-11-30' })
    expect(dvcOpenWords(fromMonth)).toBe('DVC rooms: 1 of 3 open for these nights, 2 more free only some nights of the 31 asked, as of Nov 30, Predicted')
  })

  it('passes over an answer covering under half, or one not listing the resort', () => {
    const fewer = ['2027-05-30', '2027-05-31', '2027-06-01', '2027-06-02', '2027-06-03']
    // newer covers one of five; older covers three.
    expect(dvcAvailabilityHint(fewer, BLT, [newer, older])!.asOf).toBe('2026-11-20')
    expect(dvcAvailabilityHint(nights, 'wdw-animal-kingdom-jambo', [older, newer])).toBeNull()
    const kidani = dvcAvailabilityHint(['2027-06-04', '2027-06-05'], 'wdw-animal-kingdom-kidani', [older, newer])!
    expect(dvcOpenWords(kidani)).toBe('DVC rooms: 1 of 1 open for these nights, as of Nov 29, Predicted')
  })

  it('says nothing for a resort that is not DVC', () => {
    const input = { points: pointsIndex([], []), ratePerPointCents: 2_200, answers: [older, newer] }
    expect(dvcOptionHint(nights, { id: BLT, dvc: false }, input)).toBeNull()
    expect(dvcOptionHint(nights, { id: BLT, dvc: true }, input)!.availability!.partial).toBe(1)
    expect(dvcOptionHint(['2028-01-01'], { id: BLT, dvc: true }, input)).toBeNull()
  })
})

describe('the pull (D74)', () => {
  it('asks seven nights at a time from the Sunday after today', () => {
    const fromSunday = dvcPullBlocks('2026-11-29', 26)
    expect(fromSunday).toHaveLength(26)
    expect(fromSunday[0]).toEqual({ firstNight: '2026-12-06', lastNight: '2026-12-12' })
    expect(fromSunday[1]).toEqual({ firstNight: '2026-12-13', lastNight: '2026-12-19' })
    // Any day of the same week asks the same blocks.
    expect(dvcPullBlocks('2026-12-03', 26)).toEqual(fromSunday)
    expect(dvcPullBlocks('2026-11-30', 2)).toEqual(fromSunday.slice(0, 2))
  })

  it('asks a week at a time across the whole horizon when no month-wide answer listed each night', () => {
    const plan = dvcPullPlan('2026-11-29', 12, false)
    expect(plan.shape).toBe('week')
    expect(plan.gapMs).toBe(DVC_PULL_WEEK_GAP_MS)
    expect(plan.months).toBe(12)
    // 2026-12-06 to 2027-12-05 is 365 nights: 53 weeks.
    expect(plan.blocks).toHaveLength(53)
    expect(plan.blocks[0]).toEqual({ firstNight: '2026-12-06', lastNight: '2026-12-12' })
    expect(plan.blocks[52]!.firstNight).toBe('2027-12-05')
    expect(dvcPullPlanWords(plan)).toBe('the next 53 weeks, a week at a time, one request every 3 seconds')
  })

  it('asks a calendar month at a time, with no gaps, when a month-wide answer listed each night', () => {
    const plan = dvcPullPlan('2026-11-29', 12, true)
    expect(plan.shape).toBe('month')
    expect(plan.gapMs).toBe(DVC_PULL_MONTH_GAP_MS)
    expect(plan.blocks[0]).toEqual({ firstNight: '2026-12-06', lastNight: '2026-12-31' })
    expect(plan.blocks[1]).toEqual({ firstNight: '2027-01-01', lastNight: '2027-01-31' })
    expect(plan.blocks[2]).toEqual({ firstNight: '2027-02-01', lastNight: '2027-02-28' })
    expect(plan.blocks[plan.blocks.length - 1]).toEqual({ firstNight: '2027-12-01', lastNight: '2027-12-05' })
    expect(plan.blocks).toHaveLength(13)
    for (let i = 1; i < plan.blocks.length; i++) expect(plan.blocks[i]!.firstNight).toBe(addDays(plan.blocks[i - 1]!.lastNight, 1))
    for (const b of plan.blocks) expect(toDayNumber(b.lastNight) - toDayNumber(b.firstNight) + 1).toBeLessThanOrEqual(DVC_QUERY_MAX_NIGHTS)
    expect(dvcPullPlanWords(plan)).toBe('the next 12 months, a month at a time, one request every 5 seconds')
  })

  it('follows the horizon, falls back to twelve months, and never plans more than the cap', () => {
    expect(dvcPullPlan('2026-11-29', 6, true).blocks).toHaveLength(7)
    expect(dvcPullPlan('2026-11-29', null, false)).toEqual(dvcPullPlan('2026-11-29', 12, false))
    expect(dvcPullPlan('2026-11-29', 0, false).months).toBe(12)
    expect(dvcPullPlan('2026-11-29', 24, false).blocks).toHaveLength(DVC_PULL_MAX_REQUESTS)
    expect(dvcPullPlan('2026-11-29', 24, true).blocks).toHaveLength(25)
    expect(DVC_MONTH_WIDE_NIGHTS).toBeLessThanOrEqual(28)
  })

  it('tests the 31 nights from the first of next month', () => {
    expect(dvcMonthTestQuery('2026-11-29')).toEqual({ firstNight: '2026-12-01', lastNight: '2026-12-31' })
    expect(dvcMonthTestQuery('2026-12-15')).toEqual({ firstNight: '2027-01-01', lastNight: '2027-01-31' })
    expect(dvcMonthTestQuery('2027-01-31')).toEqual({ firstNight: '2027-02-01', lastNight: '2027-03-03' })
  })

  it('reads a kept run back, and nothing else', () => {
    const run = { ranOn: '2026-11-30', shape: 'month' as const, finishedAt: '2026-11-30T11:02:00.000Z', blocks: 13, asked: 3, kept: 2, unchanged: 0, skipped: 0, stoppedBecause: 'Stopped at 2026-12-20: HTTP 429' }
    expect(parseDvcPullRun(run)).toEqual(run)
    // A run kept before D74 reads as a week run with no finishing time.
    const older = { ranOn: '2026-11-23', blocks: 26, asked: 26, kept: 26, unchanged: 0, skipped: 0, stoppedBecause: null }
    expect(parseDvcPullRun(older)).toEqual({ ...older, shape: 'week', finishedAt: null })
    expect(parseDvcPullRun(null)).toBeNull()
    expect(parseDvcPullRun(false)).toBeNull()
    expect(parseDvcPullRun({ ranOn: '2026-11-30' })).toBeNull()
  })
})
