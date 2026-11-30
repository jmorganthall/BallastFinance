/**
 * Disney's points charts read from positioned text (D66): the DVC layout,
 * where a block's dates are found by where they sit beside its rows, and
 * the Disney Collection layout, a day-month token before each group. Both
 * with their checks. Values are the real 2027 Polynesian Villas and
 * Caribbean Beach figures.
 */

import { describe, expect, it } from 'vitest'
import { chartKeepable, heldChartSummary, isFriSatNight, matchChartResort, parseCollectionChart, parseDvcChart, parsePointsChartPull, POINT_CHART_ADDRESSES } from '../point-charts'
import type { Resort, ResortAlias } from '../resort'
import { CARIBBEAN_ROWS, collectionPage, collectionYear, POLY_TITLE, polyItems } from './fixtures/point-charts'

const night = (nights: { date: string; points: number[] }[], date: string) => nights.find((n) => n.date === date)?.points

describe('a DVC resort chart', () => {
  it('reads the 2027 Polynesian chart night by night, Fri-Sat dearer, every check passing', () => {
    const chart = parseDvcChart(polyItems())
    expect(chart.failures).toEqual([])
    expect(chart.resorts).toHaveLength(1)
    const poly = chart.resorts[0]!
    expect(poly.sourceName).toBe(POLY_TITLE)
    expect(poly.year).toBe(2027)
    expect(poly.nights).toHaveLength(365)
    expect(poly.columns).toHaveLength(3)
    expect(poly.columns[0]!.label).toContain('R')
    // Sept 2027: Monday the 6th is SUN-THU, Saturday the 4th FRI-SAT.
    expect(night(poly.nights, '2027-09-06')).toEqual([15, 20, 25])
    expect(night(poly.nights, '2027-09-04')).toEqual([18, 24, 29])
    // The block with three stacked labels: Feb 16 - Mar 20, Mar 29 - Apr 30, Nov 24 - Nov 26.
    expect(night(poly.nights, '2027-11-25')![0]).toBe(25) // Thanksgiving, a Thursday
    expect(night(poly.nights, '2027-11-26')![0]).toBe(28) // the Friday after
    expect(night(poly.nights, '2027-03-01')![0]).toBe(25)
    expect(night(poly.nights, '2027-04-30')![0]).toBe(28) // a Friday
    // The two-label blocks around it.
    expect(night(poly.nights, '2027-03-24')![0]).toBe(34)
    expect(night(poly.nights, '2027-12-31')![0]).toBe(36) // a Friday
    expect(night(poly.nights, '2027-05-10')![0]).toBe(17)
    expect(night(poly.nights, '2027-05-17')![0]).toBe(19)
    expect(isFriSatNight('2027-09-03')).toBe(true)
    expect(isFriSatNight('2027-09-05')).toBe(false)
  })

  it('puts a label with the block it sits beside, not the one it is read after', () => {
    // Every label pushed to the end of the list, and the third label of the stacked block well above its centre line.
    const items = polyItems()
    const shuffled = [...items].reverse()
    expect(parseDvcChart(shuffled).failures).toEqual([])
  })

  it('reads hyphens as well as dashes in the row names', () => {
    expect(parseDvcChart(polyItems({ dash: '-' })).failures).toEqual([])
  })

  it('finds "At Walt Disney World" however Disney splits it, and never takes a lone ® for the name', () => {
    const at = (i: { str: string }) => /AT WALT DISNEY WORLD/i.test(i.str)
    const byWord = polyItems().filter((i) => !at(i))
    byWord.push(
      ...['At', 'Walt', 'Disney', 'World®', 'Resort'].map((str, n) => ({ page: 1, x: 420 + n * 30, y: 782, str })),
      { page: 1, x: 690, y: 791, str: '®' },
    )
    const words = parseDvcChart(byWord)
    expect(words.failures).toEqual([])
    expect(words.resorts[0]!.sourceName).toBe(POLY_TITLE)
    // No column label is read from the split words.
    expect(words.resorts[0]!.columns.map((c) => c.label).join(' ')).not.toMatch(/Walt|Disney|World/)
    const byLetter = polyItems().filter((i) => !at(i))
    byLetter.push(...'AT WALT DISNEY WORLD'.split('').filter((c) => c !== ' ').map((str, n) => ({ page: 1, x: 420 + n * 8, y: 782, str })))
    expect(parseDvcChart(byLetter).resorts[0]!.sourceName).toBe(POLY_TITLE)
    // Words that only start like it are not it.
    const notIt = polyItems().filter((i) => !at(i))
    notIt.push({ page: 1, x: 420, y: 782, str: 'At Walt Disney Studios' })
    expect(parseDvcChart(notIt).failures).toEqual([expect.stringMatching(/name could not be found/)])
  })

  it('fails the weekly check on a misread number', () => {
    const chart = parseDvcChart(polyItems({ corrupt: (b, r, c, v) => (b === 3 && r === 2 && c === 0 ? 164 : v) }))
    expect(chart.failures).toEqual([expect.stringMatching(/block 4, column 1: WEEKLY is 164, but 5 × 20 \+ 2 × 23 is 146/)])
    expect(chartKeepable({ failures: chart.failures, resorts: [] })).toBe(false)
  })

  it('fails the coverage check when a travel period is missing, or a day falls in two', () => {
    const missing = parseDvcChart(polyItems({ dropLabel: 'Nov 24 - Nov 26' }))
    expect(missing.failures).toEqual([expect.stringMatching(/3 days are in no travel period \(first 2027-11-24\)/)])
    const twice = parseDvcChart(polyItems({ extra: [{ page: 1, x: 20, y: 648, str: 'Jan 1 - Jan 2' }] }))
    expect(twice.failures).toEqual([expect.stringMatching(/2 days are in more than one travel period \(first 2027-01-01\)/)])
  })

  it('refuses a date that is not real, and a chart with no year', () => {
    expect(parseDvcChart(polyItems({ extra: [{ page: 1, x: 20, y: 400, str: 'Feb 30 - Mar 2' }] })).failures.some((f) => /not a real range/.test(f))).toBe(true)
    expect(parseDvcChart(polyItems({ year: 'Points' })).failures).toEqual([expect.stringMatching(/does not say its year/)])
  })

  it('reads two resorts side by side on one page', () => {
    const left = polyItems({ title: 'Jambo House' })
    const right = polyItems({ title: 'Kidani Village' }).map((i) => ({ ...i, x: i.x + 700 }))
    const chart = parseDvcChart([...left, ...right])
    expect(chart.failures).toEqual([])
    expect(chart.resorts.map((r) => r.sourceName)).toEqual(['Jambo House', 'Kidani Village'])
  })
})

describe('a Disney Collection chart', () => {
  it('reads the Caribbean Beach rows by their day-month tokens, a month a day lacks left out', () => {
    const chart = parseCollectionChart(collectionPage(1, CARIBBEAN_ROWS))
    const cbr = chart.resorts[0]!
    expect(cbr.sourceName).toBe("Disney's Caribbean Beach Resort")
    expect(cbr.year).toBe(2027)
    expect(cbr.columns.map((c) => c.index)).toEqual([0, 1, 2])
    expect(night(cbr.nights, '2027-01-01')).toEqual([29, 38, 34])
    expect(night(cbr.nights, '2027-04-01')).toEqual([31, 38, 34])
    expect(night(cbr.nights, '2027-02-04')).toEqual([27, 35, 31])
    expect(night(cbr.nights, '2027-03-29')).toEqual([31, 38, 34])
    expect(night(cbr.nights, '2027-04-29')).toEqual([25, 33, 29])
    expect(night(cbr.nights, '2027-03-31')).toEqual([31, 38, 34])
    expect(cbr.nights.some((n) => n.date === '2027-02-29')).toBe(false)
    expect(cbr.nights).toHaveLength(9 * 4 - 3)
    // Only a few days of the year are on this page, so it fails coverage and cannot be kept.
    expect(chart.failures).toEqual([expect.stringMatching(/332 days of 2027 have no points/)])
  })

  it('reads token by token the same as a row in one piece, and the split month label', () => {
    const whole = parseCollectionChart(collectionPage(1, CARIBBEAN_ROWS, { months: 'May-Aug 2027', split: true }))
    const tokens = parseCollectionChart(collectionPage(1, CARIBBEAN_ROWS, { months: 'May-Aug 2027', split: true, tokens: true }))
    expect(tokens.resorts[0]!.nights).toEqual(whole.resorts[0]!.nights)
    expect(whole.resorts[0]!.year).toBe(2027)
  })

  it('finds the resort when "At Walt Disney World" comes a word at a time', () => {
    const items = collectionPage(1, CARIBBEAN_ROWS).filter((i) => !/AT WALT DISNEY WORLD/i.test(i.str))
    items.push(...['At', 'Walt', 'Disney', 'World®', 'Resort'].map((str, n) => ({ page: 1, x: 300 + n * 30, y: 784, str })))
    const chart = parseCollectionChart(items)
    expect(chart.resorts[0]!.sourceName).toBe("Disney's Caribbean Beach Resort")
    expect(chart.resorts[0]!.nights).toEqual(parseCollectionChart(collectionPage(1, CARIBBEAN_ROWS)).resorts[0]!.nights)
  })

  it('puts a resort over several pages back together, and passes a whole year', () => {
    const chart = parseCollectionChart(collectionYear(2027))
    expect(chart.failures).toEqual([])
    expect(chart.resorts).toHaveLength(1)
    expect(chart.resorts[0]!.nights).toHaveLength(365)
  })

  it('fails a row with the wrong number of columns', () => {
    const items = collectionYear(2027)
    const broken = items.map((i) => (i.str.startsWith('3-Jan ') ? { ...i, str: i.str.replace(/^3-Jan \d+ /, '3-Jan ') } : i))
    expect(parseCollectionChart(broken).failures.some((f) => /3-Jan has 2 numbers where the resort has 3 columns/.test(f))).toBe(true)
  })
})

describe('matching a chart to a resort, and the hold', () => {
  const resorts: Resort[] = [
    { id: 'wdw-polynesian-villas', destination: 'wdw', brand: 'disney', name: "Disney's Polynesian Villas & Bungalows", tier: 'deluxe', dvc: true },
    { id: 'wdw-caribbean-beach', destination: 'wdw', brand: 'disney', name: "Disney's Caribbean Beach Resort", tier: 'moderate', dvc: false },
    { id: 'wdw-fort-wilderness-campsites', destination: 'wdw', brand: 'disney', name: "The Campsites at Disney's Fort Wilderness Resort", tier: 'campground', dvc: false },
  ]
  const aliases: ResortAlias[] = [{ source: 'dvc_points', alias: "Disney's Fort Wilderness Resort & Campground", resortId: 'wdw-fort-wilderness-campsites' }]

  it('matches the chart titles through the resort list, never by guessing', () => {
    expect(matchChartResort(POLY_TITLE, { resorts, aliases })?.id).toBe('wdw-polynesian-villas')
    expect(matchChartResort("Disney's Caribbean Beach Resort", { resorts, aliases })?.id).toBe('wdw-caribbean-beach')
    expect(matchChartResort("Disney's Fort Wilderness Resort & Campground", { resorts, aliases })?.id).toBe('wdw-fort-wilderness-campsites')
    expect(matchChartResort("Disney's Animal Kingdom Villas", { resorts, aliases })).toBeNull()
  })

  it('summarises a read for the screen and reads a stored hold back', () => {
    const held = heldChartSummary({ pullId: 'p1', url: 'https://example.test/2027_POLYV.pdf', kind: 'dvc', resorts: [], failures: [] }, { resorts, aliases }, parseDvcChart(polyItems()))
    expect(held.resorts).toEqual([{ sourceName: POLY_TITLE, resortId: 'wdw-polynesian-villas', resortName: "Disney's Polynesian Villas & Bungalows", year: 2027, nights: 365, from: '2027-01-01', to: '2027-12-31' }])
    expect(chartKeepable(held)).toBe(true)
    expect(parsePointsChartPull({ heldOn: '2026-11-28', charts: [held] })?.charts).toHaveLength(1)
    expect(parsePointsChartPull(false)).toBeNull()
    expect(parsePointsChartPull({ heldOn: '2026-11-28', charts: [] })).toBeNull()
  })

  it('reads only Disney\'s own Walt Disney World charts, both years', () => {
    expect(POINT_CHART_ADDRESSES).toHaveLength(32)
    expect(POINT_CHART_ADDRESSES.every((a) => a.url.startsWith('https://documents.disneyvacationclub.com/') && a.url.endsWith('.pdf'))).toBe(true)
    expect(POINT_CHART_ADDRESSES.filter((a) => a.kind === 'collection')).toHaveLength(8)
  })
})
