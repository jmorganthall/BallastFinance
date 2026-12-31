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
 * at a Disney park says where to start or where to go on to, or that it isn't
 * worth it.
 *
 * A SWAP (swapsAmong): two days somebody picked that are better the other way
 * round.
 *
 * Nothing here is stored.
 */

import { compareDates, type CivilDate } from './dates'
import type { Id } from './types'
import type { Person, TripTraveler } from './person'
import { DEFAULT_PARK_PRIORITIES, hourWords, isDayOff, isThemePark, lockedPark, PARK_COVER, planParkDays, RAIN_THRESHOLD_PERCENT, RAIN_WEIGHT, scoreParkDay, ticketedPark, type ParkDayAssignment, type ParkDayComparison, type ParkDayPlan, type ParkDayPlanInput, type ParkOnDay, type ParkPriorities, type ThemePark, type TicketedPark, type WeatherLookup, weatherAtParks } from './park-day-plan'
import type { WeatherAtPark } from './park-hours-weather'
import { hopsFor, type TripAddOns } from './trip-party'
import { PARK_HOPPER_LINE_LABEL, type TripLine } from './trip'
import { dayParks, dayParksWords, isUniversalPark, PARK_LABELS, shortDate, TripPlanError, weekdayName, type DayPlanNotes, type TripDay, type TripPark } from './trip-plan'
import { stayOnNight } from './trip-stay'

const isTicketed = (park: TripPark): park is TicketedPark => isThemePark(park) || isUniversalPark(park)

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

/** only: this and nothing else. first: start there, before what the day has. then: go on to it after what the day has. drop: take it off the day. */
export type ParkPick = 'only' | 'first' | 'then' | 'drop'

/** What a day becomes when a person takes a park and the hop off it together. */
export function dayWithBoth(day: Pick<TripDay, 'park' | 'plan'>, park: TripPark, then: TripPark): ReturnType<typeof dayWithPick> {
  const first = dayWithPick(day, park, 'only')
  return dayWithPick({ park: first.park, plan: { ...day.plan, ...first.plan } }, then, 'then')
}

/** What a day becomes when a person picks a park for it. */
export function dayWithPick(day: Pick<TripDay, 'park' | 'plan'>, park: TripPark, how: ParkPick): { park: TripPark; plan: Pick<DayPlanNotes, 'parkChosen' | 'alsoParks'> } {
  if (how === 'only') return { park, plan: { parkChosen: true, alsoParks: [] } }
  const now = dayParks(day)
  if (how === 'first' || how === 'then') {
    if (now.includes(park)) throw new TripPlanError(`${PARK_LABELS[park]} is already on that day.`)
    if (how === 'first') return { park, plan: { parkChosen: true, alsoParks: now } }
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
  /** Whether that park comes before the day's own or after it. */
  when: 'first' | 'then'
  /** I'd start at Animal Kingdom, I'd go on to EPCOT, I'd stay put, or it's too soon to say. */
  answer: string
  why: string
}

/** A second park has to stay open at least this much later, or open this much earlier, to be worth it for the hours alone: getting between two takes a good part of an hour. */
export const HOP_LATER_MINUTES = 90
/** Or be at least this many levels quieter. */
export const HOP_QUIETER_LEVELS = 2

const hopTo = (h: { park: ThemePark; when: HopAdvice['when'] }, from: ThemePark): Pick<HopAdvice, 'park' | 'when' | 'answer'> => ({ park: h.park, when: h.when, answer: h.when === 'first' ? `I'd start at ${PARK_LABELS[h.park]}, then go on to ${PARK_LABELS[from]}` : `I'd go on to ${PARK_LABELS[h.park]}` })

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/**
 * Where else to go each day, for a trip with Park Hopper, and in which order:
 * the park that closes first is the one to start at, or on a tie the one that
 * opens first. First, a park with
 * no day of its own: days are given to must dos, so a hop is how a park they
 * would like still gets a visit when days run short. Each such park goes to
 * one day, a must do choosing first, the day it is quietest and adds the most hours.
 * Every other day hops only for a reason: a park open HOP_LATER_MINUTES or
 * more after theirs closes, or from that much before it opens, which are hours
 * they would not have had, so a busier park counts too and the crowd is said;
 * or one HOP_QUIETER_LEVELS or more quieter. On a day a Lightning Lane holds,
 * starting elsewhere is said to depend on its times. Rain counts over the
 * hours at the second park: one with more cover than theirs gains by the plan's
 * own measure, one with less loses, and either is said. A park they skip, or
 * one closed that day, is never said.
 */
export function recommendHops(input: { days: readonly { dayId: Id; date: CivilDate; from: TripPark; parks: readonly ParkOnDay[]; held?: boolean }[]; visited: ReadonlySet<TripPark>; priorities: ParkPriorities; weatherAt?: WeatherLookup }): Map<Id, HopAdvice> {
  const { visited, priorities, weatherAt = () => null } = input
  const options = input.days.flatMap((day) => {
    const from = day.parks.find((p) => p.park === day.from)
    if (!from) return []
    const others = day.parks.filter((p) => p.park !== from.park && p.open && priorities[p.park] !== 'skip')
    return [{ day, from, to: others.map((p) => ({ dayId: day.dayId, from: from.park, park: p.park, ...hopGain(from, p, day.held === true, (places) => weatherAt(day.date, p.park, places)) })) }]
  })
  const out = new Map<Id, HopAdvice>()

  const without = options.flatMap((o) => o.to).filter((h) => !visited.has(h.park))
  const must = (h: { park: ThemePark }) => (priorities[h.park] === 'must_do' ? 0 : 1)
  const placed = new Set<ThemePark>()
  for (const h of [...without].sort((a, b) => must(a) - must(b) || b.gain - a.gain)) {
    if (out.has(h.dayId) || placed.has(h.park)) continue
    placed.add(h.park)
    const no = must(h) === 0 ? "it's a must do with no day of its own" : "you'd like it and it has no day of its own"
    out.set(h.dayId, { ...hopTo(h, h.from), why: [no, ...h.reasons].join(', ') })
  }

  for (const { day, from, to } of options) {
    if (out.has(day.dayId)) continue
    const best = to.filter((h) => h.worth).reduce<(typeof to)[number] | null>((a, h) => (a === null || h.gain > a.gain ? h : a), null)
    const known = to.some((h) => h.known)
    out.set(day.dayId, best ? { ...hopTo(best, from.park), why: best.reasons.join(', ') } : known ? { park: null, when: 'then', answer: "I'd stay put", why: `nowhere else opens enough earlier or closes enough later than ${PARK_LABELS[from.park]}, or is enough quieter, to be worth the trip` } : { park: null, when: 'then', answer: "It's too soon to say", why: 'there are no hours or crowds for that day yet' })
  }
  return out
}

interface HopGain {
  when: HopAdvice['when']
  gain: number
  reasons: string[]
  worth: boolean
  known: boolean
}

/** What a second park gives a day: which of the two to start at; hours they would not have had and levels of quiet, one for one, to choose between parks; the reasons; and whether they are enough by themselves. */
function hopGain(own: ParkOnDay, other: ParkOnDay, held: boolean, weatherThere: (places: readonly TripPark[]) => WeatherAtPark | null): HopGain {
  const later = own.hours && other.hours ? minutesOf(other.hours.closes) - minutesOf(own.hours.closes) : null
  const sooner = own.hours && other.hours ? minutesOf(own.hours.opens) - minutesOf(other.hours.opens) : null
  const when = later !== null && sooner !== null && (later < 0 || (later === 0 && sooner > 0)) ? 'first' : 'then'
  const more = when === 'first' ? sooner : later
  const quieter = own.busyness !== null && other.busyness !== null ? own.busyness - other.busyness : null
  const crowd = `at ${other.busyness} against ${own.busyness}${other.source === 'last_year' ? ', going by last year' : ''}`
  const reasons: string[] = []
  const hours = more !== null && more >= HOP_LATER_MINUTES
  if (hours && other.hours && own.hours) reasons.push(when === 'first' ? `it opens at ${hourWords(other.hours.opens)}, before ${PARK_LABELS[own.park]} does at ${hourWords(own.hours.opens)}` : `it's open till ${hourWords(other.hours.closes)}, after ${PARK_LABELS[own.park]} closes at ${hourWords(own.hours.closes)}`)
  const there = weatherThere(when === 'first' ? [other.park, own.park] : [own.park, other.park])
  const chance = there?.precipChance ?? 0
  const drier = chance >= RAIN_THRESHOLD_PERCENT ? (PARK_COVER[other.park] - PARK_COVER[own.park]) * RAIN_WEIGHT : 0
  const calmer = quieter !== null && quieter > 0 && quieter + drier >= HOP_QUIETER_LEVELS
  if (calmer) reasons.push(`it's quieter, ${crowd}`)
  else if (hours && quieter !== null && quieter <= -HOP_QUIETER_LEVELS) reasons.push(`though it's busier that day, ${crowd}`)
  if (when === 'first' && own.hours && other.hours && later !== null && later <= -HOP_LATER_MINUTES) reasons.push(`and ${PARK_LABELS[own.park]} stays open till ${hourWords(own.hours.closes)}`)
  if (there && drier !== 0) reasons.push(`${drier > 0 ? '' : 'though '}rain is ${chance}% ${there.over === 'park_hours' ? `from ${hourWords(there.from)} to ${hourWords(there.to)}` : 'that day'} and it has ${drier > 0 ? 'more' : 'less'} under cover`)
  if (when === 'first' && held) reasons.push('if your Lightning Lane times leave the morning free')
  return { when, gain: Math.max(more ?? 0, 0) / 60 + (quieter ?? 0) + drier, reasons, worth: hours || calmer, known: later !== null || quieter !== null }
}

// ---------------------------------------------------------------- around your picks

export interface OnMyOwnDay extends Pick<ParkDayAssignment, 'dayId' | 'date' | 'park' | 'reasons'> {
  /** What the person picked for the day, in words; null while they have not. */
  yours: string | null
  /** The picked day is held: by a person's lock, or by a booked Lightning Lane. */
  held: ParkDayComparison['held']
  /**
   * The sign beside the day. same: they picked the park Ballast would, a hop besides or not.
   * consider: they picked something else and can still change it. Null means neither: no pick
   * yet, or a different one that is locked in, held by a Lightning Lane, a travel day or gone.
   */
  sign: 'same' | 'consider' | null
  /** With Park Hopper: where else Ballast would go; null without it, and on a day that is not at a Disney park. */
  hop: HopAdvice | null
}

export interface DayAdvice {
  /** This day is left over, and yet better for a park than the day they picked for it: what Ballast would move here. */
  better: ParkMove | null
  /** Why this day's advice is not what Ballast would do on its own; null when it is. */
  differs: string | null
  /** Two picked days better the other way round, when this is one of them. */
  swap: ParkSwap | null
  /** With Park Hopper: where else to go besides the park picked or proposed; null once the day has a second park or is locked in. */
  hop: HopAdvice | null
}

export interface ParkAdvice {
  hopper: TripHopper
  onMyOwn: OnMyOwnDay[]
  /** Days still to come that a person picked or a Lightning Lane holds. */
  picked: number
  /** Picked days that may be better swapped. */
  swaps: ParkSwap[]
  /** Whether any two picked days could be compared at all. */
  swapsCompared: boolean
  /** By day id; read through adviceOn. */
  days: Record<Id, DayAdvice>
}

/** What there is to say about one day; nothing on a day the advice does not cover. */
export const adviceOn = (advice: ParkAdvice, dayId: Id): DayAdvice => advice.days[dayId] ?? { better: null, swap: null, differs: null, hop: null }

/** At least this many levels quieter before a leftover day is said to beat the day picked. */
export const BETTER_DAY_LEVELS = 2

/** A park moved onto a day left without one, off the day a person picked for it. */
export interface ParkMove {
  park: TicketedPark
  fromDayId: Id
  from: CivilDate
  why: string
}

/**
 * Days left without a park that beat a day somebody picked: which park to move
 * there. Biggest gain first, each picked day and each leftover day once. A
 * locked day never moves, a day wet while that park is open is no gain, anything booked against it is
 * said, and levels from two sources are never compared.
 */
function betterThanPicked(comparison: readonly ParkDayComparison[], picks: readonly ParkDayComparison[], input: Pick<ParkDayPlanInput, 'reservations' | 'stays'>): Map<Id, ParkMove> {
  const wet = (on: ParkOnDay<TicketedPark>) => (on.weather?.precipChance ?? 0) >= RAIN_THRESHOLD_PERCENT
  const left = comparison.filter((d) => d.state === 'open' && d.proposed !== null && isDayOff(d.proposed.park))
  const gains = left.flatMap((day) =>
    picks.flatMap((pick) =>
      factsOn(pick).flatMap((there) => {
        const here = factsOn(day).find((p) => p.park === there.park)
        if (!pick.places.includes(there.park) || !here?.open || here.busyness === null || there.busyness === null || here.source !== there.source || (wet(here) && !wet(there))) return []
        const by = there.busyness - here.busyness
        const move: ParkMove = { park: there.park, fromDayId: pick.dayId, from: pick.date, why: [`it's at ${here.busyness} for how busy here, against ${there.busyness} on ${dayName(pick.date)}`, ...catchesOf(pick, day, [there.park], input)].join(', ') }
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

/** Two picked days that may be better the other way round. */
export interface ParkSwap {
  days: [SwapSide, SwapSide]
  /** Better by the plan's own reckoning, with nothing booked against it. Otherwise it is quieter with a catch, which `why` says. */
  worth: boolean
  why: string
}
export interface SwapSide {
  dayId: Id
  date: CivilDate
  /** What the day has now. */
  now: TripPark[]
  /** What it would have: the other day's. */
  then: TripPark[]
}

/** Picked days still to come that nobody has locked in: only these are moved or swapped. */
const signOf = (park: TripPark, pick: ParkDayComparison | undefined, changeable: ReadonlySet<string>): OnMyOwnDay['sign'] => {
  if (!pick) return null
  if (pick.places.includes(park)) return 'same'
  return changeable.has(pick.dayId) ? 'consider' : null
}

const freePicks = (picks: readonly ParkDayComparison[], today: CivilDate) => picks.filter((d) => d.state === 'yours' && d.held === null && d.current !== 'travel' && compareDates(d.date, today) >= 0)

const factsOn = (day: ParkDayComparison): ParkOnDay<TicketedPark>[] => [...day.parks, ...day.universal]

/** What stands against taking a day's plans to another date: a booking there that names the place, or a hotel at the other resort that night. */
function catchesOf(from: ParkDayComparison, to: ParkDayComparison, places: readonly TripPark[], input: Pick<ParkDayPlanInput, 'reservations' | 'stays'>): string[] {
  const reservations = input.reservations ?? []
  const booked = reservations.filter((r) => r.date === from.date && ((r.park !== null && places.includes(r.park)) || places.some((p) => p === ticketedPark(from.date, [r]))))
  const stay = stayOnNight(input.stays ?? [], to.date)
  const away = stay?.brand === 'universal' ? places.some((p) => isThemePark(p) || p === 'disney_springs') : stay?.brand === 'disney' ? places.some((p) => isUniversalPark(p) || p === 'citywalk') : false
  return [...booked.map((r) => `though ${r.name} is booked for ${dayName(from.date)}`), ...(stay && away ? [`though you sleep at ${stay.name} on ${dayName(to.date)}`] : [])]
}

/** One "though", then "and" for each catch after it. */
const thoughOnce = (said: readonly string[]) => said.map((w, i) => (w.startsWith('though ') && said.slice(0, i).some((x) => x.startsWith('though ')) ? w.replace('though', 'and') : w))

const mean = (of: readonly number[]) => (of.length === 0 ? 0 : of.reduce((n, x) => n + x, 0) / of.length)

/**
 * Every pair of picked days, rest days and Universal days too, against the
 * same two the other way round. A day costs the average of its parks by the
 * plan's own fit (scoreParkDay: crowds, rain, heat and hours) and a day with no
 * park costs nothing, so only what changes counts. Better by
 * BETTER_DAY_LEVELS or more over both days with nothing booked against it is
 * worth doing; that much quieter with a catch is still said, catch and all.
 * Worth doing first, then the biggest gain, each day in one swap at most. A
 * crowd nobody knows, or two levels from different sources, is never compared.
 */
function swapsAmong(free: readonly ParkDayComparison[], input: ParkDayPlanInput): { swaps: ParkSwap[]; compared: boolean } {
  const weatherAt = weatherAtParks(input)
  const fit = (d: ParkDayComparison, on: ParkOnDay<TicketedPark>, places: readonly TripPark[]) =>
    scoreParkDay({ date: d.date, park: on.park, busyness: on.busyness, source: on.source, weather: weatherAt(d.date, on.park, places), hours: factsOn(d).flatMap((p) => (p.hours ? [p.hours] : [])) }).score
  /** What one day's parks gain on the other day; null when any cannot be compared. */
  const moved = (from: ParkDayComparison, to: ParkDayComparison) => {
    const parks = from.places.filter(isTicketed)
    const out = parks.flatMap((park) => {
      const was = factsOn(from).find((p) => p.park === park)
      const now = factsOn(to).find((p) => p.park === park)
      if (!was?.open || !now?.open || was.busyness === null || now.busyness === null || was.source !== now.source) return []
      const early = was.hours && now.hours && minutesOf(was.hours.closes) - minutesOf(now.hours.closes) >= HOP_LATER_MINUTES ? [`though ${PARK_LABELS[park]} would close at ${hourWords(now.hours.closes)}, not ${hourWords(was.hours.closes)}`] : []
      return [{ by: fit(from, was, from.places) - fit(to, now, from.places), quieter: was.busyness - now.busyness, crowd: `${PARK_LABELS[park]} goes from ${was.busyness} to ${now.busyness}`, early }]
    })
    return out.length === parks.length ? out : null
  }
  const exposed = (places: readonly TripPark[]) => mean(places.filter(isTicketed).map((p) => 1 - PARK_COVER[p]))
  const rain = (on: ParkDayComparison, other: ParkDayComparison) => {
    // The wettest any park either day has would be, over the hours there.
    const chance = Math.max(0, ...[on.places, other.places].flatMap((places) => places.filter(isTicketed).map((p) => weatherAt(on.date, p, places)?.precipChance ?? 0)))
    const change = exposed(other.places) - exposed(on.places)
    if (chance < RAIN_THRESHOLD_PERCENT || change === 0) return []
    return [change > 0 ? `though ${dayName(on.date)} has a ${chance}% chance of rain` : `${dayName(on.date)} has a ${chance}% chance of rain, which suits ${dayParksWords(other.places)} better`]
  }

  let compared = false
  const found = free.flatMap((a, i) =>
    free.slice(i + 1).flatMap((b) => {
      const there = moved(a, b)
      const here = moved(b, a)
      if (!there || !here || there.length + here.length === 0) return []
      compared = true
      const by = mean(there.map((m) => m.by)) + mean(here.map((m) => m.by))
      const quieter = mean(there.map((m) => m.quieter)) + mean(here.map((m) => m.quieter))
      if (Math.max(by, quieter) < BETTER_DAY_LEVELS || a.places.join() === b.places.join()) return []
      const all = [...there, ...here]
      const catches = [...catchesOf(a, b, a.places, input), ...catchesOf(b, a, b.places, input)]
      const swap: ParkSwap = {
        days: [
          { dayId: a.dayId, date: a.date, now: a.places, then: b.places },
          { dayId: b.dayId, date: b.date, now: b.places, then: a.places },
        ],
        worth: by >= BETTER_DAY_LEVELS && catches.length === 0,
        why: thoughOnce([`for how busy, ${all.map((m) => m.crowd).join(' and ')}`, ...rain(a, b), ...rain(b, a), ...all.flatMap((m) => m.early), ...catches]).join(', '),
      }
      return [{ by, swap }]
    }),
  )
  const used = new Set<Id>()
  const swaps = found
    .sort((a, b) => Number(b.swap.worth) - Number(a.swap.worth) || b.by - a.by)
    .flatMap(({ swap }) => {
      if (swap.days.some((d) => used.has(d.dayId))) return []
      for (const d of swap.days) used.add(d.dayId)
      return [swap]
    })
  return { swaps, compared }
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

  const free = freePicks(picks, input.today)
  const changeable = new Set(free.map((d) => d.dayId))
  const moves = betterThanPicked(comparison, free, input)
  // One piece of advice about a day at a time: a park already better moved to an open day is not also swapped.
  const moving = new Set([...moves.values()].map((m) => m.fromDayId))
  const { swaps, compared } = swapsAmong(free.filter((d) => !moving.has(d.dayId)), input)

  const weatherAt = weatherAtParks(input)
  // Hops on both plans: off the park each day starts at, picked or proposed.
  const facts = new Map(comparison.map((d) => [d.dayId, d.parks]))
  const has = hopper.who !== 'nobody'
  const ownHops = has ? recommendHops({ days: own.assignments.map((a) => ({ dayId: a.dayId, date: a.date, from: a.park, parks: facts.get(a.dayId) ?? [] })), visited: new Set(own.assignments.map((a) => a.park)), priorities, weatherAt }) : new Map<Id, HopAdvice>()
  const starts = comparison.flatMap((d) => {
    const from = pickOn.has(d.dayId) ? d.places[0] : d.proposed?.park
    return from === undefined || compareDates(d.date, input.today) < 0 || d.held === 'locked' || (pickOn.has(d.dayId) && d.places.length > 1) ? [] : [{ dayId: d.dayId, date: d.date, from, parks: d.parks, held: d.held !== null }]
  })
  const hops = has ? recommendHops({ days: starts, visited, priorities, weatherAt }) : new Map<Id, HopAdvice>()

  return {
    hopper,
    onMyOwn: own.assignments.map((a) => {
      const pick = pickOn.get(a.dayId)
      return { dayId: a.dayId, date: a.date, park: a.park, reasons: a.reasons, yours: pick ? dayParksWords(pick.places) : null, held: pick?.held ?? null, sign: signOf(a.park, pick, changeable), hop: ownHops.get(a.dayId) ?? null }
    }),
    picked: picks.filter((d) => compareDates(d.date, input.today) >= 0).length,
    swaps,
    swapsCompared: compared,
    days: Object.fromEntries(comparison.map((d) => [d.dayId, { better: moves.get(d.dayId) ?? null, swap: swaps.find((s) => s.days.some((x) => x.dayId === d.dayId)) ?? null, differs: differs(d), hop: hops.get(d.dayId) ?? null }])),
  }
}

/** Days with more than one park on a trip that has no Park Hopper any more. */
export function hopsWithoutHopper(days: readonly TripDay[], hopper: TripHopper): string[] {
  const hops = hopper.who === 'nobody' ? days.filter((d) => dayParks(d).length > 1) : []
  return hops.length === 0 ? [] : [`${hops.map((d) => dayName(d.date)).join(', ')} ${hops.length === 1 ? 'has' : 'have'} more than one park, but this trip doesn't have Park Hopper.`]
}
