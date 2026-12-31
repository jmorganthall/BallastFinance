/**
 * Ballast's own park data pulls (PRD §16, D28), on the D14 pattern: public,
 * key-free, nothing to leak, and optional -- PARK_DATA_FETCH=off keeps a
 * machine off the internet and the calendar shows what it has.
 *
 * - Weather: the National Weather Service (public, about a week ahead), then
 *   Open-Meteo (free for non-commercial use): the average of 154 forecast
 *   runs to about 15 days, the sub-seasonal outlook to about six weeks from its seasonal
 *   endpoint, and ten years of daily archive for what is typical on a date.
 * - Park hours: ThemeParks.wiki, the four parks' ids found once from the
 *   destination's children and kept in a setting.
 * - The crowd forecast: Parky's public API, all seven parks for 30 days,
 *   which asks for a link on every page that shows it; past that,
 *   Queue-Times' public crowd calendar, a page a park and month.
 * - Live waits: Queue-Times, polled every few minutes. Their data appears
 *   with "Powered by Queue-Times.com" wherever it is shown.
 *
 * - Dining: SupaPark's public tools, how hard each Disney World restaurant is
 *   to book and when given-up tables appear. Free with its name and a link
 *   shown. Its Lightning Lane tools give sellout times and prices, on the same
 *   terms. One tool needs the household's own key, which is optional: a
 *   table alert, asked for by a press (watchForTable).
 *
 * DVC availability stays where D26 put it (trip-fetch.ts); there is no
 * second source here.
 *
 * Every request carries this app's own User-Agent and asks for JSON. No
 * request sets an origin or a referer, and nothing here calls an endpoint a
 * site's own front end uses privately: each URL is the one the service
 * documents for the public. What comes back is read by the domain parsers
 * (park-data.ts), which refuse anything that does not look like what was
 * asked for; a failure is a line in the log or on the screen, never a row.
 *
 * The tests use a fake fetch and fixtures; every adapter was run against the
 * real service on 2026-12-27 and its fixtures follow what came back.
 */

import {
  supaParkRefusal,
  SUPAPARK_PARKS,
  LANE_HISTORY_DAYS,
  MULTI_PASS_RIDE,
  DESTINATIONS,
  addDays,
  monthOf,
  shiftMonth,
  parseOpenMeteoDaily,
  parseOpenMeteoRuns,
  parseWeatherServiceHours,
  weatherServiceHoursUrl,
  parseOpenMeteoSeasonal,
  parseParkyCrowds,
  parseQueueTimesParks,
  PARKY_PARKS,
  parseQueueTimesWaits,
  parseQueueTimesCalendar,
  parseThemeParksChildren,
  parseThemeParksSchedule,
  THEMEPARKS_WDW_DESTINATION_ID,
  type CivilDate,
  type CrowdPark,
  type Parsed,
  type ParsedOutlookLevel,
  type ParsedParkHours,
  type ParsedWeatherDay,
  type ResolvedPark,
  type TripDestination,
  type WaitObservation,
  type WaitParkNames,
} from '@/domain'
import { userAgent } from '@/server/trip-fetch'

export const OPEN_METEO_ENSEMBLE_URL = 'https://ensemble-api.open-meteo.com/v1/ensemble'
/** The American, the two European (one of them the AI one) and the Canadian forecasts, 154 runs between them, read together. */
export const FORECAST_MODELS = 'gfs05,ecmwf_ifs025,ecmwf_aifs025,gem_global'
/** The National Weather Service: public, free, no key. */
export const WEATHER_SERVICE_URL = 'https://api.weather.gov'
export const OPEN_METEO_SEASONAL_URL = 'https://seasonal-api.open-meteo.com/v1/seasonal'
export const OPEN_METEO_ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive'
export const THEMEPARKS_API_URL = 'https://api.themeparks.wiki/v1'
export const QUEUE_TIMES_PARKS_URL = 'https://queue-times.com/parks.json'
export const FORECAST_DAYS = 16
export const ARCHIVE_YEARS = 10
export const HOURS_DAYS_AHEAD = 180

/** The ThemeParks.wiki destination for each place the planner knows. */
export const THEMEPARKS_DESTINATION_IDS: Record<TripDestination, string> = { wdw: THEMEPARKS_WDW_DESTINATION_ID }

export function parkDataFetchEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.PARK_DATA_FETCH ?? 'on').toLowerCase() !== 'off'
}

async function getJson(url: string, fetchImpl: typeof fetch, who: string): Promise<unknown> {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'application/json', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`${who} answered ${response.status}`)
  try {
    return await response.json()
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- weather

export function openMeteoRunsUrl(destination: TripDestination): string {
  const at = DESTINATIONS[destination]
  const q = new URLSearchParams({
    latitude: at.latitude.toFixed(4),
    longitude: at.longitude.toFixed(4),
    hourly: 'temperature_2m,precipitation',
    temperature_unit: 'fahrenheit',
    precipitation_unit: 'inch',
    timezone: at.timezone,
    forecast_days: String(FORECAST_DAYS),
    models: FORECAST_MODELS,
  })
  return `${OPEN_METEO_ENSEMBLE_URL}?${q}`
}

export function openMeteoSeasonalUrl(destination: TripDestination): string {
  const at = DESTINATIONS[destination]
  const q = new URLSearchParams({
    latitude: at.latitude.toFixed(4),
    longitude: at.longitude.toFixed(4),
    daily: 'temperature_2m_max,temperature_2m_min',
    temperature_unit: 'fahrenheit',
    timezone: at.timezone,
  })
  return `${OPEN_METEO_SEASONAL_URL}?${q}`
}

export function openMeteoArchiveUrl(destination: TripDestination, from: CivilDate, to: CivilDate): string {
  const at = DESTINATIONS[destination]
  const q = new URLSearchParams({
    latitude: at.latitude.toFixed(4),
    longitude: at.longitude.toFixed(4),
    start_date: from,
    end_date: to,
    daily: 'temperature_2m_max,temperature_2m_min',
    temperature_unit: 'fahrenheit',
    timezone: at.timezone,
  })
  return `${OPEN_METEO_ARCHIVE_URL}?${q}`
}

/** The forecast, averaged over every run, by the day and by the hour. */
export async function fetchForecast(destination: TripDestination, fetchImpl: typeof fetch = fetch): Promise<ReturnType<typeof parseOpenMeteoRuns>> {
  return parseOpenMeteoRuns(await getJson(openMeteoRunsUrl(destination), fetchImpl, 'The weather service'))
}

/** The National Weather Service's hourly forecast for the park: which of its map squares the park is in, then that square's hours. The square can change, so it is asked each time. */
export async function fetchWeatherServiceHours(destination: TripDestination, fetchImpl: typeof fetch = fetch): Promise<ReturnType<typeof parseWeatherServiceHours>> {
  const at = DESTINATIONS[destination]
  const who = 'The National Weather Service'
  const point = await getJson(`${WEATHER_SERVICE_URL}/points/${at.latitude.toFixed(4)},${at.longitude.toFixed(4)}`, fetchImpl, who)
  const url = weatherServiceHoursUrl(point)
  if (!url) return { rows: [], reason: `${who} did not say where the park's forecast is.` }
  return parseWeatherServiceHours(await getJson(url, fetchImpl, who))
}

export async function fetchSubseasonal(destination: TripDestination, fetchImpl: typeof fetch = fetch): Promise<Parsed<ParsedWeatherDay>> {
  return parseOpenMeteoSeasonal(await getJson(openMeteoSeasonalUrl(destination), fetchImpl, 'The seasonal service'))
}

/** The archive window for what is typical: the ten years ending a week ago (the archive lags a few days). */
export function archiveWindow(today: CivilDate, years: number = ARCHIVE_YEARS): { from: CivilDate; to: CivilDate } {
  const to = addDays(today, -7)
  const from: CivilDate = `${Number(to.slice(0, 4)) - years}${to.slice(4)}`
  return { from: from.endsWith('02-29') ? `${from.slice(0, 8)}28` : from, to }
}

export async function fetchArchive(destination: TripDestination, today: CivilDate, fetchImpl: typeof fetch = fetch): Promise<Parsed<ParsedWeatherDay>> {
  const { from, to } = archiveWindow(today)
  return parseOpenMeteoDaily(await getJson(openMeteoArchiveUrl(destination, from, to), fetchImpl, 'The weather archive'))
}

// ---------------------------------------------------------------- park hours

export function themeParksChildrenUrl(destination: TripDestination): string {
  return `${THEMEPARKS_API_URL}/entity/${THEMEPARKS_DESTINATION_IDS[destination]}/children`
}

export function themeParksScheduleUrl(entityId: string): string {
  return `${THEMEPARKS_API_URL}/entity/${encodeURIComponent(entityId)}/schedule`
}

export async function fetchThemeParksChildren(destination: TripDestination, fetchImpl: typeof fetch = fetch): Promise<ReturnType<typeof parseThemeParksChildren>> {
  return parseThemeParksChildren(await getJson(themeParksChildrenUrl(destination), fetchImpl, 'The park service'))
}

export async function fetchThemeParksSchedule(entityId: string, fetchImpl: typeof fetch = fetch): Promise<Parsed<ParsedParkHours>> {
  return parseThemeParksSchedule(await getJson(themeParksScheduleUrl(entityId), fetchImpl, 'The park service'))
}

export function themeParksMonthUrl(entityId: string, month: string): string {
  return `${themeParksScheduleUrl(entityId)}/${month.replace('-', '/')}`
}

/**
 * A park's hours as far ahead as they are posted. The plain schedule stops
 * after about thirty days, so the months from its last day on are asked one
 * at a time until one is empty (Disney posts about three months). A month
 * that fails keeps the days already read, and `stopped` says why.
 */
export async function fetchThemeParksHours(
  entityId: string,
  today: CivilDate,
  fetchImpl: typeof fetch = fetch,
): Promise<Parsed<ParsedParkHours> & { stopped: string | null }> {
  const near = await fetchThemeParksSchedule(entityId, fetchImpl)
  if (near.reason) return { ...near, stopped: null }
  const byDate = new Map(near.rows.map((r) => [r.date, r]))
  const last = monthOf(addDays(today, HOURS_DAYS_AHEAD))
  let stopped: string | null = null
  for (let month = monthOf(near.rows[near.rows.length - 1]!.date); month <= last; month = shiftMonth(month, 1)) {
    try {
      const got = parseThemeParksSchedule(await getJson(themeParksMonthUrl(entityId, month), fetchImpl, 'The park service'))
      if (got.rows.length === 0) break
      for (const r of got.rows) byDate.set(r.date, r)
    } catch (error) {
      stopped = `${(error as Error).message} for ${month}; the days before it are kept.`
      break
    }
  }
  return { rows: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), reason: null, stopped }
}

// ---------------------------------------------------------------- the crowd outlook

export const PARKY_API_URL = 'https://api.parkypass.com/v1'
/** As far as Parky forecasts, and as many days as one request may ask for. */
export const PARKY_DAYS = 30

/** With no date named, the days start today on the park's own clock. */
export function parkyCrowdsUrl(park: CrowdPark): string {
  return `${PARKY_API_URL}/parks/${PARKY_PARKS[park]}/crowds?days=${PARKY_DAYS}`
}

export async function fetchParkyCrowds(park: CrowdPark, fetchImpl: typeof fetch = fetch): Promise<Parsed<ParsedOutlookLevel>> {
  return parseParkyCrowds(await getJson(parkyCrowdsUrl(park), fetchImpl, 'Parky'), park)
}

export function queueTimesCalendarUrl(parkId: string, month: string): string {
  return `https://queue-times.com/parks/${encodeURIComponent(parkId)}/calendar/${month.replace('-', '/')}`
}

/** Months asked for at most; Queue-Times forecasts about three. */
export const OUTLOOK_MONTHS = 6

/** One month of one park's crowd calendar: what happened on the days gone by, a forecast for the rest where there is one. */
export async function fetchCrowdMonth(park: Pick<ResolvedPark, 'id' | 'park'>, month: string, fetchImpl: typeof fetch = fetch): Promise<Parsed<ParsedOutlookLevel>> {
  const response = await fetchImpl(queueTimesCalendarUrl(park.id, month), {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'text/html', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`Queue-Times answered ${response.status}`)
  return parseQueueTimesCalendar(await response.text(), month, park.park)
}

/** One park's crowd outlook: a page a month from this one, until the first month with nothing on it. */
export async function fetchCrowdOutlook(park: ResolvedPark, today: CivilDate, fetchImpl: typeof fetch = fetch): Promise<Parsed<ParsedOutlookLevel>> {
  const rows: ParsedOutlookLevel[] = []
  for (let i = 0; i < OUTLOOK_MONTHS; i++) {
    let got: Parsed<ParsedOutlookLevel>
    try {
      got = await fetchCrowdMonth(park, shiftMonth(monthOf(today), i), fetchImpl)
    } catch (error) {
      if (rows.length > 0) break
      throw error
    }
    if (got.rows.length === 0) return rows.length > 0 ? { rows, reason: null } : got
    rows.push(...got.rows)
  }
  return { rows, reason: null }
}

// ---------------------------------------------------------------- live waits

export function queueTimesWaitsUrl(parkId: string): string {
  return `https://queue-times.com/parks/${encodeURIComponent(parkId)}/queue_times.json`
}

export async function fetchQueueTimesParks(
  wanted: WaitParkNames,
  fetchImpl: typeof fetch = fetch,
): Promise<ReturnType<typeof parseQueueTimesParks>> {
  return parseQueueTimesParks(await getJson(QUEUE_TIMES_PARKS_URL, fetchImpl, 'The wait service'), wanted)
}

export async function fetchQueueTimesWaits(park: ResolvedPark, fetchImpl: typeof fetch = fetch): Promise<Parsed<WaitObservation>> {
  return parseQueueTimesWaits(await getJson(queueTimesWaitsUrl(park.id), fetchImpl, 'The wait service'), { parkId: park.id, parkName: park.name })
}

// ---------------------------------------------------------------- dining

export const SUPAPARK_TOOLS_URL = 'https://supapark.com/api/agent/tools'

/** The most each tool takes: how many restaurants one answer may list. */
const SUPAPARK_MOST = { get_hardest_dining_reservations: 25, get_dining_drop_odds: 50 } as const

/**
 * Every address the dining figures come from: both tools for all of Walt
 * Disney World, which is where the hotels and Disney Springs are, and for
 * each park, because the list for everywhere stops at the hardest few.
 */
export function supaParkDiningUrls(): { hardest: string[]; openings: string[] } {
  const urls = (tool: keyof typeof SUPAPARK_MOST) =>
    [null, ...Object.values(SUPAPARK_PARKS)].map((p) => `${SUPAPARK_TOOLS_URL}/${tool}?${new URLSearchParams({ ...(p ? { park: p.asked } : {}), limit: String(SUPAPARK_MOST[tool]) })}`)
  return { hardest: urls('get_hardest_dining_reservations'), openings: urls('get_dining_drop_odds') }
}

/**
 * Every address the Lightning Lane figures come from: for each park the week's
 * sellout times, the usual Single Pass prices and the Multi Pass price
 * history, and the two files SupaPark publishes with the prices of the days
 * on sale. Why not get_multi_pass_price: see lightning-lane-figures.ts.
 */
export function supaParkLaneUrls(): { sellouts: string[]; singles: string[]; multi: string[]; multiOnDates: string[]; singleOnDates: string[] } {
  const parks = Object.values(SUPAPARK_PARKS).map((p) => p.asked)
  const url = (tool: string, params: Record<string, string>) => `${SUPAPARK_TOOLS_URL}/${tool}?${new URLSearchParams(params)}`
  return {
    sellouts: parks.map((park) => url('get_lightning_lane_sellouts', { park, range: 'week', limit: '25' })),
    singles: parks.map((park) => url('get_lightning_lane_prices', { park })),
    multi: Object.values(MULTI_PASS_RIDE).map((slug) => url('get_lightning_lane_history', { slug, days: String(LANE_HISTORY_DAYS) })),
    multiOnDates: ['https://supapark.com/lightning-lane/multi-pass/prices/data.json'],
    singleOnDates: ['https://supapark.com/data/single-pass-prices.csv'],
  }
}

/** One of SupaPark's answers, as it came. */
export async function fetchSupaPark(url: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  return getJson(url, fetchImpl, 'SupaPark')
}

/**
 * The household's own free SupaPark key, if they put one in the environment.
 * Nothing needs it: it only adds "Watch for a table". It is read for the one
 * call, never stored, shown or logged. The key for SupaPark's Gold plan is a
 * different one (spk_live_) for a different address, so it is not taken.
 */
export function supaParkKey(env: Record<string, string | undefined> = process.env): string | null {
  const key = env.SUPAPARK_KEY?.trim() ?? ''
  return key.startsWith('sp_') ? key : null
}

/**
 * Ask SupaPark to alert the family when a table opens: its documented
 * watch_dining tool, which adds a watch to their SupaPark account. Only ever
 * called when a person presses the button. Null when it was taken; otherwise
 * why not, in SupaPark's words when it gives any.
 */
export async function watchForTable(
  ask: { restaurant: string; date: CivilDate; partySize: number },
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  let response: Response
  try {
    response = await fetchImpl(`${SUPAPARK_TOOLS_URL}/watch_dining`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': userAgent(), authorization: `Bearer ${key}` },
      body: JSON.stringify({ restaurant: ask.restaurant, date: ask.date, party_size: ask.partySize }),
    })
  } catch {
    return 'SupaPark could not be reached, so check your watches there before trying again.'
  }
  if (response.ok) return null
  if (response.status === 401) return 'SupaPark did not accept the key. Check SUPAPARK_KEY.'
  const said = supaParkRefusal(await response.json().catch(() => null))
  return said ? `SupaPark said: ${said}` : `SupaPark answered ${response.status}.`
}
