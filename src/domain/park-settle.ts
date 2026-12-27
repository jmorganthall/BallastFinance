/**
 * Are the parks settled before Lightning Lane booking opens? A Lightning
 * Lane ties the family to one park on that day, so the park for each day
 * wants deciding first. This says where a trip stands: how many park days
 * still need a park, when booking opens, and what is already held by a
 * Lightning Lane. Everything is worked out from the trip's days,
 * reservations and choices; "settled" is never stored.
 */

import { addDays, compareDates, type CivilDate } from './dates'
import { humanDistance } from './next-due'
import { blendWeather, busynessFor, dataAge, splitWeather, type BusynessSource, type BusynessSources, type ParkHours } from './park-data'
import { isThemePark, lockedPark, type ParkDayComparison, type ParkDayPlan, type ParkDayPlanInput, type ParkPriorities, type ThemePark, type TicketedPark } from './park-day-plan'
import type { Trip } from './trip'
import { CROWD_STALE_AFTER_DAYS, isParkDay, isUniversalPark, LIGHTNING_LANE_PASS_NAMES, needsPark, PARK_LABELS, shortDate, THEME_PARKS, UNIVERSAL_PARKS, type LightningLaneWindow, type TripDay, type TripPark, type TripReservation } from './trip-plan'
import type { TripShape } from './trip-shape'
import { stayOnNight, type TripStay } from './trip-stay'

/** The "settle your parks" page: every park on every day, the plan, what is booked, and when booking opens. */
export interface ParkSettleView {
  trip: Trip
  comparison: ParkDayComparison[]
  plan: ParkDayPlan
  priorities: ParkPriorities
  reservations: TripReservation[]
  window: LightningLaneWindow | null
  status: SettleStatus
  /** What the plan had to do without, or that is old, in words. */
  gaps: string[]
  /** The hotels booked; none while the trip is not locked in. */
  stays: TripStay[]
  /** How many Disney park days the plan is working to; null gives every open day a park. */
  parkDays: number | null
  /** How busy Universal's parks are on the days around a night at one of its hotels, or a day at one of its parks. */
  universal: { date: CivilDate; parks: UniversalOnDay[] }[]
}

export interface UniversalOnDay {
  park: TripPark
  busyness: number | null
  source: BusynessSource | null
  hours: ParkHours | null
}

/**
 * How many Disney park days to plan for: what the family said for this trip,
 * else, once it is locked in, the most their usual trip shape has. Before
 * that every open day gets a park, as a trip being worked out always did.
 */
export function parkDaysAsked(trip: Pick<Trip, 'lockedOn' | 'parkDaysWanted'>, shape: Pick<TripShape, 'parkDaysMax'>): number | null {
  return trip.parkDaysWanted ?? (trip.lockedOn ? shape.parkDaysMax : null)
}

/** Universal's parks on the days they make sense: waking up or going to sleep at one of its hotels, or already picked. */
export function universalDays(days: readonly TripDay[], stays: readonly TripStay[], busyness: BusynessSources, hours: readonly ParkHours[] = []): ParkSettleView['universal'] {
  const there = (date: CivilDate) => stayOnNight(stays, date)?.brand === 'universal'
  return days
    .filter((d) => there(d.date) || there(addDays(d.date, -1)) || isUniversalPark(d.park))
    .map((d) => ({
      date: d.date,
      parks: UNIVERSAL_PARKS.map((park) => {
        const busy = busynessFor({ ...busyness, date: d.date, park })
        return { park, busyness: busy?.level ?? null, source: busy?.source ?? null, hours: hours.find((h) => h.park === park && h.date === d.date) ?? null }
      }),
    }))
}

/** Of the days still to come, how many are decided: a day only counts as open while nobody, and no plan, has said what it is for. */
export function settledDays(days: readonly TripDay[], today: CivilDate): { settled: number; ahead: number } {
  const ahead = days.filter((d) => compareDates(d.date, today) >= 0)
  return { settled: ahead.filter((d) => !needsPark(d)).length, ahead: ahead.length }
}

/** Universal's parks to offer on one day; none on most. */
export function universalOn(days: ParkSettleView['universal'], date: CivilDate): ParkSettleView['universal'][number]['parks'] {
  return days.find((d) => d.date === date)?.parks ?? []
}

/** The park days wanted as a form's box holds them: empty while nobody has said. */
export const parkDaysField = (parkDays: number | null): string => (parkDays === null ? '' : String(parkDays))

export interface SettleStatus {
  /** Park days still to come. */
  parkDays: number
  /** Of those, the dates with no park yet. */
  needPark: CivilDate[]
  /** Of those, how many a Lightning Lane holds at its park. */
  booked: number
  settled: boolean
  /** Must-do parks no day of the trip goes to, as the days stand; only once every day has a park. */
  mustDoWithoutADay: TicketedPark[]
  /** Whether booking has opened; null when no pass is planned. */
  bookingOpen: boolean | null
  headline: string
  /** When booking opens, in words. */
  bookingLine: string
}

export function settleStatus(input: {
  days: readonly TripDay[]
  reservations: readonly TripReservation[]
  priorities: ParkPriorities
  window: LightningLaneWindow | null
  today: CivilDate
}): SettleStatus {
  const { window, today, reservations } = input
  const parkOf = (day: TripDay) => lockedPark(day, reservations) ?? (isThemePark(day.park) ? day.park : null)
  const ahead = input.days.filter((d) => compareDates(d.date, today) >= 0 && (isParkDay(d) || lockedPark(d, reservations) !== null))
  const needPark = ahead.filter((d) => needsPark(d) && parkOf(d) === null).map((d) => d.date)
  const booked = ahead.filter((d) => lockedPark(d, reservations) !== null).length
  const settled = ahead.length > 0 && needPark.length === 0
  const visited = new Set(input.days.map((d) => parkOf(d) ?? d.park))
  const mustDoWithoutADay = settled ? [...THEME_PARKS.filter(isThemePark), ...UNIVERSAL_PARKS].filter((p) => input.priorities[p] === 'must_do' && !visited.has(p)) : []

  const days = (n: number) => `${n} park ${n === 1 ? 'day' : 'days'}`
  const headline =
    ahead.length === 0
      ? 'No park days still to come'
      : settled
        ? 'Every park day has a park'
        : needPark.length === ahead.length
          ? `${ahead.length === 1 ? 'Your park day needs' : `All ${days(ahead.length)} need`} a park`
          : `${needPark.length} of ${days(ahead.length)} still ${needPark.length === 1 ? 'needs' : 'need'} a park`

  let bookingLine = 'No Lightning Lane is planned for this trip, so there is no booking day to beat.'
  if (window) {
    const away = compareDates(window.opensOn, today)
    const name = LIGHTNING_LANE_PASS_NAMES[window.pass]
    const held = booked > 0 ? ` ${booked} of ${days(ahead.length)} booked.` : ''
    bookingLine =
      (away > 0
        ? `${name} booking opens ${humanDistance(away)}, on ${shortDate(window.opensOn)} at 7 AM Eastern.`
        : away === 0
          ? `${name} booking opens today at 7 AM Eastern.`
          : `${name} booking has been open since ${shortDate(window.opensOn)}.`) + held
  }
  return { parkDays: ahead.length, needPark, booked, settled, mustDoWithoutADay, bookingOpen: window ? compareDates(today, window.opensOn) >= 0 : null, headline, bookingLine }
}

/** "Magic Kingdom and EPCOT are must-dos with no day." */
export function mustDoSentence(parks: readonly TicketedPark[]): string {
  const names = parks.map((p) => PARK_LABELS[p])
  const list = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${list} ${names.length === 1 ? 'is a must do' : 'are must dos'} with no day yet.`
}

// ---------------------------------------------------------------- what the plan is missing

/** A day this close should have a real forecast (Open-Meteo gives 16 days, today counted). */
export const FORECAST_REACH_DAYS = 15
/** Forecasts and hours are fetched nightly, so one older than this means the feed has stopped. */
export const NIGHTLY_FEED_OLD_AFTER_DAYS = 3

/**
 * What the plan had to do without on the park days ahead, a line each:
 * missing crowd levels, weather and hours, and any that are old. Empty when
 * everything is there and fresh. A typical figure for a far-off date is not
 * a gap; no forecast for a day a forecast reaches is.
 */
export function planGaps(input: Pick<ParkDayPlanInput, 'days' | 'busyness' | 'weather' | 'hours' | 'today' | 'reservations'>): string[] {
  const { today } = input
  const dates = input.days.filter((d) => compareDates(d.date, today) >= 0 && (isParkDay(d) || lockedPark(d, input.reservations ?? []) !== null)).map((d) => d.date)
  if (dates.length === 0) return []
  const parks = THEME_PARKS.filter(isThemePark)
  const of = (n: number) => (n === dates.length ? (n === 1 ? 'your park day' : 'any of your park days') : `${n} of your ${dates.length} park days`)
  const age = (fetchedOn: CivilDate) => compareDates(today, fetchedOn)
  const oldest = (found: readonly CivilDate[]) => found.reduce<CivilDate | null>((a, b) => (a === null || compareDates(b, a) < 0 ? b : a), null)
  const out: string[] = []

  const levels = dates.map((date) => parks.map((park) => busynessFor({ ...input.busyness, date, park })))
  const blind = levels.filter((day) => day.every((l) => l === null)).length
  const partly = levels.filter((day) => day.some((l) => l === null)).length - blind
  if (blind > 0) out.push(`No crowd levels park by park for ${of(blind)}, so the plan cannot tell a quiet park from a busy one there.`)
  if (partly > 0) out.push(`Some parks have no crowd level on ${of(partly)}; the plan takes those as middling.`)
  const guessed = levels.filter((day) => day.some((l) => l?.source === 'last_year')).length
  if (guessed > 0) out.push(`No crowd forecast reaches ${of(guessed)} yet, so the plan goes by how busy each park was on the same weekday last year.`)
  const crowdsFrom = oldest(levels.flat().flatMap((l) => (l && l.source !== 'typed' && l.source !== 'last_year' && l.fetchedOn ? [l.fetchedOn] : [])))
  if (crowdsFrom && age(crowdsFrom) > CROWD_STALE_AFTER_DAYS) out.push(`Some crowd levels are old (${dataAge(crowdsFrom, today)}).`)

  const split = splitWeather(input.weather)
  const weather = dates.map((date) => ({ date, blended: blendWeather({ ...split, date }) }))
  const dry = weather.filter((w) => !w.blended).length
  if (dry > 0) out.push(`No weather for ${of(dry)}, so rain and heat do not count there.`)
  const late = weather.filter((w) => w.blended && w.blended.horizon !== 'forecast' && compareDates(w.date, today) <= FORECAST_REACH_DAYS).length
  if (late > 0) out.push(`No forecast has arrived for ${of(late)}, though one should reach that far by now.`)
  const forecastFrom = oldest(weather.flatMap((w) => (w.blended?.horizon === 'forecast' ? [w.blended.fetchedOn] : [])))
  if (forecastFrom && age(forecastFrom) > NIGHTLY_FEED_OLD_AFTER_DAYS) out.push(`The forecast is old (${dataAge(forecastFrom, today)}).`)

  const hours = dates.map((date) => input.hours.filter((h) => h.date === date))
  const unknown = hours.filter((h) => h.length === 0).length
  if (unknown > 0) out.push(`No park hours yet for ${of(unknown)}, so opening and closing times do not count there.`)
  const hoursFrom = oldest(hours.flat().map((h) => h.fetchedOn))
  if (hoursFrom && age(hoursFrom) > NIGHTLY_FEED_OLD_AFTER_DAYS) out.push(`Some park hours are old (${dataAge(hoursFrom, today)}).`)
  return out
}
