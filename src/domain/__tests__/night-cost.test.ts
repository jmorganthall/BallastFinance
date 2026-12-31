/**
 * What a night costs (PRD D55 (5)): the ladder from a typed quote down to
 * Disney's rate for the month, the flags a tap shows, a window's lodging,
 * and resortings.com's page read as a person pastes it. The page below is
 * the one the household pasted on 2026-10-30, trimmed to a few resorts;
 * resortings.com allows reproducing it with a link.
 */

import { describe, expect, it } from 'vitest'
import {
  certaintyOf,
  dayPrices,
  dayPriceSource,
  dayPriceWords,
  MIN_SCALE_NIGHTS,
  priceStep,
  nightCosts,
  nightGrid,
  quotesAgainstList,
  settleRates,
  swingSummary,
  yearOnYearChange,
  parseResortingsPrices,
  priceFactsFor,
  priceDetail,
  priceWords,
  stayFromKey,
  windowPrice,
  windowPriceOnGrid,
  staysIn,
  stayKey,
  validateLodgingQuote,
  windowLodging,
  type LodgingQuote,
  type LodgingRate,
} from '../night-cost'
import { addDays } from '../dates'
import { TripPlanError } from '../trip-plan'

const PASTED = [
  'What a night costs, month by month',
  'MONTH\tALL RESORTS\tVS YEAR\tVALUE\tMODERATE\tDELUXE',
  'October 2026\t$548\t+0%\t$206\t$335\t$698',
  'November 2026\t$555\t+1%\t$219\t$353\t$701',
  'December 2026\t$716\t+30%\t$292\t$411\t$910',
  'January 2027 AMONG THE 3 CHEAPEST\t$494\t-10%\t$173\t$294\t$633',
  'February 2027\t$547\t+0%\t$211\t$328\t$696',
  'March 2027\t$619\t+13%\t$254\t$363\t$784',
  'April 2027\t$565\t+3%\t$218\t$330\t$719',
  'May 2027\t$519\t-5%\t$213\t$310\t$658',
  'June 2027\t$512\t-7%\t$220\t$308\t$646',
  'July 2027 AMONG THE 3 CHEAPEST\t$486\t-11%\t$220\t$308\t$607',
  'August 2027 AMONG THE 3 CHEAPEST\t$473\t-14%\t$192\t$309\t$596',
  'Year average\t$549\t-\t$220\t$332\t$695',
  'The cheapest and priciest weeks',
  'Months hide the detail. Priced by check-in week, the spread widens to 64%. These are the six cheapest and the four priciest weeks in the collected year.',
  'CHEAPEST WEEKS\tAVERAGE A NIGHT',
  'August 16, 2027\t$466',
  'August 23, 2027\t$466',
  'September 6, 2027\t$473',
  'PRICIEST WEEKS\tAVERAGE A NIGHT',
  'December 28, 2026\t$765',
  'March 29, 2027\t$676',
  'Every resort, month by month',
  'Jump to a resort',
  'RESORT\tOCT\tNOV\tDEC\tJAN\tFEB\tMAR\tAPR\tMAY\tJUN\tJUL\tAUG\tYEAR\tROOM ALERT',
  'Grand Floridian Resort & Spa\t$904\t$907\t$1144\t$850\t$886\t$1001\t$899\t$851\t$836\t$791\t$789\t$896\tWatch',
  'Port Orleans Resort - Riverside\t$337\t$353\t$407\t$302\t$338\t$369\t$336\t$308\t$312\t$312\t$312\t$335\tWatch',
  'All-Star Sports Resort\t$167\t$178\t$252\t$141\t$175\t$216\t$179\t$175\t$187\t$187\t$156\t$183\tWatch',
  'The Campsites at Fort Wilderness Resort\t$115\t$121\t$176\t$113\t$121\t$176\t$167\t$116\t$124\t$108\t$75\t$128\tWatch',
  'How far each resort moves across the year',
  'The figure usually published for this is 30 to 50 percent.',
  'RESORT\tCHEAPEST WEEK\tPRICIEST WEEK\tSWING',
  'The Campsites at Fort Wilderness Resort\t$75\t$193\t157%',
  'All-Star Sports Resort\t$141\t$274\t94%',
  'What these figures are',
  'Every figure is Disney’s own average price per night for a four-night midweek stay, two adults, standard room, room only, before tax, as published on Disney’s own site in September 2026. Nothing here is estimated or modeled.',
  'Anyone is welcome to cite or reproduce this table with a link to resortings.com.',
].join('\n')

const TODAY = '2026-10-31'

const rate = (stay: string, period: 'week' | 'month', periodStart: string, dollars: number, observedOn = '2026-09-01'): LodgingRate => ({
  source: 'resortings',
  stay,
  period,
  periodStart,
  nightlyCents: dollars * 100,
  observedOn,
  fetchedOn: TODAY,
  sourceUrl: 'https://resortings.com/',
})

const quote = (fromDate: string, toDate: string, dollars: number, recordedOn = TODAY, stay = 'tier:moderate'): LodgingQuote => ({
  id: `${fromDate}-${dollars}`,
  stay,
  fromDate,
  toDate,
  nightlyCents: dollars * 100,
  note: 'Phone quote',
  recordedOn,
})

describe('resortings.com, pasted', () => {
  const parsed = parseResortingsPrices(PASTED)
  const find = (stay: string, period: string, start: string) => parsed.rates.find((r) => r.stay === stay && r.period === period && r.periodStart === start)

  it('reads the month table for all resorts and each tier, dated by when Disney published them', () => {
    expect(parsed.reason).toBeNull()
    expect(parsed.basis).toBe("Disney's average a night for a four-night midweek stay, two adults, standard room, room only, before tax, as published on Disney’s own site in September 2026")
    expect(parsed.rates.filter((r) => r.stay === 'all' && r.period === 'month')).toHaveLength(11)
    expect(find('tier:moderate', 'month', '2027-01-01')).toMatchObject({ nightlyCents: 294_00, observedOn: '2026-09-01', source: 'resortings' })
    expect(find('tier:value', 'month', '2027-08-01')?.nightlyCents).toBe(192_00)
    expect(find('Year average', 'month', '2026-10-01')).toBeUndefined()
  })

  it('reads each resort by month, the years from the first table, and leaves the swing table alone', () => {
    expect(find('Port Orleans Resort - Riverside', 'month', '2027-01-01')?.nightlyCents).toBe(302_00)
    expect(find('Grand Floridian Resort & Spa', 'month', '2026-12-01')?.nightlyCents).toBe(1144_00)
    expect(parsed.rates.filter((r) => r.stay === 'The Campsites at Fort Wilderness Resort')).toHaveLength(11)
    expect(parsed.rates.some((r) => r.stay === 'RESORT')).toBe(false)
  })

  it('reads the cheapest and priciest weeks as all-resort weeks by check-in date', () => {
    expect(find('all', 'week', '2027-08-16')?.nightlyCents).toBe(466_00)
    expect(find('all', 'week', '2026-12-28')?.nightlyCents).toBe(765_00)
    expect(parsed.rates.filter((r) => r.period === 'week')).toHaveLength(5)
  })

  it('reads the same page as HTML', () => {
    const html = `<table><tr><th>MONTH</th><th>ALL RESORTS</th></tr><tr><td>October 2026</td><td>$548</td><td>+0%</td><td>$206</td><td>$335</td><td>$698</td></tr></table><p>Every figure is Disney&#8217;s own average price per night for a four-night midweek stay, as published on Disney&#8217;s own site in September 2026.</p>`
    expect(parseResortingsPrices(html).rates.find((r) => r.stay === 'tier:deluxe')?.nightlyCents).toBe(698_00)
  })

  it('is nothing with a reason for garbage, an empty paste, or a page that does not say when', () => {
    expect(parseResortingsPrices('').reason).toMatch(/Nothing/)
    expect(parseResortingsPrices('hello\tworld').reason).toMatch(/when Disney published/)
    expect(parseResortingsPrices('as published on Disney’s own site in September 2026. nothing else').reason).toMatch(/No prices/)
  })

  it('lists the stays it can price and sums the pull for the screen', () => {
    expect(staysIn(parsed.rates).slice(0, 5)).toEqual(['all', 'tier:value', 'tier:moderate', 'tier:deluxe', 'All-Star Sports Resort'])
  })
})

describe('the ladder', () => {
  const rates = [rate('tier:moderate', 'month', '2027-03-01', 363), rate('tier:moderate', 'week', '2027-03-01', 400), rate('tier:moderate', 'month', '2027-03-01', 380, '2026-10-15')]

  it('takes a typed quote over a week, a week over a month, and the newest within a level', () => {
    const costs = nightCosts({ nights: ['2027-03-03', '2027-03-08', '2027-03-20'], stay: 'tier:moderate', rates, quotes: [quote('2027-03-03', '2027-03-03', 310)], today: TODAY })
    expect(costs.map((c) => [c.winner?.level, c.winner?.cents])).toEqual([
      ['typed', 310_00],
      ['rates_month', 380_00],
      ['rates_month', 380_00],
    ])
    // The week starting Mar 1 covers through Mar 7, so the 8th falls to the month.
    expect(nightCosts({ nights: ['2027-03-07'], stay: 'tier:moderate', rates, quotes: [], today: TODAY })[0]!.winner?.level).toBe('rates_week')
  })

  it('matches the stay exactly: a resort quote does not price a tier', () => {
    const costs = nightCosts({ nights: ['2027-04-02'], stay: 'tier:moderate', rates: [], quotes: [quote('2027-04-01', '2027-04-05', 250, TODAY, 'Port Orleans Resort - Riverside')], today: TODAY })
    expect(costs[0]!.winner).toBeNull()
  })

  it('shows the next level down when it is more than 25% away, and flags a figure older than 180 days', () => {
    const [far] = nightCosts({ nights: ['2027-03-03'], stay: 'tier:moderate', rates, quotes: [quote('2027-03-03', '2027-03-03', 290)], today: TODAY })
    expect(far!.disagrees).toMatchObject({ level: 'rates_week', cents: 400_00 })
    const [near] = nightCosts({ nights: ['2027-03-03'], stay: 'tier:moderate', rates, quotes: [quote('2027-03-03', '2027-03-03', 330)], today: TODAY })
    expect(near!.disagrees).toBeNull()
    const [old] = nightCosts({ nights: ['2027-03-20'], stay: 'tier:moderate', rates, quotes: [], today: '2027-04-20' })
    expect(old!.stale).toBe(true)
  })

  it("prices a window only when every night is known, rounds the night up, and says its weakest level", () => {
    const all = windowLodging(nightCosts({ nights: ['2027-03-03', '2027-03-04', '2027-03-08'], stay: 'tier:moderate', rates, quotes: [quote('2027-03-03', '2027-03-04', 301)], today: TODAY }))
    expect(all).toMatchObject({ totalCents: 982_00, perNightCents: 32734, weakest: 'rates_month', nightsKnown: 3, oldestAsOf: '2026-10-15' })
    const part = windowLodging(nightCosts({ nights: ['2027-03-03', '2027-05-01'], stay: 'tier:moderate', rates, quotes: [], today: TODAY }))
    expect(part).toMatchObject({ totalCents: null, perNightCents: null, nightsKnown: 1, nights: 2 })
  })

  it('keys a stay choice the way rates and quotes are stored', () => {
    expect(stayKey({ kind: 'all' })).toBe('all')
    expect(stayKey({ kind: 'tier', tier: 'deluxe' })).toBe('tier:deluxe')
    expect(stayKey({ kind: 'resort', name: ' Pop Century Resort ' })).toBe('Pop Century Resort')
  })

  it('refuses a quote that cannot be a price for nights', () => {
    expect(() => validateLodgingQuote({ stay: 'all', fromDate: '2027-03-05', toDate: '2027-03-04', nightlyCents: 100_00 })).toThrow(TripPlanError)
    expect(() => validateLodgingQuote({ stay: 'all', fromDate: '2027-03-01', toDate: '2027-03-04', nightlyCents: 0 })).toThrow(/more than \$0/)
  })
})

describe("a window's price", () => {
  const rates = [rate('tier:moderate', 'month', '2027-03-01', 363)]
  const args = { stay: 'tier:moderate', rates, quotes: [], today: TODAY, roadNightCents: 150_00 }

  it('adds the nights on the road to the resort nights, and is nothing until every resort night is known', () => {
    const p = windowPrice({ resortNights: ['2027-03-03', '2027-03-04', '2027-03-05'], roadNights: 1 }, args)
    expect(p.cents).toBe(3 * 363_00 + 150_00)
    expect(priceWords(p)).toBe('about $363.00 a night')
    expect(priceDetail(p)).toBe(
      "Disney list price: 3 nights at the resort, the least sure from Disney's rate for the month, Sep 2026; Disney's average a night for a midweek stay, before tax; 1 night on the way at $150.00; $1,239.00 in all to sleep.",
    )
    const part = windowPrice({ resortNights: ['2027-03-31', '2027-04-01'], roadNights: 0 }, args)
    expect(part.cents).toBeNull()
    expect(priceWords(part)).toBe('prices for 1 of 2 nights')
    expect(priceWords(windowPrice({ resortNights: ['2027-05-01'], roadNights: 0 }, args))).toBe('no price yet')
    expect(priceDetail(null)).toMatch(/paste the resortings.com page/)
  })

  it('reads a stored stay key back to a choice', () => {
    expect(stayFromKey('all')).toEqual({ kind: 'all' })
    expect(stayFromKey('tier:value')).toEqual({ kind: 'tier', tier: 'value' })
    expect(stayFromKey('Pop Century Resort')).toEqual({ kind: 'resort', name: 'Pop Century Resort' })
  })
})

describe('a stay matched through the resort list (D64)', () => {
  const catalogue = {
    resorts: [
      { id: 'wdw-pop-century', destination: 'wdw' as const, brand: 'disney' as const, name: "Disney's Pop Century Resort", tier: 'value' as const, dvc: false },
      { id: 'wdw-art-of-animation', destination: 'wdw' as const, brand: 'disney' as const, name: "Disney's Art of Animation Resort", tier: 'value' as const, dvc: false },
    ],
    aliases: [],
  }
  const rates = [rate('Pop Century Resort', 'month', '2027-04-01', 210), rate('Art of Animation Resort', 'month', '2027-04-01', 290), rate('tier:value', 'month', '2027-04-01', 218)]

  it('meets a quote typed one way and a rate spelled another on the same nights', () => {
    const facts = priceFactsFor('Pop Century', { rates, quotes: [quote('2027-04-02', '2027-04-03', 199, TODAY, "Disney's Pop Century Resort")] }, catalogue)
    expect(facts.stay).toBe('resort:wdw-pop-century')
    expect(facts.rates.map((r) => r.nightlyCents)).toEqual([210_00])
    const costs = nightCosts({ nights: ['2027-04-02', '2027-04-05'], ...facts, today: TODAY })
    expect(costs.map((c) => c.winner?.level)).toEqual(['typed', 'rates_month'])
    expect(costs[0]!.winner?.cents).toBe(199_00)
  })

  it('leaves a tier and an unplaced name matching only themselves', () => {
    expect(priceFactsFor('tier:value', { rates, quotes: [] }, catalogue).rates.map((r) => r.nightlyCents)).toEqual([218_00])
    expect(priceFactsFor('Somewhere New', { rates, quotes: [] }, catalogue).rates).toEqual([])
  })

  it('reads the facts without changing them', () => {
    priceFactsFor('Pop Century', { rates, quotes: [] }, catalogue)
    expect(rates[0]!.stay).toBe('Pop Century Resort')
  })
})

describe('how sure a price is (D64 (6))', () => {
  const stay = 'tier:moderate'
  // Three months priced in both years, each 10% up: the rates themselves show the change.
  const twoYears = [
    rate(stay, 'month', '2026-03-01', 300, '2025-09-01'),
    rate(stay, 'month', '2026-04-01', 300, '2025-09-01'),
    rate(stay, 'month', '2026-05-01', 300, '2025-09-01'),
    rate(stay, 'month', '2027-03-01', 330),
    rate(stay, 'month', '2027-04-01', 330),
    rate(stay, 'month', '2027-05-01', 330),
  ]

  it('names each level in four words, and only a quote is definite', () => {
    expect(['typed', 'disney_page', 'rates_week', 'rates_month', 'predicted', null].map((l) => certaintyOf(l as never))).toEqual([
      'definite',
      'definite',
      'list',
      'list',
      'predicted',
      'unknown',
    ])
  })

  it('predicts a night Disney has not priced from its rate a year earlier, and assumes no rise it cannot measure', () => {
    const [night] = nightCosts({ nights: ['2028-03-10'], stay, rates: [rate(stay, 'month', '2027-03-01', 330)], quotes: [], today: TODAY })
    expect(night!.winner).toMatchObject({ level: 'predicted', cents: 330_00, asOf: '2026-09-01' })
    expect(night!.winner!.basis).toMatch(/no year-on-year change/)
  })

  it('moves a prediction by the median year-on-year change once three months are priced in both years', () => {
    expect(yearOnYearChange(stay, twoYears)).toEqual({ factor: 1.1, months: 3 })
    expect(yearOnYearChange(stay, twoYears.slice(1, 5))).toBeNull()
    const [night] = nightCosts({ nights: ['2028-03-10'], stay, rates: twoYears, quotes: [], today: TODAY })
    expect(night!.winner).toMatchObject({ level: 'predicted', cents: 363_00 })
    expect(night!.winner!.basis).toMatch(/10% up, the median change over 3 months/)
  })

  it('leans a prediction by how our quotes ran against Disney\'s rate, without the quote becoming one', () => {
    const quotes = [quote('2027-03-03', '2027-03-04', 297)]
    expect(quotesAgainstList(stay, twoYears, quotes)).toEqual({ factor: 0.9, nights: 2 })
    const [quoted, predicted] = nightCosts({ nights: ['2027-03-03', '2028-03-10'], stay, rates: twoYears, quotes, today: TODAY })
    expect(quoted!.winner).toMatchObject({ level: 'typed', cents: 297_00 })
    expect(predicted!.winner).toMatchObject({ level: 'predicted', cents: 326_70 })
    expect(predicted!.winner!.basis).toMatch(/then 10% down, where our quotes ran against Disney's rate over 2 nights/)
  })

  it('never predicts a night Disney has priced, and prefers the week a year earlier to the month', () => {
    const rates = [rate(stay, 'month', '2027-03-01', 330), rate(stay, 'week', '2027-03-08', 350), rate(stay, 'month', '2028-03-01', 340)]
    expect(nightCosts({ nights: ['2028-03-10'], stay, rates, quotes: [], today: TODAY })[0]!.winner).toMatchObject({ level: 'rates_month', cents: 340_00 })
    const [night] = nightCosts({ nights: ['2028-03-08'], stay, rates: rates.slice(0, 2), quotes: [], today: TODAY })
    // 52 weeks before Wed Mar 8 2028 is Wed Mar 10 2027, inside the week that starts Mar 8.
    expect(night!.winner).toMatchObject({ level: 'predicted', cents: 350_00 })
  })

  it('shows a quote against the prediction when Disney has published nothing for the night', () => {
    const [night] = nightCosts({ nights: ['2028-03-10'], stay, rates: [rate(stay, 'month', '2027-03-01', 330)], quotes: [quote('2028-03-10', '2028-03-10', 200)], today: TODAY })
    expect(night!.winner!.level).toBe('typed')
    expect(night!.disagrees).toMatchObject({ level: 'predicted', cents: 330_00 })
  })

  it('gives a window the certainty of its least sure night, and unknown until every night is priced', () => {
    const rates = [rate(stay, 'month', '2027-03-01', 330)]
    const sure = (nights: string[], quotes = [] as LodgingQuote[]) => windowLodging(nightCosts({ nights, stay, rates, quotes, today: TODAY })).certainty
    expect(sure(['2027-03-03'], [quote('2027-03-03', '2027-03-03', 300)])).toBe('definite')
    expect(sure(['2027-03-03', '2027-03-04'], [quote('2027-03-03', '2027-03-03', 300)])).toBe('list')
    expect(sure(['2027-03-31', '2028-03-01'])).toBe('predicted')
    expect(sure(['2027-03-31', '2027-04-01'])).toBe('unknown')
  })

  it('says a predicted price is predicted, wherever it shows', () => {
    const price = windowPrice({ resortNights: ['2028-03-10', '2028-03-11'], roadNights: 0 }, { stay, rates: [rate(stay, 'month', '2027-03-01', 330)], quotes: [], today: TODAY, roadNightCents: 0 })
    expect(priceWords(price)).toBe('about $330.00 a night, predicted')
    expect(priceDetail(price)).toMatch(/^Predicted: 2 nights at the resort, the least sure from a prediction from Disney's rate a year earlier, Sep 2026; .*Disney's rate for the month a year earlier, \$330\.00 a night/)
  })
})

describe("the calendar's price level (D65, proposed)", () => {
  const year = (cents: number[]) => cents.flatMap((c) => Array.from({ length: 30 }, () => c * 100))

  it('places a night in fifths of the coming year, a tie counting half, and gives no step on a thin or flat year', () => {
    const scale = year([100, 200, 300, 400, 500])
    expect(priceStep(100_00, scale)).toBe(1)
    expect(priceStep(300_00, scale)).toBe(3)
    expect(priceStep(500_00, scale)).toBe(5)
    expect(priceStep(50_00, scale)).toBe(1)
    expect(priceStep(900_00, scale)).toBe(5)
    // Two prices split down the middle: the cheaper half low, the dearer half high.
    expect(priceStep(100_00, year([100, 100, 100, 400, 400]))).toBe(2)
    expect(priceStep(400_00, year([100, 100, 100, 400, 400]))).toBe(5)
    expect(priceStep(300_00, scale.slice(0, MIN_SCALE_NIGHTS - 1))).toBeNull()
    expect(priceStep(300_00, year([300, 300, 300]))).toBeNull()
  })

  it("prices each day of a month at the stay and ranks it against the year from today, a night with no rate predicted and said so", () => {
    const stay = 'tier:moderate'
    const rates = [
      rate(stay, 'month', '2026-11-01', 353, '2026-10-01'),
      rate(stay, 'month', '2026-12-01', 411, '2026-10-01'),
      rate(stay, 'month', '2027-01-01', 294, '2026-10-01'),
      rate(stay, 'month', '2027-02-01', 328, '2026-10-01'),
      rate(stay, 'month', '2027-03-01', 363, '2026-10-01'),
    ]
    const days = ['2027-01-15', '2026-12-24', '2027-03-02', '2027-11-20', '2027-06-01']
    const { prices, scaleNights } = dayPrices({ days, stay, rates, quotes: [], today: TODAY })
    // The year from Oct 31 runs to Oct 30, 2027: November to March are priced; November 2027 is past its end, so predicted but not on the yardstick.
    expect(scaleNights).toBe(30 + 31 + 31 + 28 + 31)
    expect(prices.map((p) => p.date)).toEqual(['2027-01-15', '2026-12-24', '2027-03-02', '2027-11-20'])
    const at = (d: string) => prices.find((p) => p.date === d)!
    expect(at('2027-01-15')).toMatchObject({ cents: 294_00, step: 1, level: 'rates_month', certainty: 'list' })
    expect(at('2026-12-24')).toMatchObject({ cents: 411_00, step: 5, certainty: 'list' })
    expect(at('2027-11-20')).toMatchObject({ cents: 353_00, level: 'predicted', certainty: 'predicted' })
    expect(dayPriceWords(at('2027-01-15'))).toBe('$ of $$$$$, $294.00 a night, Disney list price')
    expect(dayPriceWords(at('2027-11-20'))).toMatch(/^\$+ of \$\$\$\$\$, about \$353\.00 a night, predicted$/)
    expect(dayPriceSource(at('2027-01-15'))).toBe("from Disney's rate for the month, Oct 2026; Disney's average a night for a four-night midweek stay, before tax")
    expect(dayPriceSource(at('2027-11-20'))).toContain('a year earlier')
  })

  it('a quote prices its nights first and says it was quoted', () => {
    const stay = 'tier:moderate'
    const rates = [rate(stay, 'month', '2027-01-01', 294)]
    const { prices } = dayPrices({ days: ['2027-01-15'], stay, rates, quotes: [quote('2027-01-14', '2027-01-16', 250)], today: TODAY })
    expect(prices[0]).toMatchObject({ cents: 250_00, level: 'typed', certainty: 'definite', step: null })
    expect(dayPriceWords(prices[0]!)).toBe('$250.00 a night, Definite')
    expect(dayPriceSource(prices[0]!)).toBe('from a price we were quoted, Oct 2026')
  })
})

describe('every night priced once (D68, proposed)', () => {
  const stay = 'tier:moderate'
  // Two years of months, a week's rate, a quote and a month left unpriced: every rung of the ladder appears.
  const rates = [
    ...['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01'].map((m) => rate(stay, 'month', m, 300, '2025-09-01')),
    ...['2027-01-01', '2027-02-01', '2027-03-01', '2027-05-01'].map((m) => rate(stay, 'month', m, 330)),
    rate(stay, 'week', '2027-02-14', 390),
  ]
  const quotes = [quote('2027-03-10', '2027-03-12', 345)]
  const args = { stay, rates, quotes, today: TODAY, roadNightCents: 150_00 }

  it('prices every window exactly as pricing it alone does', () => {
    const grid = nightGrid(args)
    let compared = 0
    for (let start = '2027-01-01'; start < '2027-06-01'; start = addDays(start, 1)) {
      for (const nights of [3, 4, 5]) {
        const resortNights = Array.from({ length: nights }, (_, i) => addDays(start, i))
        const window = { resortNights, roadNights: nights === 5 ? 2 : 0 }
        expect(windowPriceOnGrid(window, grid, args.roadNightCents)).toEqual(windowPrice(window, args))
        compared++
      }
    }
    expect(compared).toBe(151 * 3)
  })

  it('works a night out once and gives the same figure in any order', () => {
    const grid = nightGrid(args)
    const nights = ['2027-05-03', '2027-02-15', '2027-03-11', '2027-04-20', '2028-01-05']
    const backwards = [...nights].reverse().map((d) => grid.costOf(d)).reverse()
    expect(backwards).toEqual(nightCosts({ ...args, nights }))
    expect(grid.costOf('2027-02-15')).toBe(grid.costOf('2027-02-15'))
    expect(grid.costOf('2027-04-20').winner).toMatchObject({ level: 'predicted' })
    expect(grid.costOf('2027-03-11').winner).toMatchObject({ level: 'typed', cents: 345_00 })
  })
})

describe('settleRates (D70 proposed)', () => {
  const rate = (stay: string, periodStart: string, nightlyCents: number, observedOn = '2026-11-01'): LodgingRate => ({
    source: 'resortings', stay, period: 'month', periodStart, nightlyCents, observedOn, fetchedOn: '2026-11-02', sourceUrl: 'https://resortings.com/',
  })
  const starts = (rates: readonly LodgingRate[]) => rates.map((r) => r.periodStart)

  it('asks only about rates that moved more than a fifth, up or down, and saves the rest', () => {
    const kept = [rate('all', '2027-03-01', 200_00), rate('all', '2027-04-01', 100_00), rate('all', '2027-05-01', 100_00)]
    const got = settleRates([rate('all', '2027-03-01', 241_00), rate('all', '2027-04-01', 79_00), rate('all', '2027-05-01', 120_00)], kept)
    expect(starts(got.ask)).toEqual(['2027-03-01', '2027-04-01'])
    expect(got.swings[0]).toEqual({ stay: 'all', period: 'month', periodStart: '2027-03-01', fromCents: 200_00, toCents: 241_00 })
    expect(starts(got.save)).toEqual(['2027-05-01'])
    expect(swingSummary(got.swings)).toEqual({ count: 2, way: '1 up and 1 down', largestPercent: 21 })
    expect(swingSummary(got.swings.slice(0, 1))).toEqual({ count: 1, way: 'up', largestPercent: 21 })
    expect(swingSummary([])).toBeNull()
  })

  it('saves a first read whole: a rate with nothing kept before is new, not a swing', () => {
    expect(settleRates([rate('all', '2027-06-01', 500_00)], [])).toMatchObject({ save: [{ nightlyCents: 500_00 }], ask: [] })
  })

  it('leaves alone a figure already kept, one dated before the kept one, and one already declined', () => {
    const kept = [rate('all', '2027-03-01', 200_00), rate('all', '2027-04-01', 200_00), rate('all', '2027-05-01', 200_00)]
    const read = [rate('all', '2027-03-01', 200_00), rate('all', '2027-04-01', 210_00, '2026-10-01'), rate('all', '2027-05-01', 400_00)]
    expect(settleRates(read, kept, [read[2]!])).toEqual({ save: [], ask: [], swings: [] })
    expect(settleRates([rate('all', '2027-05-01', 410_00)], kept, [read[2]!]).ask).toHaveLength(1)
  })
})
