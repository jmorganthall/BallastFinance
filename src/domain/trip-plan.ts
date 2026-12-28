/**
 * Planning a trip, not only pricing it (PRD §16, D22-D24).
 *
 * The money side lives in trip.ts and does not change. This module owns the
 * planning derivations: which day rows a trip's dates need, what to book and
 * when, how one candidate week compares with the next, what each day looks
 * like, and what a reservation costs. It also reads the three things the
 * server layer fetches for planning -- two crowd calendars and a geocoded
 * address -- so their formats are tested without a network, and a page that
 * changes shape breaks one parser here, not a screen.
 *
 * Every fact here is the module's own (trip_days, trip_reservations,
 * trip_tasks, crowd_levels). The core never reads them, and none of this
 * touches the weekly math.
 */

import { addDays, compareDates, minDate, type CivilDate } from './dates'
import type { Cents } from './money'
import type { Id } from './types'
import type { WayLodging } from './night-cost'
import { blendWeather, busynessFor, splitWeather, type BlendedWeather, type Busyness, type BusynessSources, type ParkWeather } from './park-data'
import {
  contingencyBasisPoints,
  defaultLines,
  isAddedLine,
  keepTypedLines,
  lineTotalCents,
  variantPrice,
  type DefaultLine,
  type DriveEstimate,
  type GasPrice,
  type ReferencePrice,
  type Trip,
  type TripDestination,
  type TripLine,
  type TripLineCategory,
  type TripVariant,
  type TripVehicle,
  type VariantPrice,
} from './trip'
import { firstDisneyCheckIn, type TripStay } from './trip-stay'

// ---------------------------------------------------------------- facts

export type TripPark =
  | 'magic_kingdom'
  | 'epcot'
  | 'hollywood_studios'
  | 'animal_kingdom'
  | 'universal_studios'
  | 'islands_of_adventure'
  | 'epic_universe'
  | 'water_park'
  | 'disney_springs'
  | 'citywalk'
  | 'other'
  | 'rest'
  | 'travel'

export const TRIP_PARKS: readonly TripPark[] = [
  'magic_kingdom',
  'epcot',
  'hollywood_studios',
  'animal_kingdom',
  'universal_studios',
  'islands_of_adventure',
  'epic_universe',
  'water_park',
  'disney_springs',
  'citywalk',
  'other',
  'rest',
  'travel',
]

/** The four parks a crowd calendar rates day by day. */
export const THEME_PARKS: readonly TripPark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom']

/** Universal's parks: a person can pick one, but the plan never proposes one and a Disney ticket never counts it. */
export type UniversalPark = 'universal_studios' | 'islands_of_adventure' | 'epic_universe'
export const UNIVERSAL_PARKS: readonly UniversalPark[] = ['universal_studios', 'islands_of_adventure', 'epic_universe']
export const isUniversalPark = (park: TripPark): park is UniversalPark => UNIVERSAL_PARKS.some((p) => p === park)

export const PARK_LABELS: Record<TripPark, string> = {
  magic_kingdom: 'Magic Kingdom',
  epcot: 'EPCOT',
  hollywood_studios: 'Hollywood Studios',
  animal_kingdom: 'Animal Kingdom',
  universal_studios: 'Universal Studios',
  islands_of_adventure: 'Islands of Adventure',
  epic_universe: 'Epic Universe',
  water_park: 'Water park',
  disney_springs: 'Disney Springs',
  citywalk: 'CityWalk',
  other: 'Somewhere else',
  rest: 'Rest day',
  travel: 'Travel day',
}

export interface DayPlanNotes {
  notes: string
  ropeDrop: boolean
  /** A person picked this day's park (or rest, or travel) by hand: the park plan keeps it and plans around it (D32). */
  parkChosen: boolean
  /** A person locked the day in: it keeps its parks until they unlock it, and nothing is suggested in its place. Absent means no. */
  locked?: boolean
  /** A rest day the park plan set: settled, and still the plan's to move. Absent means no. */
  restPlanned?: boolean
  /** With Park Hopper: the parks gone on to after the day's first, in order. Absent means none. Read through dayParks. */
  alsoParks?: readonly TripPark[]
}

export interface TripDay {
  id: Id
  tripId: Id
  date: CivilDate
  park: TripPark
  plan: DayPlanNotes
  sort: number
}

/** Everywhere a day goes, in order: its park, then any it goes on to with Park Hopper. */
export function dayParks(day: Pick<TripDay, 'park'> & { plan?: Pick<DayPlanNotes, 'alsoParks'> }): TripPark[] {
  return [day.park, ...(day.plan?.alsoParks ?? [])]
}

/** "Magic Kingdom, then EPCOT". */
export const dayParksWords = (parks: readonly TripPark[]): string => parks.map((p) => PARK_LABELS[p]).join(', then ')

export type ReservationKind = 'dining' | 'lightning_lane' | 'experience' | 'flight' | 'lodging' | 'transport' | 'other'

export const RESERVATION_KINDS: readonly ReservationKind[] = ['dining', 'lightning_lane', 'experience', 'flight', 'lodging', 'transport', 'other']

export const RESERVATION_KIND_LABELS: Record<ReservationKind, string> = {
  dining: 'Table',
  lightning_lane: 'Lightning Lane',
  experience: 'Experience',
  flight: 'Flight',
  lodging: 'Where we stay',
  transport: 'Ride',
  other: 'Other',
}

export interface TripReservation {
  id: Id
  tripId: Id
  date: CivilDate
  /** "HH:MM", or nothing for an all-day booking. */
  time: string | null
  kind: ReservationKind
  name: string
  park: TripPark | null
  confirmation: string | null
  party: number
  perPersonCents: Cents | null
  /** The part of the trip this cost is already counted in, so it is never added twice. */
  lineId: Id | null
  note: string | null
}

export type TaskKind = 'book' | 'pay' | 'buy' | 'pack' | 'do'

export const TASK_KINDS: readonly TaskKind[] = ['book', 'pay', 'buy', 'pack', 'do']

export const TASK_KIND_LABELS: Record<TaskKind, string> = {
  book: 'Book',
  pay: 'Pay',
  buy: 'Buy',
  pack: 'Pack',
  do: 'Do',
}

export interface TripTask {
  id: Id
  tripId: Id
  kind: TaskKind
  label: string
  dueOn: CivilDate
  doneOn: CivilDate | null
  link: string | null
  lineId: Id | null
  sort: number
  /** True while the timeline still owns it; false once a person has edited it. */
  generated: boolean
  /** A stable name for a timeline task, so rebuilding it finds the same row. */
  key: string | null
}

export type CrowdSourceKey = 'thrill_data' | 'undercover_tourist' | 'typed'

export interface CrowdLevel {
  destination: TripDestination
  date: CivilDate
  park: TripPark
  /** 1 quiet to 10 packed. */
  level: number
  source: CrowdSourceKey | string
  fetchedOn: CivilDate
}

/** A crowd level as a parser reads it, before the destination and date of fetch are added. */
export interface ParsedCrowdLevel {
  date: CivilDate
  park: TripPark
  level: number
}

export interface BlackoutRange {
  from: CivilDate
  to: CivilDate
  label: string
}

// ---------------------------------------------------------------- validation

export class TripPlanError extends Error {}

export const CROWD_STALE_AFTER_DAYS = 30

export function validateCrowdLevel(level: Pick<CrowdLevel, 'level' | 'park' | 'date' | 'source'>): void {
  if (!Number.isInteger(level.level) || level.level < 1 || level.level > 10) throw new TripPlanError('How busy is a whole number from 1 (quiet) to 10 (packed).')
  if (!TRIP_PARKS.includes(level.park)) throw new TripPlanError('That is not a park this planner knows.')
  if (!level.source.trim()) throw new TripPlanError('A crowd level needs to say where it came from.')
}

export function validateDayInputs(day: Pick<TripDay, 'park' | 'plan'>): void {
  if (!TRIP_PARKS.includes(day.park)) throw new TripPlanError('Pick a park, a rest day or a travel day.')
  if (typeof day.plan.notes !== 'string' || typeof day.plan.ropeDrop !== 'boolean' || typeof day.plan.parkChosen !== 'boolean') {
    throw new TripPlanError('The day plan is notes, a rope-drop choice and whether you picked the park yourself.')
  }
  const parks = dayParks(day)
  if (!parks.every((p) => TRIP_PARKS.includes(p)) || new Set(parks).size !== parks.length) throw new TripPlanError('Each park goes on a day once.')
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export function validateReservationInputs(r: Omit<TripReservation, 'id' | 'tripId'>): void {
  if (!r.name.trim()) throw new TripPlanError('A reservation needs a name, like "Chef Mickey\'s".')
  if (!RESERVATION_KINDS.includes(r.kind)) throw new TripPlanError('Say what kind of reservation this is.')
  if (r.time !== null && !TIME.test(r.time)) throw new TripPlanError('The time is hours and minutes, like 18:30.')
  if (r.park !== null && !TRIP_PARKS.includes(r.park)) throw new TripPlanError('That is not a park this planner knows.')
  if (!Number.isInteger(r.party) || r.party < 0) throw new TripPlanError('The party is a whole number of people.')
  if (r.perPersonCents !== null && (!Number.isInteger(r.perPersonCents) || r.perPersonCents < 0)) throw new TripPlanError('The cost per person is whole cents, zero or more.')
}

export function validateTaskInputs(t: Pick<TripTask, 'kind' | 'label' | 'dueOn' | 'link'>): void {
  if (!t.label.trim()) throw new TripPlanError('A to-do needs words.')
  if (!TASK_KINDS.includes(t.kind)) throw new TripPlanError('Say what kind of to-do this is.')
  if (t.link !== null && t.link !== '' && !/^https?:\/\//.test(t.link)) throw new TripPlanError('A link starts with http:// or https://.')
}

export function validateBlackoutDates(ranges: readonly BlackoutRange[]): void {
  for (const r of ranges) {
    if (!r.label.trim()) throw new TripPlanError('Every blocked-out stretch needs a name, like "School term".')
    if (compareDates(r.to, r.from) < 0) throw new TripPlanError(`"${r.label}" ends before it starts.`)
  }
}

export function validatePackTemplate(labels: readonly string[]): void {
  if (labels.some((l) => typeof l !== 'string' || !l.trim())) throw new TripPlanError('Every packing item needs words.')
}

// ---------------------------------------------------------------- the days

/** What a new day row starts as: the ends of the trip are travel days, the rest are rest days until a park is picked. */
export function defaultPark(trip: Pick<Trip, 'startDate' | 'endDate'>, date: CivilDate): TripPark {
  if (compareDates(trip.endDate, trip.startDate) === 0) return 'rest'
  return date === trip.startDate || date === trip.endDate ? 'travel' : 'rest'
}

export interface DayCut {
  /** Dates with no row yet, in order. */
  add: { date: CivilDate; park: TripPark; sort: number }[]
  /** Rows for dates the trip no longer covers. */
  remove: TripDay[]
  /** Rows kept, with the sort they should have now. */
  keep: { day: TripDay; sort: number }[]
}

/**
 * One row per date from the first day to the last. When the dates change,
 * the rows for dates that remain are kept -- a park picked for June 14th
 * is still picked -- and only the missing ones are added or the stray ones
 * removed.
 */
export function cutDays(trip: Pick<Trip, 'startDate' | 'endDate'>, existing: readonly TripDay[]): DayCut {
  const byDate = new Map(existing.map((d) => [d.date, d]))
  const add: DayCut['add'] = []
  const keep: DayCut['keep'] = []
  const wanted = new Set<CivilDate>()
  const count = Math.max(0, compareDates(trip.endDate, trip.startDate))
  for (let i = 0; i <= count; i += 1) {
    const date = addDays(trip.startDate, i)
    wanted.add(date)
    const have = byDate.get(date)
    if (have) keep.push({ day: have, sort: i })
    else add.push({ date, park: defaultPark(trip, date), sort: i })
  }
  const remove = existing.filter((d) => !wanted.has(d.date))
  return { add, remove, keep }
}

/**
 * What the ends of a trip become when it is locked in on new dates, for the days nobody
 * has settled: a day that was only a travel day because the trip started or
 * ended there is open again once it is inside the trip, and a day still open
 * that is now the first or last is a travel day.
 */
export function movedEnds(before: Pick<Trip, 'startDate' | 'endDate'>, after: Pick<Trip, 'startDate' | 'endDate'>, days: readonly TripDay[]): { day: TripDay; park: TripPark }[] {
  return days.flatMap((day): { day: TripDay; park: TripPark }[] => {
    const wasEnd = defaultPark(before, day.date) === 'travel' && (day.date === before.startDate || day.date === before.endDate)
    const isEnd = defaultPark(after, day.date) === 'travel'
    if (wasEnd && !isEnd && day.park === 'travel' && !day.plan.parkChosen) return [{ day, park: 'rest' }]
    if (!wasEnd && isEnd && needsPark(day)) return [{ day, park: 'travel' }]
    return []
  })
}

/**
 * How many park days the trip's days lay out (D70, proposed): a day with one
 * of the four parks, and a day still open to the park plan (a "rest" day
 * nobody picked by hand, which is what a park day from the day cut or from
 * "Plan this" starts as). A rest day or travel day a person picked, a water
 * park and "somewhere else" are not park-ticket days.
 */
export function laidOutParkDays(days: readonly Pick<TripDay, 'park' | 'plan'>[]): number {
  return days.filter(isParkDay).length
}

/** One such day: a theme park, or a day still open to the park plan. */
export function isParkDay(day: Pick<TripDay, 'park' | 'plan'>): boolean {
  return THEME_PARKS.includes(day.park) || needsPark(day)
}

/** A park day with no park yet: the "rest" a new day starts as, which neither a person nor the plan settled on. */
export function needsPark(day: Pick<TripDay, 'park' | 'plan'>): boolean {
  return day.park === 'rest' && !day.plan.parkChosen && !day.plan.restPlanned
}

// ---------------------------------------------------------------- what to book, and when

export interface GeneratedTask {
  key: string
  kind: TaskKind
  label: string
  dueOn: CivilDate
  /** The part of the trip the task pays for or books, so the engine can point it at a line. */
  category: TripLineCategory | null
}

export const DINING_WINDOW_DAYS = 60
export const LIGHTNING_LANE_RESORT_DAYS = 7
export const LIGHTNING_LANE_OTHER_DAYS = 3
export const RESORT_BALANCE_DAYS = 30
export const RENTAL_BALANCE_DAYS = 60
export const FLIGHTS_DAYS = 120
export const TICKETS_DAYS = 60
export const MEMORY_MAKER_DAYS = 3
/** How long before Lightning Lane booking opens the parks are asked to be settled. */
export const SETTLE_PARKS_LEAD_DAYS = 3

/** The to-do that asks for the parks to be settled; it is there exactly while one still needs a park. */
export const SETTLE_PARKS_KEY = 'settle_parks'

export const LIGHTNING_LANE_PASS_NAMES = { multi_pass: 'Lightning Lane Multi Pass', premier: 'Lightning Lane Premier Pass' } as const

/** What can be bought for a day. A day can hold several, each at its own park: Disney sells a Multi Pass at one and a Premier Pass at another (checked Dec 27, 2026). No mix is refused, because a person records what they bought. */
export const LIGHTNING_LANE_PURCHASES = { ...LIGHTNING_LANE_PASS_NAMES, single_pass: 'Lightning Lane Single Pass' } as const
export type LightningLanePurchase = keyof typeof LIGHTNING_LANE_PURCHASES

/** The name a purchase is kept under: the pass, and for a Single Pass its ride. */
export function purchaseName(pass: LightningLanePurchase, ride: string): string {
  const name = LIGHTNING_LANE_PURCHASES[pass]
  return pass === 'single_pass' && ride.trim() ? `${name}: ${ride.trim()}` : name
}

/** The same said beside a park, where "Lightning Lane" is already known. */
export const shortPassName = (name: string): string => name.replace(/^Lightning Lane (?=\S)/, '')

export interface LightningLaneWindow {
  opensOn: CivilDate
  /** 7 for a stay at a Disney resort (rented DVC points are one), 3 for everyone else. */
  daysBefore: number
  /** What the days are counted back from: the Disney hotel's check-in once the trip is locked in, the trip's first day standing in for it before that, or the first park day. */
  countedFrom: 'disney_check_in' | 'check_in' | 'first_park_day'
  pass: 'multi_pass' | 'premier'
}

/**
 * When Lightning Lane booking opens for this way of doing the trip, or null
 * when it buys none. Disney opens it at 7 AM Eastern: for a guest of a
 * Disney resort 7 days before check-in, for everyone else 3 days before the
 * first ticket day, and both for the whole stay (checked 2026-12-27). With
 * no days given, the trip's first day stands in for the first park day.
 */
export function lightningLaneWindow(trip: Pick<Trip, 'startDate'>, choices: TripVariant['choices'] | null, days: readonly TripDay[] = [], stays: readonly TripStay[] = []): LightningLaneWindow | null {
  if (!choices || choices.lightningLane === 'none') return null
  const pass = choices.lightningLane
  // Booked hotels outrank the way of doing it: it names one kind of stay, and a trip may have several.
  const checkIn = firstDisneyCheckIn(stays)
  if (checkIn) return { opensOn: addDays(checkIn, -LIGHTNING_LANE_RESORT_DAYS), daysBefore: LIGHTNING_LANE_RESORT_DAYS, countedFrom: 'disney_check_in', pass }
  if (stays.length === 0 && (choices.lodging === 'disney_resort' || choices.lodging === 'dvc_rental')) {
    return { opensOn: addDays(trip.startDate, -LIGHTNING_LANE_RESORT_DAYS), daysBefore: LIGHTNING_LANE_RESORT_DAYS, countedFrom: 'check_in', pass }
  }
  const first = days.filter(isParkDay).reduce<CivilDate | null>((best, d) => (best === null ? d.date : minDate(best, d.date)), null)
  return { opensOn: addDays(first ?? trip.startDate, -LIGHTNING_LANE_OTHER_DAYS), daysBefore: LIGHTNING_LANE_OTHER_DAYS, countedFrom: 'first_park_day', pass }
}

/** The to-do to book the restaurants. */
export const DINING_KEY = 'dining'

/** Where a to-do is done in Ballast: the parks page for the one about parks, the dining page for the restaurants, else the trip's to-do list. */
export function taskHref(task: Pick<TripTask, 'key' | 'tripId'>): string {
  if (task.key === SETTLE_PARKS_KEY) return `/trips/${task.tripId}/parks`
  return task.key === DINING_KEY ? `/trips/${task.tripId}/dining` : `/trips/${task.tripId}#to-do`
}

/**
 * The booking timeline (D22): what Disney and the rest open or ask for, and
 * when, for the way of doing it that is chosen. A date already gone is kept
 * as it is -- it shows as overdue, which is the truth -- never moved to
 * today. Without a way chosen yet, only what every trip needs is listed.
 *
 * A Lightning Lane ties the family to that park on that day, so while a day
 * still needs a park the timeline asks for the parks to be settled a few
 * days before booking opens. With no days given nothing is known to need one.
 */
export function bookingTimeline(
  trip: Pick<Trip, 'startDate' | 'endDate'>,
  variant: Pick<TripVariant, 'choices'> | null,
  today: CivilDate,
  days: readonly TripDay[] = [],
  stays: readonly TripStay[] = [],
): GeneratedTask[] {
  const start = trip.startDate
  const before = (days: number) => addDays(start, -days)
  const tasks: GeneratedTask[] = []
  const push = (key: string, kind: TaskKind, label: string, dueOn: CivilDate, category: TripLineCategory | null) =>
    tasks.push({ key, kind, label, dueOn, category })
  const c = variant?.choices ?? null
  const resort = c?.lodging === 'disney_resort'

  if (c?.travel === 'fly') push('flights', 'book', 'Book the flights', before(FLIGHTS_DAYS), 'travel')
  if (c?.lodging === 'dvc_rental') {
    // A DVC rental is paid in full when it is booked, and it is booked early: soon, but no later than a month out.
    push('dvc_pay', 'pay', 'Pay the DVC rental in full when it is booked', minDate(addDays(today, 14), before(RESORT_BALANCE_DAYS)), 'lodging')
  }
  push(
    DINING_KEY,
    'book',
    resort ? 'Book the restaurants. Disney resort guests: the whole stay opens on that day' : 'Book the restaurants',
    before(DINING_WINDOW_DAYS),
    'dining',
  )
  if (!c || c.parkDays > 0) push('tickets', 'buy', 'Buy the park tickets', before(TICKETS_DAYS), 'tickets')
  if (c?.lodging === 'rental') push('rental_balance', 'pay', 'Pay the other half of the rental', before(RENTAL_BALANCE_DAYS), 'lodging')
  if (resort) push('resort_balance', 'pay', 'Pay the rest of the Disney resort room', before(RESORT_BALANCE_DAYS), 'lodging')
  const window = lightningLaneWindow(trip, c, days, stays)
  if (window) {
    if (days.some(needsPark) && compareDates(start, today) >= 0) {
      push(SETTLE_PARKS_KEY, 'do', 'Settle which park is which day, before Lightning Lane booking opens', addDays(window.opensOn, -SETTLE_PARKS_LEAD_DAYS), null)
    }
    push('lightning_lane', 'buy', `Buy ${LIGHTNING_LANE_PASS_NAMES[window.pass]}`, window.opensOn, 'lightning_lane')
  }
  push('memory_maker', 'buy', 'Buy Memory Maker', before(MEMORY_MAKER_DAYS), 'photos')

  return tasks
}

export interface TimelineMerge {
  add: GeneratedTask[]
  /** Generated rows still owned by the timeline, brought up to date. */
  update: { task: TripTask; patch: Pick<GeneratedTask, 'kind' | 'label' | 'dueOn'> }[]
  /** Generated rows whose key no longer applies and nobody has ticked. */
  remove: TripTask[]
}

/**
 * Rebuilding the timeline never touches a to-do a person has edited (it is
 * theirs now) or ticked (it is done, whatever the timeline thinks). A
 * generated to-do whose key still applies is brought up to date; one whose
 * key no longer applies goes.
 */
export function mergeTimeline(generated: readonly GeneratedTask[], existing: readonly TripTask[]): TimelineMerge {
  const wanted = new Map(generated.map((g) => [g.key, g]))
  const have = new Map<string, TripTask>()
  for (const t of existing) if (t.key && t.generated) have.set(t.key, t)
  const owned = new Set(existing.filter((t) => t.key).map((t) => t.key as string))

  const add = generated.filter((g) => !owned.has(g.key))
  const update: TimelineMerge['update'] = []
  const remove: TripTask[] = []
  for (const [key, task] of have) {
    if (task.doneOn) continue
    const fresh = wanted.get(key)
    if (!fresh) {
      remove.push(task)
      continue
    }
    if (fresh.kind !== task.kind || fresh.label !== task.label || fresh.dueOn !== task.dueOn) {
      update.push({ task, patch: { kind: fresh.kind, label: fresh.label, dueOn: fresh.dueOn } })
    }
  }
  return { add, update, remove }
}

export type TaskBucket = 'overdue' | 'this_month' | 'later' | 'done'

/** Where a to-do sits on the checklist: overdue, due this month, later, or done. */
export function taskBucket(task: Pick<TripTask, 'dueOn' | 'doneOn'>, today: CivilDate): TaskBucket {
  if (task.doneOn) return 'done'
  if (compareDates(task.dueOn, today) < 0) return 'overdue'
  return task.dueOn.slice(0, 7) === today.slice(0, 7) ? 'this_month' : 'later'
}

/** Undone to-dos soonest first, ties by sort then label. */
export function sortTasks(tasks: readonly TripTask[]): TripTask[] {
  return [...tasks].sort((a, b) => compareDates(a.dueOn, b.dueOn) || a.sort - b.sort || a.label.localeCompare(b.label))
}

/** The next few undone to-dos across trips, for the home screen. */
export function comingUpTasks(tasks: readonly TripTask[], limit: number): TripTask[] {
  return sortTasks(tasks.filter((t) => !t.doneOn)).slice(0, limit)
}

// ---------------------------------------------------------------- how busy

/**
 * The one level to trust for a date and park: a typed level over a fetched
 * one, then the most recently fetched. Two sources that disagree are both
 * facts; this is only which one the screen shows.
 */
export function pickLevel(levels: readonly CrowdLevel[], date: CivilDate, park: TripPark): CrowdLevel | null {
  let best: CrowdLevel | null = null
  for (const l of levels) {
    if (l.date !== date || l.park !== park) continue
    if (!best) {
      best = l
      continue
    }
    const typed = l.source === 'typed'
    const bestTyped = best.source === 'typed'
    if (typed !== bestTyped) {
      if (typed) best = l
      continue
    }
    if (compareDates(l.fetchedOn, best.fetchedOn) > 0) best = l
  }
  return best
}

/**
 * How busy the whole resort is on a date: the resort-wide figure when a
 * source gives one (park "other"), else the mean of the four parks that have
 * one. Nothing at all is null, never a guess.
 */
export function resortLevel(levels: readonly CrowdLevel[], date: CivilDate): number | null {
  const whole = pickLevel(levels, date, 'other')
  if (whole) return whole.level
  const parks = THEME_PARKS.map((p) => pickLevel(levels, date, p)).filter((l): l is CrowdLevel => l !== null)
  if (parks.length === 0) return null
  return parks.reduce((sum, l) => sum + l.level, 0) / parks.length
}

/** The sources busynessFor reads: the ones given, with the crowd levels laid under them. */
export function busynessSources(crowdLevels: readonly CrowdLevel[], given?: BusynessSources): BusynessSources {
  return { crowdLevels, ...(given ?? {}) }
}

export interface CrowdPullSummary {
  park: TripPark
  /** The park's name; a level for park "other" is the whole resort (a crowd calendar's own figure), never "somewhere else". */
  label: string
  days: number
  from: CivilDate
  to: CivilDate
  lowest: number
  highest: number
}

/** What a pull found, park by park, for the person to look at before keeping it. */
export function crowdPullSummary(levels: readonly ParsedCrowdLevel[]): CrowdPullSummary[] {
  const out: CrowdPullSummary[] = []
  for (const park of TRIP_PARKS) {
    const mine = levels.filter((l) => l.park === park)
    if (mine.length === 0) continue
    const dates = mine.map((l) => l.date).sort()
    out.push({
      park,
      label: park === 'other' ? 'Whole resort' : PARK_LABELS[park],
      days: mine.length,
      from: dates[0]!,
      to: dates[dates.length - 1]!,
      lowest: Math.min(...mine.map((l) => l.level)),
      highest: Math.max(...mine.map((l) => l.level)),
    })
  }
  return out
}

export function crowdFreshness(level: Pick<CrowdLevel, 'fetchedOn'>, today: CivilDate, staleAfterDays: number = CROWD_STALE_AFTER_DAYS): { ageDays: number; stale: boolean } {
  const ageDays = Math.max(0, compareDates(today, level.fetchedOn))
  return { ageDays, stale: ageDays > staleAfterDays }
}

/** The colour step for a level, 1 to 5: two levels a step on the green-to-red scale (--color-busy-1..5, D32), so it reads at a glance. */
export function busynessStep(level: number): 1 | 2 | 3 | 4 | 5 {
  return Math.max(1, Math.min(5, Math.ceil(Math.round(level) / 2))) as 1 | 2 | 3 | 4 | 5
}

const CROWD_WORDS = { 1: 'very quiet', 2: 'quiet', 3: 'moderate', 4: 'busy', 5: 'packed' } as const

/** A word for a level, for a person who does not think in tens. One word a colour step, so two levels in one colour never read as two different words. */
export const crowdWord = (level: number): string => CROWD_WORDS[busynessStep(level)]

// ---------------------------------------------------------------- which week

export interface WeekCandidate {
  startDate: CivilDate
  endDate: CivilDate
  offsetWeeks: number
}

export const DEFAULT_WEEK_SPREAD = 3

/** The trip's own week and the same weekday a few weeks either side, each the same length. */
export function candidateWeeks(trip: Pick<Trip, 'startDate' | 'endDate'>, spread: number = DEFAULT_WEEK_SPREAD): WeekCandidate[] {
  const nights = Math.max(0, compareDates(trip.endDate, trip.startDate))
  const out: WeekCandidate[] = []
  for (let k = -spread; k <= spread; k += 1) {
    const startDate = addDays(trip.startDate, 7 * k)
    out.push({ startDate, endDate: addDays(startDate, nights), offsetWeeks: k })
  }
  return out
}

export interface WeekComparisonRow extends WeekCandidate {
  current: boolean
  crowd: {
    /** Mean resort-wide level over the park days, to a tenth. Null with no data. */
    average: number | null
    /** The busiest park day, rounded up to a whole level. */
    worst: number | null
    daysWithData: number
    parkDays: number
  }
  price: VariantPrice
  /** Getting-there parts only, so a week's cost to travel stands on its own. */
  travelCents: Cents
  /** A blocked-out stretch this week runs into, by name. */
  blackouts: string[]
  /** Any day this week that has already gone. */
  past: boolean
}

export interface WeekComparisonInput {
  trip: Trip
  variant: TripVariant | null
  /** The variant's parts as they stand, so a typed figure carries over to each candidate week. */
  lines?: readonly TripLine[]
  /** The trip's day rows, to know which days are park days. With none planned, every day counts. */
  days?: readonly TripDay[]
  candidateWeeks?: readonly WeekCandidate[]
  crowdLevels: readonly CrowdLevel[]
  /** Every source of "how busy" (D28); with none given, the crowd levels alone. */
  busyness?: BusynessSources
  referencePrices: readonly ReferencePrice[]
  drive?: DriveEstimate | null
  gasPrice?: GasPrice | null
  maxDriveMinutes?: number
  /** The vehicle the trip drives, as in `DefaultLinesContext`. */
  vehicle: TripVehicle | null
  /** Ballast's own figures for the way's resort nights on any dates (D71, proposed); none leaves the room to be typed. */
  lodgingFor?: ((window: Pick<Trip, 'startDate' | 'endDate'>) => WayLodging | null) | null
  blackoutDates: readonly BlackoutRange[]
  today: CivilDate
}

function rangesOverlap(aFrom: CivilDate, aTo: CivilDate, bFrom: CivilDate, bTo: CivilDate): boolean {
  return compareDates(aFrom, bTo) <= 0 && compareDates(bFrom, aTo) <= 0
}

/** The inputs that price a window: the trip, its way, its parts as they stand, and the household's figures. */
export type WindowPricingInput = Pick<WeekComparisonInput, 'trip' | 'variant' | 'lines' | 'referencePrices' | 'drive' | 'gasPrice' | 'maxDriveMinutes' | 'vehicle' | 'lodgingFor' | 'today'>

/**
 * The trip's parts re-dated to a window: the default parts fresh for those
 * dates with every typed figure carried over by name, and the parts a
 * person added kept as they are, whatever the week. Nothing priced without
 * a way to do it.
 */
export function priceWindowLines(input: WindowPricingInput, window: Pick<Trip, 'startDate' | 'endDate'>): DefaultLine[] {
  if (!input.variant) return []
  const shifted: Trip = { ...input.trip, startDate: window.startDate, endDate: window.endDate }
  const fresh = defaultLines(shifted, input.variant, {
    referencePrices: input.referencePrices,
    drive: input.drive ?? null,
    gasPrice: input.gasPrice ?? null,
    maxDriveMinutes: input.maxDriveMinutes,
    vehicle: input.vehicle,
    lodging: input.lodgingFor?.(window) ?? null,
    today: input.today,
  })
  const lines = input.lines ?? []
  // A week whose nights Ballast cannot all price keeps the way's own room figure, as a typed one is kept (D71, proposed),
  // so a week with no figures never looks cheaper for want of them.
  const ownRoom = new Map(lines.filter((l) => l.category === 'lodging' && l.source === 'fetched' && l.unitAmountCents !== 0).map((l) => [l.label, l]))
  const kept = keepTypedLines(lines.filter((l) => !isAddedLine(l)), fresh).map((l) => {
    const own = ownRoom.get(l.label)
    return own && l.source === 'typed' && l.unitAmountCents === 0 ? { ...l, unitAmountCents: own.unitAmountCents, source: own.source, asOf: own.asOf, note: own.note } : l
  })
  return [...kept, ...lines.filter(isAddedLine)]
}

/** What the trip would come to on other dates, all in: parts, promotion and cushion. */
export function priceWindowCents(input: WindowPricingInput, window: Pick<Trip, 'startDate' | 'endDate'>): Cents {
  return variantPrice(priceWindowLines(input, window), contingencyBasisPoints(input.referencePrices)).totalCents
}

/**
 * One row per candidate week (D22): how busy, what it costs, what getting
 * there costs, and what it runs into. The park days are the trip's own,
 * shifted with the week; the price is the same parts re-dated, with every
 * typed figure carried over.
 */
export function weekComparison(input: WeekComparisonInput): WeekComparisonRow[] {
  const { trip, today } = input
  const weeks = input.candidateWeeks ?? candidateWeeks(trip)
  const percent = contingencyBasisPoints(input.referencePrices)
  const planned = (input.days ?? []).filter((d) => d.park !== 'rest' && d.park !== 'travel')
  const parkOffsets =
    planned.length > 0 ? planned.map((d) => compareDates(d.date, trip.startDate)) : null
  const sources = busynessSources(input.crowdLevels, input.busyness)

  return weeks.map((week) => {
    const shifted: Trip = { ...trip, startDate: week.startDate, endDate: week.endDate }
    const nights = compareDates(week.endDate, week.startDate)
    const offsets = parkOffsets ?? Array.from({ length: nights + 1 }, (_, i) => i)
    const levels = offsets
      .map((o) => busynessFor({ ...sources, date: addDays(week.startDate, o), park: 'other' })?.level ?? null)
      .filter((l): l is number => l !== null)
    const average = levels.length > 0 ? Math.round((levels.reduce((s, l) => s + l, 0) / levels.length) * 10) / 10 : null
    const worst = levels.length > 0 ? Math.ceil(Math.max(...levels)) : null

    const priced = priceWindowLines(input, shifted)
    const price = variantPrice(priced, percent)
    const travelCents = priced.filter((l) => l.category === 'travel').reduce((s, l) => s + Math.max(0, lineTotalCents(l)), 0)
    const blackouts = input.blackoutDates.filter((b) => rangesOverlap(week.startDate, week.endDate, b.from, b.to)).map((b) => b.label)

    return {
      ...week,
      current: week.offsetWeeks === 0,
      crowd: { average, worst, daysWithData: levels.length, parkDays: offsets.length },
      price,
      travelCents,
      blackouts,
      past: compareDates(week.startDate, today) < 0,
    }
  })
}

// ---------------------------------------------------------------- the days, planned

export interface DayView {
  date: CivilDate
  day: TripDay | null
  park: TripPark
  /** Everywhere the day goes, in order (dayParks). */
  places: TripPark[]
  /** How busy the day's park is, or the resort as a whole on a day with no park, with where the figure came from (D28). */
  level: Busyness | null
  /** The resort as a whole, to the nearest whole level, for a day whose own park has no figure. */
  resortLevel: number | null
  quietest: { park: TripPark; level: number } | null
  /** The day's weather from the closest horizon that has it, saying which (blendWeather, D28); null while nothing is known for the date. */
  weather: BlendedWeather | null
  reservations: TripReservation[]
}

/** Reservations in the order of the day: timed ones by time, untimed ones after. */
export function sortReservations(reservations: readonly TripReservation[]): TripReservation[] {
  return [...reservations].sort(
    (a, b) =>
      compareDates(a.date, b.date) ||
      (a.time === null ? 1 : 0) - (b.time === null ? 1 : 0) ||
      (a.time ?? '').localeCompare(b.time ?? '') ||
      a.name.localeCompare(b.name),
  )
}

/**
 * Each date of the trip as the screen shows it: the park picked, how busy it
 * is, the quietest park that day, the weather, and what is booked. A day with no row yet
 * (a trip made before days existed) still appears, empty.
 */
export function dayPlan(
  trip: Pick<Trip, 'startDate' | 'endDate'>,
  days: readonly TripDay[],
  reservations: readonly TripReservation[],
  crowdLevels: readonly CrowdLevel[],
  busyness?: BusynessSources,
  weather: readonly ParkWeather[] = [],
): DayView[] {
  const sources = busynessSources(crowdLevels, busyness)
  const horizons = splitWeather(weather)
  const byDate = new Map(days.map((d) => [d.date, d]))
  const count = Math.max(0, compareDates(trip.endDate, trip.startDate))
  const out: DayView[] = []
  for (let i = 0; i <= count; i += 1) {
    const date = addDays(trip.startDate, i)
    const day = byDate.get(date) ?? null
    const park = day?.park ?? defaultPark(trip, date)
    const own = busynessFor({ ...sources, date, park: THEME_PARKS.includes(park) || isUniversalPark(park) ? park : 'other' })
    let quietest: DayView['quietest'] = null
    for (const p of THEME_PARKS) {
      const l = busynessFor({ ...sources, date, park: p })
      if (l && (!quietest || l.level < quietest.level)) quietest = { park: p, level: l.level }
    }
    const whole = busynessFor({ ...sources, date, park: 'other' })?.level ?? null
    out.push({
      date,
      day,
      park,
      places: day ? dayParks(day) : [park],
      level: own,
      resortLevel: whole === null ? null : Math.round(whole),
      quietest,
      weather: blendWeather({ ...horizons, date }),
      reservations: sortReservations(reservations.filter((r) => r.date === date)),
    })
  }
  return out
}

// ---------------------------------------------------------------- reservations and money

/** What a reservation comes to: the party times the figure per person. Nothing typed is nothing. */
export function reservationCostCents(r: Pick<TripReservation, 'party' | 'perPersonCents'>): Cents {
  if (r.perPersonCents === null) return 0
  return r.party * r.perPersonCents
}

export interface ReservationMoney {
  /** Reservations whose cost is already counted in a part of the trip, by that part. */
  countedIn: { lineId: Id; cents: Cents }[]
  /** Reservations with a cost that no part of the trip counts: money the plan does not know about. */
  uncountedCents: Cents
}

/**
 * A reservation with a cost is counted in the part it points at (the dining
 * figure already covers the restaurants), and never added on top. One that
 * points at nothing is money the price tag is missing, and the screen says so.
 */
export function reservationMoney(reservations: readonly TripReservation[]): ReservationMoney {
  const byLine = new Map<Id, Cents>()
  let uncounted = 0
  for (const r of reservations) {
    const cents = reservationCostCents(r)
    if (cents === 0) continue
    if (r.lineId) byLine.set(r.lineId, (byLine.get(r.lineId) ?? 0) + cents)
    else uncounted += cents
  }
  return { countedIn: [...byLine].map(([lineId, cents]) => ({ lineId, cents })), uncountedCents: uncounted }
}

// ---------------------------------------------------------------- what came back from a fetch

/** A crowd calendar the app can read, behind one shape (D23). */
export interface CrowdSource {
  key: CrowdSourceKey
  label: string
  /** The page to fetch for a destination and a month ("YYYY-MM"). */
  url(destination: TripDestination, month: string): string
  parse(text: string, month: string): ParsedCrowd
  /** Each park's own calendar, as the page links to it (D54); read by that source's parser for that park. */
  parkLinks?(text: string, month: string): CrowdParkLink[]
  /** A park's own page, read as that park. */
  parsePark?(text: string, month: string, park: TripPark): ParsedCrowd
}

export interface CrowdParkLink {
  park: TripPark
  url: string
}

export interface ParsedCrowd {
  levels: ParsedCrowdLevel[]
  /** Why there is nothing, in words for the screen. Null when something was read. */
  reason: string | null
}

const MONTH = /^\d{4}-\d{2}$/

export function validateMonth(month: string): void {
  if (!MONTH.test(month)) throw new TripPlanError('A month is written like 2027-06.')
  const m = Number(month.slice(5, 7))
  if (m < 1 || m > 12) throw new TripPlanError('A month is written like 2027-06.')
}

/** The months a trip touches, "YYYY-MM" each, first to last. */
export function monthsOf(trip: Pick<Trip, 'startDate' | 'endDate'>): string[] {
  const months: string[] = []
  let cursor = trip.startDate.slice(0, 7)
  const last = trip.endDate.slice(0, 7)
  while (cursor <= last && months.length < 12) {
    months.push(cursor)
    const [y, m] = cursor.split('-').map(Number) as [number, number]
    cursor = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  }
  return months
}

const PARK_WORDS: [RegExp, TripPark][] = [
  [/magic[\s_-]*kingdom|\bmk\b/i, 'magic_kingdom'],
  [/epcot|\bep\b/i, 'epcot'],
  [/hollywood|\bdhs\b|\bhs\b|studios/i, 'hollywood_studios'],
  [/animal[\s_-]*kingdom|\bdak\b|\bak\b/i, 'animal_kingdom'],
  [/typhoon|blizzard|water[\s_-]*park/i, 'water_park'],
  [/\bwdw\b|walt[\s_-]*disney[\s_-]*world|disney[\s_-]*world|resort[\s_-]*wide|overall|\ball\b|\bresort\b|orlando/i, 'other'],
]

/** "Magic Kingdom", "mk", "hollywood_studios" -> a park; anything else is nothing. */
export function parkFromText(text: string | null | undefined): TripPark | null {
  if (!text) return null
  for (const [pattern, park] of PARK_WORDS) if (pattern.test(text)) return park
  return null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function realDate(y: number, m: number, d: number): CivilDate | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const check = new Date(Date.UTC(y, m - 1, d))
  return check.toISOString().slice(0, 10) === date ? date : null
}

/**
 * A date as a page might write it: ISO, US numeric, "June 12, 2027", "Jun 12"
 * (year from the month asked for), or a bare day number when the page is a
 * calendar for that month.
 */
export function dateFromText(text: string | number | null | undefined, month: string | null): CivilDate | null {
  if (text === null || text === undefined) return null
  const s = String(text).trim()
  let m: RegExpMatchArray | null
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return realDate(Number(m[1]), Number(m[2]), Number(m[3]))
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return realDate(Number(m[3]), Number(m[1]), Number(m[2]))
  if ((m = s.match(/^(?:[a-z]+,?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})?$/i))) {
    const mi = MONTHS.indexOf(m[1]!.toLowerCase().slice(0, 3))
    if (mi === -1) return null
    const year = m[3] ? Number(m[3]) : month ? Number(month.slice(0, 4)) : NaN
    return realDate(year, mi + 1, Number(m[2]))
  }
  if (month && /^\d{1,2}$/.test(s)) return realDate(Number(month.slice(0, 4)), Number(month.slice(5, 7)), Number(s))
  return null
}

/** A level as a page might write it: 1-10 as is, a percent scaled to tens, anything else nothing. */
export function levelFromValue(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+(\.\d+)?\s*%?\s*$/.test(value) ? Number(value.replace('%', '')) : NaN
  if (!Number.isFinite(n) || n <= 0) return null
  if (n <= 10) return Math.max(1, Math.round(n))
  if (n <= 100) return Math.max(1, Math.min(10, Math.ceil(n / 10)))
  return null
}

const DATE_KEY = /date|day|^d$|^when$|^x$/i
const LEVEL_KEY = /crowd|level|index|score|rating|busy|wait|predict|value|^v$|^y$/i
const PARK_KEY = /park|location|venue|place|name|title|label/i

/** Walk a parsed JSON value for objects that read as {date, level[, park]}. A parent key names the park when the row does not. */
function fromJson(value: unknown, month: string | null, parkHint: TripPark | null, out: ParsedCrowdLevel[], depth = 0): void {
  if (depth > 12 || value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) fromJson(item, month, parkHint, out, depth + 1)
    return
  }
  const record = value as Record<string, unknown>
  let date: CivilDate | null = null
  let level: number | null = null
  let park: TripPark | null = null
  for (const [key, v] of Object.entries(record)) {
    if (date === null && DATE_KEY.test(key) && (typeof v === 'string' || typeof v === 'number')) date = dateFromText(v, month)
    else if (level === null && LEVEL_KEY.test(key) && !DATE_KEY.test(key)) level = levelFromValue(v)
    else if (park === null && PARK_KEY.test(key) && typeof v === 'string') park = parkFromText(v)
  }
  if (date && level !== null) {
    out.push({ date, park: park ?? parkHint ?? 'other', level })
    return
  }
  // A park named on this object ({name: "Magic Kingdom", data: [...]}) or by a key ({magic_kingdom: [...]}) names its children.
  for (const [key, v] of Object.entries(record)) {
    if (v && typeof v === 'object') fromJson(v, month, parkFromText(key) ?? park ?? parkHint, out, depth + 1)
  }
}

/** Every {date, level[, park]} a parsed JSON value carries, for a feed that is JSON already (the outlook, D28). */
export function crowdLevelsFromJson(json: unknown, month: string | null = null): ParsedCrowdLevel[] {
  const out: ParsedCrowdLevel[] = []
  fromJson(json, month, null, out)
  return out
}

function jsonCandidates(text: string): unknown[] {
  const found: unknown[] = []
  const tryParse = (s: string) => {
    try {
      found.push(JSON.parse(s))
      return true
    } catch {
      return false
    }
  }
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) tryParse(trimmed)
  const scripts = text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)
  for (const m of scripts) {
    const body = (m[1] ?? '').trim()
    if (!body) continue
    if (tryParse(body)) continue
    // window.__DATA__ = {...}; or var calendar = [...];
    const first = body.search(/[[{]/)
    if (first === -1) continue
    const opener = body[first]
    const closer = opener === '[' ? ']' : '}'
    const last = body.lastIndexOf(closer)
    if (last > first) tryParse(body.slice(first, last + 1))
  }
  return found
}

function fromDataAttributes(html: string, month: string | null, out: ParsedCrowdLevel[]): void {
  for (const tag of html.matchAll(/<[a-z][a-z0-9-]*\b([^>]*\bdata-[^>]*)>/gi)) {
    const attrs = new Map<string, string>()
    for (const a of (tag[1] ?? '').matchAll(/data-([a-z0-9-]+)\s*=\s*"([^"]*)"/gi)) attrs.set(a[1]!.toLowerCase(), a[2]!)
    const dateText = attrs.get('date') ?? attrs.get('day') ?? attrs.get('when')
    const levelText = attrs.get('level') ?? attrs.get('crowd') ?? attrs.get('crowd-level') ?? attrs.get('index') ?? attrs.get('value') ?? attrs.get('score')
    if (!dateText || levelText === undefined) continue
    const date = dateFromText(dateText, month)
    const level = levelFromValue(levelText)
    if (!date || level === null) continue
    out.push({ date, park: parkFromText(attrs.get('park') ?? attrs.get('location') ?? attrs.get('venue')) ?? 'other', level })
  }
}

const stripTags = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()

function fromTables(html: string, month: string | null, out: ParsedCrowdLevel[]): void {
  for (const table of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...(table[1] ?? '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) =>
      [...(r[1] ?? '').matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1] ?? '')),
    )
    if (rows.length === 0) continue
    // A header row naming parks makes each level cell's column its park.
    const header = rows[0]!
    const columnParks = header.map((h) => parkFromText(h))
    const hasParkColumns = columnParks.filter((p) => p !== null && p !== 'other').length >= 2
    const tablePark = hasParkColumns ? null : parkFromText(stripTags(table[0]!.slice(0, 400)))
    for (const cells of rows) {
      const dateIndex = cells.findIndex((c) => dateFromText(c, month) !== null)
      if (dateIndex === -1) continue
      const date = dateFromText(cells[dateIndex], month)!
      if (hasParkColumns) {
        cells.forEach((cell, i) => {
          const park = columnParks[i]
          if (i === dateIndex || !park) return
          const level = levelFromValue(cell)
          if (level !== null) out.push({ date, park, level })
        })
      } else {
        const park = cells.map((c) => parkFromText(c)).find((p) => p !== null) ?? tablePark ?? 'other'
        const level = cells.map((c, i) => (i === dateIndex ? null : levelFromValue(c))).find((l) => l !== null)
        if (level !== undefined && level !== null) out.push({ date, park, level })
      }
    }
  }
}

/**
 * Read a crowd-calendar page however it carries its numbers: JSON in a
 * script tag, data attributes, or a table. Only the month asked for is kept,
 * one level per date and park, and a page with nothing readable is nothing
 * with a reason, never an exception.
 */
export function parseCrowdPage(text: string, month: string | null): ParsedCrowd {
  if (typeof text !== 'string' || !text.trim()) return { levels: [], reason: 'The page was empty.' }
  const found: ParsedCrowdLevel[] = []
  for (const json of jsonCandidates(text)) fromJson(json, month, null, found)
  if (found.length === 0) fromDataAttributes(text, month, found)
  if (found.length === 0) fromTables(text, month, found)
  const seen = new Set<string>()
  const levels = found.filter((l) => {
    if (month && l.date.slice(0, 7) !== month) return false
    const key = `${l.date}|${l.park}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  if (levels.length === 0) {
    return {
      levels,
      reason: found.length > 0 ? `The page had crowd levels, but none for ${month}.` : 'Nothing on the page read as a crowd calendar.',
    }
  }
  return { levels, reason: null }
}

/**
 * Thrill Data's Walt Disney World calendar: one page a year, January to
 * December, at /resort/wdw/<year>. Seen live on 2026-10-12 (the household's
 * server; the sandbox cannot reach it). The address first shipped,
 * ?month=..., was a guess the site ignores.
 */
export const THRILL_DATA_URL = 'https://www.thrill-data.com/trip-planning/crowd-calendar/resort/wdw'

const MONTH_PAGE_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const
const MONTH_ABBREVIATIONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** "2026-10" → "october-2026", the way a month is named in a crowd-calendar page address. */
export function monthPageName(month: string): string {
  const index = Number(month.slice(5, 7)) - 1
  const name = MONTH_PAGE_NAMES[index]
  if (!name) throw new TripPlanError(`Not a month: ${month}`)
  return `${name}-${month.slice(0, 4)}`
}

/**
 * Thrill Data's calendar, as the live page draws it: one cell per day,
 *
 *   <span class="cal-cell l3" title="Oct 12 — 34 min average wait · ...">
 *
 * The class carries the site's level, l1 (quiet) to l5 (packed); the title
 * carries the day. The figure is the whole resort, so it is park "other",
 * which the calendar and the week score read; a single park's day plan does
 * not borrow it. A level becomes 2N − 1 on the 1–10 scale (1, 3, 5, 7, 9),
 * so each of the site's five steps lands on its own step of the green-to-red
 * scale (busynessStep, two levels a step). The year is the page's: the
 * month asked for names it. A page that does not draw cells falls back to
 * the general reader of crowd pages.
 *
 * A park's own calendar (D54), found through thrillDataParkLinks, draws
 * the same cells and is read as that park. It never falls back: the general
 * reader would guess the park from the page, and a park page is about one.
 */
export function parseThrillDataCrowd(text: string, month: string, park: TripPark = 'other'): ParsedCrowd {
  if (typeof text !== 'string' || !text.trim()) return { levels: [], reason: 'The page was empty.' }
  const abbreviation = MONTH_ABBREVIATIONS[Number(month.slice(5, 7)) - 1]
  const levels: ParsedCrowdLevel[] = []
  let cells = 0
  for (const tag of text.match(/<span\b[^>]*\bclass="cal-cell\b[^"]*"[^>]*>/g) ?? []) {
    const step = /\bclass="cal-cell\b[^"]*\bl([1-5])\b/.exec(tag)
    const title = /\btitle="([A-Z][a-z]{2})\s+(\d{1,2})\b/.exec(tag)
    if (!step || !title) continue
    cells += 1
    if (title[1] !== abbreviation) continue
    const date = dateFromText(`${month}-${title[2]!.padStart(2, '0')}`, null)
    if (!date || levels.some((l) => l.date === date)) continue
    levels.push({ date, park, level: 2 * Number(step[1]) - 1 })
  }
  if (levels.length > 0) return { levels, reason: null }
  if (cells > 0) return { levels, reason: `The calendar had days, but none for ${month}.` }
  if (park !== 'other') return { levels, reason: 'Nothing on the page read as a crowd calendar.' }
  return parseCrowdPage(text, month)
}

const THRILL_DATA_ORIGIN = new URL(THRILL_DATA_URL).origin

/** The few entities a link's address or words carry on a page. */
const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&#x27;|&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')

/**
 * The links on Thrill Data's resort page to each theme park's own crowd
 * calendar (D54). No park address is guessed (the first RopeDrop address
 * was a guess and answered 404): only a link the page carries is followed,
 * on Thrill Data's own site, with "crowd-calendar" in its path, and named a
 * park by its words, else by its address. Where a park has pages for more
 * than one year, the year of the month asked for wins; a link with no year
 * is kept as it is. In the order of THEME_PARKS.
 */
export function thrillDataParkLinks(text: string, month: string): CrowdParkLink[] {
  if (typeof text !== 'string' || !text) return []
  const year = month.slice(0, 4)
  const found = new Map<TripPark, { url: string; thisYear: boolean }>()
  for (const a of text.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(a[1]!)
    if (!href) continue
    let url: URL
    try {
      url = new URL(decodeEntities((href[1] ?? href[2] ?? '').trim()), THRILL_DATA_URL)
    } catch {
      continue
    }
    if (url.origin !== THRILL_DATA_ORIGIN || !url.pathname.includes('crowd-calendar')) continue
    const words = decodeEntities(a[2]!.replace(/<[^>]*>/g, ' ')).trim()
    const fromWords = parkFromText(words)
    const park = fromWords && THEME_PARKS.includes(fromWords) ? fromWords : parkFromText(url.pathname)
    if (!park || !THEME_PARKS.includes(park)) continue
    const thisYear = url.pathname.split('/').includes(year)
    const held = found.get(park)
    if (!held || (thisYear && !held.thisYear)) found.set(park, { url: url.href, thisYear })
  }
  return THEME_PARKS.filter((p) => found.has(p)).map((park) => ({ park, url: found.get(park)!.url }))
}

/**
 * The sources in the order tried (D23). TouringPlans is subscriber-only and
 * not fetched. Undercover Tourist was the second until it answered the
 * household's server with a 403 on 2026-10-12: it refuses a request that
 * says who it is, and Ballast does not pretend to be a browser (§10).
 */
export const CROWD_SOURCES: readonly CrowdSource[] = [
  {
    key: 'thrill_data',
    label: 'Thrill Data',
    url: (_destination, month) => `${THRILL_DATA_URL}/${month.slice(0, 4)}`,
    parse: (text, month) => parseThrillDataCrowd(text, month),
    parkLinks: thrillDataParkLinks,
    parsePark: parseThrillDataCrowd,
  },
]

export interface GeocodeResult {
  latitude: number
  longitude: number
  resolvedName: string
}

export const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search'

export function nominatimUrl(address: string): string {
  return `${NOMINATIM_SEARCH_URL}?format=jsonv2&limit=1&q=${encodeURIComponent(address.trim())}`
}

/**
 * The first place Nominatim answered with: [{lat, lon, display_name}]. A
 * point off the globe, or a shape that is not a search result, is nothing
 * rather than a home the drive is measured from.
 */
export function parseNominatim(json: unknown): GeocodeResult | null {
  const list = Array.isArray(json) ? json : json && typeof json === 'object' && Array.isArray((json as { results?: unknown }).results) ? (json as { results: unknown[] }).results : null
  if (!list || list.length === 0) return null
  const first = list[0] as { lat?: unknown; lon?: unknown; display_name?: unknown }
  if (!first || typeof first !== 'object') return null
  const isNumberish = (v: unknown) => (typeof v === 'string' && v.trim() !== '') || typeof v === 'number'
  if (!isNumberish(first.lat) || !isNumberish(first.lon)) return null
  const latitude = Number(first.lat)
  const longitude = Number(first.lon)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null
  const resolvedName = typeof first.display_name === 'string' ? first.display_name.trim() : ''
  return { latitude, longitude, resolvedName }
}

// ---------------------------------------------------------------- words on screen

/** "Jun 12" for a date, in a day card's header. */
export function shortDate(date: CivilDate): string {
  const [, m, d] = date.split('-').map(Number) as [number, number, number]
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${names[m - 1]} ${d}`
}

/** The weekday of a civil date, "Saturday". */
export function weekdayName(date: CivilDate): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  return names[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!
}
