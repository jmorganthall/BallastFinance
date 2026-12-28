import { describe, expect, it } from 'vitest'
import { datesWithLanePrices, goneWords, lanesOnDay, parseDatePrices, parseMultiPassHistory, parseSinglePassPrices, parseWeekSellouts, type LightningLaneFigures } from '../lightning-lane-figures'

// As supapark.com/api/agent/tools answered on 2026-12-28, some rides and fields left out.
const SELLOUTS = {
  range: 'week',
  window: { from: '2026-12-21', to: '2026-12-27' },
  items: [
    { ride: 'Pirates of the Caribbean', slug: 'pirates-of-the-caribbean', park: 'mk', measured_days: 5, sold_out_days: 2, before_7am_days: 0, typical: 'Did not sell out' },
    { ride: "Peter Pan's Flight", slug: 'peter-pan-s-flight', park: 'mk', measured_days: 7, sold_out_days: 7, before_7am_days: 0, typical: '1:33\u202fPM' },
    { ride: 'Jungle Cruise', slug: 'jungle-cruise', park: 'mk', measured_days: 7, sold_out_days: 7, before_7am_days: 0, typical: '11:42 AM' },
    { ride: 'TRON Lightcycle / Run', slug: 'tron-lightcycle-run', park: 'mk', measured_days: 7, sold_out_days: 7, before_7am_days: 7, typical: 'Gone before 7:00 AM' },
    { ride: 'Dumbo', slug: 'dumbo', park: 'mk', measured_days: 7, sold_out_days: 1, typical: 'around lunch' },
  ],
}
const single = (park_slug: string, attraction_slug: string, attraction_name: string, min_price: number, median_price: number, max_price: number) => ({ park_slug, attraction_slug, attraction_name, ll_tier: 'single', current_price: max_price, min_price, median_price, max_price })
const SINGLES = { data: { attractions: [single('mk', 'seven-dwarfs-mine-train', 'Seven Dwarfs Mine Train', 15, 18, 18), single('mk', 'tron-lightcycle-run', 'TRON Lightcycle / Run', 23, 25, 25)] } }
const HISTORY = {
  ride: { slug: 'jungle-cruise', park: 'Magic Kingdom', ll_product: 'multi' },
  // SupaPark's own "usual price" takes in days still to come, so it is not used.
  usual_price: { median: 37, min: 32, max: 45, n_dates: 41, from: '2026-11-28' },
  days: [
    { date: '2026-12-24', multi_pass_price_usd: 42 },
    { date: '2026-12-25', multi_pass_price_usd: 45 },
    { date: '2026-12-26', multi_pass_price_usd: null },
    { date: '2026-12-27', multi_pass_price_usd: 39 },
  ],
}
const onDate = (asked: string, answered: string, price_cents: number, product = 'single-pass') => ({ park_slug: 'mk', requested_date: asked, prices: [{ product, price_cents, date: answered }] })

const figures = (over: Partial<LightningLaneFigures> = {}): LightningLaneFigures => ({
  sellouts: parseWeekSellouts(SELLOUTS).rows,
  singles: parseSinglePassPrices(SINGLES).rows,
  multi: parseMultiPassHistory(HISTORY).rows,
  onDates: parseDatePrices(onDate('2027-01-05', '2027-01-05', 2400)).rows,
  readOn: '2026-12-28',
  ...over,
})

describe("SupaPark's Lightning Lane answers", () => {
  it('takes the usual Multi Pass price from the days charged, a gap left out', () => {
    expect(parseMultiPassHistory(HISTORY).rows).toEqual([{ park: 'magic_kingdom', medianCents: 4200, lowCents: 3900, highCents: 4500, from: '2026-12-24', to: '2026-12-27' }])
  })

  it("believes a date's price only for that date, and only as the product it names", () => {
    expect(parseDatePrices(onDate('2027-01-05', '2027-01-05', 2400)).rows).toEqual([{ park: 'magic_kingdom', date: '2027-01-05', product: 'single', cents: 2400 }])
    // Asked about the 9th it answered with the 7th, the last day it had.
    expect(parseDatePrices(onDate('2027-01-09', '2027-01-07', 2500))).toEqual({ rows: [], reason: null })
    expect(parseDatePrices(onDate('2027-01-05', '2027-01-05', 2400, 'something-new')).rows).toEqual([])
    expect(parseDatePrices(onDate('2027-01-05', '2027-01-05', 3700, 'multi-pass')).rows[0]!.product).toBe('multi')
  })

  it('leaves out a sellout time it cannot read, and says so when an answer is no list', () => {
    expect(parseWeekSellouts(SELLOUTS).rows.map((r) => r.goneAt)).toEqual([null, 13 * 60 + 33, 11 * 60 + 42, 'before_7am'])
    // Today's answer is a different shape from the week's.
    for (const answer of [null, { error: 'x' }, { ...SELLOUTS, range: 'today' }]) expect(parseWeekSellouts(answer).reason).not.toBeNull()
    for (const parse of [parseMultiPassHistory, parseSinglePassPrices, parseDatePrices]) expect(parse({ quality_state: 'unavailable' }).reason).not.toBeNull()
  })
})

describe('a park on a day', () => {
  it('keeps the price for the day apart from the usual one, and puts it on the ride it fits', () => {
    const lanes = lanesOnDay(figures(), 'magic_kingdom', '2027-01-05')!
    expect(lanes.multi).toMatchObject({ onDateCents: null, usual: { medianCents: 4200 } })
    expect(lanes.singles.map((s) => [s.ride.slug, s.onDateCents])).toEqual([['tron-lightcycle-run', 2400], ['seven-dwarfs-mine-train', null]])
    expect(lanesOnDay(figures(), 'magic_kingdom', '2027-01-06')!.singles.every((s) => s.onDateCents === null)).toBe(true)
  })

  it('names no ride for a price that fits two alike', () => {
    const singles = parseSinglePassPrices({ data: { attractions: [single('mk', 'a', 'A', 20, 22, 25), single('mk', 'b', 'B', 20, 26, 28)] } }).rows
    expect(lanesOnDay(figures({ singles }), 'magic_kingdom', '2027-01-05')!.singles.every((s) => s.onDateCents === null)).toBe(true)
  })

  it('lists what runs out soonest first, and apart what lasts the day', () => {
    const lanes = lanesOnDay(figures(), 'magic_kingdom', '2027-01-05')!
    expect(lanes.runOut.map((r) => [r.slug, r.single, goneWords(r.goneAt!).replace('\u00a0', ' ')])).toEqual([
      ['tron-lightcycle-run', true, 'before 7 AM'],
      ['jungle-cruise', false, '11:42 AM'],
      ['peter-pan-s-flight', false, '1:33 PM'],
    ])
    expect(lanes.lasting.map((r) => r.slug)).toEqual(['pirates-of-the-caribbean'])
    expect(lanes.soldOutOver).toEqual({ from: '2026-12-21', to: '2026-12-27' })
  })

  it('is nothing at all where nothing is known', () => {
    expect(lanesOnDay(figures(), 'epcot', '2027-01-05')).toBeNull()
  })

  it('asks for a price only where a date can have one', () => {
    expect(datesWithLanePrices(['2027-01-08', '2027-01-07', '2026-12-27', '2026-12-28'], '2026-12-28')).toEqual(['2026-12-28', '2027-01-07'])
  })
})
