/**
 * The trip fetches (PRD §16, D20, D23, D24), on the D14 pattern: public,
 * key-free, nothing to leak, and optional -- TRIP_FETCH=off keeps a machine
 * off the internet, and the figures are typed instead.
 *
 * - The drive: distance and time from the OSRM public router.
 * - The gas price: the weekly US regular average from FRED's public CSV.
 * - Where home is: the address geocoded once, on save, through Nominatim.
 * - How busy: a public crowd calendar, on a button press, shown before kept.
 * - Days off school: the district's iCal feed, when it has one (D25).
 * - What DVC brokers have: a broker's public availability page, on a button
 *   press, shown before kept (D26). Not Disney's page, and not the members'
 *   tool behind a login.
 *
 * Nothing Disney sells is fetched: there is no public API and the terms
 * forbid scraping. Flights and rentals are typed too (no open API remains).
 * TouringPlans is subscriber-only and not fetched.
 *
 * What comes back is read by the domain module (parseOsrmRoute,
 * parseGasPriceCsv, parseNominatim, the crowd parsers), which refuses
 * anything that does not look like what was asked for: a changed format or
 * a proxy's error page must not become a figure a plan sets money aside
 * for, or a home the drive is measured from. A failure here is shown on the
 * screen, never stored and never thrown past the action.
 *
 * Every request carries this app's own User-Agent, as Nominatim's usage
 * policy asks, and Nominatim is asked at most once a second.
 */

import {
  CROWD_SOURCES,
  DESTINATIONS,
  DVC_LISTING_SOURCES,
  GAS_PRICE_SERIES,
  nominatimUrl,
  parseGasPriceCsv,
  parseSchoolIcal,
  parseNominatim,
  parseOsrmRoute,
  PARK_LABELS,
  RESORTINGS_URL,
  type CivilDate,
  type CrowdSource,
  type DayOffInput,
  type DriveEstimate,
  type GasPrice,
  type GeocodeResult,
  type ListingSource,
  type ListingSourceArgs,
  type LocatedHome,
  type ParsedCrowd,
  type ParsedListings,
  type TripDestination,
} from '@/domain'

export const OSRM_BASE_URL = 'https://router.project-osrm.org/route/v1/driving'
export const GAS_PRICE_CSV_URL = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${GAS_PRICE_SERIES}`

export function tripFetchEnabled(): boolean {
  return (process.env.TRIP_FETCH ?? 'on').toLowerCase() !== 'off'
}

/** "BallastFinance/0.3.0 (self-hosted family planner)": who is asking, so a public service can tell. */
export function userAgent(version: string | undefined = process.env.BALLAST_VERSION): string {
  return `BallastFinance/${version?.trim() || 'dev'} (self-hosted family planner)`
}

/**
 * The resortings.com prices-by-month page, fetched (D64 (7), proposed). Asked
 * for only when the household has switched the weekly pull on, on the trip
 * screen (`Engine.lodgingPullOn`), and TRIP_FETCH is not off. resortings.com's
 * terms (Nov 10, 2026) bar extracting its price curve into a dataset without
 * a written license; the household owns that license and the switch. Its
 * robots.txt allows the page.
 */
/** One GET of the page, as a browser would ask for it, with the app's own User-Agent and nothing else. */
export async function fetchResortingsPage(fetchImpl: typeof fetch = fetch): Promise<{ body: string; url: string }> {
  const response = await fetchImpl(RESORTINGS_URL, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'text/html', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`resortings.com answered ${response.status}`)
  return { body: await response.text(), url: response.url || RESORTINGS_URL }
}

/**
 * One of Disney's points charts, fetched (D66, proposed): a free, public
 * PDF on Disney Vacation Club's own document host, from the seed list in
 * POINT_CHART_ADDRESSES and nowhere else. Asked for only when the
 * household has switched the monthly read on, on the trip screen
 * (`Engine.pointsPullOn`), and TRIP_FETCH is not off. The app's own
 * User-Agent, and never an origin or referer header. Anything that is not
 * a PDF is refused here.
 */
export async function fetchPointChart(url: string, fetchImpl: typeof fetch = fetch): Promise<{ bytes: Uint8Array; url: string }> {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(60_000),
    headers: { accept: 'application/pdf', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`answered ${response.status}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!(bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new Error('did not answer with a PDF')
  return { bytes, url: response.url || url }
}

/** OSRM takes lon,lat pairs; a swapped pair silently routes across the ocean. */
export function osrmRouteUrl(home: LocatedHome, destination: TripDestination): string {
  const to = DESTINATIONS[destination]
  const point = (p: LocatedHome) => `${p.longitude.toFixed(5)},${p.latitude.toFixed(5)}`
  return `${OSRM_BASE_URL}/${point(home)};${point(to)}?overview=false`
}

export async function fetchDrive(
  home: LocatedHome,
  destination: TripDestination,
  today: CivilDate,
  fetchImpl: typeof fetch = fetch,
): Promise<DriveEstimate | null> {
  const response = await fetchImpl(osrmRouteUrl(home, destination), {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'application/json', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`The route service answered ${response.status}`)
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return null
  }
  return parseOsrmRoute(body, today)
}

export async function fetchGasPrice(fetchImpl: typeof fetch = fetch): Promise<GasPrice | null> {
  const response = await fetchImpl(GAS_PRICE_CSV_URL, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'text/csv', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`FRED answered ${response.status}`)
  return parseGasPriceCsv(await response.text())
}

// ---------------------------------------------------------------- where home is (D24)

/** Nominatim's usage policy: no more than one request a second. */
export const NOMINATIM_MIN_GAP_MS = 1_000

let lastNominatimAt = 0
const geocodeCache = new Map<string, GeocodeResult | null>()

/** For tests: forget the last call and everything cached. */
export function resetGeocoder(): void {
  lastNominatimAt = 0
  geocodeCache.clear()
}

/**
 * The point for an address, asked once: the same address again comes from
 * memory, and two different ones are a second apart. Nothing is sent
 * anywhere except when a person saves the address.
 */
export async function geocodeAddress(
  address: string,
  fetchImpl: typeof fetch = fetch,
  clock: { now: () => number; sleep: (ms: number) => Promise<void> } = {
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  },
): Promise<GeocodeResult | null> {
  const key = address.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!key) return null
  if (geocodeCache.has(key)) return geocodeCache.get(key) ?? null
  const wait = lastNominatimAt + NOMINATIM_MIN_GAP_MS - clock.now()
  if (wait > 0) await clock.sleep(wait)
  lastNominatimAt = clock.now()
  const response = await fetchImpl(nominatimUrl(address), {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'application/json', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`The map service answered ${response.status}`)
  let body: unknown
  try {
    body = await response.json()
  } catch {
    return null
  }
  const result = parseNominatim(body)
  geocodeCache.set(key, result)
  return result
}

// ---------------------------------------------------------------- how busy (D23)

export interface CrowdFetch extends ParsedCrowd {
  source: CrowdSource
  url: string
  /** What each park's own page said when it gave nothing (D54), for the screen. The resort's levels stand regardless. */
  notes: string[]
}

/** Pages already read in one pull, by address, so two months of the same year ask each page once. */
export type CrowdPageCache = Map<string, Promise<string>>

async function crowdPage(source: CrowdSource, url: string, fetchImpl: typeof fetch, cache: CrowdPageCache): Promise<string> {
  let page = cache.get(url)
  if (!page) {
    page = (async () => {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(20_000),
        headers: { accept: 'text/html, application/json', 'user-agent': userAgent() },
      })
      if (!response.ok) throw new Error(`${source.label} answered ${response.status}`)
      return response.text()
    })()
    cache.set(url, page)
  }
  return page
}

/**
 * One source, one month: the page read by that source's own parser. An
 * error status is thrown; an unreadable page is nothing with a reason. A
 * source that links to each park's own calendar (D54) has those pages read
 * too, one request each, each as its park; a park page that fails is a
 * note, never the end of the resort's levels.
 */
export async function fetchCrowdCalendar(
  source: CrowdSource,
  destination: TripDestination,
  month: string,
  fetchImpl: typeof fetch = fetch,
  cache: CrowdPageCache = new Map(),
): Promise<CrowdFetch> {
  const url = source.url(destination, month)
  const text = await crowdPage(source, url, fetchImpl, cache)
  const got: CrowdFetch = { source, url, ...source.parse(text, month), notes: [] }
  if (!source.parkLinks || !source.parsePark || got.levels.length === 0) return got
  const links = source.parkLinks(text, month)
  if (links.length === 0) got.notes.push(`${source.label}: the resort page links to no park's own calendar.`)
  for (const link of links) {
    const label = `${source.label}, ${PARK_LABELS[link.park]}`
    try {
      const park = source.parsePark(await crowdPage(source, link.url, fetchImpl, cache), month, link.park)
      if (park.levels.length === 0) got.notes.push(`${label}: ${park.reason ?? 'nothing for ' + month}`)
      got.levels.push(...park.levels)
    } catch (error) {
      got.notes.push(`${label}: ${(error as Error).message.replace(`${source.label} `, '')}`)
    }
  }
  return got
}

export interface CrowdPullResult {
  /** The source that gave something, or null when none did. */
  source: CrowdSource | null
  levels: CrowdFetch['levels']
  /** What each source said, in order tried, for the screen. */
  notes: string[]
}

/** Each address asked once in a run, whatever it answered, with a pause before the next: a calendar's year page holds every month. */
export function politely(inner: typeof fetch, pauseMs: number): typeof fetch {
  const asked = new Map<string, Promise<Response>>()
  let last: Promise<unknown> = Promise.resolve()
  const one: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    let answer = asked.get(url)
    if (!answer) {
      const before = last
      const wait = asked.size > 0 ? pauseMs : 0
      answer = before.then(() => new Promise((resolve) => setTimeout(resolve, wait))).then(() => inner(input, { ...init, signal: AbortSignal.timeout(20_000) }))
      last = answer.catch(() => undefined)
      asked.set(url, answer)
    }
    return (await answer).clone()
  }
  return one
}

/**
 * The sources in order (D23): the first that reads as a crowd calendar for
 * every month asked wins. Each source's failure is a line for the screen,
 * never an exception; so is a park page that gave nothing, said once.
 */
export async function pullCrowdCalendar(
  destination: TripDestination,
  months: readonly string[],
  fetchImpl: typeof fetch = fetch,
  sources: readonly CrowdSource[] = CROWD_SOURCES,
): Promise<CrowdPullResult> {
  const notes: string[] = []
  const cache: CrowdPageCache = new Map()
  for (const source of sources) {
    const levels: CrowdFetch['levels'] = []
    const parkNotes = new Set<string>()
    let failed: string | null = null
    for (const month of months) {
      try {
        const got = await fetchCrowdCalendar(source, destination, month, fetchImpl, cache)
        if (got.levels.length === 0) {
          failed = `${source.label}: ${got.reason ?? 'nothing for ' + month}`
          break
        }
        levels.push(...got.levels)
        for (const note of got.notes) parkNotes.add(note)
      } catch (error) {
        failed = `${source.label}: ${(error as Error).message}`
        break
      }
    }
    if (failed) {
      notes.push(failed)
      continue
    }
    notes.push(`${source.label}: ${levels.length} park-days read.`, ...parkNotes)
    return { source, levels, notes }
  }
  return { source: null, levels: [], notes }
}

// ---------------------------------------------------------------- the school calendar (D25) and DVC listings (D26)

/**
 * An iCal feed of the district's days off, read by the domain parser. An
 * error status is thrown; a page that is not a calendar is nothing.
 */
/** A school's iCal feed, read by `parseSchoolIcal`: its days, and how many short timed events it left out (D59 (6)). */
export async function fetchSchoolCalendarIcal(url: string, fetchImpl: typeof fetch = fetch): Promise<{ items: DayOffInput[]; shortEvents: number }> {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'text/calendar, text/plain', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`The calendar feed answered ${response.status}`)
  return parseSchoolIcal(await response.text())
}

export interface ListingFetch extends ParsedListings {
  source: ListingSource
  url: string
  /** The page exactly as it arrived. */
  body: string
}

/** One broker source, one window of dates: the page read by that source's own parser. */
export async function fetchDvcListings(source: ListingSource, args: ListingSourceArgs, fetchImpl: typeof fetch = fetch): Promise<ListingFetch> {
  const url = source.url(args)
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'text/html, application/json', 'user-agent': userAgent() },
  })
  if (!response.ok) throw new Error(`${source.label} answered ${response.status}`)
  const body = await response.text()
  const parsed = source.parse(body)
  return { source, url, body, ...parsed }
}

export interface ListingPullResult {
  /** The source that gave something, or null when none did. */
  source: ListingSource | null
  url: string | null
  listings: ParsedListings['listings']
  /** The winning page exactly as it arrived, to be kept raw (D64 (1)); null when no source gave anything. */
  body: string | null
  /** What each source said, in order tried, for the screen. */
  notes: string[]
}

/**
 * The broker sources in order (D26): the first that reads as a list of
 * rooms for the dates asked wins. Each source's failure is a line for the
 * screen, never an exception.
 */
export async function pullDvcListings(
  args: ListingSourceArgs,
  fetchImpl: typeof fetch = fetch,
  sources: readonly ListingSource[] = DVC_LISTING_SOURCES,
): Promise<ListingPullResult> {
  const notes: string[] = []
  for (const source of sources) {
    try {
      const got = await fetchDvcListings(source, args, fetchImpl)
      // The parser keeps every row it read; the window is applied here so a confirmed-reservations page is narrowed the same way.
      const listings = got.listings.filter((l) => l.checkIn >= args.from && l.checkIn <= args.to)
      if (listings.length === 0) {
        notes.push(`${source.label}: ${got.reason ?? 'nothing for those dates'}`)
        continue
      }
      notes.push(`${source.label}: ${listings.length} rooms read.`)
      return { source, url: got.url, listings, body: got.body, notes }
    } catch (error) {
      notes.push(`${source.label}: ${(error as Error).message}`)
    }
  }
  return { source: null, url: null, listings: [], body: null, notes }
}
