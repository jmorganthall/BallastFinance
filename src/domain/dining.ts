/**
 * Dining for a trip: once a day has its parks, which restaurants there are
 * hard to book, when a table tends to come back, when Disney opens booking
 * for that day, and what is already booked.
 *
 * The figures are SupaPark's, from its public, key-free tools: how rarely it
 * found a table at each restaurant, and at which hours tables other people
 * gave up appeared. They describe the last month or two. They are never a
 * table open now, and nothing here may say one is: only Disney's own site
 * can. SupaPark's licence asks for its name, a link and the date read
 * wherever a figure shows (DINING_CREDIT).
 *
 * Only Walt Disney World is covered, so a day at Universal gets no
 * restaurants and says so. Nothing here is stored: SupaPark's answers are
 * kept raw and read again each time, and a table a person booked is an
 * ordinary reservation of kind "dining".
 */

import { z } from 'zod'
import { addDays, compareDates, type CivilDate } from './dates'
import type { Parsed } from './park-data'
import { isThemePark, type ThemePark } from './park-day-plan'
import type { TripVariant, Trip } from './trip'
import { DINING_WINDOW_DAYS, isUniversalPark, sortReservations, type TripDay, type TripPark, type TripReservation } from './trip-plan'
import { firstDisneyCheckIn, type TripStay } from './trip-stay'

export const DINING_CREDIT = {
  text: 'Data: SupaPark, supapark.com (dining Drop Watch log)',
  hardestUrl: 'https://supapark.com/hardest-reservations',
  openingsUrl: 'https://supapark.com/drop-odds',
} as const

/** Where SupaPark's answers are kept raw: its host (sourceOfUrl). */
export const DINING_SOURCE = 'supapark.com'

/** Disney's own list of restaurants, where a table is found and booked. */
export const DISNEY_DINING_URL = 'https://disneyworld.disney.go.com/dining/'

/** Figures over a month or two move slowly, and every answer is kept: a read this many days old is read again. */
export const DINING_READ_EVERY_DAYS = 3

/** A Disney hotel guest books up to this many nights from the day check-in's window opens (Disney's help page, Dec 27, 2026). */
export const DINING_STAY_NIGHTS = 10

/** SupaPark's name for each park, in what it is asked and in what it answers. */
export const SUPAPARK_PARKS: Record<ThemePark, { asked: string; answered: string }> = {
  magic_kingdom: { asked: 'magic-kingdom', answered: 'mk' },
  epcot: { asked: 'epcot', answered: 'epcot' },
  hollywood_studios: { asked: 'hollywood-studios', answered: 'hs' },
  animal_kingdom: { asked: 'animal-kingdom', answered: 'ak' },
}

export type DiningTier = 'very_hard' | 'hard' | 'moderate' | 'easier'

const TIERS: Record<string, DiningTier> = { 'very hard': 'very_hard', hard: 'hard', moderate: 'moderate', easier: 'easier' }

export const DINING_TIER_WORDS: Record<DiningTier, string> = {
  very_hard: 'Very hard to get',
  hard: 'Hard to get',
  moderate: 'Can fill up',
  easier: 'Easier to get',
}

const TIER_ORDER: readonly (DiningTier | null)[] = ['very_hard', 'hard', 'moderate', 'easier', null]

// ---------------------------------------------------------------- reading SupaPark's answers

interface Place {
  slug: string
  name: string
  /** The theme park it is in; null for a hotel or Disney Springs. */
  park: ThemePark | null
}

export interface HardTable extends Place {
  tier: DiningTier
  /** The share of SupaPark's checks that found a table, in its own words ("<1%", "47%"). */
  foundRate: string | null
}

export interface OpeningHours {
  /** Hours on the park's clock, 0 to 23, the hour most openings appeared in first. */
  hours: number[]
  /** The share of openings that appeared in the first of those hours. */
  topSharePercent: number
}

export interface TableOpenings extends Place {
  weekday: OpeningHours | null
  weekend: OpeningHours | null
  /** Half of the openings seen were gone within this many minutes. */
  goneWithinMinutes: number | null
}

const parkFromSupaPark = (code: string | null): ThemePark | null =>
  (Object.keys(SUPAPARK_PARKS) as TripPark[]).filter(isThemePark).find((p) => SUPAPARK_PARKS[p].answered === code) ?? null

const hardestAnswer = z.object({ items: z.array(z.unknown()) })
const hardestItem = z.object({
  slug: z.string().min(1),
  restaurant: z.string().min(1),
  park: z.string().nullish(),
  tier: z.string(),
  open_rate: z.string().nullish(),
})

const openingsAnswer = z.object({ data: z.array(z.unknown()) })
const hoursItem = z.object({ top_hours: z.array(z.object({ hour_24: z.number().int().min(0).max(23), share_pct: z.number() })) })
const openingsItem = z.object({
  restaurant_slug: z.string().min(1),
  name: z.string().min(1),
  park: z.string().nullish(),
  openings_first_seen_by_hour: z.object({ weekday: hoursItem.nullish(), weekend: hoursItem.nullish() }).nullish(),
  typical_open: z.object({ gone_within_minutes_median: z.number().positive() }).nullish(),
})

/** A restaurant whose entry does not read is left out; an answer that is not a list says so. */
export function parseHardestTables(json: unknown): Parsed<HardTable> {
  const answer = hardestAnswer.safeParse(json)
  if (!answer.success) return { rows: [], reason: 'SupaPark did not answer with a list of restaurants.' }
  const rows = answer.data.items.flatMap((raw): HardTable[] => {
    const item = hardestItem.safeParse(raw)
    if (!item.success) return []
    const tier = TIERS[item.data.tier.trim().toLowerCase()]
    if (!tier) return []
    return [{ slug: item.data.slug, name: item.data.restaurant, park: parkFromSupaPark(item.data.park ?? null), tier, foundRate: item.data.open_rate ?? null }]
  })
  return { rows, reason: rows.length === 0 ? "None of SupaPark's restaurants could be read." : null }
}

const refusal = z.object({ error: z.string().min(1) })

/** Why SupaPark would not do something, in its own words; null when it gave none. */
export function supaParkRefusal(json: unknown): string | null {
  const said = refusal.safeParse(json)
  return said.success ? said.data.error : null
}

/** How many hours are worth naming: past three it is no longer a time to look. */
const HOURS_NAMED = 3

const openingHours = (h: z.infer<typeof hoursItem> | null | undefined): OpeningHours | null => {
  const top = [...(h?.top_hours ?? [])].sort((a, b) => b.share_pct - a.share_pct)
  return top.length === 0 ? null : { hours: top.slice(0, HOURS_NAMED).map((t) => t.hour_24), topSharePercent: top[0]!.share_pct }
}

export function parseTableOpenings(json: unknown): Parsed<TableOpenings> {
  const answer = openingsAnswer.safeParse(json)
  if (!answer.success) return { rows: [], reason: 'SupaPark did not say when tables come back.' }
  const rows = answer.data.data.flatMap((raw): TableOpenings[] => {
    const item = openingsItem.safeParse(raw)
    if (!item.success) return []
    const d = item.data
    return [
      {
        slug: d.restaurant_slug,
        name: d.name,
        park: parkFromSupaPark(d.park ?? null),
        weekday: openingHours(d.openings_first_seen_by_hour?.weekday),
        weekend: openingHours(d.openings_first_seen_by_hour?.weekend),
        goneWithinMinutes: d.typical_open?.gone_within_minutes_median ?? null,
      },
    ]
  })
  return { rows, reason: rows.length === 0 ? 'SupaPark had no times for any restaurant.' : null }
}

// ---------------------------------------------------------------- the restaurants

export interface DiningTable extends Place {
  /** Null when SupaPark gives times for it but no difficulty. */
  tier: DiningTier | null
  foundRate: string | null
  openings: Pick<TableOpenings, 'weekday' | 'weekend' | 'goneWithinMinutes'> | null
}

/** Both of SupaPark's lists as one, a row a restaurant, hardest first and its own order within a level. */
export function diningTables(hardest: readonly HardTable[], openings: readonly TableOpenings[]): DiningTable[] {
  const bySlug = new Map<string, DiningTable>()
  for (const h of hardest) {
    if (!bySlug.has(h.slug)) bySlug.set(h.slug, { slug: h.slug, name: h.name, park: h.park, tier: h.tier, foundRate: h.foundRate, openings: null })
  }
  for (const o of openings) {
    const had = bySlug.get(o.slug)
    bySlug.set(o.slug, {
      ...(had ?? { slug: o.slug, name: o.name, park: o.park, tier: null, foundRate: null }),
      openings: { weekday: o.weekday, weekend: o.weekend, goneWithinMinutes: o.goneWithinMinutes },
    })
  }
  return [...bySlug.values()].sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier))
}

/** "4 PM", never broken across a line. */
const hourName = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12}\u00a0${hour < 12 ? 'AM' : 'PM'}`
const listed = (words: readonly string[], last: string) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`)

/** Openings spread evenly over a waking day put about 6% in each hour; under this the best hour is hardly better than the rest. */
export const CLEAR_HOUR_PERCENT = 10

/** When to look for a table somebody gave up, in a sentence; null when SupaPark has no times for it. */
export function whenToLook(table: Pick<DiningTable, 'openings'>): string | null {
  const o = table.openings
  if (!o || (!o.weekday && !o.weekend)) return null
  const part = (h: OpeningHours | null, days: string) => (h ? `${listed(h.hours.map(hourName), 'or')} on ${days}` : null)
  const when = [part(o.weekday, 'weekdays'), part(o.weekend, 'weekends')].filter((w) => w !== null).join('; ')
  const clear = Math.max(o.weekday?.topSharePercent ?? 0, o.weekend?.topSharePercent ?? 0) >= CLEAR_HOUR_PERCENT
  const gone = o.goneWithinMinutes === null ? '' : ` Half are gone within ${Math.round(o.goneWithinMinutes)} minutes.`
  return `${clear ? 'Tables come back most often around' : 'Tables come back all day, slightly more around'} ${when}.${gone}`
}

// ---------------------------------------------------------------- the days

export interface DiningGroup {
  /** The park these are in; null for the hotels and Disney Springs. */
  park: ThemePark | null
  tables: DiningTable[]
}

export interface DiningDay {
  dayId: string
  date: CivilDate
  /** Where the day is spent, in order. */
  parks: TripPark[]
  /** Nothing is decided for the day yet, so which park's restaurants to look at is not known. */
  undecided: boolean
  /** One for each Disney park of the day. */
  inParks: DiningGroup[]
  /** The hotels and Disney Springs, which need no park ticket. */
  outside: DiningTable[]
  /** Part of the day is at Universal, which SupaPark does not cover. */
  atUniversal: boolean
  booked: TripReservation[]
  /** The day Disney opens booking for this date. */
  opensOn: CivilDate
}

/** The parks of a day, in order. The one place dining reads a day's picks. */
export const parksOfDay = (day: Pick<TripDay, 'park'>): TripPark[] => [day.park]

/**
 * The day Disney opens dining for a date: 60 days ahead of itself for
 * everyone, and for a guest of a Disney hotel 60 days before check-in for
 * the first ten nights of the stay at once. Until the hotels are locked in,
 * a way of doing the trip that stays at a Disney resort checks in on the
 * trip's first day.
 */
export function diningOpensOn(date: CivilDate, trip: Pick<Trip, 'startDate'>, choices: TripVariant['choices'] | null, stays: readonly TripStay[] = []): CivilDate {
  const checkIn = stays.length > 0 ? firstDisneyCheckIn(stays) : choices?.lodging === 'disney_resort' ? trip.startDate : null
  const own = addDays(date, -DINING_WINDOW_DAYS)
  if (checkIn === null || compareDates(date, checkIn) < 0) return own
  const lastDay = addDays(checkIn, DINING_STAY_NIGHTS)
  return compareDates(date, lastDay) <= 0 ? addDays(checkIn, -DINING_WINDOW_DAYS) : own
}

export function diningDays(input: {
  trip: Pick<Trip, 'startDate'>
  choices: TripVariant['choices'] | null
  days: readonly TripDay[]
  stays: readonly TripStay[]
  reservations: readonly TripReservation[]
  tables: readonly DiningTable[]
  /** Whether nobody has settled a day: the day picker's own rule. */
  undecided: (day: TripDay) => boolean
  today: CivilDate
}): DiningDay[] {
  const outside = input.tables.filter((t) => t.park === null)
  return input.days
    .filter((d) => compareDates(d.date, input.today) >= 0)
    .map((day) => {
      const parks = parksOfDay(day)
      return {
        dayId: day.id,
        date: day.date,
        parks,
        undecided: input.undecided(day),
        inParks: parks.filter(isThemePark).map((park) => ({ park, tables: input.tables.filter((t) => t.park === park) })),
        outside,
        atUniversal: parks.some((p) => isUniversalPark(p) || p === 'citywalk'),
        booked: sortReservations(input.reservations.filter((r) => r.kind === 'dining' && r.date === day.date)),
        opensOn: diningOpensOn(day.date, input.trip, input.choices, input.stays),
      }
    })
}

/** Whether a restaurant is already booked that day, by the name the booking button writes. */
export const isBooked = (day: Pick<DiningDay, 'booked'>, table: Pick<DiningTable, 'name'>): boolean =>
  day.booked.some((r) => r.name.trim().toLowerCase() === table.name.trim().toLowerCase())

export interface DiningView {
  trip: Trip
  days: DiningDay[]
  /** The day SupaPark's figures were read; null when none have been. */
  readOn: CivilDate | null
  /** What could not be read from the answers kept, in words. */
  problems: string[]
}
