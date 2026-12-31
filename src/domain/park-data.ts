/**
 * Ballast's own park data (PRD §16, D28-D29).
 *
 * The calendar comes first: before a family picks a week it wants to see the
 * year -- how hot, how busy, how late the parks stay open, when school is
 * out. That page is drawn from reference data Ballast collects for itself
 * (park_weather, park_hours, wait_observations, and crowd_levels from the
 * outlook), household-independent, each row with a source and the day it
 * was fetched. This module reads what the adapters bring back, blends it,
 * and lays a month out as cells. Nothing here is money, and nothing here
 * is stored: busyness is derived on every read.
 *
 * HOW BUSY (D28). One function, busynessFor, answers for a date and a park,
 * and every screen and score reads through it. A level a person typed for
 * that day and park always wins (D23). Past that, **every park on a date is
 * read from one source, Disney's and Universal's alike**, because two sources
 * side by side are two scales, and a forecast beside last year is no
 * comparison at all. Each date takes the source that answers for the most of
 * the seven parks, and between equals the one higher here:
 *
 *   1. Parky's forecast: all seven parks, 30 days out;
 *   2. Queue-Times' forecast: Disney's four, about three months out;
 *   3. the household's own wait history, scaled to 1-10 (below): Disney's four;
 *   4. a level a crowd-calendar parser read;
 *   5. what each park measured on the same weekday a year earlier: all seven.
 *
 * A park the chosen source does not know is blank, never filled from another.
 * Each answer says which source it is, so the screen can show it. The resort
 * as a whole on a date is the mean of Disney's parks' own answers.
 *
 * WAIT HISTORY TO BUSYNESS. Queue-Times is polled every few minutes into
 * wait_observations. A day's figure for a park is the mean posted wait
 * across its open rides over the observations that day. The same month-day
 * across the years is averaged, so June 14th has one figure whatever the
 * year. Those month-day figures are then ranked across the whole year the
 * history covers: a day's level is its percentile among them, in tens --
 * the quietest tenth of days is 1, the busiest tenth is 10. Ranking rather
 * than scaling by minutes means a park whose waits are all long still
 * shows which of its days are the quiet ones, which is the question. With
 * fewer than WAIT_HISTORY_MIN_DAYS month-days of history, the ranks would
 * say little, so the history answers nothing and the next tier is asked.
 *
 * WEATHER. Three horizons: a forecast to about 15 days (the National Weather
 * Service for the first week, the average of Open-Meteo's runs after), a
 * sub-seasonal outlook to about six weeks, and the typical figures for the
 * date from ten years of archive, averaged per month-day here. For a date
 * the closest horizon wins, and the cell is marked with which one it was.
 */

import { addDays, compareDates, easterSunday, toDayNumber, todayIn, type CivilDate } from './dates'
import type { TripDestination, TripStage } from './trip'
import { pickLevel, THEME_PARKS, isUniversalPark, UNIVERSAL_PARKS, TripPlanError, parkFromText, type BlackoutRange, type CrowdLevel, type TripPark, type UniversalPark } from './trip-plan'
import type { DayOffInput, Holiday } from './trip-when'
import { outOfSchool, schoolYearSpans, type SchoolYearDay } from './school-year'
import { stayWords, type DayPrice } from './night-cost'
import { chanceOfRain, HOURS_IN_DAY, MIN_RUNS, rainChanceBetween, type HourlyWeather } from './park-hours-weather'

// ---------------------------------------------------------------- facts

export type WeatherHorizon = 'forecast' | 'subseasonal' | 'normal'

export const WEATHER_HORIZONS: readonly WeatherHorizon[] = ['forecast', 'subseasonal', 'normal']

export const WEATHER_HORIZON_WORDS: Record<WeatherHorizon, string> = {
  forecast: 'forecast',
  subseasonal: 'seasonal outlook',
  normal: 'typical for this date',
}

export interface ParkWeather {
  destination: TripDestination
  date: CivilDate
  /** Whole degrees Fahrenheit. */
  highF: number
  lowF: number
  /** 0-100, the chance of measurable rain at any time that day, or nothing when the horizon does not say. */
  precipChance: number | null
  horizon: WeatherHorizon
  source: string
  fetchedOn: CivilDate
}

/** A day's weather as a parser reads it, before the destination, horizon and day of fetch are added. */
export interface ParsedWeatherDay {
  date: CivilDate
  highF: number
  lowF: number
  precipChance: number | null
}

export interface ParkHours {
  destination: TripDestination
  park: TripPark
  date: CivilDate
  /** "HH:MM", the park's own clock. */
  opens: string
  closes: string
  /** When early entry starts, "HH:MM", or nothing that day. */
  earlyEntry: string | null
  /** When extended evening hours end, "HH:MM", or nothing that day. */
  extendedEvening: string | null
  source: string
  fetchedOn: CivilDate
}

export type ParsedParkHours = Omit<ParkHours, 'destination' | 'park' | 'source' | 'fetchedOn'>

export interface WaitObservation {
  source: string
  parkId: string
  parkName: string
  rideId: string
  rideName: string
  isOpen: boolean
  /** Posted minutes while open; nothing while closed. */
  waitMinutes: number | null
  /** The payload's own timestamp, ISO 8601. */
  observedAt: string
}

/** A park's day of waits, summed up: the mean posted wait across its open rides over every observation that day. */
export interface WaitDaySummary {
  parkName: string
  date: CivilDate
  meanWaitMinutes: number
  observations: number
}

export type BusynessSource = 'typed' | 'outlook' | 'wait_history' | 'crowd_level' | 'last_year'

export const BUSYNESS_SOURCE_WORDS: Record<BusynessSource, string> = {
  typed: 'typed by you',
  outlook: 'forecast',
  wait_history: 'from our own wait history',
  crowd_level: 'crowd calendar',
  last_year: 'the same weekday last year, not a forecast',
}

export interface Busyness {
  /** 1 quiet to 10 packed. */
  level: number
  source: BusynessSource
  /** The source's own name, for the screen: "ropedrop", "thrill_data", "typed". */
  detail: string
  fetchedOn: CivilDate | null
}

/** The source key Queue-Times' calendar is stored under in crowd_levels: its forecast, and what days gone by measured. */
export const OUTLOOK_SOURCE = 'queue_times'

/** The source key Parky's forecast is stored under in crowd_levels. */
export const PARKY_SOURCE = 'parky'
/** Parky's terms: one visible link on every page that shows its levels, or anything worked out from them. */
export const PARKY_ATTRIBUTION = { text: 'Crowd forecast from Parky', url: 'https://parkypass.com/' }
/** The seven parks by the names Parky's API takes. */
export type CrowdPark = 'magic_kingdom' | 'epcot' | 'hollywood_studios' | 'animal_kingdom' | UniversalPark
export const PARKY_PARKS: Record<CrowdPark, string> = {
  magic_kingdom: 'magic-kingdom',
  epcot: 'epcot',
  hollywood_studios: 'hollywood-studios',
  animal_kingdom: 'animal-kingdom',
  universal_studios: 'universal-studios-florida',
  islands_of_adventure: 'islands-of-adventure',
  epic_universe: 'epic-universe',
}
/** Every park a day's one source is judged on. */
export const CROWD_PARKS: readonly CrowdPark[] = ['magic_kingdom', 'epcot', 'hollywood_studios', 'animal_kingdom', 'universal_studios', 'islands_of_adventure', 'epic_universe']

export const WAIT_HISTORY_MIN_DAYS = 14

export const QUEUE_TIMES_SOURCE = 'queue_times'
export const QUEUE_TIMES_ATTRIBUTION = { text: 'Powered by Queue-Times.com', url: 'https://queue-times.com/en-US' }

export const OPEN_METEO_SOURCE = 'open_meteo'
export const WEATHER_SERVICE_SOURCE = 'weather_gov'
export const THEMEPARKS_SOURCE = 'themeparks_wiki'

/** The park names Queue-Times uses, as its list gave them on 2026-12-27. The names first shipped were guesses, and no park ever matched. */
export const QUEUE_TIMES_PARKS: Record<'magic_kingdom' | 'epcot' | 'hollywood_studios' | 'animal_kingdom', string> = {
  magic_kingdom: 'Disney Magic Kingdom',
  epcot: 'Epcot',
  hollywood_studios: 'Disney Hollywood Studios',
  animal_kingdom: 'Animal Kingdom',
}
/** The company Queue-Times lists them under, beside Disney's parks everywhere else. */
export const QUEUE_TIMES_GROUP = 'Walt Disney Attractions'

/** Universal Orlando's parks as Queue-Times and ThemeParks.wiki number them (both seen live 2026-12-27). */
export const UNIVERSAL_PARK_IDS: Record<UniversalPark, { queueTimes: string; themeParks: string }> = {
  universal_studios: { queueTimes: '65', themeParks: 'eb3f4560-2383-4a36-9152-6b3e5ed6bc57' },
  islands_of_adventure: { queueTimes: '64', themeParks: '267615cc-8943-4c2a-ae2c-5da728ca591f' },
  epic_universe: { queueTimes: '334', themeParks: '12dbb85b-265f-44e6-bccf-f1faa17211fc' },
}

/** ThemeParks.wiki's destination for Walt Disney World. */
export const THEMEPARKS_WDW_DESTINATION_ID = 'e957da41-3552-4cf6-b636-5babc5cbc4e5'

export const PARK_WEATHER_STALE_AFTER_DAYS = 3
export const PARK_HOURS_STALE_AFTER_DAYS = 7
export const OUTLOOK_STALE_AFTER_DAYS = 14

// ---------------------------------------------------------------- validation

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export function validateParkWeather(w: Pick<ParkWeather, 'date' | 'highF' | 'lowF' | 'precipChance' | 'horizon' | 'source'>): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(w.date)) throw new TripPlanError('A weather row needs a date.')
  if (!Number.isInteger(w.highF) || !Number.isInteger(w.lowF) || w.highF < -50 || w.highF > 130 || w.lowF < -50 || w.lowF > 130) throw new TripPlanError('Temperatures are whole degrees Fahrenheit that a person could stand in.')
  if (w.lowF > w.highF) throw new TripPlanError('The low cannot be above the high.')
  if (w.precipChance !== null && (!Number.isInteger(w.precipChance) || w.precipChance < 0 || w.precipChance > 100)) throw new TripPlanError('The chance of rain is a whole percent, 0 to 100.')
  if (!WEATHER_HORIZONS.includes(w.horizon)) throw new TripPlanError('A weather row is a forecast, a seasonal outlook, or typical for the date.')
  if (!w.source.trim()) throw new TripPlanError('A weather row needs to say where it came from.')
}

export function validateParkHours(h: Pick<ParkHours, 'date' | 'park' | 'opens' | 'closes' | 'earlyEntry' | 'extendedEvening' | 'source'>): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(h.date)) throw new TripPlanError('Park hours need a date.')
  if (!THEME_PARKS.includes(h.park) && !isUniversalPark(h.park)) throw new TripPlanError('Park hours are for the theme parks.')
  for (const t of [h.opens, h.closes, h.earlyEntry, h.extendedEvening]) {
    if (t !== null && !TIME.test(t)) throw new TripPlanError('A park time is hours and minutes, like 09:00.')
  }
  if (!h.source.trim()) throw new TripPlanError('Park hours need to say where they came from.')
}

export function validateWaitObservation(o: WaitObservation): void {
  if (!o.source.trim() || !o.parkId.trim() || !o.rideId.trim()) throw new TripPlanError('A wait observation needs a source, a park and a ride.')
  if (o.waitMinutes !== null && (!Number.isInteger(o.waitMinutes) || o.waitMinutes < 0 || o.waitMinutes > 1440)) throw new TripPlanError('A wait is whole minutes, zero or more.')
  if (Number.isNaN(Date.parse(o.observedAt))) throw new TripPlanError('A wait observation needs the time it was posted.')
}

// ---------------------------------------------------------------- weather

const MONTH_DAY = (date: CivilDate) => date.slice(5, 10)

/** A whole degree, halves away from zero. */
const wholeDegrees = (n: number) => Math.round(n)

/**
 * The typical high and low for each month-day from years of daily archive
 * rows: the mean over the years that have that day, to whole degrees. A
 * February 29th averages only the leap years. Keys are "MM-DD".
 */
export function normalsFromArchive(rows: readonly ParsedWeatherDay[]): Map<string, { highF: number; lowF: number; years: number }> {
  const sums = new Map<string, { high: number; low: number; years: number }>()
  for (const r of rows) {
    const key = MONTH_DAY(r.date)
    const have = sums.get(key) ?? { high: 0, low: 0, years: 0 }
    sums.set(key, { high: have.high + r.highF, low: have.low + r.lowF, years: have.years + 1 })
  }
  const out = new Map<string, { highF: number; lowF: number; years: number }>()
  for (const [key, s] of sums) out.set(key, { highF: wholeDegrees(s.high / s.years), lowF: wholeDegrees(s.low / s.years), years: s.years })
  return out
}

export interface BlendedWeather {
  highF: number
  lowF: number
  precipChance: number | null
  horizon: WeatherHorizon
  fetchedOn: CivilDate
  source: string
}

/**
 * The weather to show for a date: the forecast when there is one, else the
 * seasonal outlook, else what is typical for the date. Each is looked up by
 * the date itself; the horizon on the answer says which one it was.
 */
export function blendWeather(input: {
  forecast: readonly ParkWeather[]
  subseasonal: readonly ParkWeather[]
  normals: readonly ParkWeather[]
  date: CivilDate
}): BlendedWeather | null {
  const tiers: [readonly ParkWeather[], WeatherHorizon][] = [
    [input.forecast, 'forecast'],
    [input.subseasonal, 'subseasonal'],
    [input.normals, 'normal'],
  ]
  for (const [rows, horizon] of tiers) {
    let best: ParkWeather | null = null
    for (const r of rows) {
      if (r.date !== input.date || r.horizon !== horizon) continue
      if (!best || compareDates(r.fetchedOn, best.fetchedOn) > 0) best = r
    }
    if (best) return { highF: best.highF, lowF: best.lowF, precipChance: best.precipChance, horizon, fetchedOn: best.fetchedOn, source: best.source }
  }
  return null
}

/** Weather rows split by horizon, so a caller can hand blendWeather one read. */
export function splitWeather(rows: readonly ParkWeather[]): { forecast: ParkWeather[]; subseasonal: ParkWeather[]; normals: ParkWeather[] } {
  return {
    forecast: rows.filter((r) => r.horizon === 'forecast'),
    subseasonal: rows.filter((r) => r.horizon === 'subseasonal'),
    normals: rows.filter((r) => r.horizon === 'normal'),
  }
}

/**
 * The typical rows to store for a stretch of dates: each date takes its
 * month-day's figure. A date whose month-day the archive never had (a
 * February 29th in ten years without one) gets nothing.
 */
export function normalsForDates(normals: ReadonlyMap<string, { highF: number; lowF: number }>, from: CivilDate, to: CivilDate): ParsedWeatherDay[] {
  const out: ParsedWeatherDay[] = []
  for (let d = from; compareDates(d, to) <= 0; d = addDays(d, 1)) {
    const n = normals.get(MONTH_DAY(d))
    if (n) out.push({ date: d, highF: n.highF, lowF: n.lowF, precipChance: null })
  }
  return out
}

// ---------------------------------------------------------------- how busy

/** A park's month-day levels from its wait history, built once and looked up many times. */
export type WaitHistoryIndex = Map<string, Map<string, { level: number; meanWaitMinutes: number }>>

/** Per park and date on the park's own clock, the mean posted wait across open rides over every observation that day. */
export function summariseWaits(observations: readonly WaitObservation[], timezone: string = 'America/New_York'): WaitDaySummary[] {
  const sums = new Map<string, { parkName: string; date: CivilDate; total: number; count: number }>()
  for (const o of observations) {
    if (!o.isOpen || o.waitMinutes === null) continue
    const date = todayIn(timezone, new Date(o.observedAt))
    const key = `${o.parkName}|${date}`
    const have = sums.get(key) ?? { parkName: o.parkName, date, total: 0, count: 0 }
    sums.set(key, { ...have, total: have.total + o.waitMinutes, count: have.count + 1 })
  }
  return [...sums.values()]
    .map((s) => ({ parkName: s.parkName, date: s.date, meanWaitMinutes: s.total / s.count, observations: s.count }))
    .sort((a, b) => a.parkName.localeCompare(b.parkName) || compareDates(a.date, b.date))
}

/**
 * The index: each park's month-day mean across the years, ranked across the
 * days it has into tens (see the note at the top). A park with too few
 * month-days is left out.
 */
export function indexWaitHistory(summaries: readonly WaitDaySummary[], minDays: number = WAIT_HISTORY_MIN_DAYS): WaitHistoryIndex {
  const perPark = new Map<string, Map<string, { total: number; years: number }>>()
  for (const s of summaries) {
    const days = perPark.get(s.parkName) ?? new Map()
    const key = MONTH_DAY(s.date)
    const have = days.get(key) ?? { total: 0, years: 0 }
    days.set(key, { total: have.total + s.meanWaitMinutes, years: have.years + 1 })
    perPark.set(s.parkName, days)
  }
  const out: WaitHistoryIndex = new Map()
  for (const [parkName, days] of perPark) {
    if (days.size < minDays) continue
    const means = [...days].map(([key, d]) => ({ key, mean: d.total / d.years }))
    const sorted = means.map((m) => m.mean).sort((a, b) => a - b)
    const n = sorted.length
    const levels = new Map<string, { level: number; meanWaitMinutes: number }>()
    for (const m of means) {
      // Percentile rank: how many days are no busier than this one, out of all days, in tens.
      let atOrBelow = 0
      for (const v of sorted) if (v <= m.mean) atOrBelow += 1
      const level = Math.max(1, Math.min(10, Math.ceil((10 * atOrBelow) / n)))
      levels.set(m.key, { level, meanWaitMinutes: Math.round(m.mean * 10) / 10 })
    }
    out.set(parkName, levels)
  }
  return out
}

/** The park names the wait history is filed under: Queue-Times' own names. */
export type WaitParkNames = Partial<Record<TripPark, string>>

/**
 * How busy a park is on a date from the household's own wait history alone
 * (D28), for a test or a screen that wants that tier by itself. Everything
 * the calendar reads goes through busynessFor instead.
 */
export function waitHistoryToBusyness(
  observations: readonly WaitObservation[],
  args: { date: CivilDate; park: TripPark; parkNames?: WaitParkNames },
): Busyness | null {
  return busynessFromWaits(indexWaitHistory(summariseWaits(observations)), args.date, args.park, args.parkNames ?? QUEUE_TIMES_PARKS, null)
}

function busynessFromWaits(index: WaitHistoryIndex, date: CivilDate, park: TripPark, parkNames: WaitParkNames, fetchedOn: CivilDate | null): Busyness | null {
  const name = parkNames[park]
  if (!name) return null
  const hit = index.get(name)?.get(MONTH_DAY(date))
  if (!hit) return null
  return { level: hit.level, source: 'wait_history', detail: `${name}: ${hit.meanWaitMinutes} min average wait on this date`, fetchedOn }
}

/** Everything busynessFor can draw on, gathered once by the engine. */
export interface BusynessSources {
  /** Forecast rows (crowd_levels from Parky or Queue-Times). */
  outlook?: readonly CrowdLevel[]
  /** The household's own wait history, indexed; or the raw summaries. */
  waitHistory?: WaitHistoryIndex | readonly WaitDaySummary[]
  waitParkNames?: WaitParkNames
  /** The newest observation's day, for the age shown. */
  waitHistoryAsOf?: CivilDate | null
  /** Crowd-calendar rows, typed ones included. */
  crowdLevels?: readonly CrowdLevel[]
  /** Typed rows, when kept apart from the fetched ones; otherwise found by source in crowdLevels. */
  typed?: readonly CrowdLevel[]
  /** What each park measured on days gone by, for the days nothing forecasts. */
  measured?: MeasuredLevels
}

/** The last time the crowd calendars were asked, whatever came of it. */
export interface CrowdCalendarTry {
  on: CivilDate
  kept: number
  problem: string | null
}

/** One read of the past year's crowds and the crowd calendar: going on, or done. */
export interface CrowdRun {
  startedAt: Date
  /** Null while it is going. */
  finishedAt: Date | null
  doing: 'past' | 'calendar' | null
  /** Null when this run did not read it, or has not yet. */
  past: { pages: number; of: number; kept: number; notes: string[] } | null
  calendar: { kept: number; problem: string | null } | null
}

/** What a run is doing, or what it did, a line each. */
export function crowdRunWords(run: CrowdRun): string[] {
  const { past, calendar } = run
  if (run.finishedAt === null) {
    if (run.doing === 'calendar') return ['Asking Thrill Data.']
    return [past && past.of > 0 ? `Reading how busy each park was over the past year: page ${past.pages} of ${past.of}.` : 'Starting.']
  }
  const lines: string[] = []
  if (past) {
    if (past.kept > 0) lines.push(`How busy each park was over the past year: ${past.kept.toLocaleString('en-US')} park-days read from ${past.pages} pages.`)
    else if (past.notes.length === 0) lines.push('How busy each park was over the past year: already up to date.')
    lines.push(...past.notes)
  }
  if (calendar) lines.push(calendar.problem ? `Thrill Data brought nothing. ${calendar.problem}` : `Thrill Data: ${calendar.kept.toLocaleString('en-US')} park-days read.`)
  return lines
}

// ---------------------------------------------------------------- the same weekday last year

/** Measured levels by park and date. */
export type MeasuredLevels = ReadonlyMap<string, CrowdLevel>

const measuredKey = (park: TripPark, date: CivilDate) => `${park}|${date}`

/** Of the outlook's rows, the ones read after their day had passed: what happened, not what was forecast. */
export function measuredLevels(levels: readonly CrowdLevel[]): MeasuredLevels {
  return new Map(levels.filter((l) => l.source === OUTLOOK_SOURCE && compareDates(l.date, l.fetchedOn) < 0).map((l) => [measuredKey(l.park, l.date), l]))
}

/** 52 weeks, so a Saturday is measured by a Saturday and Thanksgiving by Thanksgiving. Easter moves, and is followed below. */
export const YEAR_BACK_DAYS = 364
/** How far back measured levels are kept and read: a year, and the month it starts in. */
export const MEASURED_MONTHS = 13

/**
 * The months of measured days one park still needs read, oldest first.
 * `readOn` is the day each month was last read. A month gone by is read once
 * it is over and never again; the one running, about once a week.
 */
export function measuredMonthsToRead(today: CivilDate, readOn: ReadonlyMap<string, CivilDate>): string[] {
  const now = monthOf(today)
  return Array.from({ length: MEASURED_MONTHS }, (_, i) => shiftMonth(now, i + 1 - MEASURED_MONTHS)).filter((month) => {
    const read = readOn.get(month)
    if (!read) return true
    return month === now ? compareDates(today, read) >= 7 : monthOf(read) <= month
  })
}

/** Parks that opened lately. A park's first year is no guide to the ones after it. */
export const PARK_OPENED: Partial<Record<TripPark, CivilDate>> = { epic_universe: '2025-05-22' }

/** Two weeks of spring break before Easter to the Sunday after it: the days that move with it. */
const EASTER_BEFORE = 14
const EASTER_AFTER = 7
const nearEaster = (date: CivilDate, easter: CivilDate) => {
  const away = toDayNumber(date) - toDayNumber(easter)
  return away >= -EASTER_BEFORE && away <= EASTER_AFTER
}

/**
 * The day a date is measured by, `back` years earlier. Around Easter it is the
 * same day around that year's Easter; any other day never lands in that
 * year's Easter weeks, and takes the nearest week outside them. Checked on
 * March 1 to May 15, 2026 at four parks: 17 points off, against 22 without.
 */
export function sameDayBack(date: CivilDate, back: number): CivilDate {
  const year = Number(date.slice(0, 4))
  const easter = easterSunday(year)
  const earlier = easterSunday(year - back)
  if (nearEaster(date, easter)) return addDays(earlier, toDayNumber(date) - toDayNumber(easter))
  const then = addDays(date, -YEAR_BACK_DAYS * back)
  for (const weeks of [0, -1, 1, -2, 2, -3, 3]) {
    const day = addDays(then, weeks * 7)
    if (!nearEaster(day, earlier)) return day
  }
  return then
}

/**
 * How busy a park was on the same weekday 52 weeks earlier (or 104, and so
 * on, for a date further out than a year), for a date nothing forecasts.
 * Never a forecast, and the source says so.
 *
 * Checked against Queue-Times' own days, January to December 2026: off by
 * 12 to 18 points in 100 for Magic Kingdom, EPCOT, Universal Studios and
 * Islands of Adventure, against 17 to 25 for always saying the park's
 * average. Epic Universe's first year misled (33 points, worse than its
 * average), while the mean of Universal's other two parks came within 17; so
 * a day that falls in a park's first year is read off the resort's others.
 */
export function sameDayLastYear(measured: MeasuredLevels, date: CivilDate, park: TripPark): Busyness | null {
  for (let back = 1; back <= 3; back += 1) {
    const then = sameDayBack(date, back)
    const opened = PARK_OPENED[park]
    const firstYear = opened !== undefined && compareDates(then, addDays(opened, YEAR_BACK_DAYS)) < 0
    const parks = firstYear ? (isUniversalPark(park) ? UNIVERSAL_PARKS : THEME_PARKS).filter((p) => p !== park) : [park]
    const found = parks.flatMap((p) => measured.get(measuredKey(p, then)) ?? [])
    if (found.length === 0) continue
    return { level: Math.round(found.reduce((s, l) => s + l.level, 0) / found.length), source: 'last_year', detail: OUTLOOK_SOURCE, fetchedOn: found[0]!.fetchedOn }
  }
  return null
}

const fromCrowd = (l: CrowdLevel, source: BusynessSource): Busyness => ({ level: l.level, source, detail: l.source, fetchedOn: l.fetchedOn })

const TIER_ORDER: BusynessSource[] = ['typed', 'outlook', 'wait_history', 'crowd_level', 'last_year']

/** The mean of the theme parks that answered, labelled with the best tier among them and how many parks it covers. */
function meanOfParks(answers: readonly (Busyness | null)[]): Busyness | null {
  const found = answers.filter((b): b is Busyness => b !== null)
  if (found.length === 0) return null
  const mean = found.reduce((s, b) => s + b.level, 0) / found.length
  const best = found.reduce((a, b) => (TIER_ORDER.indexOf(b.source) < TIER_ORDER.indexOf(a.source) ? b : a))
  return { level: Math.round(mean * 10) / 10, source: best.source, detail: `${found.length} of 4 parks`, fetchedOn: best.fetchedOn }
}

/** Crowd rows by date, indexed once an array: a year of seven parks is asked for thousands of times a page. */
const rowsByDate = new WeakMap<readonly CrowdLevel[], ReadonlyMap<CivilDate, readonly CrowdLevel[]>>()
const NO_ROWS: readonly CrowdLevel[] = []
function rowsOn(levels: readonly CrowdLevel[] | undefined, date: CivilDate): readonly CrowdLevel[] {
  if (!levels) return NO_ROWS
  let index = rowsByDate.get(levels)
  if (!index) {
    const made = new Map<CivilDate, CrowdLevel[]>()
    for (const l of levels) {
      const day = made.get(l.date)
      if (day) day.push(l)
      else made.set(l.date, [l])
    }
    index = made
    rowsByDate.set(levels, index)
  }
  return index.get(date) ?? NO_ROWS
}

const isForecast = (l: CrowdLevel) => l.source === PARKY_SOURCE || l.source === OUTLOOK_SOURCE

/** Every park's answer on a date from the one source that knows the most of them; the order is at the top of the file. */
function dayFromOneSource(date: CivilDate, crowd: readonly CrowdLevel[], outlook: readonly CrowdLevel[], sources: BusynessSources): ReadonlyMap<TripPark, Busyness> {
  const index = sources.waitHistory instanceof Map ? sources.waitHistory : sources.waitHistory ? indexWaitHistory(sources.waitHistory) : null
  const from = (rows: readonly CrowdLevel[], source: BusynessSource) => (p: TripPark) => {
    const l = pickLevel(rows, date, p)
    return l ? fromCrowd(l, source) : null
  }
  const kinds: ((p: TripPark) => Busyness | null)[] = [
    from(outlook.filter((l) => l.source === PARKY_SOURCE), 'outlook'),
    from(outlook.filter((l) => l.source !== PARKY_SOURCE), 'outlook'),
    (p) => (index ? busynessFromWaits(index, date, p, sources.waitParkNames ?? QUEUE_TIMES_PARKS, sources.waitHistoryAsOf ?? null) : null),
    from(crowd.filter((l) => l.source !== 'typed' && !isForecast(l)), 'crowd_level'),
    (p) => (sources.measured ? sameDayLastYear(sources.measured, date, p) : null),
  ]
  let best: ReadonlyMap<TripPark, Busyness> = new Map()
  for (const kind of kinds) {
    const day = new Map<TripPark, Busyness>()
    for (const p of CROWD_PARKS) {
      const b = kind(p)
      if (b) day.set(p, b)
    }
    if (day.size > best.size) best = day
    if (best.size === CROWD_PARKS.length) break
  }
  return best
}

/**
 * The one answer to "how busy" for a date and a park (D28): a typed level,
 * else that day's one source (the order at the top of the file), and the
 * answer says which it was. Any other park is the resort as a whole: a
 * resort-wide figure a person typed, else the mean of Disney's parks' own
 * answers, else a resort-wide figure the forecast or a crowd calendar gave.
 */
export function busynessFor(input: { date: CivilDate; park: TripPark } & BusynessSources): Busyness | null {
  const { date, park } = input
  const crowd = rowsOn(input.crowdLevels, date)
  const typed = input.typed ? rowsOn(input.typed, date) : crowd.filter((l) => l.source === 'typed')
  const outlook = input.outlook ? rowsOn(input.outlook, date) : crowd.filter(isForecast)
  const typedFor = (p: TripPark) => {
    const l = pickLevel(typed, date, p)
    return l ? fromCrowd(l, 'typed') : null
  }
  const day = dayFromOneSource(date, crowd, outlook, input)
  const own = (p: TripPark): Busyness | null => typedFor(p) ?? day.get(p) ?? null
  // The resort-wide figure is Disney's.
  if (THEME_PARKS.includes(park) || isUniversalPark(park)) return own(park)
  const whole = (rows: readonly CrowdLevel[], source: BusynessSource) => {
    const l = pickLevel(rows, date, 'other')
    return l ? fromCrowd(l, source) : null
  }
  return typedFor('other') ?? meanOfParks(THEME_PARKS.map(own)) ?? whole(outlook, 'outlook') ?? whole(crowd.filter((l) => l.source !== 'typed' && !isForecast(l)), 'crowd_level')
}

// ---------------------------------------------------------------- the calendar (D29)

export interface CalendarCell {
  date: CivilDate
  /** 1-31, for the grid. */
  day: number
  weekend: boolean
  past: boolean
  today: boolean
  weather: BlendedWeather | null
  busyness: Busyness | null
  /** Each theme park's own answer (D54), for the tapped day; the grid shows only the one figure above. */
  parks: { park: TripPark; busyness: Busyness | null }[]
  /** The theme park that closes first that day, and when. */
  earliestClose: { park: TripPark; closes: string } | null
  daysOff: string[]
  holidays: string[]
  blackouts: string[]
  /**
   * No school that day (D48, D59): a weekend, one of the household's days
   * off school, or a day outside every school year the calendar knows (a
   * summer). A federal holiday counts only when the school calendar says so,
   * because a school can stay open on one.
   */
  noSchool: boolean
  /** The household's trips on this day (D54), plans first, each saying whether the day is its first or last. */
  trips: CalendarTripDay[]
  /** What a night costs at the household's usual stay, and its $ to $$$$$ step (D65, proposed); null on a past day or one nothing prices. */
  price: DayPrice | null
}

/** On a day two trips share, the more settled one is drawn first. */
const STAGE_ORDER: Record<Exclude<TripStage, 'put_away'>, number> = { plan: 0, locked: 1, working: 2 }

/** A trip as the calendar draws it (D54): its days and its stage, a put-away trip left out by the caller. */
export interface CalendarTrip {
  id: string
  name: string
  startDate: CivilDate
  endDate: CivilDate
  stage: Exclude<TripStage, 'put_away'>
}

export interface CalendarTripDay {
  id: string
  name: string
  stage: CalendarTrip['stage']
  starts: boolean
  ends: boolean
}

/** The trips on a date, plans first, then by start date and name, so a band keeps its row along the week. */
function tripsOn(trips: readonly CalendarTrip[], date: CivilDate): CalendarTripDay[] {
  return trips
    .filter((t) => compareDates(t.startDate, date) <= 0 && compareDates(date, t.endDate) <= 0)
    .sort((a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] || compareDates(a.startDate, b.startDate) || a.name.localeCompare(b.name))
    .map((t) => ({ id: t.id, name: t.name, stage: t.stage, starts: t.startDate === date, ends: t.endDate === date }))
}

export interface CalendarMonth {
  month: string
  /** "June 2027". */
  label: string
  /** Rows of seven, Sunday first, padded with nulls at the ends. */
  weeks: (CalendarCell | null)[][]
  previous: string
  next: string
  /** The month's park hours as stored, for the day a person taps. */
  hours: ParkHours[]
  /** The newest day each kind of data was fetched, for the age shown. */
  freshness: { weather: CivilDate | null; hours: CivilDate | null; busyness: CivilDate | null }
  /** Which weather horizons the month shows, for the legend. */
  horizonsShown: WeatherHorizon[]
  /** Which busyness sources the month shows, for the legend. */
  busynessSourcesShown: BusynessSource[]
  /** The stay the prices are for, in words ("any Disney resort"), and how many nights of the coming year are priced; null when no day is. */
  prices: { stay: string; scaleNights: number } | null
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${MONTH_NAMES[m - 1]} ${y}`
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const total = y * 12 + (m - 1) + by
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`
}

/** The first and last date of a month. */
export function monthBounds(month: string): { from: CivilDate; to: CivilDate } {
  const from: CivilDate = `${month}-01`
  const to = addDays(`${shiftMonth(month, 1)}-01`, -1)
  return { from, to }
}

/** "2027-06" for any date. */
export const monthOf = (date: CivilDate): string => date.slice(0, 7)

/** The earliest closing time among the theme parks that have hours that day. Extended evening does not count: it is for resort guests. */
export function earliestClose(hours: readonly ParkHours[], date: CivilDate): { park: TripPark; closes: string } | null {
  let best: { park: TripPark; closes: string } | null = null
  for (const h of hours) {
    if (h.date !== date || !THEME_PARKS.includes(h.park)) continue
    if (!best || h.closes < best.closes) best = { park: h.park, closes: h.closes }
  }
  return best
}

function weekdayOf(date: CivilDate): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/**
 * A month as the calendar shows it (D29): a cell per day with the weather
 * and its horizon, how busy and its source, the earliest park close, the
 * days off school, the federal holidays and the blocked-out stretches. The
 * engine gathers the inputs for the month; this lays them out. D54 adds each
 * theme park's own answer for the tapped day, and the household's trips on
 * each day.
 */
export function calendarMonth(input: {
  month: string
  weather: readonly ParkWeather[]
  hours: readonly ParkHours[]
  busyness: BusynessSources
  /** Every day off the household has, not only this month's: a school year's ends can be months away. */
  daysOff: readonly (DayOffInput & { schoolYear?: string })[]
  /** The stated first and last days of school (D59). */
  schoolYearDays?: readonly Pick<SchoolYearDay, 'schoolYear' | 'which' | 'date'>[]
  holidays: readonly Holiday[]
  blackouts: readonly BlackoutRange[]
  today: CivilDate
  /** The household's trips not put away (D54). */
  trips?: readonly CalendarTrip[]
  /** Each day's price at the usual stay (D65, proposed), from dayPrices. */
  prices?: { stay: string; days: readonly DayPrice[]; scaleNights: number }
}): CalendarMonth {
  const { from, to } = monthBounds(input.month)
  const yearDays = input.schoolYearDays ?? []
  const spans = schoolYearSpans(input.daysOff, yearDays)
  const split = splitWeather(input.weather)
  const cells: CalendarCell[] = []
  for (let d = from; compareDates(d, to) <= 0; d = addDays(d, 1)) {
    const wd = weekdayOf(d)
    const daysOff = input.daysOff.filter((o) => o.date === d).map((o) => o.label)
    cells.push({
      date: d,
      day: Number(d.slice(8, 10)),
      weekend: wd === 0 || wd === 6,
      past: compareDates(d, input.today) < 0,
      today: d === input.today,
      weather: blendWeather({ ...split, date: d }),
      busyness: busynessFor({ ...input.busyness, date: d, park: 'other' }),
      parks: THEME_PARKS.map((park) => ({ park, busyness: busynessFor({ ...input.busyness, date: d, park }) })),
      earliestClose: earliestClose(input.hours, d),
      daysOff,
      holidays: input.holidays.filter((h) => h.date === d).map((h) => h.name),
      blackouts: blackoutsOn(input.blackouts, d),
      noSchool: outOfSchool(d, input.daysOff, yearDays, spans),
      trips: tripsOn(input.trips ?? [], d),
      price: compareDates(d, input.today) < 0 ? null : (input.prices?.days.find((p) => p.date === d) ?? null),
    })
  }
  const weeks: (CalendarCell | null)[][] = []
  let row: (CalendarCell | null)[] = Array.from({ length: weekdayOf(from) }, () => null)
  for (const cell of cells) {
    row.push(cell)
    if (row.length === 7) {
      weeks.push(row)
      row = []
    }
  }
  if (row.length > 0) {
    while (row.length < 7) row.push(null)
    weeks.push(row)
  }
  const newest = (dates: (CivilDate | null | undefined)[]) => dates.reduce<CivilDate | null>((best, d) => (d && (!best || compareDates(d, best) > 0) ? d : best), null)
  return {
    month: input.month,
    label: monthLabel(input.month),
    weeks,
    previous: shiftMonth(input.month, -1),
    next: shiftMonth(input.month, 1),
    hours: input.hours.filter((h) => monthOf(h.date) === input.month).sort((a, b) => compareDates(a.date, b.date) || a.park.localeCompare(b.park)),
    freshness: {
      weather: newest(cells.map((c) => c.weather?.fetchedOn)),
      hours: newest(input.hours.filter((h) => monthOf(h.date) === input.month).map((h) => h.fetchedOn)),
      busyness: newest(cells.map((c) => c.busyness?.fetchedOn)),
    },
    horizonsShown: WEATHER_HORIZONS.filter((h) => cells.some((c) => c.weather?.horizon === h)),
    busynessSourcesShown: TIER_ORDER.filter((s) => cells.some((c) => c.busyness?.source === s)),
    prices: input.prices && cells.some((c) => c.price !== null) ? { stay: stayWords(input.prices.stay), scaleNights: input.prices.scaleNights } : null,
  }
}

function blackoutsOn(blackouts: readonly BlackoutRange[], date: CivilDate): string[] {
  return blackouts.filter((b) => compareDates(b.from, date) <= 0 && compareDates(date, b.to) <= 0).map((b) => b.label)
}

// ---------------------------------------------------------------- the year strip (D48)

export interface YearStripDay {
  date: CivilDate
  /** How busy for the whole resort, as the month's cell reads it; null when nothing is known. */
  level: number | null
  cantGo: boolean
  past: boolean
  /** A trip on this day (D54): a plan wins over one being worked out. */
  trip: CalendarTrip['stage'] | null
  /** How good a trip leaving this day is (D55), 1 the best fifth to 5; null when no trip leaves it or no ranking was given. */
  start: number | null
}

export interface YearStripMonth {
  month: string
  /** "Oct", or "Jan 27" where a new year starts. */
  label: string
  days: YearStripDay[]
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The first and last date of the twelve months from a month on: the year strip's stretch. */
export function yearStripBounds(fromMonth: string): { from: CivilDate; to: CivilDate } {
  return { from: monthBounds(fromMonth).from, to: monthBounds(shiftMonth(fromMonth, 11)).to }
}

/**
 * The strip of twelve months above the calendar (D48): a sliver a day, how
 * busy for the whole resort (the same busynessFor the month's cells read)
 * and whether we can go, and which days a trip covers (D54). Given
 * Explore's ranking (D55), each day also carries how good a trip leaving
 * it is, and the strip is shaded by that (D48 (3)); nothing about it is
 * stored.
 */
export function yearStrip(input: {
  fromMonth: string
  busyness: BusynessSources
  blackouts: readonly BlackoutRange[]
  today: CivilDate
  trips?: readonly CalendarTrip[]
  /** Explore's step for each start date (D55). */
  startSteps?: Readonly<Record<CivilDate, number>>
}): YearStripMonth[] {
  const months: YearStripMonth[] = []
  for (let i = 0; i < 12; i++) {
    const month = shiftMonth(input.fromMonth, i)
    const { from, to } = monthBounds(month)
    const days: YearStripDay[] = []
    for (let d = from; compareDates(d, to) <= 0; d = addDays(d, 1)) {
      days.push({
        date: d,
        level: busynessFor({ ...input.busyness, date: d, park: 'other' })?.level ?? null,
        cantGo: blackoutsOn(input.blackouts, d).length > 0,
        past: compareDates(d, input.today) < 0,
        trip: tripsOn(input.trips ?? [], d)[0]?.stage ?? null,
        start: input.startSteps?.[d] ?? null,
      })
    }
    const m = Number(month.slice(5, 7))
    months.push({ month, label: i > 0 && m === 1 ? `Jan ${month.slice(2, 4)}` : SHORT_MONTHS[m - 1]!, days })
  }
  return months
}

export function dataAge(fetchedOn: CivilDate | null, today: CivilDate): string {
  if (!fetchedOn) return 'never fetched'
  const days = Math.max(0, compareDates(today, fetchedOn))
  if (days === 0) return 'fetched today'
  if (days === 1) return 'fetched yesterday'
  return `fetched ${days} days ago`
}

// ---------------------------------------------------------------- what came back from a fetch

export interface Parsed<T> {
  rows: T[]
  /** Why there is nothing, in words for the screen. Null when something was read. */
  reason: string | null
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const civil = (v: unknown): CivilDate | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)

/**
 * Open-Meteo's daily block, as the archive answers it:
 * {daily: {time: [...], temperature_2m_max: [...], temperature_2m_min: [...]}}.
 * Temperatures are read as the unit that was asked for (Fahrenheit) and
 * rounded to whole degrees; a day with a null in either temperature is
 * skipped. Anything else is nothing with a reason. The chance of rain is
 * never read here: Open-Meteo's daily figure is the day's wettest single
 * hour, not the day (parseOpenMeteoRainRuns reads the day).
 */
export function parseOpenMeteoDaily(json: unknown): Parsed<ParsedWeatherDay> {
  if (!isRecord(json)) return { rows: [], reason: 'The weather service did not answer with JSON.' }
  if (typeof json.error !== 'undefined' && json.error) return { rows: [], reason: `The weather service refused: ${typeof json.reason === 'string' ? json.reason : 'no reason given'}.` }
  const daily = json.daily
  if (!isRecord(daily) || !Array.isArray(daily.time)) return { rows: [], reason: 'The answer had no daily block.' }
  const highs = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : []
  const lows = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : []
  const rows: ParsedWeatherDay[] = []
  daily.time.forEach((t, i) => {
    const date = civil(t)
    const high = finite(highs[i])
    const low = finite(lows[i])
    if (!date || high === null || low === null) return
    if (high < -50 || high > 130 || low < -50 || low > 130) return
    rows.push({ date, highF: wholeDegrees(high), lowF: wholeDegrees(Math.min(low, high)), precipChance: null })
  })
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: 'The daily block had no readable days.' }
}

/** An hourly answer's block, or why there is none. */
function hourlyBlock(json: unknown, who: string): { block: Record<string, unknown>; times: unknown[] } | { reason: string } {
  if (!isRecord(json)) return { reason: `The ${who} service did not answer with JSON.` }
  if (typeof json.error !== 'undefined' && json.error) return { reason: `The ${who} service refused: ${typeof json.reason === 'string' ? json.reason : 'no reason given'}.` }
  const hourly = json.hourly
  if (!isRecord(hourly) || !Array.isArray(hourly.time)) return { reason: 'The answer had no hourly block.' }
  return { block: hourly, times: hourly.time }
}

const hourOf = (v: unknown): number | null => {
  const hour = typeof v === 'string' ? /T(\d{2}):00/.exec(v)?.[1] : undefined
  return hour === undefined ? null : Number(hour)
}

/** A day may miss one hour and still be read: the hour the clocks skip, or the last one of the last day. */
const HOURS_ENOUGH = HOURS_IN_DAY - 1

/**
 * The temperature over every forecast run, per date, from the same answer as
 * the rain ({hourly: {time: [...], temperature_2m_member01_...: [...]}}).
 * The high is the average of the runs' own highs, and the low of their lows;
 * `tempsF` is their average at each hour, so a park's high over its open
 * hours is never above the day's. One run alone is never read: past a week a
 * single run said 81 where the average of 82 said 68 (January 8, 2027,
 * checked December 27, 2026). A skipped hour takes the one before it.
 */
export function parseOpenMeteoTempRuns(json: unknown): Parsed<{ date: CivilDate; highF: number; lowF: number; tempsF: number[] }> {
  const read = hourlyBlock(json, 'weather')
  if ('reason' in read) return { rows: [], reason: read.reason }
  const days = new Map<CivilDate, number[][]>()
  for (const [key, series] of Object.entries(read.block)) {
    if (!key.startsWith('temperature_2m') || !Array.isArray(series)) continue
    const run = new Map<CivilDate, Map<number, number>>()
    read.times.forEach((t, i) => {
      const date = civil(t)
      const hour = hourOf(t)
      const temp = finite(series[i])
      if (!date || hour === null || temp === null || temp < -50 || temp > 130) return
      run.set(date, (run.get(date) ?? new Map<number, number>()).set(hour, temp))
    })
    for (const [date, byHour] of run) {
      if (byHour.size < HOURS_ENOUGH) continue
      const temps: number[] = []
      for (let h = 0; h < HOURS_IN_DAY; h++) temps.push(byHour.get(h) ?? temps[h - 1] ?? byHour.get(h + 1) ?? 0)
      days.set(date, [...(days.get(date) ?? []), temps])
    }
  }
  const mean = (of: readonly number[]) => wholeDegrees(of.reduce((a, b) => a + b, 0) / of.length)
  const rows = [...days].flatMap(([date, runs]) =>
    runs.length < MIN_RUNS
      ? []
      : [{ date, highF: mean(runs.map((r) => Math.max(...r))), lowF: mean(runs.map((r) => Math.min(...r))), tempsF: Array.from({ length: HOURS_IN_DAY }, (_, h) => mean(runs.map((r) => r[h] ?? 0))) }],
  )
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: 'No date had enough forecast runs to give a temperature.' }
}

/**
 * Every forecast run's rain, hour by hour, from Open-Meteo's ensemble
 * endpoint: the same forecast run many times over, one hourly series in
 * inches a run (precipitation_member01_ncep_gefs05, ...), every model asked
 * for together. A figure stamped 10:00 is the rain of the hour before it, so
 * it is kept as the hour from 9, and one stamped midnight as the last hour of
 * the day before. A run counts for a date only when it has the whole day.
 *
 * The chance of rain is worked out from these (rainChanceBetween), over the
 * whole day or a park's open hours. The forecast endpoint's own figure is the
 * chance in the day's wettest single hour, which reads far too dry: 18% on a
 * day when half the runs had rain (January 5, 2027, checked December 27, 2026).
 */
export function parseOpenMeteoRainRuns(json: unknown): Parsed<{ date: CivilDate; rainRuns: number[][] }> {
  const read = hourlyBlock(json, 'rain')
  if ('reason' in read) return { rows: [], reason: read.reason }
  const slots = read.times.map((t) => {
    const date = civil(t)
    const hour = hourOf(t)
    if (!date || hour === null) return null
    return hour === 0 ? { date: addDays(date, -1), hour: HOURS_IN_DAY - 1 } : { date, hour: hour - 1 }
  })
  const days = new Map<CivilDate, number[][]>()
  for (const [key, series] of Object.entries(read.block)) {
    if (!key.startsWith('precipitation') || !Array.isArray(series)) continue
    const run = new Map<CivilDate, { hours: number[]; seen: Set<number> }>()
    slots.forEach((slot, i) => {
      const inches = finite(series[i])
      if (!slot || inches === null) return
      const day = run.get(slot.date) ?? { hours: Array<number>(HOURS_IN_DAY).fill(0), seen: new Set<number>() }
      day.hours[slot.hour] = (day.hours[slot.hour] ?? 0) + Math.max(0, Math.round(inches * 1000))
      day.seen.add(slot.hour)
      run.set(slot.date, day)
    })
    for (const [date, day] of run) if (day.seen.size >= HOURS_ENOUGH) days.set(date, [...(days.get(date) ?? []), day.hours])
  }
  const rows = [...days].flatMap(([date, rainRuns]) => (rainRuns.length >= MIN_RUNS ? [{ date, rainRuns }] : []))
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: 'No date had enough forecast runs to give a chance of rain.' }
}

/** The forecast, day by day, from one answer holding every run's temperature and rain: the day's own figures, and the hours a park's are worked out from. A day without its rain runs says nothing about rain. */
export function parseOpenMeteoRuns(json: unknown): { days: Parsed<ParsedWeatherDay>; hourly: HourlyWeather[]; rainReason: string | null } {
  const temps = parseOpenMeteoTempRuns(json)
  const rain = parseOpenMeteoRainRuns(json)
  const runsOf = new Map(rain.rows.map((r) => [r.date, r.rainRuns]))
  return {
    days: { rows: temps.rows.map(({ date, highF, lowF }) => ({ date, highF, lowF, precipChance: rainChanceBetween(runsOf.get(date) ?? [], 0, HOURS_IN_DAY) })), reason: temps.reason },
    hourly: temps.rows.map(({ date, tempsF }) => ({ date, tempsF, rainRuns: runsOf.get(date) ?? [], chances: null })),
    rainReason: rain.reason,
  }
}

/** One date of the National Weather Service's hourly forecast, holding only the hours it covers. */
export interface WeatherServiceDay {
  date: CivilDate
  hours: ReadonlyMap<number, { tempF: number; chance: number }>
}

/** A date the forecast stops partway through still counts once it is past the afternoon, when the high comes. */
const PAST_THE_HIGH = 18

/** Where a point's hourly forecast is, from {properties: {forecastHourly}}; only ever an address of the service itself. */
export function weatherServiceHoursUrl(json: unknown): string | null {
  const url = isRecord(json) && isRecord(json.properties) ? json.properties.forecastHourly : null
  return typeof url === 'string' && /^https:\/\/api\.weather\.gov\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast\/hourly$/.test(url) ? url : null
}

/** The National Weather Service's hourly forecast: {properties: {periods: [{startTime, temperature, temperatureUnit, probabilityOfPrecipitation: {value}}]}}, times on the park's own clock. */
export function parseWeatherServiceHours(json: unknown): Parsed<WeatherServiceDay> {
  const periods = isRecord(json) && isRecord(json.properties) ? json.properties.periods : null
  if (!Array.isArray(periods)) return { rows: [], reason: 'The National Weather Service did not answer with an hourly forecast.' }
  const days = new Map<CivilDate, Map<number, { tempF: number; chance: number }>>()
  for (const p of periods) {
    if (!isRecord(p) || p.temperatureUnit !== 'F') continue
    const date = civil(p.startTime)
    const hour = hourOf(p.startTime)
    const temp = finite(p.temperature)
    const chance = isRecord(p.probabilityOfPrecipitation) ? finite(p.probabilityOfPrecipitation.value) : null
    if (!date || hour === null || temp === null || chance === null || temp < -50 || temp > 130 || chance < 0 || chance > 100) continue
    days.set(date, (days.get(date) ?? new Map<number, { tempF: number; chance: number }>()).set(hour, { tempF: wholeDegrees(temp), chance: Math.round(chance) }))
  }
  const rows = [...days].flatMap(([date, hours]) => (Math.max(...hours.keys()) >= PAST_THE_HIGH ? [{ date, hours }] : []))
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: 'The National Weather Service gave no whole day.' }
}

export interface ForecastDay extends ParsedWeatherDay {
  source: string
  hourly: HourlyWeather
}

/**
 * The forecast Ballast keeps: the National Weather Service for the days it
 * covers (about a week, set by forecasters who know the place), and the
 * average of the runs after that. An hour it leaves out takes the runs'
 * temperature; its chance is 0 when the hour has gone by, else the last it
 * gave. A date with hours missing and no runs behind it is left out.
 */
export function bestForecast(runs: { days: readonly ParsedWeatherDay[]; hourly: readonly HourlyWeather[] }, service: readonly WeatherServiceDay[]): ForecastDay[] {
  const kept = new Map<CivilDate, ForecastDay>()
  const hourlyOf = new Map(runs.hourly.map((h) => [h.date, h]))
  for (const day of runs.days) {
    const hourly = hourlyOf.get(day.date)
    if (hourly) kept.set(day.date, { ...day, source: OPEN_METEO_SOURCE, hourly })
  }
  for (const { date, hours } of service) {
    const behind = hourlyOf.get(date)
    if (hours.size < HOURS_IN_DAY && !behind) continue
    const first = Math.min(...hours.keys())
    const tempsF: number[] = []
    const chances: number[] = []
    for (let h = 0; h < HOURS_IN_DAY; h++) {
      const said = hours.get(h)
      tempsF.push(said ? said.tempF : behind?.tempsF[h] ?? 0)
      chances.push(said ? said.chance : h < first ? 0 : chances[h - 1] ?? 0)
    }
    const hourly: HourlyWeather = { date, tempsF, rainRuns: behind?.rainRuns ?? [], chances }
    kept.set(date, { date, highF: Math.max(...tempsF), lowF: Math.min(...tempsF), precipChance: chanceOfRain(hourly, 0, HOURS_IN_DAY), source: WEATHER_SERVICE_SOURCE, hourly })
  }
  return [...kept.values()].sort((a, b) => compareDates(a.date, b.date))
}

/**
 * Open-Meteo's seasonal endpoint. Its daily block carries one series per
 * ensemble member (temperature_2m_max_member01, ...) or, on some builds, a
 * plain series; both are read, and the members are averaged per day. The
 * unit is taken as the one asked for. This shape is from the public docs
 * and was not checked live; a changed shape is nothing with a reason.
 */
export function parseOpenMeteoSeasonal(json: unknown): Parsed<ParsedWeatherDay> {
  if (!isRecord(json)) return { rows: [], reason: 'The seasonal service did not answer with JSON.' }
  if (typeof json.error !== 'undefined' && json.error) return { rows: [], reason: `The seasonal service refused: ${typeof json.reason === 'string' ? json.reason : 'no reason given'}.` }
  const daily = json.daily
  if (!isRecord(daily) || !Array.isArray(daily.time)) return { rows: [], reason: 'The answer had no daily block.' }
  const seriesFor = (prefix: string): unknown[][] =>
    Object.entries(daily)
      .filter(([k, v]) => (k === prefix || k.startsWith(`${prefix}_member`)) && Array.isArray(v))
      .map(([, v]) => v as unknown[])
  const highSeries = seriesFor('temperature_2m_max')
  const lowSeries = seriesFor('temperature_2m_min')
  if (highSeries.length === 0 || lowSeries.length === 0) return { rows: [], reason: 'The daily block had no temperature series.' }
  const meanAt = (series: unknown[][], i: number): number | null => {
    const values = series.map((s) => finite(s[i])).filter((v): v is number => v !== null && v >= -50 && v <= 130)
    return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : null
  }
  const rows: ParsedWeatherDay[] = []
  daily.time.forEach((t, i) => {
    const date = civil(t)
    const high = meanAt(highSeries, i)
    const low = meanAt(lowSeries, i)
    if (!date || high === null || low === null) return
    rows.push({ date, highF: wholeDegrees(high), lowF: wholeDegrees(Math.min(low, high)), precipChance: null })
  })
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: 'The daily block had no readable days.' }
}

export interface ResolvedPark {
  park: TripPark
  id: string
  name: string
}

/**
 * ThemeParks.wiki's children of a destination: {children: [{id, name,
 * entityType}]}. The four theme parks are found by name; a water park or a
 * hotel is left out. The ids are what the schedule endpoint takes.
 */
export function parseThemeParksChildren(json: unknown): Parsed<ResolvedPark> & { missing: TripPark[] } {
  const list = isRecord(json) && Array.isArray(json.children) ? json.children : Array.isArray(json) ? json : null
  if (!list) return { rows: [], reason: 'The park service did not answer with a list of parks.', missing: [...THEME_PARKS] }
  const rows: ResolvedPark[] = []
  for (const item of list) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.name !== 'string') continue
    if (typeof item.entityType === 'string' && item.entityType.toUpperCase() !== 'PARK') continue
    const park = parkFromText(item.name)
    if (!park || !THEME_PARKS.includes(park) || rows.some((r) => r.park === park)) continue
    rows.push({ park, id: item.id, name: item.name })
  }
  const missing = THEME_PARKS.filter((p) => !rows.some((r) => r.park === p))
  return { rows, reason: rows.length === 0 ? 'None of the four parks was in the list.' : null, missing }
}

/** "2027-06-12T09:00:00-04:00" -> "09:00": the clock on the wall at the park, no arithmetic. */
export function clockOf(iso: unknown): string | null {
  if (typeof iso !== 'string') return null
  const m = iso.match(/T(\d{2}):(\d{2})/)
  if (!m) return null
  const t = `${m[1]}:${m[2]}`
  return TIME.test(t) ? t : null
}

/**
 * ThemeParks.wiki's schedule for a park: {schedule: [{date, type,
 * openingTime, closingTime, description?}]}. OPERATING gives the day's
 * open and close. Early entry and extended evening come as TICKETED_EVENT
 * entries (seen live 2026-12-27; EXTRA_HOURS in the documentation), told
 * apart only by their description: early entry gives when that starts,
 * extended evening when that ends. Any other ticketed event is left out. Times are the strings' own clock.
 */
export function parseThemeParksSchedule(json: unknown): Parsed<ParsedParkHours> {
  const list = isRecord(json) && Array.isArray(json.schedule) ? json.schedule : null
  if (!list) return { rows: [], reason: 'The park service did not answer with a schedule.' }
  const byDate = new Map<CivilDate, ParsedParkHours>()
  const extras: { date: CivilDate; early: string | null; evening: string | null }[] = []
  for (const item of list) {
    if (!isRecord(item)) continue
    const date = civil(item.date) ?? civil(item.openingTime)
    if (!date) continue
    const type = typeof item.type === 'string' ? item.type.toUpperCase() : ''
    const opens = clockOf(item.openingTime)
    const closes = clockOf(item.closingTime)
    if (type === 'OPERATING' && opens && closes) {
      byDate.set(date, { date, opens, closes, earlyEntry: null, extendedEvening: null })
    } else if (type === 'EXTRA_HOURS' || type === 'INFO' || type === 'TICKETED_EVENT') {
      const words = typeof item.description === 'string' ? item.description.toLowerCase() : ''
      if (/early entry/.test(words) && opens) extras.push({ date, early: opens, evening: null })
      else if (/extended evening/.test(words) && closes) extras.push({ date, early: null, evening: closes })
    }
  }
  for (const e of extras) {
    const day = byDate.get(e.date)
    if (!day) continue
    if (e.early) day.earlyEntry = e.early
    if (e.evening) day.extendedEvening = e.evening
  }
  const rows = [...byDate.values()].sort((a, b) => compareDates(a.date, b.date))
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: 'The schedule had no operating days.' }
}

export interface ParsedOutlookLevel {
  date: CivilDate
  park: TripPark
  level: number
}

/**
 * A month of Queue-Times' crowd calendar for one park, as the live page drew
 * it on 2026-12-27: a link per day, its address naming the date,
 *
 *   <a class="box ... calendar-day" href="/parks/6/calendar/2027/02/01">
 *     ... <span class='calendar-day-percent'>31<small>%</small></span>
 *
 * The percent is the site's crowd level, 0 the quietest day ever and 100 the
 * busiest; tens of it are the 1 to 10 scale, rounded up. Days gone by are
 * what happened, days ahead the site's forecast. A day with no percent is
 * left out, and a month the site has not forecast has none at all.
 */
export function parseQueueTimesCalendar(html: string, month: string, park: TripPark): Parsed<ParsedOutlookLevel> {
  const rows: ParsedOutlookLevel[] = []
  for (const day of html.matchAll(/<a\b[^>]*\bhref="\/parks\/\d+\/calendar\/(\d{4})\/(\d{2})\/(\d{2})"[^>]*>([\s\S]*?)<\/a>/g)) {
    const date: CivilDate = `${day[1]}-${day[2]}-${day[3]}`
    const percent = /calendar-day-percent['"][^>]*>\s*(\d{1,3})\s*</.exec(day[4]!)
    if (!percent || monthOf(date) !== month || rows.some((r) => r.date === date)) continue
    rows.push({ date, park, level: Math.max(1, Math.min(10, Math.ceil(Number(percent[1]) / 10))) })
  }
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: `The crowd calendar had no days for ${monthLabel(month)}.` }
}

/**
 * Parky's forecast for one park: {days: [{date, crowd_level, ...}]}, a whole
 * number from 1, among the park's quietest days, to 10, among its busiest. A
 * day without one is left out.
 */
export function parseParkyCrowds(json: unknown, park: TripPark): Parsed<ParsedOutlookLevel> {
  if (!isRecord(json) || !Array.isArray(json.days)) return { rows: [], reason: 'Parky did not answer with a list of days.' }
  const byDate = new Map<CivilDate, ParsedOutlookLevel>()
  for (const day of json.days) {
    if (!isRecord(day) || typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) continue
    const level = finite(day.crowd_level)
    if (level === null || !Number.isInteger(level) || level < 1 || level > 10) continue
    byDate.set(day.date, { date: day.date, park, level })
  }
  return byDate.size > 0 ? { rows: [...byDate.values()], reason: null } : { rows: [], reason: 'Parky had no days for this park.' }
}

/**
 * Queue-Times' list of parks: [{id, name, parks: [{id, name}]}] grouped by
 * company. The four parks are found by Queue-Times' own names under the
 * named group; a name not found is reported so the log can say so.
 */
export function parseQueueTimesParks(
  json: unknown,
  wanted: WaitParkNames = QUEUE_TIMES_PARKS,
  group: string = QUEUE_TIMES_GROUP,
): Parsed<ResolvedPark> & { missing: string[] } {
  const groups = Array.isArray(json) ? json : isRecord(json) && Array.isArray(json.companies) ? json.companies : null
  const names = Object.entries(wanted).filter((e): e is [TripPark, string] => typeof e[1] === 'string' && e[1].trim() !== '')
  if (!groups) return { rows: [], reason: 'The wait service did not answer with a list of parks.', missing: names.map(([, n]) => n) }
  const norm = (s: string) => s.trim().toLowerCase()
  const candidates: { id: string; name: string }[] = []
  for (const g of groups) {
    if (!isRecord(g)) continue
    const groupName = typeof g.name === 'string' ? g.name : ''
    if (group && norm(groupName) !== norm(group)) continue
    const parks = Array.isArray(g.parks) ? g.parks : []
    for (const p of parks) {
      if (!isRecord(p) || typeof p.name !== 'string' || (typeof p.id !== 'number' && typeof p.id !== 'string')) continue
      candidates.push({ id: String(p.id), name: p.name })
    }
  }
  const rows: ResolvedPark[] = []
  const missing: string[] = []
  for (const [park, name] of names) {
    const hit = candidates.find((c) => norm(c.name) === norm(name))
    if (hit) rows.push({ park, id: hit.id, name: hit.name })
    else missing.push(name)
  }
  return { rows, reason: rows.length === 0 ? `No park under "${group}" matched.` : null, missing }
}

/**
 * Queue-Times' waits for a park: {lands: [{rides: [...]}], rides: [...]},
 * each ride {id, name, is_open, wait_time, last_updated}. A ride's posted
 * wait counts while it is open; closed is a wait of nothing. The time is
 * the payload's own last_updated, never the clock here.
 */
export function parseQueueTimesWaits(json: unknown, park: { parkId: string; parkName: string }, source: string = QUEUE_TIMES_SOURCE): Parsed<WaitObservation> {
  if (!isRecord(json)) return { rows: [], reason: 'The wait service did not answer with JSON.' }
  const rides: unknown[] = []
  if (Array.isArray(json.rides)) rides.push(...json.rides)
  if (Array.isArray(json.lands)) for (const land of json.lands) if (isRecord(land) && Array.isArray(land.rides)) rides.push(...land.rides)
  const rows: WaitObservation[] = []
  for (const r of rides) {
    if (!isRecord(r) || typeof r.name !== 'string' || (typeof r.id !== 'number' && typeof r.id !== 'string')) continue
    if (typeof r.last_updated !== 'string' || Number.isNaN(Date.parse(r.last_updated))) continue
    const isOpen = r.is_open === true
    const wait = finite(r.wait_time)
    rows.push({
      source,
      parkId: park.parkId,
      parkName: park.parkName,
      rideId: String(r.id),
      rideName: r.name,
      isOpen,
      waitMinutes: isOpen && wait !== null && wait >= 0 ? Math.round(wait) : null,
      observedAt: new Date(r.last_updated).toISOString(),
    })
  }
  return rows.length > 0 ? { rows, reason: null } : { rows, reason: 'The answer had no rides with a posted time.' }
}
