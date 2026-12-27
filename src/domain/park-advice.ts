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
 * says how it differs from the first one, and why.
 *
 * A PARK HOP, on both, for a trip with Park Hopper (recommendHops): every day
 * at a Disney park says where to go on to, or that it isn't worth it.
 *
 * Nothing here is stored.
 */

import { compareDates, type CivilDate } from './dates'
import type { Id } from './types'
import type { Person, TripTraveler } from './person'
import { DEFAULT_PARK_PRIORITIES, hourWords, isDayOff, isThemePark, lockedPark, planParkDays, RAIN_THRESHOLD_PERCENT, type ParkDayAssignment, type ParkDayComparison, type ParkDayPlan, type ParkDayPlanInput, type ParkOnDay, type ParkPriorities, type ThemePark } from './park-day-plan'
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

/** What a day becomes when a person takes a park and the hop off it together. */
export function dayWithBoth(day: Pick<TripDay, 'park' | 'plan'>, park: TripPark, then: TripPark): ReturnType<typeof dayWithPick> {
  const first = dayWithPick(day, park, 'only')
  return dayWithPick({ park: first.park, plan: { ...day.plan, ...first.plan } }, then, 'then')
}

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

// ---------------------------------------------------------------- where to hop to

export interface HopAdvice {
  /** Null when no other park is worth going on to, or nothing is known yet. */
  park: ThemePark | null
  /** I'd go on to EPCOT, I'd stay put, or it's too soon to say. */
  answer: string
  why: string
}

/** A second park has to stay open at least this much longer to be worth it for the evening alone: getting between two takes a good part of an hour. */
export const HOP_LATER_MINUTES = 90
/** Or be at least this many levels quieter. */
export const HOP_QUIETER_LEVELS = 2

const goOn = (park: ThemePark) => `I'd go on to ${PARK_LABELS[park]}`

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/**
 * Where to go on to each day, for a trip with Park Hopper. First, a park with
 * no day of its own: days are given to must dos, so a hop is how a park they
 * would like still gets a visit when days run short. Each such park goes to
 * one day, a must do choosing first, the day it is quietest and open latest.
 * Every other day hops only for a reason: a park open HOP_LATER_MINUTES or
 * more after the first one closes, which is an evening they would not have
 * had, so a busier park counts too and the crowd is said; or one
 * HOP_QUIETER_LEVELS or more quieter that does not close so much earlier that
 * the quiet is lost. A park they skip, or one closed that day, is never said.
 */
export function recommendHops(input: { days: readonly { dayId: Id; date: CivilDate; from: TripPark; parks: readonly ParkOnDay[] }[]; visited: ReadonlySet<TripPark>; priorities: ParkPriorities }): Map<Id, HopAdvice> {
  const { visited, priorities } = input
  const options = input.days.flatMap((day) => {
    const from = day.parks.find((p) => p.park === day.from)
    if (!from) return []
    const others = day.parks.filter((p) => p.park !== from.park && p.open && priorities[p.park] !== 'skip')
    return [{ day, from, to: others.map((p) => ({ dayId: day.dayId, park: p.park, on: p, ...hopGain(from, p) })) }]
  })
  const out = new Map<Id, HopAdvice>()

  const without = options.flatMap((o) => o.to).filter((h) => !visited.has(h.park))
  const must = (h: { park: ThemePark }) => (priorities[h.park] === 'must_do' ? 0 : 1)
  const placed = new Set<ThemePark>()
  for (const h of [...without].sort((a, b) => must(a) - must(b) || b.gain - a.gain)) {
    if (out.has(h.dayId) || placed.has(h.park)) continue
    placed.add(h.park)
    const no = must(h) === 0 ? "it's a must do with no day of its own" : "you'd like it and it has no day of its own"
    out.set(h.dayId, { park: h.park, answer: goOn(h.park), why: [no, ...h.reasons].join(', ') })
  }

  for (const { day, from, to } of options) {
    if (out.has(day.dayId)) continue
    const best = to.filter((h) => h.worth).reduce<(typeof to)[number] | null>((a, h) => (a === null || h.gain > a.gain ? h : a), null)
    const known = to.some((h) => h.known)
    out.set(day.dayId, best ? { park: best.park, answer: goOn(best.park), why: best.reasons.join(', ') } : known ? { park: null, answer: "I'd stay put", why: `nowhere else is open enough later than ${PARK_LABELS[from.park]}, or enough quieter, to be worth the trip` } : { park: null, answer: "It's too soon to say", why: 'there are no hours or crowds for that day yet' })
  }
  return out
}

/** What going on from one park to another gives: hours of evening and levels of quiet, one for one, to choose between them; the reasons; and whether they are enough by themselves. */
function hopGain(from: ParkOnDay, to: ParkOnDay): { gain: number; reasons: string[]; worth: boolean; known: boolean } {
  const later = from.hours && to.hours ? minutesOf(to.hours.closes) - minutesOf(from.hours.closes) : null
  const quieter = from.busyness !== null && to.busyness !== null ? from.busyness - to.busyness : null
  const gain = (later ?? 0) / 60 + (quieter ?? 0)
  const reasons: string[] = []
  const evening = later !== null && later >= HOP_LATER_MINUTES
  if (evening && to.hours && from.hours) reasons.push(`it's open till ${hourWords(to.hours.closes)}, after ${PARK_LABELS[from.park]} closes at ${hourWords(from.hours.closes)}`)
  if (quieter !== null && quieter >= HOP_QUIETER_LEVELS) reasons.push(`it's quieter, at ${to.busyness} against ${from.busyness}${to.source === 'last_year' ? ', going by last year' : ''}`)
  else if (evening && quieter !== null && quieter <= -HOP_QUIETER_LEVELS) reasons.push(`though it's busier that day, at ${to.busyness} against ${from.busyness}${to.source === 'last_year' ? ', going by last year' : ''}`)
  return { gain, reasons, worth: evening || (quieter !== null && quieter >= HOP_QUIETER_LEVELS && gain > 0), known: later !== null || quieter !== null }
}

// ---------------------------------------------------------------- around your picks

export interface OnMyOwnDay extends Pick<ParkDayAssignment, 'dayId' | 'date' | 'park' | 'reasons'> {
  /** What the person picked for the day, in words; null while they have not. */
  yours: string | null
  agrees: boolean
  /** With Park Hopper: where Ballast would go on to; null without it, and on a day that is not at a Disney park. */
  hop: HopAdvice | null
}

export interface DayAdvice {
  /** This day is left over, and yet better for a park than the day they picked for it: what Ballast would move here. */
  better: ParkMove | null
  /** Why this day's advice is not what Ballast would do on its own; null when it is. */
  differs: string | null
  /** With Park Hopper: where to go on to from the park picked or proposed; null once the day has a second park. */
  hop: HopAdvice | null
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
export const adviceOn = (advice: ParkAdvice, dayId: Id): DayAdvice => advice.days[dayId] ?? { better: null, differs: null, hop: null }

/** At least this many levels quieter before a leftover day is said to beat the day picked. */
export const BETTER_DAY_LEVELS = 2

/** A park moved onto a day left without one, off the day a person picked for it. */
export interface ParkMove {
  park: ThemePark
  fromDayId: Id
  from: CivilDate
  why: string
}

/**
 * Days left without a park that beat a day somebody picked: which park to move
 * there. Biggest gain first, each picked day and each leftover day once. Days
 * a Lightning Lane holds cannot move, a wet day is no gain, and levels from
 * two sources are never compared.
 */
function betterThanPicked(comparison: readonly ParkDayComparison[], picks: readonly ParkDayComparison[], today: CivilDate): Map<Id, ParkMove> {
  const wet = (d: ParkDayComparison) => (d.weather?.precipChance ?? 0) >= RAIN_THRESHOLD_PERCENT
  const left = comparison.filter((d) => d.state === 'open' && d.proposed !== null && isDayOff(d.proposed.park))
  const gains = left.flatMap((day) =>
    picks.flatMap((pick) =>
      pick.state !== 'yours' || compareDates(pick.date, today) < 0 || (wet(day) && !wet(pick))
        ? []
        : pick.parks.flatMap((there) => {
            const here = day.parks.find((p) => p.park === there.park)
            if (!pick.places.includes(there.park) || !here?.open || here.busyness === null || there.busyness === null || here.source !== there.source) return []
            const by = there.busyness - here.busyness
            const move: ParkMove = { park: there.park, fromDayId: pick.dayId, from: pick.date, why: `it's at ${here.busyness} for how busy here, against ${there.busyness} on ${dayName(pick.date)}` }
            return by >= BETTER_DAY_LEVELS ? [{ by, dayId: day.dayId, move }] : []
          }),
    ),
  )
  const out = new Map<Id, ParkMove>()
  const moved = new Set<Id>()
  for (const g of gains.sort((a, b) => b.by - a.by)) {
    if (out.has(g.dayId) || moved.has(g.move.fromDayId)) continue
    out.set(g.dayId, g.move)
    moved.add(g.move.fromDayId)
  }
  return out
}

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

  const moves = betterThanPicked(comparison, picks, input.today)

  // Hops on both plans: off the park each day starts at, picked or proposed.
  const facts = new Map(comparison.map((d) => [d.dayId, d.parks]))
  const has = hopper.who !== 'nobody'
  const ownHops = has ? recommendHops({ days: own.assignments.map((a) => ({ dayId: a.dayId, date: a.date, from: a.park, parks: facts.get(a.dayId) ?? [] })), visited: new Set(own.assignments.map((a) => a.park)), priorities }) : new Map<Id, HopAdvice>()
  const starts = comparison.flatMap((d) => {
    const from = pickOn.has(d.dayId) ? d.places[0] : d.proposed?.park
    return from === undefined || compareDates(d.date, input.today) < 0 || (pickOn.has(d.dayId) && d.places.length > 1) ? [] : [{ dayId: d.dayId, date: d.date, from, parks: d.parks }]
  })
  const hops = has ? recommendHops({ days: starts, visited, priorities }) : new Map<Id, HopAdvice>()

  return {
    hopper,
    onMyOwn: own.assignments.map((a) => {
      const pick = pickOn.get(a.dayId)
      return { dayId: a.dayId, date: a.date, park: a.park, reasons: a.reasons, yours: pick ? dayParksWords(pick.places) : null, agrees: pick !== undefined && pick.places.includes(a.park), hop: ownHops.get(a.dayId) ?? null }
    }),
    picked: picks.filter((d) => compareDates(d.date, input.today) >= 0).length,
    days: Object.fromEntries(comparison.map((d) => [d.dayId, { better: moves.get(d.dayId) ?? null, differs: differs(d), hop: hops.get(d.dayId) ?? null }])),
  }
}

/** Days with more than one park on a trip that has no Park Hopper any more. */
export function hopsWithoutHopper(days: readonly TripDay[], hopper: TripHopper): string[] {
  const hops = hopper.who === 'nobody' ? days.filter((d) => dayParks(d).length > 1) : []
  return hops.length === 0 ? [] : [`${hops.map((d) => dayName(d.date)).join(', ')} ${hops.length === 1 ? 'has' : 'have'} more than one park, but this trip doesn't have Park Hopper.`]
}
