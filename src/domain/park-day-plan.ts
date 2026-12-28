/**
 * Which park, which day (PRD §16, D32).
 *
 * Given a trip's days, the planner proposes a park for each day it is free
 * to plan, from what Ballast already knows per park and per day: how busy
 * (busynessFor, D28), the weather for the date (park_weather, blended by
 * horizon) and the park hours (park_hours). Nothing is fetched for this and
 * nothing is stored: the proposal is a derivation, shown beside the current
 * choice, and only "Use this plan" writes trip_days.park -- the ordinary
 * fact it already is.
 *
 * WHICH DAYS ARE PLANNED. A day a person set by hand (plan.parkChosen, set
 * when they pick a park, a rest day or a travel day on the form) is kept as
 * it is and the rest are planned around it; "Let the plan choose" clears
 * the flag. A day already gone is left alone. Of the days nobody chose, a
 * theme-park day and a rest day from the day cut (rest is what a new day
 * starts as until a park is picked) are open to the plan; a travel day, a
 * water-park day and "somewhere else" are never given a park, whoever set
 * them.
 *
 * WHAT IS BOOKED. A Lightning Lane reservation that names a theme park ties
 * the family to that park that day, so the day is locked to it: kept and
 * planned around like a hand pick, whoever set the day (lockedPark). With
 * reservations in several parks on one day (a hop) the day goes to each of
 * them (parksWithLanes) and counts as one park day.
 *
 * HOW MUCH EACH PARK MATTERS (ParkPriorities, per trip). "Skip" is never
 * proposed. "Must do" decides whether a park gets a day, never which: the
 * plan with the most days at must-do parks wins before the fit is looked
 * at, so with too few days they come first, and a second day at a park goes
 * to a must-do. With nothing said every park is "would like", and the plan
 * is the lowest fit alone.
 *
 * HOW MANY PARK DAYS (parkDays). With a number, the plan gives a park to
 * that many days, counting the ones chosen by hand or held by a Lightning
 * Lane, and the days that fit a park worst (busiest, wettest) are the ones
 * off. A wet day off is a rest day; the dry ones take turns, a rest day first
 * and then Disney Springs. With no number every open day gets a park.
 *
 * WHERE THE FAMILY SLEEPS (stays, once the trip is locked in). A day that
 * ends at a Universal hotel is planned at Universal, by the same score and
 * the same priorities, and takes none of the Disney park days. It is
 * CityWalk, which needs no ticket, when every Universal park is one to skip
 * or closed, or the best of them is packed (UNIVERSAL_PACKED_LEVEL) or has no
 * crowd level, and is not a must do. The plan says when a ticket is needed.
 *
 * UNIVERSAL TICKETS (ticketedPark). An experience or other booking that names
 * one of Universal's parks is a dated ticket: an open day with one is planned
 * there whatever the crowds, and a park with a ticket or a pick on one day is
 * never proposed for another.
 *
 * THE SCORE, lower is better, one function (scoreParkDay):
 *
 *   busyness level that day, 1 quiet to 10 packed (MISSING_BUSYNESS, the
 *     middle of the scale, when nothing is known -- said in the reasons)
 *   + (1 - PARK_COVER[park]) × RAIN_WEIGHT   when the chance of rain while
 *     that park is open (park-hours-weather.ts; the whole day's where no
 *     hourly forecast reaches) is at or above RAIN_THRESHOLD_PERCENT: a wet day sends the plan to the
 *     parks with the most under cover
 *   - HEAT_EARLY_BONUS                       when the high is at or above
 *     HEAT_THRESHOLD_F and this park opens earliest that day: a hot day
 *     sends the earliest start to the park that opens first
 *   - LATE_CLOSE_BONUS                       when the park closes at or
 *     after LATE_CLOSE_HOUR: a late close claims the evening
 *
 * A park whose hours say it is closed that day is unavailable. A park with
 * no hours row is not closed, only unknown: no bonus either way.
 *
 * THE ASSIGNMENT (planParkDays) is the set of parks with the lowest total
 * fit across the trip, under one constraint: each park not skipped is used
 * once before any repeats -- day by day, a park may be taken only while no
 * other park has been used less, counting the days a person chose too.
 * (A greedy pass, best pair first, was tried and rejected: it hands the dry
 * days out first and leaves a wet day whatever park is left.) A tie goes to
 * the earlier date, so the first day gets the quieter park. Every choice
 * carries its reasons in words.
 */

import { compareDates, type CivilDate } from './dates'
import { blendWeather, busynessFor, splitWeather, type BlendedWeather, type Busyness, type BusynessSource, type BusynessSources, type ParkHours, type ParkWeather } from './park-data'
import { hopLegs, weatherAtPark, type ParkHourlyWeather, type WeatherAtPark } from './park-hours-weather'
import { dayParks, isUniversalPark, needsPark, PARK_LABELS, shortDate, sortReservations, THEME_PARKS, TripPlanError, UNIVERSAL_PARKS, type TripDay, type TripPark, type TripReservation, type UniversalPark } from './trip-plan'
import { stayOnNight, type TripStay } from './trip-stay'
import type { Id } from './types'

// ---------------------------------------------------------------- constants

export type ThemePark = 'magic_kingdom' | 'epcot' | 'hollywood_studios' | 'animal_kingdom'

/** What the plan can propose for a day with no Disney park. */
export type DayOff = 'rest' | 'disney_springs' | 'citywalk'
export type TicketedPark = ThemePark | UniversalPark
export type PlannedPlace = TicketedPark | DayOff

export const isDayOff = (park: TripPark): park is DayOff => park === 'rest' || park === 'disney_springs' || park === 'citywalk'

export const isThemePark = (park: TripPark): park is ThemePark => THEME_PARKS.includes(park)

/** Anything the plan may write on a day. */
export const isPlannedPlace = (park: TripPark): park is PlannedPlace => isThemePark(park) || isUniversalPark(park) || isDayOff(park)

/** The share of a park a family can do under cover or indoors, 0 to 1. */
export const PARK_COVER: Record<TicketedPark, number> = {
  epcot: 0.6,
  hollywood_studios: 0.6,
  magic_kingdom: 0.4,
  animal_kingdom: 0.2,
  universal_studios: 0.6,
  islands_of_adventure: 0.4,
  epic_universe: 0.4,
}

/** A chance of rain at or above this counts as a wet day. */
export const RAIN_THRESHOLD_PERCENT = 50
/** What a wet day adds to a park with nothing under cover; a park fully under cover adds nothing. */
export const RAIN_WEIGHT = 3
/** A high at or above this counts as a hot day. */
export const HEAT_THRESHOLD_F = 92
/** What a hot day takes off the park that opens earliest. */
export const HEAT_EARLY_BONUS = 1
/** A close at or after this hour (24h) claims the evening. */
export const LATE_CLOSE_HOUR = 21
/** What a late close takes off. */
export const LATE_CLOSE_BONUS = 0.5
/** The level assumed when nothing is known: the middle of the 1-10 scale. */
export const MISSING_BUSYNESS = 5.5
/** At or above this a Universal park nobody called a must do gives way to CityWalk. */
export const UNIVERSAL_PACKED_LEVEL = 9

// ---------------------------------------------------------------- how much each park matters

export type ParkPriority = 'must_do' | 'would_like' | 'skip'

export const PARK_PRIORITIES: readonly ParkPriority[] = ['must_do', 'would_like', 'skip']

export const PARK_PRIORITY_WORDS: Record<ParkPriority, string> = { must_do: 'Must do', would_like: 'Would like', skip: 'Skip' }

export type ParkPriorities = Record<TicketedPark, ParkPriority>

/** Nothing said about a park means the family would like it. */
export const DEFAULT_PARK_PRIORITIES: ParkPriorities = { magic_kingdom: 'would_like', epcot: 'would_like', hollywood_studios: 'would_like', animal_kingdom: 'would_like', universal_studios: 'would_like', islands_of_adventure: 'would_like', epic_universe: 'would_like' }

/** The priorities a form sends, park by park. At least one Disney park has to be left to go to. Universal's are asked only on a trip that goes there; not asked, they stay as they were. */
export function parkPrioritiesFromFields(field: (park: TicketedPark) => string | null, before: ParkPriorities = DEFAULT_PARK_PRIORITIES): ParkPriorities {
  const out = { ...before }
  for (const park of [...PARK_LIST, ...UNIVERSAL_PARKS]) {
    const sent = field(park)
    if (sent === null && isUniversalPark(park)) continue
    const said = PARK_PRIORITIES.find((p) => p === sent)
    if (!said) throw new TripPlanError(`Say whether ${PARK_LABELS[park]} is a must do, one you would like, or one to skip.`)
    out[park] = said
  }
  validateParkPriorities(out)
  return out
}

/** The stored rows read back, a park with none being one they would like. */
export function parkPrioritiesFrom(rows: readonly { park: TripPark; priority: string }[]): ParkPriorities {
  const out = { ...DEFAULT_PARK_PRIORITIES }
  for (const r of rows) {
    const said = PARK_PRIORITIES.find((p) => p === r.priority)
    if (said && (isThemePark(r.park) || isUniversalPark(r.park))) out[r.park] = said
  }
  return out
}

export function validateParkPriorities(priorities: ParkPriorities): void {
  if (THEME_PARKS.filter(isThemePark).every((p) => priorities[p] === 'skip')) throw new TripPlanError('Leave at least one park to go to.')
}

// ---------------------------------------------------------------- what a Lightning Lane locks

/** The Disney parks a day has a Lightning Lane at, each once: it can have one at several. */
export function lanedParks(date: CivilDate, reservations: readonly TripReservation[]): ThemePark[] {
  return [...new Set(sortReservations(reservations.filter((r) => r.kind === 'lightning_lane' && r.date === date)).flatMap((r) => (r.park && isThemePark(r.park) ? [r.park] : [])))]
}

/**
 * Where a day goes once every park it has a Lightning Lane at is on it, or
 * null when they all are. Parks already there stay when they are the
 * person's own pick (`keep`) or another Lightning Lane is among them; else
 * the booking says where the day is. `left` is a park a changed booking has
 * just moved away from: it goes unless another booking is there.
 */
export function parksWithLanes(day: Pick<TripDay, 'park' | 'plan'>, laned: readonly ThemePark[], keep: boolean, left: TripPark | null = null): ThemePark[] | null {
  const now = dayParks(day)
  if (laned.every((p) => now.includes(p))) return null
  const stays = keep || now.some((p) => laned.some((l) => l === p))
  const kept = stays ? now.filter(isThemePark).filter((p) => p !== left || laned.includes(p)) : []
  return [...kept, ...laned.filter((p) => !kept.includes(p))]
}

/** The park a day is locked to by its Lightning Lane, or null when none is booked that names a theme park. */
export function lockedPark(day: Pick<TripDay, 'date' | 'park'> & { plan?: TripDay['plan'] }, reservations: readonly TripReservation[]): ThemePark | null {
  const parks = lanedParks(day.date, reservations)
  return parks.find((p) => dayParks(day).includes(p)) ?? parks[0] ?? null
}

/** The Universal park a day has tickets for: a booking there by its park, or by the park's own name in what was typed ("Epic Universe tickets"). A table is not a ticket. */
export function ticketedPark(date: CivilDate, reservations: readonly TripReservation[]): UniversalPark | null {
  const parks = sortReservations(reservations.filter((r) => r.date === date && (r.kind === 'experience' || r.kind === 'other'))).flatMap((r) =>
    UNIVERSAL_PARKS.filter((p) => r.park === p || r.name.toLowerCase().includes(PARK_LABELS[p].toLowerCase())),
  )
  return parks[0] ?? null
}

// ---------------------------------------------------------------- one park, one day

export interface ParkDayWeather {
  highF: number
  precipChance: number | null
  /** The hours it covers: the park's own while open, or the whole day, which is also what nothing said means. */
  over?: WeatherAtPark['over']
}

/** The weather a park is judged on that day: over its own open hours, or over its share of them on a day with more than one park. */
export type WeatherLookup = (date: CivilDate, park: TripPark, places?: readonly TripPark[]) => WeatherAtPark | null

/** Every park's weather on every date, from the facts the plan reads. */
export function weatherAtParks(input: Pick<ParkDayPlanInput, 'weather' | 'hourly' | 'hours'>): WeatherLookup {
  const split = splitWeather(input.weather)
  return (date, park, places = []) => {
    const hoursOf = (p: TripPark) => input.hours.find((h) => h.date === date && h.park === p && h.closes > h.opens) ?? null
    const during = places.length > 1 ? hopLegs(places.map(hoursOf))[places.indexOf(park)] : undefined
    return weatherAtPark({ date, day: blendWeather({ ...split, date }), hourly: input.hourly ?? [], hours: hoursOf(park), ...(during ? { during } : {}) })
  }
}

export interface ParkDayScore<P extends TicketedPark = ThemePark> {
  date: CivilDate
  park: P
  /** Closed that day, by its hours. */
  available: boolean
  /** Lower is better. */
  score: number
  reasons: string[]
  /** The level the score started from, or nothing when it was assumed. */
  busyness: number | null
  /** Where that level came from, so a guess is never shown as a forecast. */
  source: BusynessSource | null
}

/** "9 pm", "8:30 am", from "HH:MM". */
export function hourWords(time: string): string {
  const [h, m] = time.split(':').map(Number) as [number, number]
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`
}

const hourOf = (time: string): number => Number(time.slice(0, 2))

function coverWords(cover: number): string {
  if (cover >= 0.5) return 'mostly under cover'
  if (cover >= 0.35) return 'some cover'
  return 'little cover'
}

const busyWords = (level: number, source: BusynessSource | null) => (source === 'last_year' ? `how busy ${level}, going by last year` : `how busy ${level}`)

/**
 * How well one park fits one day, by the formula at the top of the file.
 * `hours` is every park's hours that day, so the function can tell whether
 * this park opens earliest.
 */
export function scoreParkDay<P extends TicketedPark>(input: { date: CivilDate; park: P; busyness: number | null; source?: BusynessSource | null; weather: ParkDayWeather | null; hours: readonly ParkHours[] }): ParkDayScore<P> {
  const { date, park, busyness, weather, source = null } = input
  const today = input.hours.filter((h) => h.date === date && (isUniversalPark(park) ? isUniversalPark(h.park) : isThemePark(h.park)))
  const own = today.find((h) => h.park === park) ?? null
  const reasons: string[] = []

  if (own && own.closes <= own.opens) {
    return { date, park, available: false, score: Number.POSITIVE_INFINITY, reasons: ['closed that day'], busyness, source }
  }

  let score: number
  if (busyness === null) {
    score = MISSING_BUSYNESS
    reasons.push('no busyness data')
  } else {
    score = busyness
    reasons.push(busyWords(busyness, source))
  }

  if (weather && weather.precipChance !== null && weather.precipChance >= RAIN_THRESHOLD_PERCENT) {
    const cover = PARK_COVER[park]
    score += (1 - cover) * RAIN_WEIGHT
    reasons.push(`${weather.precipChance}% rain${weather.over === 'park_hours' ? " while it's open" : ''}, ${coverWords(cover)}`)
  }

  if (weather && weather.highF >= HEAT_THRESHOLD_F && own) {
    const earliest = today.reduce((best, h) => (h.opens < best ? h.opens : best), own.opens)
    if (own.opens <= earliest) {
      score -= HEAT_EARLY_BONUS
      reasons.push(`${weather.highF}°, opens earliest (${hourWords(own.opens)})`)
    }
  }

  if (own && hourOf(own.closes) >= LATE_CLOSE_HOUR) {
    score -= LATE_CLOSE_BONUS
    reasons.push(`open till ${hourWords(own.closes)}`)
  }

  return { date, park, available: true, score: Math.round(score * 100) / 100, reasons, busyness, source }
}

// ---------------------------------------------------------------- the whole trip

export interface ParkDayPlanInput {
  days: readonly TripDay[]
  busyness: BusynessSources
  weather: readonly ParkWeather[]
  /** The forecast hour by hour, for the dates it reaches; without it every park goes by the whole day. */
  hourly?: readonly ParkHourlyWeather[]
  hours: readonly ParkHours[]
  today: CivilDate
  /** How much each park matters; every park "would like" when left out. */
  priorities?: ParkPriorities
  /** What is booked, so a day with a Lightning Lane is kept at its park. */
  reservations?: readonly TripReservation[]
  /** Days wanted in a Disney park, the chosen and held ones counted; null or absent gives every open day a park. */
  parkDays?: number | null
  /** The hotels booked, so a night at Universal is planned as one. */
  stays?: readonly TripStay[]
}

export interface ParkDayAssignment {
  dayId: Id
  date: CivilDate
  park: PlannedPlace
  /** What the day is now, before the plan is used. */
  current: TripPark
  /** Using the plan would change the day. */
  changes: boolean
  /** Lower is better; "fit" on screen, never "score". Null on a day off. */
  score: number | null
  reasons: string[]
  /** How busy that park is that day, or nothing known. */
  busyness: number | null
}

export interface ParkDayPlan {
  /** One per day the plan chose, in date order. */
  assignments: ParkDayAssignment[]
  /** Days a person chose by hand, kept as they are and planned around. */
  unchanged: { dayId: Id; date: CivilDate; park: TripPark }[]
  /** Days a Lightning Lane holds at its park, planned around. */
  locked: { dayId: Id; date: CivilDate; park: ThemePark }[]
  /** Days open to the plan that no park could take (every park closed). */
  unplanned: { dayId: Id; date: CivilDate; reason: string }[]
  /** Dates the plan had to do without. */
  missing: { busyness: CivilDate[]; weather: CivilDate[]; hours: CivilDate[] }
  summary: string
}

/** Whether the plan may set this day's park. */
export function dayIsOpenToPlan(day: Pick<TripDay, 'date' | 'park' | 'plan'>, today: CivilDate): boolean {
  if (day.plan.parkChosen) return false
  if (compareDates(day.date, today) < 0) return false
  return isPlannedPlace(day.park)
}

const levelOf = (busy: Busyness | null) => ({ busyness: busy?.level ?? null, source: busy?.source ?? null })

/** What both the plan and the comparison start from: the days sorted into kinds, and every open day's score at every park. */
function layOut(input: ParkDayPlanInput) {
  const priorities = input.priorities ?? DEFAULT_PARK_PRIORITIES
  const parks = PARK_LIST.filter((p) => priorities[p] !== 'skip')
  const days = [...input.days].sort((a, b) => compareDates(a.date, b.date))
  const split = splitWeather(input.weather)
  const uses = new Map<ThemePark, number>(PARK_LIST.map((p) => [p, 0]))
  /** Park days already spoken for: a day with two parks is one of them. */
  let fixed = 0
  const use = (parks: readonly TripPark[]) => {
    const disney = parks.filter(isThemePark)
    for (const park of disney) uses.set(park, (uses.get(park) ?? 0) + 1)
    if (disney.length > 0) fixed += 1
  }
  const unchanged: ParkDayPlan['unchanged'] = []
  const locked: ParkDayPlan['locked'] = []
  const open: TripDay[] = []
  for (const day of days) {
    const lock = lockedPark(day, input.reservations ?? [])
    if (lock) {
      locked.push({ dayId: day.id, date: day.date, park: lock })
      use(dayParks(day).includes(lock) ? dayParks(day) : [lock])
    } else if (dayIsOpenToPlan(day, input.today)) open.push(day)
    else {
      if (day.plan.parkChosen) unchanged.push({ dayId: day.id, date: day.date, park: day.park })
      use(dayParks(day))
    }
  }

  const weatherOf = (date: CivilDate) => blendWeather({ ...split, date })
  const hoursOf = (date: CivilDate) => input.hours.filter((h) => h.date === date)
  const weatherAt = weatherAtParks(input)
  const scoreAll = <P extends TicketedPark>(list: readonly P[], date: CivilDate): Map<P, ParkDayScore<P>> => {
    const hours = hoursOf(date)
    return new Map(list.map((park) => [park, scoreParkDay({ date, park, ...levelOf(busynessFor({ ...input.busyness, date, park })), weather: weatherAt(date, park), hours })]))
  }
  const scoresOn = (date: CivilDate) => scoreAll(PARK_LIST, date)
  const universalOn = (date: CivilDate) => scoreAll(UNIVERSAL_PARKS, date)
  const scores = new Map<Id, ReadonlyMap<ThemePark, ParkDayScore>>(open.map((day) => [day.id, scoresOn(day.date)]))

  // A day no park can take is set aside before the choosing.
  const unplanned: ParkDayPlan['unplanned'] = []
  const atUniversal = (day: TripDay) => stayOnNight(input.stays ?? [], day.date)?.brand === 'universal' || ticketedPark(day.date, input.reservations ?? []) !== null
  const plannable = open.filter((day) => {
    if (atUniversal(day)) return false
    const byPark = scores.get(day.id)!
    if (parks.some((p) => byPark.get(p)!.available)) return true
    const reason = PARK_LIST.some((p) => byPark.get(p)!.available) ? 'every park you want is closed that day' : 'every park is closed that day'
    unplanned.push({ dayId: day.id, date: day.date, reason })
    return false
  })
  /** How many of the plannable days get a park. */
  const parkCount = input.parkDays === null || input.parkDays === undefined ? plannable.length : Math.min(plannable.length, Math.max(0, input.parkDays - fixed))
  return { priorities, parks, days, uses, unchanged, locked, open, scores, scoresOn, universalOn, weatherOf, weatherAt, hoursOf, unplanned, plannable, parkCount, universal: open.filter(atUniversal) }
}

type Proposal = Pick<ParkDayAssignment, 'park' | 'score' | 'reasons' | 'busyness'>

/**
 * The days that end at a Universal hotel: its own parks, chosen by the same
 * rules as Disney's, and CityWalk where no park is wanted or open, or where
 * the one chosen is packed and not a must do.
 */
function planUniversalDays(input: ParkDayPlanInput, laid: ReturnType<typeof layOut>): Map<Id, Proposal> {
  const reservations = input.reservations ?? []
  /** The day each of Universal's parks already has, by a pick or by its tickets. */
  const taken = new Map<UniversalPark, CivilDate>()
  for (const day of laid.days) {
    const ticket = ticketedPark(day.date, reservations)
    for (const park of [...(laid.universal.includes(day) ? [] : dayParks(day)), ...(ticket ? [ticket] : [])]) if (isUniversalPark(park) && !taken.has(park)) taken.set(park, day.date)
  }
  const wanted = UNIVERSAL_PARKS.filter((p) => laid.priorities[p] !== 'skip')
  const parks = wanted.filter((p) => !taken.has(p))
  const scores = new Map(laid.universal.map((day) => [day.id, laid.universalOn(day.date)]))
  const ticketed = new Map(
    laid.universal.flatMap((day) => {
      const park = ticketedPark(day.date, reservations)
      return park ? [[day.id, park] as const] : []
    }),
  )
  const days = laid.universal.filter((day) => !ticketed.has(day.id) && parks.some((p) => scores.get(day.id)!.get(p)!.available))
  const chosen = chooseParks<UniversalPark>({ days, scores, fixedUses: new Map(), parks, priorities: laid.priorities, parkCount: days.length })?.parks ?? []

  return new Map(
    laid.universal.map((day): [Id, Proposal] => {
      const ticket = ticketed.get(day.id)
      if (ticket) {
        const there = scores.get(day.id)!.get(ticket)!
        return [day.id, { park: ticket, score: there.score, reasons: ['your tickets are booked for that day', ...there.reasons], busyness: there.busyness }]
      }
      const sleeping = `you sleep at ${stayOnNight(input.stays ?? [], day.date)!.name}`
      const park = chosen[days.indexOf(day)]
      const best = park ? scores.get(day.id)!.get(park)! : null
      const go = best !== null && (laid.priorities[best.park] === 'must_do' || (best.busyness !== null && best.busyness < UNIVERSAL_PACKED_LEVEL))
      if (best && go) return [day.id, { park: best.park, score: best.score, reasons: [...best.reasons, sleeping, 'needs a Universal ticket'], busyness: best.busyness }]
      const already = parks.length > 0 ? [] : wanted.map((p) => `you have ${PARK_LABELS[p]} on ${shortDate(taken.get(p)!)}`)
      const why = !best ? already : best.busyness === null ? ["no crowd level for Universal's parks yet"] : [`${PARK_LABELS[best.park]}, the best of Universal's parks, is packed: ${busyWords(best.busyness, best.source)}`]
      return [day.id, { park: 'citywalk', score: null, reasons: [...why, sleeping, 'no ticket needed'], busyness: null }]
    }),
  )
}

/** What a day with no Disney park is proposed as, and why. */
function planDaysOff(off: readonly TripDay[], laid: ReturnType<typeof layOut>, parkDays: number): Map<Id, { park: DayOff; reasons: string[] }> {
  const out = new Map<Id, { park: DayOff; reasons: string[] }>()
  let next: DayOff = 'rest'
  for (const day of off) {
    // The driest any of the parks would be: a day is left off as wet only when every park is.
    const chances = [...laid.scores.get(day.id)!.values()].flatMap((s) => (s.available ? [laid.weatherAt(day.date, s.park)?.precipChance ?? null] : []))
    const rain = chances.reduce<number | null>((least, c) => (c === null ? least : least === null ? c : Math.min(least, c)), null)
    const wet = rain !== null && rain >= RAIN_THRESHOLD_PERCENT
    const levels = [...laid.scores.get(day.id)!.values()].flatMap((s) => (s.available && s.busyness !== null ? [s.busyness] : []))
    // Why it is left over, and nothing about how good it is: picks can use up the park days whatever the crowds say.
    const reasons = [parkDays === 0 ? 'this trip has no Disney park days' : parkDays === 1 ? 'this trip has 1 Disney park day, and it is on another day' : `this trip has ${parkDays} Disney park days, all on other days`]
    if (levels.length > 0) reasons.push(`the quietest park is at ${Math.min(...levels)} that day`)
    if (wet) reasons.push(`${rain}% rain`)
    out.set(day.id, { park: wet ? 'rest' : next, reasons })
    if (!wet) next = next === 'rest' ? 'disney_springs' : 'rest'
  }
  return out
}

/** Whether using the plan would change a day: another place, or a rest day not settled on yet. */
const wouldChange = (day: Pick<TripDay, 'park' | 'plan'>, to: PlannedPlace): boolean => day.park !== to || (to === 'rest' && needsPark(day))

export function planParkDays(input: ParkDayPlanInput): ParkDayPlan {
  const laid = layOut(input)
  const { priorities, parks, uses, unchanged, locked, open, scores, weatherOf, hoursOf, unplanned, plannable, parkCount, universal } = laid

  const missing: ParkDayPlan['missing'] = { busyness: [], weather: [], hours: [] }
  const quietest = new Map<Id, number | null>()
  for (const day of open.filter((d) => !universal.includes(d))) {
    if (!weatherOf(day.date)) missing.weather.push(day.date)
    if (hoursOf(day.date).length === 0) missing.hours.push(day.date)
    const levels = [...scores.get(day.id)!.values()].map((s) => s.busyness).filter((l): l is number => l !== null)
    if (levels.length === 0) missing.busyness.push(day.date)
    quietest.set(day.id, levels.length === 0 ? null : Math.min(...levels))
  }

  const chosen = chooseParks({ days: plannable, scores, fixedUses: uses, parks, priorities, parkCount })?.parks ?? []
  const daysOff = planDaysOff(plannable.filter((_, i) => !chosen[i]), laid, input.parkDays ?? plannable.length)
  const atUniversal = planUniversalDays(input, laid)
  const assignments: ParkDayAssignment[] = [...plannable, ...universal].map((day, i) => {
    const there = atUniversal.get(day.id)
    if (there) return { dayId: day.id, date: day.date, current: day.park, changes: wouldChange(day, there.park), ...there }
    const off = daysOff.get(day.id)
    if (off) return { dayId: day.id, date: day.date, park: off.park, current: day.park, changes: wouldChange(day, off.park), score: null, reasons: off.reasons, busyness: null }
    const best = scores.get(day.id)!.get(chosen[i]!)!
    const least = quietest.get(day.id) ?? null
    const reasons = best.reasons.map((r) => (best.busyness !== null && best.busyness === least && r === busyWords(best.busyness, best.source) ? `quietest that day (${best.busyness}${best.source === 'last_year' ? ', going by last year' : ''})` : r))
    return { dayId: day.id, date: day.date, park: best.park, current: day.park, changes: wouldChange(day, best.park), score: best.score, reasons, busyness: best.busyness }
  })
  assignments.sort((a, b) => compareDates(a.date, b.date))

  const n = assignments.length
  const parts: string[] = []
  parts.push(n === 0 ? 'No days for the plan to choose' : `${n} ${n === 1 ? 'day' : 'days'} planned: ${assignments.map((a) => PARK_LABELS[a.park]).join(', ')}`)
  if (unchanged.length > 0) parts.push(`${unchanged.length} ${unchanged.length === 1 ? 'day is' : 'days are'} your pick`)
  if (locked.length > 0) parts.push(`${locked.length} ${locked.length === 1 ? 'day is' : 'days are'} held by a Lightning Lane`)
  if (unplanned.length > 0) parts.push(`${unplanned.length} ${unplanned.length === 1 ? 'day has' : 'days have'} no park open`)
  return { assignments, unchanged, locked, unplanned, missing, summary: parts.join(' · ') }
}

// ---------------------------------------------------------------- the choosing

const PARK_LIST: readonly ThemePark[] = THEME_PARKS.filter(isThemePark)

/** Lexicographic order on two sequences of busyness levels: the earlier day's quieter park wins. */
function quieterFirst(a: readonly (number | null)[], b: readonly (number | null)[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i] ?? MISSING_BUSYNESS
    const y = b[i] ?? MISSING_BUSYNESS
    if (x !== y) return x - y
  }
  return a.length - b.length
}

interface Choosing<P extends TicketedPark> {
  days: readonly TripDay[]
  scores: ReadonlyMap<Id, ReadonlyMap<P, ParkDayScore<P>>>
  fixedUses: ReadonlyMap<P, number>
  /** The parks not skipped. */
  parks: readonly P[]
  priorities: ParkPriorities
  /** How many of the days get a park; the rest are off. */
  parkCount: number
  /** One day held at one park, to see what the best plan around it is. */
  pin?: { dayId: Id; park: P }
}

interface Chosen<P extends TicketedPark = ThemePark> {
  /** Days at must-do parks: more wins before the fit is looked at. */
  mustDays: number
  cost: number
  levels: (number | null)[]
  /** Null on a day off. */
  parks: (P | null)[]
}

const EVEN = 1e-9

function better<P extends TicketedPark>(a: Chosen<P>, b: Chosen<P>): boolean {
  if (a.mustDays !== b.mustDays) return a.mustDays > b.mustDays
  if (Math.abs(a.cost - b.cost) >= EVEN) return a.cost < b.cost
  return quieterFirst(a.levels, b.levels) < 0
}

/**
 * The parks for the days open to the plan, in the days' order: the most days
 * at must-do parks, then the lowest total fit across the trip, under the
 * rule that each park is used once before any repeats -- on each day, in
 * date order, only a park used no more often than every other (the
 * hand-chosen and locked days counted) may be taken; when every such park is
 * closed that day, any open park may. Among equal totals the plan whose
 * earlier days are quieter wins. Null when a pinned day cannot have its park
 * under that rule.
 *
 * A dynamic programme over the days with the use counts as the state: at
 * most (days/4 + 2)^4 states, so a fortnight is a few thousand steps.
 */
function chooseParks<P extends TicketedPark>({ days, scores, fixedUses, parks, priorities, parkCount, pin }: Choosing<P>): Chosen<P> | null {
  const memo = new Map<string, Chosen<P> | null>()
  const fixed = parks.reduce((n, p) => n + (fixedUses.get(p) ?? 0), 0)
  const solve = (i: number, counts: readonly number[]): Chosen<P> | null => {
    // The park days still to hand out have to fit the days still to come exactly.
    const left = parkCount - (counts.reduce((a, b) => a + b, 0) - fixed)
    if (left < 0 || left > days.length - i) return null
    if (i === days.length) return { mustDays: 0, cost: 0, levels: [], parks: [] }
    const key = `${i}:${counts.join(',')}`
    const known = memo.get(key)
    if (known !== undefined) return known
    const day = days[i]!
    const byPark = scores.get(day.id)!
    const open = parks.map((park, k) => ({ park, k, s: byPark.get(park)! })).filter(({ s }) => s.available)
    const fewest = Math.min(...counts)
    const leastUsed = open.filter(({ k }) => counts[k] === fewest)
    let best: Chosen<P> | null = null
    for (const { park, k, s } of leastUsed.length > 0 ? leastUsed : open) {
      if (pin && pin.dayId === day.id && pin.park !== park) continue
      const rest = solve(
        i + 1,
        counts.map((c, j) => (j === k ? c + 1 : c)),
      )
      if (!rest) continue
      const cand: Chosen<P> = {
        mustDays: rest.mustDays + (priorities[park] === 'must_do' ? 1 : 0),
        cost: s.score + rest.cost,
        levels: [s.busyness, ...rest.levels],
        parks: [park, ...rest.parks],
      }
      if (!best || better(cand, best)) best = cand
    }
    if (!(pin && pin.dayId === day.id)) {
      const rest = solve(i + 1, counts)
      if (rest) {
        const off: Chosen<P> = { mustDays: rest.mustDays, cost: rest.cost, levels: [null, ...rest.levels], parks: [null, ...rest.parks] }
        if (!best || better(off, best)) best = off
      }
    }
    memo.set(key, best)
    return best
  }
  return solve(
    0,
    parks.map((p) => fixedUses.get(p) ?? 0),
  )
}

// ---------------------------------------------------------------- every park, every day

/** What a park on a day would mean for the trip, against the plan. */
export type VersusPlan =
  | { kind: 'plan' }
  /** The best trip with this park on this day: how much more fit it costs, the other days that move, and any must-do left without a day. */
  | { kind: 'other'; worseBy: number; moves: { date: CivilDate; to: ThemePark | 'day_off' }[]; losesMustDo: ThemePark[] }
  /** It would come round again before every other park has had a day. */
  | { kind: 'repeat' }
  /** Every park day asked for is already chosen by hand or held. */
  | { kind: 'enough' }
  | { kind: 'skipped' }
  | { kind: 'closed' }

export interface ParkOnDay<P extends TicketedPark = ThemePark> {
  park: P
  busyness: number | null
  source: BusynessSource | null
  /** That park's hours that day, or nothing known. */
  hours: ParkHours | null
  /** False when its hours say it is closed that day. */
  open: boolean
  /** The weather this park is judged on: over the hours it is open, or on a day with several parks the hours there; `over` says when only the whole day is known. */
  weather: WeatherAtPark | null
  /** Null on a day the plan does not choose, and where there is nothing to weigh. */
  versus: VersusPlan | null
}

export interface ParkDayComparison {
  dayId: Id
  date: CivilDate
  /** What the day is now. */
  current: TripPark
  /** Everywhere it goes now, in order: more than one with Park Hopper. */
  places: TripPark[]
  /** Neither a person nor the plan has said what the day is for. */
  undecided: boolean
  /** locked: held by a Lightning Lane. yours: picked by hand. open: the plan's to choose. off: a travel day and the like, or a day gone. */
  state: 'locked' | 'yours' | 'open' | 'off'
  /** Why the day stays as it is: a booked Lightning Lane, or a person locked it in; null when it is free to change. */
  held: 'lightning_lane' | 'locked' | null
  /** The park the day is held at, or the one the plan proposes. */
  park: ThemePark | null
  /** What the plan proposes for the day, a day off included, and why; null on a day it does not choose. */
  proposed: Pick<ParkDayAssignment, 'park' | 'reasons' | 'changes'> | null
  weather: BlendedWeather | null
  parks: ParkOnDay[]
  /** Universal's parks, the same facts as Disney's. */
  universal: ParkOnDay<UniversalPark>[]
}

/**
 * Each day of the trip with every park side by side, Universal's too, and for a
 * day the plan may choose, what each other Disney park would cost: the whole trip is
 * chosen again with that day held there, so the figure counts what the
 * change pushes onto the other days.
 */
export function compareParkDays(input: ParkDayPlanInput): ParkDayComparison[] {
  const laid = layOut(input)
  const { priorities, parks, days, uses, locked, scores, scoresOn, weatherOf, weatherAt, hoursOf, plannable, parkCount } = laid
  const proposals = new Map(planParkDays(input).assignments.map((a) => [a.dayId, a]))
  const choosing = { days: plannable, scores, fixedUses: uses, parks, priorities, parkCount }
  const best = chooseParks(choosing)
  const indexOf = new Map(plannable.map((d, i) => [d.id, i]))

  const versus = (day: TripDay, park: ThemePark): VersusPlan => {
    if (!scores.get(day.id)?.get(park)?.available) return { kind: 'closed' }
    if (priorities[park] === 'skip') return { kind: 'skipped' }
    if (!best) return { kind: 'closed' }
    if (best.parks[indexOf.get(day.id)!] === park) return { kind: 'plan' }
    if (parkCount === 0) return { kind: 'enough' }
    const other = chooseParks({ ...choosing, pin: { dayId: day.id, park } })
    if (!other) return { kind: 'repeat' }
    const goes = (c: Chosen, p: ThemePark) => (uses.get(p) ?? 0) > 0 || c.parks.includes(p)
    return {
      kind: 'other',
      worseBy: Math.round((other.cost - best.cost) * 100) / 100,
      moves: plannable.flatMap((d, i) => (d.id !== day.id && other.parks[i] !== best.parks[i] ? [{ date: d.date, to: other.parks[i] ?? ('day_off' as const) }] : [])),
      losesMustDo: parks.filter((p) => priorities[p] === 'must_do' && goes(best, p) && !goes(other, p)),
    }
  }

  return days.map((day) => {
    const lock = locked.find((l) => l.dayId === day.id)
    const index = indexOf.get(day.id)
    const state = lock ? 'locked' : day.plan.parkChosen ? 'yours' : scores.has(day.id) ? 'open' : 'off'
    const byPark = scoresOn(day.date)
    const hours = hoursOf(day.date)
    return {
      dayId: day.id,
      date: day.date,
      current: day.park,
      places: dayParks(day),
      undecided: !lock && needsPark(day),
      state,
      held: lock ? 'lightning_lane' : day.plan.locked ? 'locked' : null,
      park: lock ? lock.park : index !== undefined ? (best?.parks[index] ?? null) : isThemePark(day.park) ? day.park : null,
      proposed: proposals.get(day.id) ?? null,
      weather: weatherOf(day.date),
      parks: PARK_LIST.map((park) => ({
        park,
        busyness: byPark.get(park)!.busyness,
        source: byPark.get(park)!.source,
        hours: hours.find((h) => h.park === park) ?? null,
        open: byPark.get(park)!.available,
        weather: weatherAt(day.date, park, dayParks(day).includes(park) ? dayParks(day) : []),
        versus: index === undefined ? null : versus(day, park),
      })),
      universal: UNIVERSAL_PARKS.map((park): ParkOnDay<UniversalPark> => {
        const there = laid.universalOn(day.date).get(park)!
        const planned = proposals.get(day.id)?.park === park
        return { park, busyness: there.busyness, source: there.source, hours: hours.find((h) => h.park === park) ?? null, open: there.available, weather: weatherAt(day.date, park), versus: planned ? { kind: 'plan' } : null }
      }),
    }
  })
}

/** What to say beside a park: its own weather, and whether that covers only part of its hours; null when closed, or when only the whole day is known. */
export function ownWeather(on: Pick<ParkOnDay<TicketedPark>, 'open' | 'hours' | 'weather'>): (Extract<WeatherAtPark, { over: 'park_hours' }> & { part: boolean }) | null {
  const { hours, weather } = on
  if (!on.open || !hours || !weather || weather.over === 'day') return null
  return { ...weather, part: weather.from !== hours.opens || weather.to !== hours.closes }
}

/** A cost in fit, which is counted in levels of busy, as a person would say it. */
export function worseWords(worseBy: number): string {
  if (worseBy < 0.25) return 'just as good'
  if (worseBy < 1.5) return 'a little worse'
  if (worseBy < 3) return 'worse'
  return 'much worse'
}

// ---------------------------------------------------------------- what "Use this plan" changes

export interface ParkDayChange {
  dayId: Id
  date: CivilDate
  from: TripPark
  to: PlannedPlace
}

/** The days "Use this plan" would set: each proposed park that differs from the day's park now. */
export function parkDayPlanDiff(current: readonly TripDay[], proposed: readonly Pick<ParkDayAssignment, 'dayId' | 'park'>[]): ParkDayChange[] {
  const byId = new Map(current.map((d) => [d.id, d]))
  const out: ParkDayChange[] = []
  for (const p of proposed) {
    const day = byId.get(p.dayId)
    if (!day || !wouldChange(day, p.park)) continue
    out.push({ dayId: day.id, date: day.date, from: day.park, to: p.park })
  }
  return out.sort((a, b) => compareDates(a.date, b.date))
}

/** True when two proposals set the same park on the same days: the check that nothing stale is applied. */
export function sameParkDayPlan(a: readonly Pick<ParkDayAssignment, 'dayId' | 'park'>[], b: readonly Pick<ParkDayAssignment, 'dayId' | 'park'>[]): boolean {
  if (a.length !== b.length) return false
  const key = (x: Pick<ParkDayAssignment, 'dayId' | 'park'>) => `${x.dayId}:${x.park}`
  const setB = new Set(b.map(key))
  return a.every((x) => setB.has(key(x)))
}
