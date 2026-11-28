/**
 * Disney's month and week averages shaped night by night by its points
 * charts (D66): a Saturday above the month's figure, a weeknight at it, a
 * tier from the mean of its resorts' shapes, a night no chart covers read
 * 52 weeks back, and a shaped night Predicted. A quote is never shaped.
 */

import { describe, expect, it } from 'vitest'
import { dayPrices, nightCosts, nightShape, pointsIndex, priceDetail, windowLodging, windowPrice, type LodgingQuote, type LodgingRate, type NightPoints } from '../night-cost'
import { parseDvcChart } from '../point-charts'
import type { Resort } from '../resort'
import { polyItems } from './fixtures/point-charts'

const resorts: Resort[] = [
  { id: 'wdw-polynesian-villas', destination: 'wdw', brand: 'disney', name: "Disney's Polynesian Villas & Bungalows", tier: 'deluxe', dvc: true },
  { id: 'wdw-beach-club-villas', destination: 'wdw', brand: 'disney', name: "Disney's Beach Club Villas", tier: 'deluxe', dvc: true },
  { id: 'wdw-pop-century', destination: 'wdw', brand: 'disney', name: "Disney's Pop Century Resort", tier: 'value', dvc: false },
]

/** The real 2027 Polynesian chart, as kept. */
const POLY: NightPoints[] = parseDvcChart(polyItems()).resorts[0]!.nights.map((n) => ({ resortId: 'wdw-polynesian-villas', night: n.date, points: n.points, chartYear: 2027, kind: 'dvc' }))

/** A made-up second deluxe resort for September 2027: 20 points Sun-Thu, 30 Fri-Sat. */
const BEACH: NightPoints[] = Array.from({ length: 30 }, (_, i) => {
  const night = `2027-09-${String(i + 1).padStart(2, '0')}`
  const friSat = [3, 4, 10, 11, 17, 18, 24, 25].includes(i + 1)
  return { resortId: 'wdw-beach-club-villas', night, points: [friSat ? 30 : 20], chartYear: 2027, kind: 'dvc' }
})

const rate = (stay: string, periodStart: string, cents: number, period: 'week' | 'month' = 'month'): LodgingRate => ({
  source: 'resortings', stay, period, periodStart, nightlyCents: cents, observedOn: '2026-09-01', fetchedOn: '2026-10-01', sourceUrl: 'https://resortings.com/',
})

const POLY_STAY = 'resort:wdw-polynesian-villas'
const SAT = '2027-09-04'
const MON = '2027-09-06'

describe('a night shaped by the points chart', () => {
  const index = pointsIndex(POLY, resorts)

  it('prices a Saturday above the month figure and a weeknight at it, and says it is predicted', () => {
    const costs = nightCosts({ nights: [SAT, MON], stay: POLY_STAY, rates: [rate(POLY_STAY, '2027-09-01', 300_00)], quotes: [], today: '2026-11-28', points: index })
    // September 2027 is one block: 15 points Sun-Thu, 18 Fri-Sat, so a Saturday is 18/15 of the average.
    expect(costs[0]!.winner).toMatchObject({ level: 'rates_month', cents: 360_00, shapedBy: { ratio: 1.2, chartYears: [2027], resorts: 1, lookback: false, unshapedCents: 300_00 } })
    expect(costs[1]!.winner).toMatchObject({ level: 'rates_month', cents: 300_00 })
    expect(costs[0]!.winner!.basis).toMatch(/^Disney's rate for the month, shaped night by night by Disney's 2027 points chart/)
    const lodging = windowLodging(costs)
    expect(lodging.certainty).toBe('predicted')
    expect(lodging.bases).toHaveLength(1)
  })

  it('shapes a week\'s rate by that week\'s own Sun-Thu nights', () => {
    // The week from Sunday Nov 21 2027 straddles two blocks: Sun-Tue 22 points, Wed-Thu (Nov 24-25) 25, Fri-Sat 28.
    const week = rate(POLY_STAY, '2027-11-21', 400_00, 'week')
    const [fri] = nightCosts({ nights: ['2027-11-26'], stay: POLY_STAY, rates: [week], quotes: [], today: '2026-11-28', points: index })
    const mean = (22 * 3 + 25 * 2) / 5
    expect(fri!.winner).toMatchObject({ level: 'rates_week', cents: Math.round(400_00 * (28 / mean)) })
  })

  it('takes a tier from the mean of its resorts\' shapes', () => {
    const tierIndex = pointsIndex([...POLY, ...BEACH], resorts)
    const [sat] = nightCosts({ nights: [SAT], stay: 'tier:deluxe', rates: [rate('tier:deluxe', '2027-09-01', 600_00)], quotes: [], today: '2026-11-28', points: tierIndex })
    // Polynesian 18/15 = 1.2, Beach Club 30/20 = 1.5: the tier's Saturday is 1.35 times the average.
    expect(sat!.winner!.cents).toBe(810_00)
    expect(sat!.winner!.shapedBy).toMatchObject({ resorts: 2 })
    expect(sat!.winner!.basis).toMatch(/points charts for 2 resorts/)
    // A tier with no resort charted is not shaped.
    const [value] = nightCosts({ nights: [SAT], stay: 'tier:value', rates: [rate('tier:value', '2027-09-01', 200_00)], quotes: [], today: '2026-11-28', points: tierIndex })
    expect(value!.winner).toEqual({ level: 'rates_month', cents: 200_00, asOf: '2026-09-01', source: 'resortings', basis: null })
  })

  it('reads the night 52 weeks back once when no chart covers the night, and says so', () => {
    // The 2027 chart's nights, a year on: nothing covers 2028, so a 2028 Saturday reads its 2027 Saturday.
    const night = '2028-09-02' // a Saturday; 364 days earlier is Saturday 2027-09-04
    const [sat] = nightCosts({ nights: [night], stay: POLY_STAY, rates: [rate(POLY_STAY, '2028-09-01', 300_00)], quotes: [], today: '2026-11-28', points: index })
    expect(sat!.winner).toMatchObject({ cents: 360_00, shapedBy: { lookback: true, chartYears: [2027] } })
    expect(sat!.winner!.basis).toMatch(/52 weeks earlier/)
    // Two years on, nothing within one lookback: left flat, Disney's list price.
    const [far] = nightCosts({ nights: ['2029-09-01'], stay: POLY_STAY, rates: [rate(POLY_STAY, '2029-09-01', 300_00)], quotes: [], today: '2026-11-28', points: index })
    expect(far!.winner!.cents).toBe(300_00)
    expect(far!.winner!.shapedBy).toBeUndefined()
    expect(nightShape('2029-09-01', POLY_STAY, { period: 'month', start: '2029-09-01' }, index)).toBeNull()
  })

  it('shapes a prediction too, and never a quote', () => {
    const quote: LodgingQuote = { id: 'q', stay: POLY_STAY, fromDate: SAT, toDate: SAT, nightlyCents: 333_00, note: 'Disney phone', recordedOn: '2026-11-01' }
    const [quoted] = nightCosts({ nights: [SAT], stay: POLY_STAY, rates: [rate(POLY_STAY, '2027-09-01', 300_00)], quotes: [quote], today: '2026-11-28', points: index })
    expect(quoted!.winner).toEqual({ level: 'typed', cents: 333_00, asOf: '2026-11-01', source: 'Disney phone', basis: null })
    // No 2027 rate: predicted from September 2026's, then shaped.
    const [predicted] = nightCosts({ nights: [SAT], stay: POLY_STAY, rates: [rate(POLY_STAY, '2026-09-01', 250_00)], quotes: [], today: '2026-11-28', points: index })
    expect(predicted!.winner).toMatchObject({ level: 'predicted', cents: 300_00 })
    expect(predicted!.winner!.basis).toMatch(/a year earlier.*then shaped night by night/)
  })

  it('leaves every figure as it was with no points kept', () => {
    const flat = windowPrice({ resortNights: [SAT, MON], roadNights: 0 }, { stay: POLY_STAY, rates: [rate(POLY_STAY, '2027-09-01', 300_00)], quotes: [], today: '2026-11-28', roadNightCents: 0 })
    expect(flat.lodging.totalCents).toBe(600_00)
    expect(flat.lodging.certainty).toBe('list')
    const shaped = windowPrice({ resortNights: [SAT, MON], roadNights: 0 }, { stay: POLY_STAY, rates: [rate(POLY_STAY, '2027-09-01', 300_00)], quotes: [], today: '2026-11-28', roadNightCents: 0, points: index })
    expect(shaped.lodging.totalCents).toBe(660_00)
    expect(priceDetail(shaped)).toMatch(/^Predicted: 2 nights/)
  })
})

describe("the calendar's price level with points kept (D65 with D66)", () => {
  it('shapes the day and the yardstick alike, and shows a shaped day as predicted', () => {
    const index = pointsIndex(POLY, resorts)
    const rates = Array.from({ length: 12 }, (_, m) => rate(POLY_STAY, `2027-${String(m + 1).padStart(2, '0')}-01`, 300_00))
    const today = '2027-01-01'
    const { prices } = dayPrices({ days: [SAT, MON], stay: POLY_STAY, rates, quotes: [], today, points: index })
    expect(prices[0]).toMatchObject({ date: SAT, cents: 360_00, certainty: 'predicted' })
    expect(prices[1]).toMatchObject({ date: MON, cents: 300_00, certainty: 'predicted' })
    // A flat year with no points gives no step; with points the year has a spread, so the Saturday gets one above the Monday.
    expect(prices[0]!.step).not.toBeNull()
    expect(prices[0]!.step!).toBeGreaterThan(prices[1]!.step!)
    const flat = dayPrices({ days: [SAT], stay: POLY_STAY, rates, quotes: [], today })
    expect(flat.prices[0]).toMatchObject({ cents: 300_00, step: null, certainty: 'list' })
  })
})
