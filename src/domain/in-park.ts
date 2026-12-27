/**
 * The in-park page: a trip's day at a glance, from a phone in the park.
 *
 * It puts together facts Ballast already keeps (the day's park, its hours,
 * the weather, what is booked, the posted waits) and says how old each one
 * is. One rule holds the page: an old figure is never shown as a current
 * one. `now` is always a parameter, and everything is on the park's own
 * clock, never the household's.
 *
 * WAITS. Each ride's newest posting is judged on its own:
 *
 *   - current: posted within WAIT_CURRENT_MINUTES. The feed changes every
 *     five minutes, so this is three postings missed;
 *   - old: posted earlier today. Shown as what it was and when, after the
 *     current ones, never among them;
 *   - missing: nothing posted today. No figure is shown at all, because
 *     yesterday's wait says nothing about today's.
 *
 * A posting stamped in the future by more than a clock's small error cannot
 * be trusted to be current, so it reads as old.
 *
 * WHICH DAY. While the trip is on, today; outside its dates, a preview of
 * its first day in a theme park. Any other day of the trip can be asked for.
 * Waits are always now's, whichever day is shown, and the page says so.
 */

import { compareDates, todayIn, type CivilDate } from './dates'
import { blendWeather, splitWeather, type BlendedWeather, type ParkHours, type ParkWeather } from './park-data'
import { DESTINATIONS, tripStage, type Trip } from './trip'
import { dayParks, sortReservations, THEME_PARKS, type TripDay, type TripPark, type TripReservation } from './trip-plan'

export const WAIT_CURRENT_MINUTES = 15
/** How far ahead of us a feed's clock may run before its posting is not taken as current. */
const CLOCK_SLACK_MINUTES = 2
/** How far back a ride is looked for, so one with nothing today is still named. */
export const WAIT_LOOK_BACK_DAYS = 7
/** Hours and forecasts are fetched every night, so one older than yesterday's is marked. */
export const IN_PARK_STALE_AFTER_DAYS = 1

/** A ride's newest posting, whenever it was. */
export interface LatestWait {
  rideId: string
  rideName: string
  isOpen: boolean
  /** null means: closed, or open with no minutes posted. */
  waitMinutes: number | null
  /** The feed's own timestamp, ISO 8601. */
  postedAt: string
}

/** What asking the wait feed came back with. */
export interface WaitCheck {
  /** Postings not seen before. */
  inserted: number
  notes: string[]
  /** The feed could not be reached, or gave nothing for at least one park. */
  failed: boolean
}

export type WaitAge = 'current' | 'old' | 'missing'

export interface RideWait {
  rideId: string
  rideName: string
  age: WaitAge
  /** The figure in words: "45 min", "Closed", "Was 45 min", "No wait today". */
  words: string
  /** When it was posted: "4 min ago, 1:10 PM"; for an old one "at 1:10 PM"; nothing when missing. */
  posted: string
}

export interface WaitBoard {
  current: RideWait[]
  old: RideWait[]
  missing: RideWait[]
  /** What to say above the list when something is not current; '' when every ride is. */
  notice: string
}

/** "1:10 PM" at the park, for an instant. */
export function parkClock(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).format(at).replace(/\u202f/g, ' ')
}

function figureWords(w: LatestWait, age: WaitAge): string {
  if (age === 'missing') return 'No wait today'
  if (!w.isOpen) return age === 'old' ? 'Was closed' : 'Closed'
  if (w.waitMinutes === null) return age === 'old' ? 'Was open' : 'Open, no wait posted'
  return age === 'old' ? `Was ${w.waitMinutes} min` : `${w.waitMinutes} min`
}

/** How old a ride's newest posting is, by the rules at the top. */
export function waitAge(postedAt: string, now: Date, timezone: string): WaitAge {
  const posted = new Date(postedAt)
  const minutes = (now.getTime() - posted.getTime()) / 60_000
  if (minutes >= -CLOCK_SLACK_MINUTES && minutes <= WAIT_CURRENT_MINUTES) return 'current'
  return compareDates(todayIn(timezone, posted), todayIn(timezone, now)) >= 0 ? 'old' : 'missing'
}

/**
 * A ride's wait to sort by: open rides shortest first, then open at 0 minutes, then open with no figure, then closed.
 * The feed gives shows, films and the castle an open 0 all day, so a 0 first would put them above every ride.
 */
const order = (w: LatestWait) => (!w.isOpen ? 10_002 : w.waitMinutes === null ? 10_001 : w.waitMinutes === 0 ? 10_000 : w.waitMinutes)

/** The rides as the page lists them at this moment: current ones shortest wait first, old and missing ones apart, by name. */
export function waitBoard(latest: readonly LatestWait[], now: Date, timezone: string): WaitBoard {
  const groups: Record<WaitAge, LatestWait[]> = { current: [], old: [], missing: [] }
  for (const w of latest) groups[waitAge(w.postedAt, now, timezone)].push(w)
  const byName = (a: LatestWait, b: LatestWait) => a.rideName.localeCompare(b.rideName)
  const show = (age: WaitAge) => (w: LatestWait): RideWait => {
    const posted = new Date(w.postedAt)
    const minutes = Math.max(0, Math.floor((now.getTime() - posted.getTime()) / 60_000))
    const clock = parkClock(posted, timezone)
    return {
      rideId: w.rideId,
      rideName: w.rideName,
      age,
      words: figureWords(w, age),
      posted: age === 'missing' ? '' : age === 'old' ? `at ${clock}` : `${minutes === 0 ? 'just now' : `${minutes} min ago`}, ${clock}`,
    }
  }
  return {
    current: [...groups.current].sort((a, b) => order(a) - order(b) || byName(a, b)).map(show('current')),
    old: [...groups.old].sort(byName).map(show('old')),
    missing: [...groups.missing].sort(byName).map(show('missing')),
    notice: boardNotice(groups),
  }
}

function boardNotice(groups: Record<WaitAge, LatestWait[]>): string {
  if (groups.current.length > 0) return ''
  if (groups.old.length > 0) return 'No current waits. What is below was posted earlier today and has probably changed.'
  if (groups.missing.length > 0) return 'No waits posted today for this park.'
  return 'Ballast has no waits for this park yet.'
}

// ---------------------------------------------------------------- the day

/** A day of the trip as the page's day picker lists it. */
export interface InParkDay {
  date: CivilDate
  /** In order: more than one with Park Hopper. */
  parks: TripPark[]
}

export interface InParkView {
  trip: Pick<Trip, 'id' | 'name' | 'startDate' | 'endDate'>
  timezone: string
  /** The day shown, and today at the park. */
  date: CivilDate
  today: CivilDate
  /** The day shown is today: anything else is a preview. */
  isToday: boolean
  /** What the trip's day says it is, in order: a park or, with Park Hopper, more; a rest day; a travel day. */
  planned: TripPark[]
  /** The theme park shown; null means: the day has none and nobody has chosen one. */
  park: TripPark | null
  hours: ParkHours | null
  hoursOld: boolean
  weather: BlendedWeather | null
  weatherOld: boolean
  reservations: TripReservation[]
  days: InParkDay[]
}

/** The trip is on: today at the park is one of its days, and it has not been put away. */
export function tripIsOn(trip: Pick<Trip, 'startDate' | 'endDate' | 'packageId' | 'retiredAt' | 'lockedOn' | 'destination'>, now: Date): boolean {
  if (tripStage(trip) === 'put_away') return false
  const today = todayIn(DESTINATIONS[trip.destination].timezone, now)
  return compareDates(trip.startDate, today) <= 0 && compareDates(today, trip.endDate) <= 0
}

/** The day and park to show: what was asked for when it is one of the trip's, else by the rules at the top. */
export function inParkChoice(args: {
  trip: Pick<Trip, 'startDate' | 'endDate'>
  days: readonly TripDay[]
  today: CivilDate
  askedDate?: string
  askedPark?: string
}): { date: CivilDate; planned: TripPark[]; park: TripPark | null } {
  const within = (d: CivilDate) => compareDates(args.trip.startDate, d) <= 0 && compareDates(d, args.trip.endDate) <= 0
  const asked = args.askedDate && /^\d{4}-\d{2}-\d{2}$/.test(args.askedDate) && within(args.askedDate) ? args.askedDate : null
  const firstPark = args.days.find((d) => THEME_PARKS.includes(d.park))?.date ?? args.trip.startDate
  const date = asked ?? (within(args.today) ? args.today : firstPark)
  const day = args.days.find((d) => d.date === date)
  const planned: TripPark[] = day ? dayParks(day) : ['rest']
  const park = THEME_PARKS.find((p) => p === args.askedPark) ?? planned.find((p) => THEME_PARKS.includes(p)) ?? null
  return { date, planned, park }
}

const isOld = (fetchedOn: CivilDate, today: CivilDate) => compareDates(today, fetchedOn) > IN_PARK_STALE_AFTER_DAYS

/** Everything on the page but the waits, which go stale while it is open and are judged there (waitBoard). */
export function inParkView(args: {
  trip: Trip
  days: readonly TripDay[]
  hours: readonly ParkHours[]
  weather: readonly ParkWeather[]
  reservations: readonly TripReservation[]
  now: Date
  askedDate?: string
  askedPark?: string
}): InParkView {
  const { trip, days } = args
  const { timezone } = DESTINATIONS[trip.destination]
  const today = todayIn(timezone, args.now)
  const { date, planned, park } = inParkChoice({ trip, days, today, askedDate: args.askedDate, askedPark: args.askedPark })
  const hours = args.hours.find((h) => h.date === date && h.park === park) ?? null
  const weather = blendWeather({ ...splitWeather(args.weather), date })
  return {
    trip: { id: trip.id, name: trip.name, startDate: trip.startDate, endDate: trip.endDate },
    timezone,
    date,
    today,
    isToday: date === today,
    planned,
    park,
    hours,
    hoursOld: hours !== null && isOld(hours.fetchedOn, today),
    weather,
    // What is typical for a date does not go out of date; a forecast or an outlook does.
    weatherOld: weather !== null && weather.horizon !== 'normal' && isOld(weather.fetchedOn, today),
    reservations: sortReservations(args.reservations.filter((r) => r.date === date)),
    days: days.map((d) => ({ date: d.date, parks: dayParks(d) })),
  }
}
