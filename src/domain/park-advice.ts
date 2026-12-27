/**
 * Two kinds of advice about a trip's parks, kept apart (asked for by the
 * household on Dec 27, 2026):
 *
 * ON MY OWN is the whole trip as Ballast would plan it, had nobody picked a
 * day or booked a Lightning Lane. It stays put while a person picks, so
 * their picks can be read against it. What they said about the trip as a
 * whole (how much each park matters, how many park days, the hotels) counts.
 *
 * AROUND YOUR PICKS is what Ballast would do with each day still open, given
 * the days already picked. That is the plan `planParkDays` makes; here it
 * says how it differs from the first one, and why. With Park Hopper a picked
 * day also gets a park to go on to, but only one that has no day otherwise.
 *
 * Nothing here is stored.
 */

import { compareDates, type CivilDate } from './dates'
import type { Id } from './types'
import type { Person, TripTraveler } from './person'
import { DEFAULT_PARK_PRIORITIES, isThemePark, lockedPark, planParkDays, type ParkDayAssignment, type ParkDayComparison, type ParkDayPlan, type ParkDayPlanInput, type ThemePark } from './park-day-plan'
import { hopsFor, type TripAddOns } from './trip-party'
import { PARK_HOPPER_LINE_LABEL, type TripLine } from './trip'
import { dayParks, dayParksWords, PARK_LABELS, shortDate, TripPlanError, weekdayName, type DayPlanNotes, type TripDay, type TripPark } from './trip-plan'

const dayName = (date: CivilDate) => `${weekdayName(date).slice(0, 3)} ${shortDate(date)}`

// ---------------------------------------------------------------- who has Park Hopper

export interface TripHopper {
  who: 'everyone' | 'some' | 'nobody'
  /** Who has it, when only some do. */
  names: string[]
  /** Somebody said so for this trip, yes or no. Otherwise it is read off its price or the usual choice. */
  said: boolean
}

/**
 * Whether this trip has Park Hopper: what somebody said for this trip; else a
 * price typed for it on the trip means everyone; else what the household
 * usually buys, person by person for the people going. A yes keeps the usual
 * person by person when only some of them have it.
 */
export function tripHopper(input: {
  said: boolean | null
  travelers: readonly TripTraveler[]
  people: readonly Pick<Person, 'id' | 'parkHopper'>[]
  addOns: Pick<TripAddOns, 'parkHopper'>
  lines: readonly Pick<TripLine, 'label' | 'quantity' | 'unitAmountCents'>[]
}): TripHopper {
  if (input.said === false) return { who: 'nobody', names: [], said: true }
  const said = input.said === true
  if (input.lines.some((l) => l.label === PARK_HOPPER_LINE_LABEL && l.quantity > 0 && l.unitAmountCents > 0)) return { who: 'everyone', names: [], said }
  const own = new Map(input.people.map((p) => [p.id, p.parkHopper]))
  const party = input.travelers.filter((t) => t.band !== 'infant').map((t) => ({ name: t.name, band: t.band, driver: t.driver, parkHopper: own.get(t.personId) === true }))
  const hops = hopsFor(party, input.addOns.parkHopper)
  const names = party.filter((_, i) => hops[i]).map((t) => t.name)
  if (names.length === 0) return { who: said ? 'everyone' : 'nobody', names: [], said }
  return names.length === party.length ? { who: 'everyone', names: [], said } : { who: 'some', names, said }
}

/** Another park can go on a day unless somebody said this trip has no Park Hopper. Where nobody has said, adding one is how they say yes. */
export const mayAddParks = (hopper: TripHopper): boolean => hopper.who !== 'nobody' || !hopper.said

// ---------------------------------------------------------------- picking a day's parks

/** only: this and nothing else. then: go on to it after what the day has. drop: take it off the day. */
export type ParkPick = 'only' | 'then' | 'drop'

/** What a day becomes when a person picks a park for it. */
export function dayWithPick(day: Pick<TripDay, 'park' | 'plan'>, park: TripPark, how: ParkPick): { park: TripPark; plan: Pick<DayPlanNotes, 'parkChosen' | 'alsoParks'> } {
  if (how === 'only') return { park, plan: { parkChosen: true, alsoParks: [] } }
  const now = dayParks(day)
  if (how === 'then') {
    if (now.includes(park)) throw new TripPlanError(`${PARK_LABELS[park]} is already on that day.`)
    return { park: day.park, plan: { parkChosen: true, alsoParks: [...(day.plan.alsoParks ?? []), park] } }
  }
  const [first, ...rest] = now.filter((p) => p !== park)
  if (first === undefined) throw new TripPlanError('That is the only thing on that day. Pick something else for it instead.')
  return { park: first, plan: { parkChosen: true, alsoParks: rest } }
}

/** More than one park in a day is Disney's Park Hopper, between Disney's own parks. Universal sells its own ticket for that. */
export function checkHops(day: Pick<TripDay, 'park' | 'plan'>, hopper: TripHopper): void {
  const parks = dayParks(day)
  if (parks.length < 2) return
  if (!parks.every(isThemePark)) throw new TripPlanError("Park Hopper goes between Disney's four parks only.")
  if (!mayAddParks(hopper)) throw new TripPlanError('More than one park in a day needs Park Hopper, and you said this trip does not have it. Change that under Park Hopper on this page first.')
}

// ---------------------------------------------------------------- on my own

/** The trip as if nobody had picked a day or booked a Lightning Lane. */
export function planOnMyOwn(input: ParkDayPlanInput): ParkDayPlan {
  const days = [...input.days].sort((a, b) => compareDates(a.date, b.date))
  const first = days[0]
  const last = days[days.length - 1]
  if (!first || !last) return planParkDays(input)
  return planParkDays({
    ...input,
    days: days.map((day): TripDay => {
      const picked = day.plan.parkChosen || lockedPark(day, input.reservations ?? []) !== null
      if (!picked) return day
      return { ...day, park: day === first || day === last ? 'travel' : 'rest', plan: { notes: '', ropeDrop: false, parkChosen: false } }
    }),
    // Dated tickets are bought, not a pick, so they stay.
    reservations: (input.reservations ?? []).filter((r) => r.kind !== 'lightning_lane'),
    // The days gone by stay in it, so it does not change shape during the trip.
    today: compareDates(first.date, input.today) < 0 ? first.date : input.today,
  })
}

// ---------------------------------------------------------------- around your picks

export interface OnMyOwnDay extends Pick<ParkDayAssignment, 'dayId' | 'date' | 'park' | 'reasons'> {
  /** What the person picked for the day, in words; null while they have not. */
  yours: string | null
  agrees: boolean
}

export interface DayAdvice {
  /** Why this day's advice is not what Ballast would do on its own; null when it is. */
  differs: string | null
  /** With Park Hopper: a park with no day yet to go on to from the one picked. */
  hop: { park: ThemePark; why: string } | null
}

export interface ParkAdvice {
  hopper: TripHopper
  onMyOwn: OnMyOwnDay[]
  /** Days still to come that a person picked or a Lightning Lane holds. */
  picked: number
  /** By day id; read through adviceOn. */
  days: Record<Id, DayAdvice>
}

/** What there is to say about one day; nothing on a day the advice does not cover. */
export const adviceOn = (advice: ParkAdvice, dayId: Id): DayAdvice => advice.days[dayId] ?? { differs: null, hop: null }

/** Both kinds of advice for the page, over the plan and the comparison already worked out. */
export function parkAdvice(input: ParkDayPlanInput, plan: ParkDayPlan, comparison: readonly ParkDayComparison[], hopper: TripHopper): ParkAdvice {
  const own = planOnMyOwn(input)
  const priorities = input.priorities ?? DEFAULT_PARK_PRIORITIES
  const picks = comparison.filter((d) => d.state === 'yours' || d.state === 'locked')
  const pickOn = new Map(picks.map((d) => [d.dayId, d]))
  const alone = new Map(own.assignments.map((a) => [a.dayId, a]))
  const visited = new Set<TripPark>([...comparison.filter((d) => d.state !== 'open').flatMap((d) => d.places), ...plan.assignments.map((a) => a.park)])

  const differs = (day: ParkDayComparison): string | null => {
    const mine = alone.get(day.dayId)
    const now = day.proposed
    if (!mine || !now || mine.park === now.park || picks.length === 0) return null
    const taken = picks.find((d) => d.places.includes(mine.park))
    if (taken) return `On my own I'd have said ${PARK_LABELS[mine.park]}, but you have that on ${dayName(taken.date)}.`
    const moved = own.assignments.find((a) => a.park === now.park && pickOn.has(a.dayId))
    if (moved) return `On my own I'd have done ${PARK_LABELS[now.park]} on ${dayName(moved.date)}, but you've picked ${dayParksWords(pickOn.get(moved.dayId)!.places)} for then.`
    return `On my own I'd have said ${PARK_LABELS[mine.park]}. This fits better around your picks.`
  }

  const hop = (day: ParkDayComparison): DayAdvice['hop'] => {
    const [from, ...more] = day.places
    if (hopper.who === 'nobody' || !pickOn.has(day.dayId) || compareDates(day.date, input.today) < 0 || !from || !isThemePark(from) || more.length > 0) return null
    const left = day.parks.filter((p) => p.open && priorities[p.park] !== 'skip' && !visited.has(p.park))
    const must = left.filter((p) => priorities[p.park] === 'must_do')
    const best = (must.length > 0 ? must : left).reduce<(typeof left)[number] | null>((a, p) => (a === null || (p.busyness ?? 11) < (a.busyness ?? 11) ? p : a), null)
    if (!best) return null
    return { park: best.park, why: `it has no day yet${best.busyness === null ? '' : `, and it's at ${best.busyness} for how busy${best.source === 'last_year' ? ', going by last year' : ''}`}` }
  }

  return {
    hopper,
    onMyOwn: own.assignments.map((a) => {
      const pick = pickOn.get(a.dayId)
      return { dayId: a.dayId, date: a.date, park: a.park, reasons: a.reasons, yours: pick ? dayParksWords(pick.places) : null, agrees: pick !== undefined && pick.places.includes(a.park) }
    }),
    picked: picks.filter((d) => compareDates(d.date, input.today) >= 0).length,
    days: Object.fromEntries(comparison.map((d) => [d.dayId, { differs: differs(d), hop: hop(d) }])),
  }
}

/** Days with more than one park on a trip that has no Park Hopper any more. */
export function hopsWithoutHopper(days: readonly TripDay[], hopper: TripHopper): string[] {
  const hops = hopper.who === 'nobody' ? days.filter((d) => dayParks(d).length > 1) : []
  return hops.length === 0 ? [] : [`${hops.map((d) => dayName(d.date)).join(', ')} ${hops.length === 1 ? 'has' : 'have'} more than one park, but this trip doesn't have Park Hopper.`]
}
