/**
 * What a Lightning Lane costs and when it runs out, beside each Disney World
 * park day. Josh chose this on Dec 28, 2026, which changes D20 ("nothing
 * Disney sells is fetched") for Lightning Lane prices and nothing else.
 *
 * Two kinds of figure, never mixed:
 *
 * - Recent history: the usual Multi Pass and Single Pass price, and when each
 *   ride's Lightning Lane typically ran out over seven days. Always said with
 *   the days it covers, and never as a forecast for the trip.
 * - A price for the date itself, which exists only about ten days ahead.
 *
 * The figures are SupaPark's, from its public, key-free tools. Its licence
 * asks for its name, a link and the date read wherever one shows
 * (LIGHTNING_LANE_CREDIT). They are for reading only: no trip total, plan or
 * advice uses them, and nothing here is stored; the answers are kept raw.
 *
 * Every request is a fixed address and every answer is checked against the
 * shape written here before a figure is read from it. An answer in another
 * shape gives no figure and a sentence saying so, never a guess.
 *
 * SupaPark's get_multi_pass_price is not used, by plain address or by MCP,
 * which answer alike. Seen on Dec 28, 2026: it said $25 for Magic Kingdom,
 * labelled "single-pass", when Multi Pass was $45, and for a date it does not
 * know it answers with the last one it does. The price for a date comes from
 * the downloads SupaPark publishes with its price history, which name the
 * date, the park and, for Single Pass, the ride.
 */

import { z } from 'zod'
import { compareDates, type CivilDate } from './dates'
import { parkFromSupaPark } from './dining'
import type { Parsed } from './park-data'
import type { ThemePark } from './park-day-plan'

export const LIGHTNING_LANE_CREDIT = {
  text: 'Data: SupaPark, supapark.com',
  selloutsUrl: 'https://supapark.com/lightning-lane/sellout',
  pricesUrl: 'https://supapark.com/lightning-lane/multi-pass/prices',
} as const

/** How many past days the usual Multi Pass price is taken over. */
export const LANE_HISTORY_DAYS = 30

/**
 * A Multi Pass ride in each park. Multi Pass is one price a park, and SupaPark
 * gives its history only through a ride's.
 */
export const MULTI_PASS_RIDE: Record<ThemePark, string> = {
  magic_kingdom: 'jungle-cruise',
  epcot: 'frozen-ever-after',
  hollywood_studios: 'slinky-dog-dash',
  animal_kingdom: 'kilimanjaro-safaris',
}

/** What a pass usually cost a person: the middle price, the lowest and the highest. */
export interface UsualPrice {
  medianCents: number
  lowCents: number
  highCents: number
}

export interface MultiPassHistory extends UsualPrice {
  park: ThemePark
  from: CivilDate
  to: CivilDate
}

export interface SinglePassRide extends UsualPrice {
  park: ThemePark
  slug: string
  name: string
}

export interface DatePrice {
  park: ThemePark
  date: CivilDate
  /** The Single Pass ride's slug; null for the park's Multi Pass. */
  ride: string | null
  cents: number
}

export interface RideSellout {
  park: ThemePark
  slug: string
  name: string
  /** Minutes after midnight at the park; 'before_7am' when it was gone before booking opened to everyone; null when it usually lasted the day. */
  goneAt: number | 'before_7am' | null
  soldOutDays: number
  measuredDays: number
  from: CivilDate
  to: CivilDate
}

// ---------------------------------------------------------------- reading SupaPark's answers

const civil = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
/** Dollars a person. Far past what either pass has cost ($45 at most) it is some other figure, such as cents. */
const dollars = z.number().positive().max(200)
const cents = (usd: number) => Math.round(usd * 100)

const PARK_BY_NAME: Record<string, ThemePark> = {
  'magic kingdom': 'magic_kingdom',
  epcot: 'epcot',
  'hollywood studios': 'hollywood_studios',
  'animal kingdom': 'animal_kingdom',
}

const historyAnswer = z.object({
  ride: z.object({ park: z.string() }),
  days: z.array(z.object({ date: civil, multi_pass_price_usd: dollars.nullish() })),
})

/** The park's Multi Pass price over the days answered. The middle one is a price really charged, not an average. */
export function parseMultiPassHistory(json: unknown): Parsed<MultiPassHistory> {
  const nothing = { rows: [], reason: 'SupaPark did not say what Multi Pass has cost.' }
  const answer = historyAnswer.safeParse(json)
  if (!answer.success) return nothing
  const park = PARK_BY_NAME[answer.data.ride.park.trim().toLowerCase()]
  const known = answer.data.days.flatMap((d) => (d.multi_pass_price_usd ? [{ date: d.date, cents: cents(d.multi_pass_price_usd) }] : []))
  if (!park || known.length === 0) return nothing
  const prices = known.map((d) => d.cents).sort((a, b) => a - b)
  const dates = known.map((d) => d.date).sort(compareDates)
  return {
    rows: [{ park, medianCents: prices[Math.floor((prices.length - 1) / 2)]!, lowCents: prices[0]!, highCents: prices[prices.length - 1]!, from: dates[0]!, to: dates[dates.length - 1]! }],
    reason: null,
  }
}

const singlesAnswer = z.object({ data: z.object({ attractions: z.array(z.unknown()) }) })
const singleItem = z.object({
  park_slug: z.string(),
  attraction_slug: z.string().min(1),
  attraction_name: z.string().min(1),
  ll_tier: z.literal('single'),
  min_price: dollars,
  median_price: dollars,
  max_price: dollars,
})

export function parseSinglePassPrices(json: unknown): Parsed<SinglePassRide> {
  const answer = singlesAnswer.safeParse(json)
  const rows = (answer.success ? answer.data.data.attractions : []).flatMap((raw): SinglePassRide[] => {
    const item = singleItem.safeParse(raw)
    const park = item.success ? parkFromSupaPark(item.data.park_slug) : null
    if (!item.success || !park) return []
    const d = item.data
    return [{ park, slug: d.attraction_slug, name: d.attraction_name, medianCents: cents(d.median_price), lowCents: cents(d.min_price), highCents: cents(d.max_price) }]
  })
  return { rows, reason: rows.length === 0 ? 'SupaPark did not say what Single Pass costs.' : null }
}

const onSaleAnswer = z.object({
  on_sale: z.array(z.object({ park: z.string(), dates: z.array(z.object({ date: civil, price: dollars })) })),
})

/** The Multi Pass price of every date on sale, about ten days ahead. */
export function parseMultiPassOnSale(json: unknown): Parsed<DatePrice> {
  const answer = onSaleAnswer.safeParse(json)
  const rows = (answer.success ? answer.data.on_sale : []).flatMap((p): DatePrice[] => {
    const park = parkFromSupaPark(p.park)
    return park ? p.dates.map((d) => ({ park, date: d.date, ride: null, cents: cents(d.price) })) : []
  })
  return { rows, reason: rows.length === 0 ? 'SupaPark did not say what Multi Pass costs on the days ahead.' : null }
}

/** One line of a CSV: a cell in quotes may hold commas, and "" is a quote. */
const cells = (line: string) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] === undefined ? m[2]! : m[1].replaceAll('""', '"')))

const singleRow = z.object({ date: civil, attraction_slug: z.string().min(1), park: z.string(), price_usd: z.string().regex(/^\d+(\.\d+)?$/).transform(Number).pipe(dollars) })

/** Each Single Pass ride's price on each date, from the file SupaPark publishes: it has no JSON for these. Columns are found by name, so one added or moved changes nothing. */
export function parseSinglePassDates(text: unknown): Parsed<DatePrice> {
  const [header, ...lines] = typeof text === 'string' ? text.trim().split(/\r?\n/) : []
  const names = cells(header ?? '')
  const rows = lines.flatMap((line): DatePrice[] => {
    const values = cells(line)
    const row = singleRow.safeParse(Object.fromEntries(names.map((n, i) => [n, values[i]])))
    const park = row.success ? PARK_BY_NAME[row.data.park.trim().toLowerCase()] : undefined
    return row.success && park ? [{ park, date: row.data.date, ride: row.data.attraction_slug, cents: cents(row.data.price_usd) }] : []
  })
  return { rows, reason: rows.length === 0 ? 'SupaPark did not say what Single Pass costs on the days ahead.' : null }
}

const selloutAnswer = z.object({ range: z.literal('week'), window: z.object({ from: civil, to: civil }), items: z.array(z.unknown()) })
const selloutItem = z.object({
  ride: z.string().min(1),
  slug: z.string().min(1),
  park: z.string(),
  measured_days: z.number().int().positive(),
  sold_out_days: z.number().int().min(0),
  typical: z.string(),
})

/** "11:42 AM" as minutes after midnight; undefined for words this does not know, so the ride is left out and never guessed. */
function goneAt(typical: string): RideSellout['goneAt'] | undefined {
  const words = typical.replace(/\s+/g, ' ').trim().toLowerCase()
  if (words === 'gone before 7:00 am') return 'before_7am'
  if (words === 'did not sell out') return null
  const clock = /^(\d{1,2}):(\d{2}) (am|pm)$/.exec(words)
  return clock ? (Number(clock[1]) % 12) * 60 + Number(clock[2]) + (clock[3] === 'pm' ? 720 : 0) : undefined
}

export function parseWeekSellouts(json: unknown): Parsed<RideSellout> {
  const answer = selloutAnswer.safeParse(json)
  const rows = (answer.success ? answer.data.items : []).flatMap((raw): RideSellout[] => {
    const item = selloutItem.safeParse(raw)
    const park = item.success ? parkFromSupaPark(item.data.park) : null
    const gone = item.success ? goneAt(item.data.typical) : undefined
    if (!answer.success || !item.success || !park || gone === undefined) return []
    return [{ park, slug: item.data.slug, name: item.data.ride, goneAt: gone, soldOutDays: item.data.sold_out_days, measuredDays: item.data.measured_days, ...answer.data.window }]
  })
  return { rows, reason: rows.length === 0 ? 'SupaPark did not say when Lightning Lanes run out.' : null }
}

// ---------------------------------------------------------------- a park on a day

export interface LightningLaneFigures {
  multi: MultiPassHistory[]
  singles: SinglePassRide[]
  onDates: DatePrice[]
  sellouts: RideSellout[]
  /** The day the oldest of them was read; null when none have been. */
  readOn: CivilDate | null
  /** What was read but not understood, in words. */
  problems: string[]
}

export interface LanesOnDay {
  park: ThemePark
  date: CivilDate
  multi: { usual: MultiPassHistory | null; onDateCents: number | null }
  /** Dearest first. */
  singles: { ride: SinglePassRide; onDateCents: number | null }[]
  /** Usually gone during the day, soonest first. */
  runOut: (RideSellout & { single: boolean })[]
  /** Usually still there at the end of the day. */
  lasting: RideSellout[]
  /** The days the sellout times cover. */
  soldOutOver: { from: CivilDate; to: CivilDate } | null
}

const goneOrder = (g: RideSellout['goneAt']) => (g === 'before_7am' ? -1 : (g ?? Infinity))

/** Everything known about one park's Lightning Lanes for one day; null when nothing is. */
export function lanesOnDay(figures: LightningLaneFigures, park: ThemePark, date: CivilDate): LanesOnDay | null {
  const at = <T extends { park: ThemePark }>(rows: readonly T[]) => rows.filter((r) => r.park === park)
  const usual = at(figures.multi)[0] ?? null
  const singles = at(figures.singles).sort((a, b) => b.medianCents - a.medianCents)
  const sellouts = at(figures.sellouts).sort((a, b) => goneOrder(a.goneAt) - goneOrder(b.goneAt))
  const priced = (ride: string | null) => at(figures.onDates).find((p) => p.date === date && p.ride === ride)?.cents ?? null
  const multiOnDate = priced(null)
  if (!usual && singles.length === 0 && sellouts.length === 0 && multiOnDate === null) return null
  return {
    park,
    date,
    multi: { usual, onDateCents: multiOnDate },
    singles: singles.map((ride) => ({ ride, onDateCents: priced(ride.slug) })),
    runOut: sellouts.filter((s) => s.goneAt !== null).map((s) => ({ ...s, single: singles.some((r) => r.slug === s.slug) })),
    lasting: sellouts.filter((s) => s.goneAt === null),
    soldOutOver: sellouts[0] ? { from: sellouts[0].from, to: sellouts[0].to } : null,
  }
}

/** "before 7 AM", "11:42 AM". */
export function goneWords(goneAt: number | 'before_7am'): string {
  if (goneAt === 'before_7am') return 'before 7\u00a0AM'
  const hour = Math.floor(goneAt / 60)
  return `${hour % 12 === 0 ? 12 : hour % 12}:${String(goneAt % 60).padStart(2, '0')}\u00a0${hour < 12 ? 'AM' : 'PM'}`
}
