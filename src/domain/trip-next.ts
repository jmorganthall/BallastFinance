/**
 * Where a trip has got to, and what is next on it.
 *
 * A trip page answers a different question as the trip comes closer: when to
 * go and what it would cost, then what each day is for, then where to be
 * next. `tripStep` says which question is the live one, and the page leads
 * with it. Nothing here is stored.
 *
 *   - choosing: nothing says the family is going. The comparisons lead;
 *   - planning: they are going, and a day still to come is undecided;
 *   - ready: they are going and every day is decided;
 *   - on: today is one of its days;
 *   - over: its last day has passed.
 *
 * GOING. Locked in or sent to Plans says so. So does a Lightning Lane, a
 * flight or a room booked on it: nobody buys those for a trip they are still
 * weighing up.
 *
 * "Today" is the parks' own, like the in-park page's.
 */

import { compareDates, todayIn, type CivilDate } from './dates'
import type { BlendedWeather, ParkHours } from './park-data'
import { lanedParks } from './park-day-plan'
import { settledDays } from './park-settle'
import { DESTINATIONS, type Trip } from './trip'
import { dayParks, isUniversalPark, needsPark, PARK_LABELS, sortReservations, THEME_PARKS, type DayView, type TripPark, type TripReservation, type TripTask } from './trip-plan'
import { stayOnNight, type TripStay } from './trip-stay'

export type TripStep = 'choosing' | 'planning' | 'ready' | 'on' | 'over'

/** How close a trip still being planned has to be before its first days are shown. */
export const NEXT_DAYS_WITHIN = 7
/** Today and tomorrow, or the first two days of a trip still ahead. */
const NEXT_DAYS = 2

const BOOKED_KINDS: readonly TripReservation['kind'][] = ['lightning_lane', 'flight', 'lodging']

export function tripIsGoing(trip: Pick<Trip, 'lockedOn' | 'packageId'>, reservations: readonly Pick<TripReservation, 'kind'>[]): boolean {
  return trip.lockedOn !== null || trip.packageId !== null || reservations.some((r) => BOOKED_KINDS.includes(r.kind))
}

export interface NextBooking {
  reservation: TripReservation
  /** Its time has passed today. */
  earlier: boolean
}

export interface NextDay {
  /** null means: a trip from before days were kept, whose day has no row yet. */
  dayId: string | null
  date: CivilDate
  /** "Today", "Tomorrow", or nothing further out. */
  when: 'Today' | 'Tomorrow' | null
  /** Where the day goes, in order, with that park's hours when Ballast has them. Empty while undecided. */
  places: { park: TripPark; hours: ParkHours | null }[]
  ropeDrop: boolean
  notes: string
  weather: BlendedWeather | null
  bookings: NextBooking[]
  /** The hotel left that morning, when the next night is somewhere else. */
  checkOut: TripStay | null
  /** The hotel slept in that night. */
  sleep: TripStay | null
  /** That night is the first at it. */
  checkIn: boolean
}

export interface TripNext {
  step: TripStep
  /** Days until the first day; 0 once it has come. */
  daysToGo: number
  today: CivilDate
  days: NextDay[]
}

const clockAt = (now: Date, timezone: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)

export function tripNext(args: {
  trip: Pick<Trip, 'startDate' | 'endDate' | 'lockedOn' | 'packageId' | 'destination'>
  dayViews: readonly DayView[]
  reservations: readonly TripReservation[]
  stays: readonly TripStay[]
  hours: readonly ParkHours[]
  now: Date
}): TripNext {
  const { trip, dayViews, stays } = args
  const { timezone } = DESTINATIONS[trip.destination]
  const today = todayIn(timezone, args.now)
  const daysToGo = Math.max(0, compareDates(trip.startDate, today))
  const { settled, ahead } = settledDays(dayViews.flatMap((d) => (d.day ? [d.day] : [])), today)
  const step: TripStep = !tripIsGoing(trip, args.reservations)
    ? 'choosing'
    : compareDates(today, trip.endDate) > 0
      ? 'over'
      : daysToGo === 0
        ? 'on'
        : settled === ahead
          ? 'ready'
          : 'planning'
  const shown = step === 'on' || step === 'ready' || (step === 'planning' && daysToGo <= NEXT_DAYS_WITHIN)
  const clock = clockAt(args.now, timezone)
  return {
    step,
    daysToGo,
    today,
    days: !shown
      ? []
      : dayViews
          .filter((d) => compareDates(d.date, today) >= 0)
          .slice(0, NEXT_DAYS)
          .map((d): NextDay => {
            const away = compareDates(d.date, today)
            const sleep = stayOnNight(stays, d.date)
            return {
              dayId: d.day?.id ?? null,
              date: d.date,
              when: away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : null,
              places: !d.day || needsPark(d.day) ? [] : d.places.map((park) => ({ park, hours: args.hours.find((h) => h.park === park && h.date === d.date) ?? null })),
              ropeDrop: d.day?.plan.ropeDrop ?? false,
              notes: d.day?.plan.notes ?? '',
              weather: d.weather,
              bookings: sortReservations(d.reservations).map((reservation) => ({ reservation, earlier: away === 0 && reservation.time !== null && reservation.time < clock })),
              checkOut: stays.find((s) => s.checkOut === d.date) ?? null,
              sleep,
              checkIn: sleep?.checkIn === d.date,
            }
          }),
  }
}

/** One line a day of what has been decided, for the days still to come. */
export interface ItineraryDay {
  date: CivilDate
  /** Empty while nobody has said what the day is for. */
  places: TripPark[]
  lanes: TripReservation[]
}

export function itinerary(dayViews: readonly DayView[], today: CivilDate): ItineraryDay[] {
  return dayViews
    .filter((d) => compareDates(d.date, today) >= 0)
    .map((d) => ({ date: d.date, places: !d.day || needsPark(d.day) ? [] : dayParks(d.day), lanes: d.reservations.filter((r) => r.kind === 'lightning_lane') }))
}

/** The to-dos less the timeline's own "Buy Lightning Lane" once every Disney park day has one booked: it is done, ticked or not. */
export function tasksStillMeant(tasks: readonly TripTask[], dayViews: readonly DayView[]): TripTask[] {
  const parkDays = dayViews.filter((d) => d.places.some((p) => THEME_PARKS.includes(p)))
  const undecided = dayViews.some((d) => d.day !== null && needsPark(d.day))
  const bought = !undecided && parkDays.length > 0 && parkDays.every((d) => lanedParks(d.date, d.reservations).length > 0)
  return tasks.filter((t) => !(bought && t.generated && t.key === 'lightning_lane' && !t.doneOn))
}

/** A map search for a place: opened only when somebody taps it, and it carries the place's name and nothing else. */
export function mapHref(place: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`
}

/** What to look a day's place up as on a map; null for a day that goes nowhere in particular. */
export function placeOnMap(park: TripPark): string | null {
  if (THEME_PARKS.includes(park)) return `${PARK_LABELS[park]}, Walt Disney World`
  if (isUniversalPark(park) || park === 'citywalk') return `${PARK_LABELS[park]}, Universal Orlando`
  return park === 'disney_springs' ? 'Disney Springs, Florida' : null
}
