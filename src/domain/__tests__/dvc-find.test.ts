/**
 * DVC on Find (D72, proposed): the rental price from Disney's points charts
 * at the household's rate a point, the availability hint from kept DVC API
 * answers, both Predicted, and the weekly pull's plan.
 */

import { describe, expect, it } from 'vitest'
import {
  DVC_CATALOGUE_RESORT_IDS,
  DVC_CODE_RESORT,
  DVC_PULL_WEEKS,
  DVC_RESORTS,
  catalogueResortOfDvcCode,
  dvcAvailabilityHint,
  dvcOpenWords,
  dvcOptionHint,
  dvcPullBlocks,
  dvcRentalEstimate,
  dvcRentalWords,
  isDvcResortCode,
  parseDvcAvailability,
  parseDvcPullRun,
  pointsIndex,
  type DvcKeptAnswer,
  type NightPoints,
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
    expect(e).toEqual({ points: 28, ratePerPointCents: 2_200, cents: 61_600, nights: 2, certainty: 'predicted' })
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
    expect(h).toEqual({ rooms: 3, open: 1, partial: 1, nightsCovered: 3, nights: 5, asOf: '2026-11-29', certainty: 'predicted' })
    expect(dvcOpenWords(h)).toBe('DVC rooms: 1 of 3 open for 3 of these 5 nights, as of Nov 29, Predicted')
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
    expect(dvcOptionHint(nights, { id: BLT, dvc: true }, input)!.availability!.open).toBe(1)
    expect(dvcOptionHint(['2028-01-01'], { id: BLT, dvc: true }, input)).toBeNull()
  })
})

describe('the weekly pull', () => {
  it('asks seven nights at a time for 26 weeks, from the Sunday after today', () => {
    const fromSunday = dvcPullBlocks('2026-11-29')
    expect(fromSunday).toHaveLength(DVC_PULL_WEEKS)
    expect(fromSunday[0]).toEqual({ firstNight: '2026-12-06', lastNight: '2026-12-12' })
    expect(fromSunday[1]).toEqual({ firstNight: '2026-12-13', lastNight: '2026-12-19' })
    // Any day of the same week asks the same blocks.
    expect(dvcPullBlocks('2026-12-03')).toEqual(fromSunday)
    expect(dvcPullBlocks('2026-11-30', 2)).toEqual(fromSunday.slice(0, 2))
  })

  it('reads a kept run back, and nothing else', () => {
    const run = { ranOn: '2026-11-30', blocks: 26, asked: 3, kept: 2, unchanged: 0, skipped: 0, stoppedBecause: 'Stopped at 2026-12-20: HTTP 429' }
    expect(parseDvcPullRun(run)).toEqual(run)
    expect(parseDvcPullRun(null)).toBeNull()
    expect(parseDvcPullRun(false)).toBeNull()
    expect(parseDvcPullRun({ ranOn: '2026-11-30' })).toBeNull()
  })
})
