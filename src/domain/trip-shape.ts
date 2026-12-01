/**
 * The family's trip shape (PRD D55): how many park days, a travel day each
 * side, and when a drive is split into an evening leg and a morning.
 *
 * Length is full park days, never nights. A night on the road gives a
 * quick park day on top of them (Josh, Dec 1, 2026: "We really want a
 * full 3 park days and the half day is day 4"), and a quick day is a
 * ticket day. Around the full park days, each window is laid out by these
 * rules, S being the easy stretch and D the drive one way:
 *
 *   way down
 *     needed     the full travel day would be a school day or a day we
 *                cannot go, and the morning leg (D - S) is no longer than
 *                S: the school day is lost either way, so split and make
 *                it a quick park day
 *     ceiling    D > 2S: always split
 *     preferred  D > S and the family splits when it is free
 *   a split leaves the evening two days before the first full park day,
 *   after school, with a night on the road; the next day is the morning
 *   leg, then the parks that afternoon (a quick park day), then the full
 *   park days. Otherwise a drive no longer than S is done the evening
 *   before, after school, and the night is at the resort, and anything
 *   else is a full travel day.
 *
 *   way home (never needed: the morning drive still uses the day)
 *     ceiling    D > 2S: after the full park days, a quick park day ends
 *                in the evening on the road, a night on the way, and home
 *                the next morning
 *     preferred  the same, when D > S, the family splits when it is free,
 *                and the trip has HOME_SPLIT_MIN_PARK_DAYS or more
 *     otherwise  a full travel day
 *
 * Leaving after school costs no school day, so the evening a split leaves
 * on is never counted as school. With no drive looked up, every travel day
 * is a full one and the window says so.
 *
 * Nothing here is stored: the shape is a setting, the layout is derived.
 */

import { addDays, compareDates, type CivilDate } from './dates'
import { TripPlanError } from './trip-plan'
import { driverCount, driverNames, type Traveler } from './trip'

/** Where the family usually stays, for the night-by-night cost (D55 (5)). */
export type StayChoice = { kind: 'all' } | { kind: 'tier'; tier: StayTier } | { kind: 'resort'; name: string }

export type StayTier = 'value' | 'moderate' | 'deluxe'

export const STAY_TIERS: readonly StayTier[] = ['value', 'moderate', 'deluxe']

export interface TripShape {
  parkDaysMin: number
  parkDaysMax: number
  /**
   * The driver count typed before each person had a Driver box (Nov 29,
   * 2026). Kept as it was saved and no longer asked; it counts only while
   * nobody in Who usually goes is ticked as a driver.
   */
  adultDrivers: number
  /** Typed; null means two hours a driver. */
  easyStretchMinutes: number | null
  /** Split a drive longer than an easy stretch whenever it costs nothing. */
  splitWhenFree: boolean
  stay: StayChoice
}

export const DEFAULT_TRIP_SHAPE: TripShape = {
  parkDaysMin: 3,
  parkDaysMax: 4,
  adultDrivers: 2,
  easyStretchMinutes: null,
  splitWhenFree: true,
  stay: { kind: 'all' },
}

export const MINUTES_PER_DRIVER = 120
export const MAX_PARK_DAYS = 14
export const HOME_SPLIT_MIN_PARK_DAYS = 5

/**
 * Who drives on the usual trip: the people ticked as drivers in Who usually
 * goes. While nobody is ticked, the count typed before the boxes existed
 * stands in, and says so.
 */
export type UsualDrivers = { from: 'ticked'; count: number; names: string[] } | { from: 'earlier_count'; count: number }

export function usualDrivers(shape: Pick<TripShape, 'adultDrivers'>, party: readonly Pick<Traveler, 'name' | 'driver'>[]): UsualDrivers {
  const count = driverCount(party)
  return count > 0 ? { from: 'ticked', count, names: driverNames(party) } : { from: 'earlier_count', count: shape.adultDrivers }
}

/** The easy stretch: the typed figure, else two hours for each driver. */
export function easyStretchMinutes(shape: Pick<TripShape, 'easyStretchMinutes'>, drivers: number): number {
  return shape.easyStretchMinutes ?? drivers * MINUTES_PER_DRIVER
}

export function validateParkDays(min: number, max: number): void {
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > MAX_PARK_DAYS) throw new TripPlanError(`Park days are whole numbers, 1 to ${MAX_PARK_DAYS}.`)
  if (min > max) throw new TripPlanError('The fewest park days cannot be more than the most.')
}

export function validateTripShape(shape: TripShape): void {
  validateParkDays(shape.parkDaysMin, shape.parkDaysMax)
  if (!Number.isInteger(shape.adultDrivers) || shape.adultDrivers < 1 || shape.adultDrivers > 6) throw new TripPlanError('Adult drivers is a whole number, 1 to 6.')
  if (shape.easyStretchMinutes !== null && (!Number.isInteger(shape.easyStretchMinutes) || shape.easyStretchMinutes < 60 || shape.easyStretchMinutes > 12 * 60))
    throw new TripPlanError('An easy stretch of driving is 1 to 12 hours.')
  if (shape.stay.kind === 'tier' && !STAY_TIERS.includes(shape.stay.tier)) throw new TripPlanError('Where we usually stay is value, moderate or deluxe, or one resort.')
  if (shape.stay.kind === 'resort' && !shape.stay.name.trim()) throw new TripPlanError('Name the resort we usually stay at.')
}

/**
 * "3-4", "5" or "2-6" from the address (a one-off search, never saved).
 * Anything else is nothing, and the family's own shape is used.
 */
export function parseParkDays(text: string | null | undefined): { min: number; max: number } | null {
  const m = (text ?? '').trim().match(/^(\d{1,2})(?:-(\d{1,2}))?$/)
  if (!m) return null
  const min = Number(m[1])
  const max = m[2] === undefined ? min : Number(m[2])
  try {
    validateParkDays(min, max)
  } catch {
    return null
  }
  return { min, max }
}

// ---------------------------------------------------------------- laying out a window

export type ShapeDayRole = 'leave_evening' | 'travel' | 'park' | 'quick_park'

export interface ShapedDay {
  date: CivilDate
  role: ShapeDayRole
}

export type DownLeg = 'full' | 'evening' | 'split'
export type HomeLeg = 'full' | 'split'

/** How a search says to drive: a night on the road on the way down, on the way home, both or neither. */
export interface DriveLegs {
  down: 'full' | 'split'
  home: HomeLeg
}

export interface ShapedWindow {
  /** The first day: the evening we leave, or the travel day. */
  startDate: CivilDate
  /** The day we get home. */
  endDate: CivilDate
  /** The first full park day. */
  firstParkDate: CivilDate
  /** Full park days; a quick day on a split is on top of them. */
  parkDays: number
  /** Days in the parks, quick ones too: what tickets are bought for. */
  ticketDays: number
  days: ShapedDay[]
  /** The nights at the resort, by the date each night starts. */
  resortNights: CivilDate[]
  roadNights: number
  down: DownLeg
  home: HomeLeg
  /** Why the way down is split, when it is. */
  downReason: 'needed' | 'ceiling' | 'preferred' | null
  driveKnown: boolean
}

export interface ShapeDayFacts {
  isSchoolDay: (date: CivilDate) => boolean
  isCantGo: (date: CivilDate) => boolean
}

/**
 * One window of the family's shape, its full park days starting on
 * firstParkDate, laid out by the rules at the top of this file.
 */
export function shapeWindow(
  input: {
    firstParkDate: CivilDate
    parkDays: number
    /** One way, in minutes; null when no drive has been looked up. */
    driveMinutes: number | null
    stretchMinutes: number
    splitWhenFree: boolean
    /** A search's own say on the drive (D68, proposed): a night on the road each way or none, over the rules. */
    legs?: DriveLegs | null
  } & ShapeDayFacts,
): ShapedWindow {
  const { firstParkDate: p1, parkDays: n, driveMinutes: drive, stretchMinutes: s } = input
  if (!Number.isInteger(n) || n < 1) throw new TripPlanError('A window has at least one park day.')
  const lastPark = addDays(p1, n - 1)
  const travelDown = addDays(p1, -1)

  let down: DownLeg = 'full'
  let downReason: ShapedWindow['downReason'] = null
  if (drive !== null && s > 0 && drive <= s) {
    if (!input.isCantGo(travelDown)) down = 'evening'
  } else if (drive !== null && s > 0) {
    const fullCosts = input.isSchoolDay(travelDown) || input.isCantGo(travelDown)
    if (fullCosts && drive - s <= s && !input.isCantGo(addDays(p1, -2))) {
      down = 'split'
      downReason = 'needed'
    } else if (drive > 2 * s) {
      down = 'split'
      downReason = 'ceiling'
    } else if (drive > s && input.splitWhenFree && !input.isCantGo(addDays(p1, -2))) {
      down = 'split'
      downReason = 'preferred'
    }
  }

  let home: HomeLeg = 'full'
  if (drive !== null && s > 0) {
    if (drive > 2 * s) home = 'split'
    else if (drive > s && input.splitWhenFree && n >= HOME_SPLIT_MIN_PARK_DAYS) home = 'split'
  }

  // A search that says how to drive wins over the rules, once the drive is known.
  const legs = input.legs
  if (legs && drive !== null) {
    if (legs.down === 'split' && !input.isCantGo(addDays(p1, -2))) {
      if (down !== 'split') downReason = 'preferred'
      down = 'split'
    } else if (legs.down === 'full' && down === 'split') {
      down = 'full'
      downReason = null
    }
    home = legs.home
  }

  // A night on the road ends in a quick park day each side of the full ones: on the way
  // down, the morning leg and then the parks; on the way home, the parks and then the
  // evening leg. Either is on top of the full park days.
  const days: ShapedDay[] = []
  if (down === 'split') days.push({ date: addDays(p1, -2), role: 'leave_evening' }, { date: travelDown, role: 'quick_park' })
  if (down === 'evening') days.push({ date: travelDown, role: 'leave_evening' })
  if (down === 'full') days.push({ date: travelDown, role: 'travel' })
  for (let i = 0; i < n; i++) days.push({ date: addDays(p1, i), role: 'park' })
  if (home === 'split') days.push({ date: addDays(lastPark, 1), role: 'quick_park' })
  const homeDay = addDays(lastPark, home === 'split' ? 2 : 1)
  days.push({ date: homeDay, role: 'travel' })

  // The nights at the resort run from the day we arrive, the day before the first full park
  // day however we drive, to the last full park day's night.
  const resortNights: CivilDate[] = []
  for (let d = travelDown; compareDates(d, lastPark) <= 0; d = addDays(d, 1)) resortNights.push(d)

  return {
    startDate: days[0]!.date,
    endDate: homeDay,
    firstParkDate: p1,
    parkDays: n,
    ticketDays: days.filter((d) => d.role === 'park' || d.role === 'quick_park').length,
    days,
    resortNights,
    roadNights: (down === 'split' ? 1 : 0) + (home === 'split' ? 1 : 0),
    down,
    home,
    downReason,
    driveKnown: drive !== null,
  }
}

/** School days a window costs: travel and park days; the evening we leave on is after school. */
export function shapeSchoolDaysMissed(window: Pick<ShapedWindow, 'days'>, isSchoolDay: (date: CivilDate) => boolean): number {
  return window.days.filter((d) => d.role !== 'leave_evening' && isSchoolDay(d.date)).length
}

const SHORT_DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function dayName(date: CivilDate): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return SHORT_DAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!
}

/**
 * The window in words: "leave Thu evening → quick park day Fri · 3 park days ·
 * home Mon". Plain enough for the list; the dates themselves are said by
 * the screen.
 */
export function shapeWords(window: ShapedWindow): string {
  const parts: string[] = []
  if (window.down === 'split') parts.push(`leave ${dayName(window.startDate)} evening → quick park day ${dayName(addDays(window.firstParkDate, -1))}`)
  else if (window.down === 'evening') parts.push(`drive ${dayName(window.startDate)} evening`)
  else parts.push(`drive ${dayName(window.startDate)}`)
  parts.push(`${window.parkDays} park ${window.parkDays === 1 ? 'day' : 'days'}`)
  parts.push(
    window.home === 'split'
      ? `quick park day ${dayName(addDays(window.endDate, -1))}, leave that evening → home ${dayName(window.endDate)}`
      : `home ${dayName(window.endDate)}`,
  )
  return parts.join(' · ')
}

// ---------------------------------------------------------------- "Plan this" (D55 (7))

const ROLE_CODE: Record<ShapeDayRole, string> = { leave_evening: 'E', travel: 'T', park: 'P', quick_park: 'Q' }
const CODE_ROLE: Record<string, ShapeDayRole> = { E: 'leave_evening', T: 'travel', P: 'park', Q: 'quick_park' }

/** The window's days as one letter each, from its first day: what "Plan this" carries in the address. */
export function shapeCode(window: Pick<ShapedWindow, 'days'>): string {
  return window.days.map((d) => ROLE_CODE[d.role]).join('')
}

export interface LaidOutDay {
  date: CivilDate
  park: 'travel' | 'rest'
  notes: string
}

const ROLE_NOTE: Record<ShapeDayRole, string> = {
  leave_evening: 'Leave this evening, after school: an easy stretch, then a night on the way.',
  travel: '',
  park: '',
  quick_park: 'Quick park day, then drive this evening and stop for the night.',
}

/** The quick day the morning after the night on the way: the drive first, then the parks. */
const ARRIVE_NOTE = 'Drive the rest of the way this morning, then a quick park day.'

/**
 * The trip's days from a code, or nothing when the code does not fit the
 * dates. Travel days and the evening we leave are travel; park days, quick
 * ones too, are left for "Use this plan" to choose the park (D32), and a
 * quick day says so in its notes.
 */
export function layoutFromCode(startDate: CivilDate, endDate: CivilDate, code: string | null | undefined): LaidOutDay[] | null {
  const letters = (code ?? '').trim().toUpperCase()
  if (!/^[ETPQ]+$/.test(letters)) return null
  if (compareDates(addDays(startDate, letters.length - 1), endDate) !== 0) return null
  return [...letters].map((letter, i) => {
    const role = CODE_ROLE[letter]!
    const notes = role === 'quick_park' && letters[i - 1] === 'E' ? ARRIVE_NOTE : ROLE_NOTE[role]
    return { date: addDays(startDate, i), park: role === 'park' || role === 'quick_park' ? 'rest' : 'travel', notes }
  })
}

/** "4 hours", "7.5 hours": a drive or a stretch in words, to the half hour. */
export function hoursWords(minutes: number): string {
  const halves = Math.round(minutes / 30)
  const hours = halves / 2
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
}

/** What a trip from Explore is called until someone names it: "Disney, Nov 2026". */
export function exploreTripName(window: Pick<ShapedWindow, 'firstParkDate'>): string {
  const [y, m] = window.firstParkDate.split('-').map(Number) as [number, number]
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `Disney, ${names[m - 1]} ${y}`
}

/** The easy-stretch field on the form: the typed hours, if any, and the usual two hours a driver as its placeholder. */
export function easyStretchField(shape: Pick<TripShape, 'easyStretchMinutes'>, drivers: number): { typed: string; usual: string } {
  return {
    typed: shape.easyStretchMinutes === null ? '' : String(shape.easyStretchMinutes / 60),
    usual: `${hoursWords(easyStretchMinutes({ easyStretchMinutes: null }, drivers))}, 2 a driver`,
  }
}

/** One line under How we like to go: who drives, from Who usually goes. */
export function driversWords(drivers: UsualDrivers): string {
  if (drivers.from === 'earlier_count') {
    return `Nobody in Who usually goes is ticked as a driver yet, so the easy stretch counts ${drivers.count} ${drivers.count === 1 ? 'driver' : 'drivers'}, the number saved before.`
  }
  const names = drivers.names.length <= 2 ? drivers.names.join(' and ') : `${drivers.names.slice(0, -1).join(', ')} and ${drivers.names.at(-1)}`
  return `Drivers: ${names}, ticked in Who usually goes.`
}
