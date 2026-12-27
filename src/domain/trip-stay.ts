/**
 * Locking a trip in: "we made a choice, this is what we're doing". The
 * family says the first and last day and which hotel holds each night, which
 * may be several on one trip. From then on the dates move only from the
 * lock-in page, and the days are planned around where the family sleeps.
 *
 * A stay runs from its check-in day to its check-out morning, so the night
 * of the check-out day is not in it. Stays count only while the trip is
 * locked in (bookedStays): once it is opened up again its dates may move,
 * and hotels booked for the old ones say nothing about the new.
 */

import { addDays, compareDates, type CivilDate } from './dates'
import type { Brand } from './resort'
import type { Trip } from './trip'
import { shortDate, TripPlanError } from './trip-plan'
import type { Id } from './types'

export interface TripStayInput {
  /** The hotel as a person typed it. */
  name: string
  checkIn: CivilDate
  checkOut: CivilDate
}

export interface TripStay extends TripStayInput {
  id: Id
  tripId: Id
  /** Whose hotel it is, read off the resort list by name; null for any other hotel. Never stored. */
  brand: Brand | null
}

/** The hotels a stay's dates can be trusted for: none while the trip is not locked in. */
export function bookedStays(trip: Pick<Trip, 'lockedOn'>, stays: readonly TripStay[]): TripStay[] {
  return trip.lockedOn ? [...stays] : []
}

/** The hotel slept in on the night of a date. */
export function stayOnNight(stays: readonly TripStay[], date: CivilDate): TripStay | null {
  return stays.find((s) => compareDates(s.checkIn, date) <= 0 && compareDates(date, s.checkOut) < 0) ?? null
}

/** The first morning a Disney hotel is checked into, which Lightning Lane booking counts back from. */
export function firstDisneyCheckIn(stays: readonly TripStay[]): CivilDate | null {
  return stays.filter((s) => s.brand === 'disney').reduce<CivilDate | null>((best, s) => (best === null || compareDates(s.checkIn, best) < 0 ? s.checkIn : best), null)
}

/** The stays tidied and in order, refused in plain words when they cannot be. */
export function checkStays(trip: Pick<Trip, 'startDate' | 'endDate'>, input: readonly TripStayInput[]): TripStayInput[] {
  const stays = input.map((s) => ({ name: s.name.trim(), checkIn: s.checkIn, checkOut: s.checkOut })).sort((a, b) => compareDates(a.checkIn, b.checkIn))
  stays.forEach((s, i) => {
    if (!s.name) throw new TripPlanError('Every stay needs the name of the hotel.')
    if (compareDates(s.checkOut, s.checkIn) <= 0) throw new TripPlanError(`${s.name}: check-out has to be after check-in.`)
    if (compareDates(s.checkIn, trip.startDate) < 0 || compareDates(s.checkOut, trip.endDate) > 0) {
      throw new TripPlanError(`${s.name} is outside the trip, which runs ${shortDate(trip.startDate)} to ${shortDate(trip.endDate)}. Change the first or last day to fit.`)
    }
    const before = stays[i - 1]
    if (before && compareDates(s.checkIn, before.checkOut) < 0) throw new TripPlanError(`${before.name} and ${s.name} share a night. Check out of one before checking in to the next.`)
  })
  return stays
}

/** The next hotel's empty boxes: checked into on the morning the last one is left. */
export function nextStay(stays: readonly TripStayInput[], startDate: CivilDate): TripStayInput {
  const last = stays[stays.length - 1]
  return { name: '', checkIn: last ? last.checkOut : startDate, checkOut: '' }
}

/** Nights of the trip no hotel holds, so a gap is seen and not refused: some nights are spent on the road or with family. */
export function nightsWithoutAStay(trip: Pick<Trip, 'startDate' | 'endDate'>, stays: readonly TripStay[]): CivilDate[] {
  const out: CivilDate[] = []
  for (let d = trip.startDate; compareDates(d, trip.endDate) < 0; d = addDays(d, 1)) if (!stayOnNight(stays, d)) out.push(d)
  return out
}

/** "2 nights, Jan 3 to Jan 5". */
export function tripStayWords(stay: TripStayInput): string {
  const nights = compareDates(stay.checkOut, stay.checkIn)
  return `${nights} ${nights === 1 ? 'night' : 'nights'}, ${shortDate(stay.checkIn)} to ${shortDate(stay.checkOut)}`
}
