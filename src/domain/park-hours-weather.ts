/**
 * The weather while a park is open: the high and the chance of rain between
 * two times on a date, so a storm at 3 AM never counts against a park day,
 * and two parks open at different hours on one day can differ.
 *
 * WHAT IT READS. An hourly forecast row (park_weather_hours): the temperature
 * at the top of each hour, and the rain in each hour of every forecast run,
 * in thousandths of an inch. The runs themselves are kept, because a chance
 * over several hours cannot be worked out from each hour's own chance: 20% in
 * each of ten hours can mean one storm nobody can time, or ten showers.
 *
 * THE CHANCE OF RAIN is the share of runs whose rain adds up to a measurable
 * amount (MEASURABLE_RAIN) between the two times: the same rule as the whole
 * day's (park-data.ts), over fewer hours, so it is never above the day's.
 *
 * For the days the National Weather Service forecasts (about a week), its own
 * temperatures and chance are used instead (`chances`).
 *
 * WHEN IT CANNOT. No hourly row (the seasonal outlook, what is typical), one
 * from another day's fetch than the day's own figures, or a park whose hours
 * are not posted: the whole day's figures, and `over: 'day'` says so.
 *
 * Hours past midnight belong to the next date and are left out.
 */

import type { CivilDate } from './dates'
import type { BlendedWeather, ParkHours } from './park-data'

export const HOURS_IN_DAY = 24
/**
 * Rain that counts, in thousandths of an inch. A rain gauge counts a day at
 * 0.01 inch, but a forecast covers a square miles wide, where a little falls
 * somewhere far more often than it falls on the gauge. At the Orlando airport
 * the gauge has 7.0 wet days a January; the weather archive for the same spot
 * has 9.2 at 0.01 inch and 6.7 at 0.03 (1991 to 2020). November to March
 * agree on 0.03; in summer it still counts too many days, not too few.
 */
export const MEASURABLE_RAIN = 30
/** Fewer forecast runs than this says nothing. */
export const MIN_RUNS = 10

export interface HourlyWeather {
  date: CivilDate
  /** The temperature at each hour of the day, averaged over the runs, midnight first, in whole degrees Fahrenheit. */
  tempsF: readonly number[]
  /** One list a forecast run: the rain in each hour of the day, the hour from midnight first, in thousandths of an inch. Empty when the rain read failed. */
  rainRuns: readonly (readonly number[])[]
  /** null means: no forecaster gave a chance for this date, so it is worked out from the runs. Else the National Weather Service's own, one an hour from midnight, 0 to 100. */
  chances: readonly number[] | null
}

export interface ParkHourlyWeather extends HourlyWeather {
  fetchedOn: CivilDate
}

/** The weather a park day is judged on, saying which hours it covers. */
export type WeatherAtPark =
  | { over: 'park_hours'; from: string; to: string; highF: number; precipChance: number | null }
  | { over: 'day'; highF: number; precipChance: number | null }

/** The runs as they are kept, one list end to end, cut back into a day a run. */
export function rainRunsFrom(flat: readonly number[]): number[][] {
  return Array.from({ length: Math.floor(flat.length / HOURS_IN_DAY) }, (_, i) => flat.slice(i * HOURS_IN_DAY, (i + 1) * HOURS_IN_DAY))
}

/** The share of runs with measurable rain from one hour to another, 0 to 100; null with too few runs. */
export function rainChanceBetween(rainRuns: HourlyWeather['rainRuns'], fromHour: number, toHour: number): number | null {
  if (rainRuns.length < MIN_RUNS) return null
  const wet = rainRuns.filter((run) => run.slice(fromHour, toHour).reduce((a, b) => a + b, 0) >= MEASURABLE_RAIN).length
  return Math.round((wet / rainRuns.length) * 100)
}

/**
 * The chance of rain from one hour to another. The National Weather Service
 * gives its chance for a stretch of about six hours and repeats it on each
 * hour of it, so the likeliest stretch is the chance; the hours are never
 * added up.
 */
export function chanceOfRain(hourly: Pick<HourlyWeather, 'rainRuns' | 'chances'>, fromHour: number, toHour: number): number | null {
  return hourly.chances ? Math.max(0, ...hourly.chances.slice(fromHour, toHour)) : rainChanceBetween(hourly.rainRuns, fromHour, toHour)
}

const minutesOf = (clock: string): number => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/** The high and the chance of rain between two times ("HH:MM") on one day. A close at or before the open is past midnight, read to the end of the day. */
export function weatherBetween(hourly: HourlyWeather, from: string, to: string): { highF: number; precipChance: number | null } | null {
  const start = Math.floor(minutesOf(from) / 60)
  const end = minutesOf(to) <= minutesOf(from) ? HOURS_IN_DAY : Math.ceil(minutesOf(to) / 60)
  const temps = hourly.tempsF.slice(start, end + 1)
  if (temps.length === 0) return null
  return { highF: Math.max(...temps), precipChance: chanceOfRain(hourly, start, end) }
}

/**
 * The weather one park is judged on: over the hours it is open, or over the
 * part of them spent there (`during`, a hop day), else the whole day's.
 */
export function weatherAtPark(input: {
  date: CivilDate
  day: BlendedWeather | null
  hourly: readonly ParkHourlyWeather[]
  hours: Pick<ParkHours, 'opens' | 'closes'> | null
  during?: { from: string; to: string }
}): WeatherAtPark | null {
  const { date, day } = input
  if (!day) return null
  const span = input.during ?? (input.hours ? { from: input.hours.opens, to: input.hours.closes } : null)
  const hourly = day.horizon === 'forecast' ? input.hourly.find((h) => h.date === date && h.fetchedOn === day.fetchedOn) : undefined
  const open = span && hourly ? weatherBetween(hourly, span.from, span.to) : null
  if (!span || !open) return { over: 'day', highF: day.highF, precipChance: day.precipChance }
  return { over: 'park_hours', from: span.from, to: span.to, ...open }
}

const clockOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(Math.round(minutes) % 60).padStart(2, '0')}`

/**
 * The hours spent at each park on a day with more than one, in order: the
 * time from the first one opening to the last one closing, shared equally,
 * each park's share kept inside its own hours. Nobody says when they will
 * move on, so this is a fair guess, never a schedule. Undefined for a park
 * whose hours are not known, or that is not open during its share.
 */
export function hopLegs(parks: readonly (Pick<ParkHours, 'opens' | 'closes'> | null)[]): ({ from: string; to: string } | undefined)[] {
  const first = parks[0]
  const last = parks[parks.length - 1]
  if (!first || !last) return parks.map(() => undefined)
  const start = minutesOf(first.opens)
  const share = (minutesOf(last.closes) - start) / parks.length
  return parks.map((park, i) => {
    if (!park) return undefined
    const from = Math.max(start + share * i, minutesOf(park.opens))
    const to = Math.min(start + share * (i + 1), minutesOf(park.closes))
    return to > from ? { from: clockOf(from), to: clockOf(to) } : undefined
  })
}
