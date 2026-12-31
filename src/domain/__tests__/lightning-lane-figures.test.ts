import { describe, expect, it } from 'vitest'
import { goneWords, lanesOnDay, parseMultiPassHistory, parseMultiPassOnSale, parseSinglePassDates, parseSinglePassPrices, parseWeekSellouts, type LightningLaneFigures } from '../lightning-lane-figures'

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
const ON_SALE = { generated_at: '2026-12-28T17:12:05.364Z', on_sale: [{ park: 'mk', name: 'Magic Kingdom', dates: [{ date: '2027-01-05', price: 35, observed_at: '2026-12-28T17:08:50.203+00:00' }, { date: '2027-01-06', price: 32 }] }] }
const SINGLE_CSV = `date,attraction_slug,ride,park,price_usd,first_seen_price_usd,min_price_usd,max_price_usd,captures,last_collected_at_utc,status,source
2027-01-05,seven-dwarfs-mine-train,Seven Dwarfs Mine Train,Magic Kingdom,16,16,16,16,46,2026-12-28T17:08:50.203+00:00,on_sale,"Disney's posted price, collected by SupaPark"
2027-01-05,tron-lightcycle-run,"TRON, Lightcycle / Run",Magic Kingdom,24,24,24,24,46,2026-12-28T17:08:50.203+00:00,on_sale,"Disney's posted price, collected by SupaPark"
2027-01-06,tron-lightcycle-run,TRON Lightcycle / Run,Magic Kingdom,,24,24,24,26,2026-12-28T17:08:50.203+00:00,on_sale,"Disney's posted price, collected by SupaPark"
`

const figures = (over: Partial<LightningLaneFigures> = {}): LightningLaneFigures => ({
  sellouts: parseWeekSellouts(SELLOUTS).rows,
  singles: parseSinglePassPrices(SINGLES).rows,
  multi: parseMultiPassHistory(HISTORY).rows,
  onDates: [...parseMultiPassOnSale(ON_SALE).rows, ...parseSinglePassDates(SINGLE_CSV).rows],
  readOn: '2026-12-28',
  problems: [],
  ...over,
})

describe("SupaPark's Lightning Lane answers", () => {
  it('takes the usual Multi Pass price from the days charged, a gap left out', () => {
    expect(parseMultiPassHistory(HISTORY).rows).toEqual([{ park: 'magic_kingdom', medianCents: 4200, lowCents: 3900, highCents: 4500, from: '2026-12-24', to: '2026-12-27' }])
  })

  it('reads the price of each date, and each ride on it, from the published files', () => {
    expect(parseMultiPassOnSale(ON_SALE).rows).toEqual([
      { park: 'magic_kingdom', date: '2027-01-05', ride: null, cents: 3500 },
      { park: 'magic_kingdom', date: '2027-01-06', ride: null, cents: 3200 },
    ])
    // A name with a comma in it moves nothing along; a row with no price is left out.
    expect(parseSinglePassDates(SINGLE_CSV).rows).toEqual([
      { park: 'magic_kingdom', date: '2027-01-05', ride: 'seven-dwarfs-mine-train', cents: 1600 },
      { park: 'magic_kingdom', date: '2027-01-05', ride: 'tron-lightcycle-run', cents: 2400 },
    ])
  })

  it('takes nothing from an answer in another shape, and says so', () => {
    const cents = { on_sale: [{ park: 'mk', dates: [{ date: '2027-01-05', price: 3500 }] }] }
    for (const answer of [cents, { on_sale: null }, '<html></html>', null]) expect(parseMultiPassOnSale(answer)).toMatchObject({ rows: [], reason: expect.any(String) })
    for (const answer of ['<html></html>', '', null, SINGLE_CSV.replace('price_usd', 'price_cents')]) expect(parseSinglePassDates(answer)).toMatchObject({ rows: [], reason: expect.any(String) })
  })

  it('leaves out a sellout time it cannot read, and says so when an answer is no list', () => {
    expect(parseWeekSellouts(SELLOUTS).rows.map((r) => r.goneAt)).toEqual([null, 13 * 60 + 33, 11 * 60 + 42, 'before_7am'])
    // Today's answer is a different shape from the week's.
    for (const answer of [null, { error: 'x' }, { ...SELLOUTS, range: 'today' }]) expect(parseWeekSellouts(answer).reason).not.toBeNull()
    for (const parse of [parseMultiPassHistory, parseSinglePassPrices]) expect(parse({ quality_state: 'unavailable' }).reason).not.toBeNull()
  })
})

describe('a park on a day', () => {
  it('keeps the price for the day apart from the usual one, each on its own ride', () => {
    const lanes = lanesOnDay(figures(), 'magic_kingdom', '2027-01-05')!
    expect(lanes.multi).toMatchObject({ onDateCents: 3500, usual: { medianCents: 4200 } })
    expect(lanes.singles.map((s) => [s.ride.slug, s.onDateCents])).toEqual([['tron-lightcycle-run', 2400], ['seven-dwarfs-mine-train', 1600]])
    const later = lanesOnDay(figures(), 'magic_kingdom', '2027-01-09')!
    expect([later.multi.onDateCents, ...later.singles.map((s) => s.onDateCents)]).toEqual([null, null, null])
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
})
